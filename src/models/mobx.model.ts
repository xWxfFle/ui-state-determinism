import { makeAutoObservable, runInAction } from 'mobx';
import { FakeApi, isAbortError } from '../shared/fake-api.js';
import { createInitialState } from '../shared/fixtures.js';
import { TraceLog } from '../shared/trace.js';
import type { Entity, ModelAdapter, UiState } from '../shared/types.js';

type LoadOptions = Parameters<ModelAdapter['loadList']>[0];
type SaveOptions = Parameters<ModelAdapter['saveDraft']>[0];

class MobxEntityPage {
  query = '';
  results: Entity[] = [];
  selectedId: string | null = null;
  draftTitle = '';
  loading = false;
  saving = false;
  error: string | null = null;
  lastAppliedRequestId: string | null = null;
  activeRequestId: string | null = null;
  notice: string | null = null;

  private searchAbort: AbortController | null = null;

  constructor(
    private readonly api: FakeApi,
    private readonly trace: TraceLog,
  ) {
    makeAutoObservable<MobxEntityPage, 'api' | 'trace' | 'searchAbort'>(
      this,
      { api: false, trace: false, searchAbort: false },
      { autoBind: true },
    );
  }

  get visibleCount(): number {
    return this.results.length;
  }

  snapshot(): UiState {
    return {
      query: this.query,
      results: this.results,
      selectedId: this.selectedId,
      draftTitle: this.draftTitle,
      loading: this.loading,
      saving: this.saving,
      error: this.error,
      lastAppliedRequestId: this.lastAppliedRequestId,
      activeRequestId: this.activeRequestId,
      notice: this.notice,
    };
  }

  reset(): void {
    this.searchAbort?.abort();
    this.searchAbort = null;
    Object.assign(this, createInitialState());
  }

  setQuery(query: string): void {
    this.trace.add('event', 'queryChanged', { query });
    this.query = query;
    this.trace.add('state', 'query updated', { query });
  }

  async loadList(options: LoadOptions = {}): Promise<void> {
    this.searchAbort?.abort();
    const abort = new AbortController();
    this.searchAbort = abort;
    const requestId = options.requestId ?? `mobx-${Date.now()}`;
    this.trace.add('effect', 'search requested', { requestId });
    this.loading = true;
    this.error = null;
    this.activeRequestId = requestId;

    try {
      const result = await this.api.search({
        query: this.query,
        requestId,
        delayMs: options.delayMs,
        fail: options.fail,
        signal: abort.signal,
      });
      runInAction(() => {
        if (this.activeRequestId !== result.requestId) {
          this.trace.add('guard', 'stale response ignored', { requestId });
          return;
        }
        this.loading = false;
        this.results = result.items;
        this.lastAppliedRequestId = result.requestId;
        this.trace.add('state', 'search result applied', { requestId });
      });
    } catch (error) {
      runInAction(() => {
        this.loading = false;
        if (isAbortError(error)) {
          this.trace.add('guard', 'stale response ignored', { requestId, reason: 'aborted' });
          return;
        }
        this.error = (error as Error).message;
      });
    } finally {
      if (this.searchAbort === abort) {
        this.searchAbort = null;
      }
    }
  }

  selectEntity(id: string): void {
    this.trace.add('event', 'entity selected', { id });
    this.selectedId = id;
    this.draftTitle = this.results.find((item) => item.id === id)?.title ?? '';
  }

  changeDraft(title: string): void {
    this.trace.add('event', 'draft changed', { title });
    this.draftTitle = title;
  }

  async saveDraft(options: SaveOptions = {}): Promise<void> {
    if (!this.selectedId) {
      return;
    }

    const id = this.selectedId;
    const title = this.draftTitle;
    this.saving = true;
    this.error = null;
    this.trace.add('effect', 'save requested', { id });

    try {
      const saved = await this.api.save(id, title, options.delayMs);
      runInAction(() => {
        this.saving = false;
        this.notice = 'saved';
        this.results = this.results.map((item) => (item.id === saved.id ? saved : item));
      });
    } catch (error) {
      runInAction(() => {
        this.saving = false;
        this.error = (error as Error).message;
      });
    }
  }

  cancelActiveRequest(): void {
    this.trace.add('event', 'request cancelled');
    this.searchAbort?.abort();
    this.searchAbort = null;
    this.activeRequestId = null;
    this.loading = false;
  }

  resetOnNavigation(): void {
    this.trace.add('event', 'navigation reset');
    this.reset();
  }
}

export function createMobxModel(): ModelAdapter {
  const api = new FakeApi();
  const trace = new TraceLog();
  const page = new MobxEntityPage(api, trace);

  return {
    library: 'mobx',
    reset() {
      api.reset();
      trace.reset();
      page.reset();
    },
    getState: () => cloneState(page.snapshot()),
    getTrace: () => trace.all(),
    setQuery: page.setQuery,
    loadList: page.loadList,
    selectEntity: page.selectEntity,
    changeDraft: page.changeDraft,
    saveDraft: page.saveDraft,
    cancelActiveRequest: page.cancelActiveRequest,
    resetOnNavigation: page.resetOnNavigation,
  };
}

function cloneState(state: UiState): UiState {
  return {
    ...state,
    results: state.results.map((item) => ({ ...item })),
  };
}
