import {
  allSettled,
  combine,
  createEffect,
  createEvent,
  createStore,
  fork,
  type Scope,
  restore,
  sample,
} from 'effector';
import { FakeApi } from '../shared/fake-api.js';
import { TraceLog } from '../shared/trace.js';
import type { Entity, ModelAdapter, UiState } from '../shared/types.js';

type LoadOptions = Parameters<ModelAdapter['loadList']>[0];
type SaveOptions = Parameters<ModelAdapter['saveDraft']>[0];

type SearchRequest = {
  query: string;
  requestId: string;
  delayMs?: number;
  fail?: boolean;
};

export function createEffectorModel(): ModelAdapter {
  const api = new FakeApi();
  const trace = new TraceLog();
  let scope: Scope = fork();

  const resetRequested = createEvent();
  const queryChanged = createEvent<string>();
  const listRequested = createEvent<LoadOptions>();
  const entitySelected = createEvent<string>();
  const entitySelectionApplied = createEvent<{ id: string; title: string }>();
  const draftChanged = createEvent<string>();
  const saveRequested = createEvent<SaveOptions>();
  const requestCancelled = createEvent();
  const searchResultApplied = createEvent<{ requestId: string; items: Entity[] }>();

  const searchFx = createEffect<SearchRequest, { requestId: string; items: Entity[] }>(
    (params) => api.search(params),
  );
  const saveFx = createEffect<
    { id: string; title: string; delayMs?: number },
    Entity
  >((params) => api.save(params.id, params.title, params.delayMs));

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
  const draftTitleFromSelectionChanged = entitySelectionApplied.map(
    (selection) => selection.title,
  );
  const $selectedId = restore<string | null>(selectedIdChanged, null).reset(
    resetRequested,
  );
  const $draftTitle = restore(draftChanged, '')
    .reset(resetRequested)
    .on(draftTitleFromSelectionChanged, (_, title) => title);
  const $loading = createStore(false)
    .reset(resetRequested)
    .on(searchFx, () => true)
    .on(searchResultApplied, () => false)
    .on(searchFx.failData, () => false)
    .on(requestCancelled, () => false);
  const $saving = createStore(false)
    .reset(resetRequested)
    .on(saveFx, () => true)
    .on(saveFx.doneData, () => false)
    .on(saveFx.failData, () => false);
  const $error = createStore<string | null>(null)
    .reset(resetRequested)
    .on(searchFx, () => null)
    .on(saveFx, () => null)
    .on(searchFx.failData, (_, error) => error.message)
    .on(saveFx.failData, (_, error) => error.message);
  const $lastAppliedRequestId = createStore<string | null>(null)
    .reset(resetRequested)
    .on(searchResultApplied, (_, result) => result.requestId);
  const $activeRequestId = createStore<string | null>(null)
    .reset(resetRequested)
    .on(searchFx, (_, params) => params.requestId)
    .on(requestCancelled, () => null);
  const $notice = createStore<string | null>(null)
    .reset(resetRequested)
    .on(saveFx.doneData, () => 'saved');

  sample({
    clock: listRequested,
    source: $query,
    fn: (query, options = {}) => ({
      query,
      requestId: options.requestId ?? `effector-${Date.now()}`,
      delayMs: options.delayMs,
      fail: options.fail,
    }),
    target: searchFx,
  });

  sample({
    clock: saveRequested,
    source: { selectedId: $selectedId, draftTitle: $draftTitle },
    filter: ({ selectedId }) => selectedId !== null,
    fn: ({ selectedId, draftTitle }, options = {}) => ({
      id: selectedId as string,
      title: draftTitle,
      delayMs: options.delayMs,
    }),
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

  return {
    library: 'effector',
    reset() {
      api.reset();
      trace.reset();
      scope = fork();
    },
    getState: () =>
      cloneState({
        query: scope.getState($query),
        results: scope.getState($results),
        selectedId: scope.getState($selectedId),
        draftTitle: scope.getState($draftTitle),
        loading: scope.getState($loading),
        saving: scope.getState($saving),
        error: scope.getState($error),
        lastAppliedRequestId: scope.getState($lastAppliedRequestId),
        activeRequestId: scope.getState($activeRequestId),
        notice: scope.getState($notice),
      }),
    getTrace: () => trace.all(),
    async setQuery(query) {
      trace.add('event', 'queryChanged', { query });
      await allSettled(queryChanged, { scope, params: query });
      trace.add('state', 'query updated', { query });
    },
    async loadList(options: LoadOptions = {}) {
      const requestId = options.requestId ?? `effector-${Date.now()}`;
      trace.add('effect', 'search requested', { requestId });
      await allSettled(listRequested, {
        scope,
        params: {
          ...options,
          requestId,
        },
      });
      trace.add('state', 'search settled', {
        requestId,
        applied: scope.getState($lastAppliedRequestId) === requestId,
      });
    },
    async selectEntity(id) {
      trace.add('event', 'entity selected', { id });
      await allSettled(entitySelected, { scope, params: id });
    },
    async changeDraft(title) {
      trace.add('event', 'draft changed', { title });
      await allSettled(draftChanged, { scope, params: title });
    },
    async saveDraft(options: SaveOptions = {}) {
      const selectedId = scope.getState($selectedId);
      if (!selectedId) {
        return;
      }
      trace.add('effect', 'save requested', { id: selectedId });
      await allSettled(saveRequested, { scope, params: options });
    },
    async cancelActiveRequest() {
      trace.add('event', 'request cancelled');
      await allSettled(requestCancelled, { scope });
    },
    async resetOnNavigation() {
      trace.add('event', 'navigation reset');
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
