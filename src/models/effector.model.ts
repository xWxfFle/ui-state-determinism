import {
  allSettled,
  combine,
  createEffect,
  createEvent,
  createStore,
  createWatch,
  fork,
  restore,
  sample,
  type Scope,
} from 'effector';
import { FakeApi, isAbortError } from '../shared/fake-api.js';
import { TraceLog } from '../shared/trace.js';
import type { Entity, ModelAdapter, UiState } from '../shared/types.js';

type LoadOptions = Parameters<ModelAdapter['loadList']>[0];
type SaveOptions = Parameters<ModelAdapter['saveDraft']>[0];

type SearchRequest = {
  query: string;
  requestId: string;
  delayMs?: number;
  fail?: boolean;
  signal?: AbortSignal;
};

const resetRequested = createEvent();
const queryChanged = createEvent<string>();
const listRequested = createEvent<SearchRequest>();
const entitySelected = createEvent<string>();
const entitySelectionApplied = createEvent<{ id: string; title: string }>();
const draftChanged = createEvent<string>();
const saveRequested = createEvent<{ id: string; title: string; delayMs?: number }>();
const requestCancelled = createEvent();
const searchResultApplied = createEvent<{ requestId: string; items: Entity[] }>();

const searchFx = createEffect<SearchRequest, { requestId: string; items: Entity[] }, Error>();
const saveFx = createEffect<{ id: string; title: string; delayMs?: number }, Entity, Error>();

const $query = restore(queryChanged, '').reset(resetRequested);
const $entitiesById = createStore<Record<string, Entity>>({})
  .reset(resetRequested)
  .on(searchResultApplied, (state, result) => ({
    ...state,
    ...Object.fromEntries(result.items.map((item) => [item.id, item])),
  }))
  .on(saveFx.doneData, (state, saved) => ({ ...state, [saved.id]: saved }));
const $resultIds = createStore<string[]>([])
  .reset(resetRequested)
  .on(searchResultApplied, (_, result) => result.items.map((item) => item.id));
const $results = combine($resultIds, $entitiesById, (ids, entitiesById) =>
  ids.map((id) => entitiesById[id]).filter((item): item is Entity => Boolean(item)),
);
const selectedIdChanged = entitySelectionApplied.map((selection) => selection.id);
const draftTitleFromSelectionChanged = entitySelectionApplied.map((selection) => selection.title);
const $selectedId = restore<string | null>(selectedIdChanged, null).reset(resetRequested);
const $draftTitle = restore(draftChanged, '')
  .reset(resetRequested)
  .on(draftTitleFromSelectionChanged, (_, title) => title);
const $error = createStore<string | null>(null)
  .reset(resetRequested)
  .on(searchFx, () => null)
  .on(saveFx, () => null)
  .on(searchFx.failData, (_, error) => (isAbortError(error) ? null : error.message))
  .on(saveFx.failData, (_, error) => (isAbortError(error) ? null : error.message));
const $lastAppliedRequestId = createStore<string | null>(null)
  .reset(resetRequested)
  .on(searchResultApplied, (_, result) => result.requestId);
const $activeRequestId = createStore<string | null>(null)
  .reset(resetRequested)
  .on(listRequested, (_, params) => params.requestId)
  .on(requestCancelled, () => null);
const $notice = createStore<string | null>(null)
  .reset(resetRequested)
  .on(saveFx.doneData, () => 'saved');

sample({
  clock: listRequested,
  target: searchFx,
});

sample({
  clock: saveRequested,
  target: saveFx,
});

sample({
  clock: entitySelected,
  source: $entitiesById,
  fn: (entitiesById, id) => ({ id, title: entitiesById[id]?.title ?? '' }),
  target: entitySelectionApplied,
});

sample({
  clock: searchFx.doneData,
  source: $activeRequestId,
  filter: (activeRequestId, result) => activeRequestId === result.requestId,
  fn: (_, result) => result,
  target: searchResultApplied,
});

export function createEffectorModel(): ModelAdapter {
  const api = new FakeApi();
  const trace = new TraceLog();
  let searchAbort: AbortController | null = null;

  const createScope = (): Scope =>
    fork({
      handlers: [
        [searchFx, (params: SearchRequest) => api.search(params)],
        [
          saveFx,
          (params: { id: string; title: string; delayMs?: number }) =>
            api.save(params.id, params.title, params.delayMs),
        ],
      ],
    });

  let scope = createScope();

  const attachWatches = () => {
    createWatch({
      unit: queryChanged,
      scope,
      fn: (query) => {
        trace.add('event', 'queryChanged', { query });
        trace.add('state', 'query updated', { query });
      },
    });
    createWatch({
      unit: entitySelected,
      scope,
      fn: (id) => trace.add('event', 'entity selected', { id }),
    });
    createWatch({
      unit: draftChanged,
      scope,
      fn: (title) => trace.add('event', 'draft changed', { title }),
    });
    createWatch({
      unit: requestCancelled,
      scope,
      fn: () => trace.add('event', 'request cancelled'),
    });
    createWatch({
      unit: resetRequested,
      scope,
      fn: () => trace.add('event', 'navigation reset'),
    });
    createWatch({
      unit: searchFx,
      scope,
      fn: (params) => trace.add('effect', 'search requested', { requestId: params.requestId }),
    });
    createWatch({
      unit: saveFx,
      scope,
      fn: (params) => trace.add('effect', 'save requested', { id: params.id }),
    });
    createWatch({
      unit: searchResultApplied,
      scope,
      fn: (result) => trace.add('state', 'search result applied', { requestId: result.requestId }),
    });
    createWatch({
      unit: searchFx.failData,
      scope,
      fn: (error) => {
        if (isAbortError(error)) {
          trace.add('guard', 'stale response ignored', { reason: 'aborted' });
        }
      },
    });
  };

  attachWatches();

  return {
    library: 'effector',
    reset() {
      searchAbort?.abort();
      searchAbort = null;
      api.reset();
      trace.reset();
      scope = createScope();
      attachWatches();
    },
    getState: () =>
      cloneState({
        query: scope.getState($query),
        results: scope.getState($results),
        selectedId: scope.getState($selectedId),
        draftTitle: scope.getState($draftTitle),
        loading: scope.getState(searchFx.pending),
        saving: scope.getState(saveFx.pending),
        error: scope.getState($error),
        lastAppliedRequestId: scope.getState($lastAppliedRequestId),
        activeRequestId: scope.getState($activeRequestId),
        notice: scope.getState($notice),
      }),
    getTrace: () => trace.all(),
    async setQuery(query) {
      await allSettled(queryChanged, { scope, params: query });
    },
    async loadList(options: LoadOptions = {}) {
      searchAbort?.abort();
      const abort = new AbortController();
      searchAbort = abort;
      const requestId = options.requestId ?? `effector-${Date.now()}`;
      await allSettled(listRequested, {
        scope,
        params: {
          query: scope.getState($query),
          requestId,
          delayMs: options.delayMs,
          fail: options.fail,
          signal: abort.signal,
        },
      });
      if (searchAbort === abort) {
        searchAbort = null;
      }
      if (scope.getState($lastAppliedRequestId) !== requestId && abort.signal.aborted) {
        return;
      }
      if (scope.getState($lastAppliedRequestId) !== requestId) {
        trace.add('guard', 'stale response ignored', { requestId });
      }
    },
    async selectEntity(id) {
      await allSettled(entitySelected, { scope, params: id });
    },
    async changeDraft(title) {
      await allSettled(draftChanged, { scope, params: title });
    },
    async saveDraft(options: SaveOptions = {}) {
      const selectedId = scope.getState($selectedId);
      if (!selectedId) {
        return;
      }
      await allSettled(saveRequested, {
        scope,
        params: {
          id: selectedId,
          title: scope.getState($draftTitle),
          delayMs: options.delayMs,
        },
      });
    },
    async cancelActiveRequest() {
      searchAbort?.abort();
      searchAbort = null;
      await allSettled(requestCancelled, { scope });
    },
    async resetOnNavigation() {
      searchAbort?.abort();
      searchAbort = null;
      await allSettled(resetRequested, { scope });
    },
  };
}

function cloneState(state: UiState): UiState {
  return {
    ...state,
    results: state.results.map((item) => ({ ...item })),
  };
}
