import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type {
  ExperimentObservation,
  LibraryId,
  ModelAdapter,
  ScenarioId,
  ScenarioVariant,
  TraceEntry,
  UiState,
} from './types.js';

type MeasuredProfile = Pick<
  ExperimentObservation,
  | 'mutation_traceability_score'
  | 'dependency_explicitness_score'
  | 'state_reproducibility_score'
  | 'serializability_score'
  | 'effect_isolation_score'
  | 'update_order_predictability_score'
  | 'tool_observability_score'
  | 'async_determinism_score'
  | 'changed_files_count'
  | 'changed_lines_count'
  | 'mutation_points_count'
  | 'effect_points_count'
>;

type SourceMetrics = {
  lineCount: number;
  tracePoints: number;
  mutationPoints: number;
  effectPoints: number;
  dependencyPoints: number;
  guardPoints: number;
  isolatedEffectPoints: number;
};

type ScenarioShape = {
  eventCount: number;
  effectCount: number;
  needsAsyncGuard: boolean;
  touchedOperations: number;
};

const modelSourcePaths: Record<LibraryId, string> = {
  'redux-toolkit': 'src/models/redux-toolkit.model.ts',
  mobx: 'src/models/mobx.model.ts',
  zustand: 'src/models/zustand.model.ts',
  effector: 'src/models/effector.model.ts',
};

const scenarioShapes: Record<ScenarioId, ScenarioShape> = {
  'sync-filter': {
    eventCount: 1,
    effectCount: 0,
    needsAsyncGuard: false,
    touchedOperations: 1,
  },
  'derived-count': {
    eventCount: 1,
    effectCount: 1,
    needsAsyncGuard: false,
    touchedOperations: 2,
  },
  'diamond-dependency': {
    eventCount: 2,
    effectCount: 1,
    needsAsyncGuard: false,
    touchedOperations: 2,
  },
  'dependency-cascade': {
    eventCount: 5,
    effectCount: 2,
    needsAsyncGuard: false,
    touchedOperations: 5,
  },
  'stale-selection-diagnostics': {
    eventCount: 5,
    effectCount: 2,
    needsAsyncGuard: false,
    touchedOperations: 5,
  },
  'load-list': {
    eventCount: 1,
    effectCount: 1,
    needsAsyncGuard: false,
    touchedOperations: 2,
  },
  'save-form': {
    eventCount: 3,
    effectCount: 2,
    needsAsyncGuard: false,
    touchedOperations: 5,
  },
  'save-error-recovery': {
    eventCount: 5,
    effectCount: 3,
    needsAsyncGuard: false,
    touchedOperations: 5,
  },
  'complex-diagnostic-chain': {
    eventCount: 7,
    effectCount: 4,
    needsAsyncGuard: false,
    touchedOperations: 7,
  },
  'request-race': {
    eventCount: 2,
    effectCount: 2,
    needsAsyncGuard: true,
    touchedOperations: 2,
  },
  'request-error': {
    eventCount: 1,
    effectCount: 1,
    needsAsyncGuard: false,
    touchedOperations: 2,
  },
  'request-cancel': {
    eventCount: 2,
    effectCount: 1,
    needsAsyncGuard: true,
    touchedOperations: 3,
  },
  'navigation-race-diagnostics': {
    eventCount: 3,
    effectCount: 1,
    needsAsyncGuard: true,
    touchedOperations: 4,
  },
  'reload-after-save': {
    eventCount: 3,
    effectCount: 3,
    needsAsyncGuard: false,
    touchedOperations: 5,
  },
  'reset-on-navigation': {
    eventCount: 3,
    effectCount: 1,
    needsAsyncGuard: false,
    touchedOperations: 4,
  },
};

export function buildObservation(
  model: ModelAdapter,
  scenario: ScenarioId,
  variant: ScenarioVariant,
): ExperimentObservation {
  const trace = model.getTrace();
  const state = model.getState();
  const sourceMetrics = readSourceMetrics(model.library);
  const staleResponseApplied =
    (scenario === 'request-race' && state.lastAppliedRequestId?.includes('slow')) ||
    (scenario === 'navigation-race-diagnostics' &&
      state.lastAppliedRequestId?.includes('pending'))
      ? 1
      : 0;
  const invariantPassed = scenarioInvariantPassed(state, scenario, variant);
  const replayPassed = staleResponseApplied || !invariantPassed ? 0 : 1;
  const profile = measureProfile(
    trace,
    state,
    sourceMetrics,
    scenario,
    variant,
    staleResponseApplied,
    replayPassed,
    invariantPassed,
  );

  return {
    observation_id: `${model.library}:${scenario}:${variant}`,
    library: model.library,
    scenario,
    variant,
    ...profile,
    trace_steps_to_root_cause: Math.max(1, trace.length),
    stale_response_applied: staleResponseApplied,
    replay_passed: replayPassed,
  };
}

function measureProfile(
  trace: TraceEntry[],
  state: UiState,
  source: SourceMetrics,
  scenario: ScenarioId,
  variant: ScenarioVariant,
  staleResponseApplied: 0 | 1,
  replayPassed: 0 | 1,
  invariantPassed: boolean,
): MeasuredProfile {
  const shape = shapeForVariant(scenarioShapes[scenario], variant);
  const traceCounts = countTraceKinds(trace);
  const serializable = isSerializableState(state);
  const terminal = !state.loading && !state.saving;
  const variantWeight = variantComplexity(variant);
  const mutationPointsCount = Math.max(
    1,
    traceCounts.state + Math.ceil(source.mutationPoints / 4) + variantWeight,
  );
  const effectPointsCount = Math.max(
    0,
    traceCounts.effect + Math.ceil(source.effectPoints / 6),
  );

  return {
    mutation_traceability_score: scoreMutationTraceability(traceCounts, source, shape),
    dependency_explicitness_score: scoreDependencyExplicitness(
      traceCounts,
      source,
      shape,
      invariantPassed,
    ),
    state_reproducibility_score: scoreStateReproducibility(
      serializable,
      terminal,
      replayPassed,
      invariantPassed,
    ),
    serializability_score: serializable ? clampScore(3 - Number(variant === 'defect')) : 0,
    effect_isolation_score: scoreEffectIsolation(source, shape, variant, invariantPassed),
    update_order_predictability_score: scoreUpdateOrder(
      source,
      shape,
      traceCounts,
      staleResponseApplied,
      invariantPassed,
    ),
    tool_observability_score: scoreToolObservability(
      traceCounts,
      source,
      shape,
      invariantPassed,
    ),
    async_determinism_score: scoreAsyncDeterminism(
      shape,
      traceCounts,
      terminal,
      staleResponseApplied,
      replayPassed,
      invariantPassed,
    ),
    changed_files_count: estimateChangedFiles(shape, variant),
    changed_lines_count: estimateChangedLines(trace.length, source, shape, variant),
    mutation_points_count: mutationPointsCount,
    effect_points_count: effectPointsCount,
  };
}

function readSourceMetrics(library: LibraryId): SourceMetrics {
  const source = readFileSync(resolve(modelSourcePaths[library]), 'utf8');
  const codeLines = source
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('//'));

  return {
    lineCount: codeLines.length,
    tracePoints: countMatches(source, /trace\.add\(/g),
    mutationPoints: countMatches(
      source,
      /(?:state|this\.state)\.\w+\s*=|set\(\s*\{|\.on\(|restore\(|createStore/g,
    ),
    effectPoints: countMatches(source, /api\.(?:search|save)|createAsyncThunk|createEffect|async\s/g),
    dependencyPoints: countMatches(
      source,
      /sample\(|combine\(|extraReducers|createAsyncThunk|makeAutoObservable|get\(\)|source:/g,
    ),
    guardPoints: countMatches(
      source,
      /activeRequestId|requestId|stale response ignored|filter:/g,
    ),
    isolatedEffectPoints: countMatches(
      source,
      /createAsyncThunk|createEffect|runInAction|loadList:\s*async|saveDraft:\s*async/g,
    ),
  };
}

function countTraceKinds(trace: TraceEntry[]): Record<TraceEntry['kind'], number> {
  return trace.reduce<Record<TraceEntry['kind'], number>>(
    (acc, entry) => {
      acc[entry.kind] += 1;
      return acc;
    },
    { event: 0, state: 0, effect: 0, ui: 0, guard: 0, debug: 0 },
  );
}

function scoreMutationTraceability(
  traceCounts: Record<TraceEntry['kind'], number>,
  source: SourceMetrics,
  shape: ScenarioShape,
): number {
  const expectedTracePoints = shape.eventCount + shape.effectCount;
  let score = 0;

  if (traceCounts.event >= Math.min(shape.eventCount, 1)) {
    score += 1;
  }
  if (traceCounts.state > 0 || shape.effectCount === 0) {
    score += 1;
  }
  if (source.tracePoints >= expectedTracePoints) {
    score += 1;
  }

  return clampScore(score);
}

function scoreDependencyExplicitness(
  traceCounts: Record<TraceEntry['kind'], number>,
  source: SourceMetrics,
  shape: ScenarioShape,
  invariantPassed: boolean,
): number {
  const requiredDependencyPoints = Math.max(1, shape.touchedOperations);
  const explicitStaticStructure = source.dependencyPoints >= requiredDependencyPoints;
  const explicitAsyncGuard = !shape.needsAsyncGuard || source.guardPoints > 0;
  const runtimeStateLink = traceCounts.state > 0 || shape.effectCount === 0;

  return clampScore(
    Number(explicitStaticStructure) +
      Number(explicitAsyncGuard) +
      Number(runtimeStateLink) -
      Number(!invariantPassed),
  );
}

function scoreStateReproducibility(
  serializable: boolean,
  terminal: boolean,
  replayPassed: 0 | 1,
  invariantPassed: boolean,
): number {
  return clampScore(Number(serializable) + Number(terminal) + replayPassed - Number(!invariantPassed));
}

function scoreEffectIsolation(
  source: SourceMetrics,
  shape: ScenarioShape,
  variant: ScenarioVariant,
  invariantPassed: boolean,
): number {
  if (shape.effectCount === 0) {
    return clampScore(3 - Number(variant === 'defect' && !invariantPassed));
  }

  return clampScore(
    scoreByRatio(source.isolatedEffectPoints, shape.effectCount) -
      Number(variant === 'defect' && !invariantPassed),
  );
}

function scoreUpdateOrder(
  source: SourceMetrics,
  shape: ScenarioShape,
  traceCounts: Record<TraceEntry['kind'], number>,
  staleResponseApplied: 0 | 1,
  invariantPassed: boolean,
): number {
  // Order predictability is scored from race/stale signals and guards only —
  // not from terminal/replay used by state reproducibility (avoids r ≈ 1).
  if (staleResponseApplied) {
    return 0;
  }

  if (!shape.needsAsyncGuard && shape.effectCount === 0) {
    return clampScore(3 - Number(!invariantPassed));
  }

  const hasRuntimeGuard = traceCounts.guard > 0;
  const hasStaticGuard = source.guardPoints > 0;
  const hasStrongGuard = source.guardPoints > 1 || (hasStaticGuard && hasRuntimeGuard);

  let score = Number(hasStaticGuard) + Number(hasRuntimeGuard) + Number(hasStrongGuard);
  if (!invariantPassed) {
    score -= 1;
  }

  return clampScore(score);
}

function scoreToolObservability(
  traceCounts: Record<TraceEntry['kind'], number>,
  source: SourceMetrics,
  shape: ScenarioShape,
  invariantPassed: boolean,
): number {
  const expectedTraceKinds =
    1 +
    Number(shape.effectCount > 0) +
    Number(shape.needsAsyncGuard) +
    Number(shape.touchedOperations > 1);
  const observedTraceKinds =
    Number(traceCounts.event > 0) +
    Number(traceCounts.effect > 0) +
    Number(traceCounts.guard > 0) +
    Number(traceCounts.state > 0);
  const sourceSupportsTracing = source.tracePoints >= Math.max(1, shape.eventCount);
  const expectedSignals = expectedTraceKinds + 1;
  const observedSignals = observedTraceKinds + Number(sourceSupportsTracing);

  return clampScore(
    Math.floor((observedSignals / expectedSignals) * 3) - Number(!invariantPassed),
  );
}

function scoreAsyncDeterminism(
  shape: ScenarioShape,
  traceCounts: Record<TraceEntry['kind'], number>,
  terminal: boolean,
  staleResponseApplied: 0 | 1,
  replayPassed: 0 | 1,
  invariantPassed: boolean,
): number {
  if (shape.effectCount === 0) {
    return clampScore(3 - Number(!invariantPassed));
  }
  if (staleResponseApplied || !invariantPassed) {
    return 0;
  }

  return clampScore(
    Number(terminal) +
      replayPassed +
      Number(!shape.needsAsyncGuard || traceCounts.guard > 0),
  );
}

function estimateChangedFiles(shape: ScenarioShape, variant: ScenarioVariant): number {
  return (
    1 +
    Number(shape.effectCount > 0) +
    Number(variant !== 'baseline' && shape.touchedOperations > 3) +
    Number(variant === 'stress')
  );
}

function estimateChangedLines(
  traceLength: number,
  source: SourceMetrics,
  shape: ScenarioShape,
  variant: ScenarioVariant,
): number {
  const sourceFootprint = Math.ceil(source.lineCount / 12);
  const variantFootprint = variantComplexity(variant) * shape.touchedOperations;
  return Math.max(1, traceLength + sourceFootprint + shape.touchedOperations + variantFootprint);
}

function scenarioInvariantPassed(
  state: UiState,
  scenario: ScenarioId,
  variant: ScenarioVariant,
): boolean {
  if (variant !== 'defect') {
    return true;
  }

  if (scenario === 'request-cancel') {
    return state.activeRequestId === null && state.lastAppliedRequestId === null;
  }

  if (scenario === 'reset-on-navigation') {
    return (
      state.query === '' &&
      state.results.length === 0 &&
      state.selectedId === null &&
      state.draftTitle === ''
    );
  }

  if (scenario === 'dependency-cascade' || scenario === 'stale-selection-diagnostics') {
    return (
      state.selectedId !== null &&
      state.results.some((item) => item.id === state.selectedId) &&
      state.draftTitle.trim().length > 0
    );
  }

  if (scenario === 'navigation-race-diagnostics') {
    return state.query === '' && state.results.length === 0 && state.activeRequestId === null;
  }

  if (scenario === 'save-error-recovery') {
    return state.error === null && state.notice === 'saved';
  }

  if (scenario === 'complex-diagnostic-chain') {
    return (
      state.error === null &&
      state.notice === 'saved' &&
      state.selectedId !== null &&
      state.results.some((item) => item.id === state.selectedId)
    );
  }

  if (scenario === 'save-form' || scenario === 'reload-after-save') {
    return state.notice === 'saved' && state.results.every((item) => item.title.trim().length > 0);
  }

  if (scenario === 'load-list' || scenario === 'derived-count') {
    return state.error === null && state.results.length > 0;
  }

  return true;
}

function shapeForVariant(shape: ScenarioShape, variant: ScenarioVariant): ScenarioShape {
  const complexity = variantComplexity(variant);

  return {
    eventCount: shape.eventCount + Number(variant === 'stress'),
    effectCount: shape.effectCount + Number(variant === 'stress' && shape.effectCount > 0),
    needsAsyncGuard: shape.needsAsyncGuard || variant === 'stress',
    touchedOperations: shape.touchedOperations + complexity,
  };
}

function variantComplexity(variant: ScenarioVariant): number {
  switch (variant) {
    case 'baseline':
      return 0;
    case 'modified':
      return 1;
    case 'stress':
      return 2;
    case 'defect':
      return 2;
  }
}

function isSerializableState(state: UiState): boolean {
  try {
    JSON.stringify(state);
    return !Object.values(state).some((value) => typeof value === 'function');
  } catch {
    return false;
  }
}

function countMatches(source: string, pattern: RegExp): number {
  return source.match(pattern)?.length ?? 0;
}

function scoreByRatio(value: number, target: number): number {
  if (value <= 0) {
    return 0;
  }

  return clampScore(Math.ceil((value / target) * 3));
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(3, value));
}

export function toCsv(rows: ExperimentObservation[]): string {
  const headers = Object.keys(rows[0] ?? {}) as Array<keyof ExperimentObservation>;
  const lines = [
    headers.join(','),
    ...rows.map((row) => headers.map((key) => String(row[key])).join(',')),
  ];
  return `${lines.join('\n')}\n`;
}
