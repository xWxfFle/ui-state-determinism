import { createStore, type StoreApi } from 'zustand/vanilla';
import { FakeApi, isAbortError } from '../shared/fake-api.js';
import { createInitialState } from '../shared/fixtures.js';
import { TraceLog } from '../shared/trace.js';
import type { ModelAdapter, UiState } from '../shared/types.js';

type LoadOptions = Parameters<ModelAdapter['loadList']>[0];
type SaveOptions = Parameters<ModelAdapter['saveDraft']>[0];

type ZustandPageState = UiState & {
  reset(): void;
  setQuery(query: string): void;
  loadList(options?: LoadOptions): Promise<void>;
  selectEntity(id: string): void;
  changeDraft(title: string): void;
  saveDraft(options?: SaveOptions): Promise<void>;
  cancelActiveRequest(): void;
  resetOnNavigation(): void;
};

export function createZustandModel(): ModelAdapter {
  const api = new FakeApi();
  const trace = new TraceLog();
  let searchAbort: AbortController | null = null;

  const store: StoreApi<ZustandPageState> = createStore<ZustandPageState>((set, get) => ({
    ...createInitialState(),
    reset: () => {
      searchAbort?.abort();
      searchAbort = null;
      set(createInitialState());
    },
    setQuery: (query) => {
      trace.add('event', 'queryChanged', { query });
      set({ query });
      trace.add('state', 'query updated', { query });
    },
    loadList: async (options = {}) => {
      searchAbort?.abort();
      const abort = new AbortController();
      searchAbort = abort;
      const requestId = options.requestId ?? `zustand-${Date.now()}`;
      trace.add('effect', 'search requested', { requestId });
      set({ loading: true, error: null, activeRequestId: requestId });

      try {
        const result = await api.search({
          query: get().query,
          requestId,
          delayMs: options.delayMs,
          fail: options.fail,
          signal: abort.signal,
        });
        if (get().activeRequestId !== result.requestId) {
          trace.add('guard', 'stale response ignored', { requestId });
          return;
        }
        set({
          loading: false,
          results: result.items,
          lastAppliedRequestId: result.requestId,
        });
        trace.add('state', 'search result applied', { requestId });
      } catch (error) {
        if (isAbortError(error)) {
          trace.add('guard', 'stale response ignored', { requestId, reason: 'aborted' });
          set({ loading: false });
          return;
        }
        set({ loading: false, error: (error as Error).message });
      } finally {
        if (searchAbort === abort) {
          searchAbort = null;
        }
      }
    },
    selectEntity: (id) => {
      trace.add('event', 'entity selected', { id });
      const selected = get().results.find((item) => item.id === id);
      set({ selectedId: id, draftTitle: selected?.title ?? '' });
    },
    changeDraft: (title) => {
      trace.add('event', 'draft changed', { title });
      set({ draftTitle: title });
    },
    saveDraft: async (options = {}) => {
      const state = get();
      if (!state.selectedId) {
        return;
      }
      trace.add('effect', 'save requested', { id: state.selectedId });
      set({ saving: true, error: null });
      try {
        const saved = await api.save(state.selectedId, state.draftTitle, options.delayMs);
        set({
          saving: false,
          notice: 'saved',
          results: get().results.map((item) => (item.id === saved.id ? saved : item)),
        });
      } catch (error) {
        set({ saving: false, error: (error as Error).message });
      }
    },
    cancelActiveRequest: () => {
      trace.add('event', 'request cancelled');
      searchAbort?.abort();
      searchAbort = null;
      set({ activeRequestId: null, loading: false });
    },
    resetOnNavigation: () => {
      trace.add('event', 'navigation reset');
      get().reset();
    },
  }));

  return {
    library: 'zustand',
    reset() {
      api.reset();
      trace.reset();
      store.getState().reset();
    },
    getState: () => cloneState(store.getState()),
    getTrace: () => trace.all(),
    setQuery: (query) => store.getState().setQuery(query),
    loadList: (options) => store.getState().loadList(options),
    selectEntity: (id) => store.getState().selectEntity(id),
    changeDraft: (title) => store.getState().changeDraft(title),
    saveDraft: (options) => store.getState().saveDraft(options),
    cancelActiveRequest: () => store.getState().cancelActiveRequest(),
    resetOnNavigation: () => store.getState().resetOnNavigation(),
  };
}

function cloneState(state: UiState): UiState {
  return {
    query: state.query,
    results: state.results.map((item) => ({ ...item })),
    selectedId: state.selectedId,
    draftTitle: state.draftTitle,
    loading: state.loading,
    saving: state.saving,
    error: state.error,
    lastAppliedRequestId: state.lastAppliedRequestId,
    activeRequestId: state.activeRequestId,
    notice: state.notice,
  };
}
