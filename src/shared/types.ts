export type LibraryId = 'redux-toolkit' | 'mobx' | 'zustand' | 'effector';

export type ScenarioId =
  | 'sync-filter'
  | 'derived-count'
  | 'diamond-dependency'
  | 'dependency-cascade'
  | 'stale-selection-diagnostics'
  | 'load-list'
  | 'save-form'
  | 'save-error-recovery'
  | 'complex-diagnostic-chain'
  | 'request-race'
  | 'request-error'
  | 'request-cancel'
  | 'navigation-race-diagnostics'
  | 'reload-after-save'
  | 'reset-on-navigation';

export type ScenarioVariant = 'baseline' | 'modified' | 'stress' | 'defect';

export type Entity = {
  id: string;
  title: string;
  category: 'alpha' | 'beta' | 'gamma';
  updatedAt: number;
};

export type UiState = {
  query: string;
  results: Entity[];
  selectedId: string | null;
  draftTitle: string;
  loading: boolean;
  saving: boolean;
  error: string | null;
  lastAppliedRequestId: string | null;
  activeRequestId: string | null;
  notice: string | null;
};

export type TraceKind =
  | 'event'
  | 'state'
  | 'effect'
  | 'ui'
  | 'guard'
  | 'debug';

export type TraceEntry = {
  step: number;
  kind: TraceKind;
  label: string;
  payload?: Record<string, unknown>;
};

export type ExperimentObservation = {
  observation_id: string;
  library: LibraryId;
  scenario: ScenarioId;
  variant: ScenarioVariant;
  mutation_traceability_score: number;
  dependency_explicitness_score: number;
  state_reproducibility_score: number;
  serializability_score: number;
  effect_isolation_score: number;
  update_order_predictability_score: number;
  tool_observability_score: number;
  async_determinism_score: number;
  changed_files_count: number;
  changed_lines_count: number;
  mutation_points_count: number;
  effect_points_count: number;
  trace_steps_to_root_cause: number;
  stale_response_applied: 0 | 1;
  replay_passed: 0 | 1;
};

export type ModelAdapter = {
  library: LibraryId;
  reset(): void;
  getState(): UiState;
  getTrace(): TraceEntry[];
  setQuery(query: string): Promise<void> | void;
  loadList(options?: {
    requestId?: string;
    delayMs?: number;
    fail?: boolean;
  }): Promise<void>;
  selectEntity(id: string): Promise<void> | void;
  changeDraft(title: string): Promise<void> | void;
  saveDraft(options?: { delayMs?: number }): Promise<void>;
  cancelActiveRequest(): Promise<void> | void;
  resetOnNavigation(): Promise<void> | void;
};
