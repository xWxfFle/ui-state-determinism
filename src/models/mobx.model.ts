import { makeAutoObservable, runInAction } from 'mobx';
import { FakeApi } from '../shared/fake-api.js';
import { createInitialState } from '../shared/fixtures.js';
import { TraceLog } from '../shared/trace.js';
import type { ModelAdapter, UiState } from '../shared/types.js';

type LoadOptions = Parameters<ModelAdapter['loadList']>[0];
type SaveOptions = Parameters<ModelAdapter['saveDraft']>[0];

class MobxEntityPage {
  state = createInitialState();

  constructor(
    private readonly api: FakeApi,
    private readonly trace: TraceLog,
  ) {
    makeAutoObservable<MobxEntityPage, 'api' | 'trace'>(
      this,
      { api: false, trace: false },
      { autoBind: true },
    );
  }

  get visibleCount(): number {
    return this.state.results.length;
  }

  reset(): void {
    this.state = createInitialState();
  }

  setQuery(query: string): void {
    this.trace.add('event', 'queryChanged', { query });
    this.state.query = query;
    this.trace.add('state', 'query updated', { query });
  }

  async loadList(options: LoadOptions = {}): Promise<void> {
    const requestId = options.requestId ?? `mobx-${Date.now()}`;
    this.trace.add('effect', 'search requested', { requestId });
    this.state.loading = true;
    this.state.error = null;
    this.state.activeRequestId = requestId;

    try {
      const result = await this.api.search({
        query: this.state.query,
        requestId,
        delayMs: options.delayMs,
        fail: options.fail,
      });
      runInAction(() => {
        if (this.state.activeRequestId !== result.requestId) {
          this.trace.add('guard', 'stale response ignored', { requestId });
          return;
        }
        this.state.loading = false;
        this.state.results = result.items;
        this.state.lastAppliedRequestId = result.requestId;
        this.trace.add('state', 'search result applied', { requestId });
      });
    } catch (error) {
      runInAction(() => {
        this.state.loading = false;
        this.state.error = (error as Error).message;
      });
    }
  }

  selectEntity(id: string): void {
    this.trace.add('event', 'entity selected', { id });
    this.state.selectedId = id;
    this.state.draftTitle = this.state.results.find((item) => item.id === id)?.title ?? '';
  }

  changeDraft(title: string): void {
    this.trace.add('event', 'draft changed', { title });
    this.state.draftTitle = title;
  }

  async saveDraft(options: SaveOptions = {}): Promise<void> {
    if (!this.state.selectedId) {
      return;
    }

    const id = this.state.selectedId;
    const title = this.state.draftTitle;
    this.state.saving = true;
    this.trace.add('effect', 'save requested', { id });

    try {
      const saved = await this.api.save(id, title, options.delayMs);
      runInAction(() => {
        this.state.saving = false;
        this.state.notice = 'saved';
        this.state.results = this.state.results.map((item) =>
          item.id === saved.id ? saved : item,
        );
      });
    } catch (error) {
      runInAction(() => {
        this.state.saving = false;
        this.state.error = (error as Error).message;
      });
    }
  }

  cancelActiveRequest(): void {
    this.trace.add('event', 'request cancelled');
    this.state.activeRequestId = null;
    this.state.loading = false;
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
    getState: () => cloneState(page.state),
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
