import {
  configureStore,
  createAsyncThunk,
  createSlice,
  type PayloadAction,
} from '@reduxjs/toolkit';
import { FakeApi } from '../shared/fake-api.js';
import { createInitialState } from '../shared/fixtures.js';
import { TraceLog } from '../shared/trace.js';
import type { ModelAdapter, UiState } from '../shared/types.js';

type LoadOptions = Parameters<ModelAdapter['loadList']>[0];
type SaveOptions = Parameters<ModelAdapter['saveDraft']>[0];
type InFlight = { abort: (reason?: string) => void };

export function createReduxToolkitModel(): ModelAdapter {
  const api = new FakeApi();
  const trace = new TraceLog();
  let inFlightSearch: InFlight | undefined;

  const loadListThunk = createAsyncThunk(
    'entityPage/loadList',
    (
      params: { query: string; requestId: string; delayMs?: number; fail?: boolean },
      { signal },
    ) => api.search({ ...params, signal }),
  );
  const saveDraftThunk = createAsyncThunk(
    'entityPage/saveDraft',
    (params: { id: string; title: string; delayMs?: number }, { signal }) =>
      api.save(params.id, params.title, params.delayMs, signal),
  );
  const slice = createSlice({
    name: 'entityPage',
    initialState: createInitialState(),
    reducers: {
      reset: () => createInitialState(),
      queryChanged: (state, action: PayloadAction<string>) => {
        state.query = action.payload;
      },
      selected: (state, action: PayloadAction<string>) => {
        state.selectedId = action.payload;
        state.draftTitle = state.results.find((item) => item.id === action.payload)?.title ?? '';
      },
      draftChanged: (state, action: PayloadAction<string>) => {
        state.draftTitle = action.payload;
      },
      requestCancelled: (state) => {
        state.loading = false;
        state.activeRequestId = null;
      },
    },
    extraReducers: (builder) => {
      builder
        .addCase(loadListThunk.pending, (state, action) => {
          state.loading = true;
          state.error = null;
          state.activeRequestId = action.meta.arg.requestId;
        })
        .addCase(loadListThunk.fulfilled, (state, action) => {
          if (state.activeRequestId !== action.payload.requestId) {
            return;
          }
          state.loading = false;
          state.results = action.payload.items;
          state.lastAppliedRequestId = action.payload.requestId;
        })
        .addCase(loadListThunk.rejected, (state, action) => {
          state.loading = false;
          if (action.meta.aborted) {
            return;
          }
          state.error = action.error.message ?? 'Search failed';
        })
        .addCase(saveDraftThunk.pending, (state) => {
          state.saving = true;
          state.error = null;
        })
        .addCase(saveDraftThunk.fulfilled, (state, action) => {
          state.saving = false;
          state.notice = 'saved';
          state.results = state.results.map((item) =>
            item.id === action.payload.id ? action.payload : item,
          );
        })
        .addCase(saveDraftThunk.rejected, (state, action) => {
          state.saving = false;
          if (action.meta.aborted) {
            return;
          }
          state.error = action.error.message ?? 'Save failed';
        });
    },
  });

  const store = configureStore({ reducer: slice.reducer });
  const actions = slice.actions;

  return {
    library: 'redux-toolkit',
    reset() {
      inFlightSearch?.abort();
      inFlightSearch = undefined;
      api.reset();
      trace.reset();
      store.dispatch(actions.reset());
    },
    getState: () => cloneState(store.getState()),
    getTrace: () => trace.all(),
    setQuery(query) {
      trace.add('event', 'queryChanged', { query });
      store.dispatch(actions.queryChanged(query));
      trace.add('state', 'query updated', { query });
    },
    async loadList(options: LoadOptions = {}) {
      inFlightSearch?.abort();
      const requestId = options.requestId ?? `redux-${Date.now()}`;
      trace.add('effect', 'search requested', { requestId });
      const promise = store.dispatch(
        loadListThunk({
          query: store.getState().query,
          requestId,
          delayMs: options.delayMs,
          fail: options.fail,
        }),
      );
      inFlightSearch = promise;
      const result = await promise;
      if (inFlightSearch === promise) {
        inFlightSearch = undefined;
      }
      if (result.meta.requestStatus === 'rejected' && result.meta.aborted) {
        trace.add('guard', 'stale response ignored', { requestId, reason: 'aborted' });
        return;
      }
      if (
        result.meta.requestStatus === 'fulfilled' &&
        store.getState().lastAppliedRequestId !== requestId
      ) {
        trace.add('guard', 'stale response ignored', { requestId });
        return;
      }
      trace.add('state', 'search settled', { requestId, status: result.meta.requestStatus });
    },
    selectEntity(id) {
      trace.add('event', 'entity selected', { id });
      store.dispatch(actions.selected(id));
    },
    changeDraft(title) {
      trace.add('event', 'draft changed', { title });
      store.dispatch(actions.draftChanged(title));
    },
    async saveDraft(options: SaveOptions = {}) {
      const state = store.getState();
      if (!state.selectedId) {
        return;
      }
      trace.add('effect', 'save requested', { id: state.selectedId });
      const result = await store.dispatch(
        saveDraftThunk({
          id: state.selectedId,
          title: state.draftTitle,
          delayMs: options.delayMs,
        }),
      );
      if (!(result.meta.requestStatus === 'rejected' && result.meta.aborted)) {
        trace.add('state', 'save settled', { status: result.meta.requestStatus });
      }
    },
    cancelActiveRequest() {
      trace.add('event', 'request cancelled');
      inFlightSearch?.abort();
      inFlightSearch = undefined;
      store.dispatch(actions.requestCancelled());
    },
    resetOnNavigation() {
      trace.add('event', 'navigation reset');
      inFlightSearch?.abort();
      inFlightSearch = undefined;
      store.dispatch(actions.reset());
    },
  };
}

function cloneState(state: UiState): UiState {
  return {
    ...state,
    results: state.results.map((item) => ({ ...item })),
  };
}
