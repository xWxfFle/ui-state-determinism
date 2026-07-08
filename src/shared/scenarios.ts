import type { ModelAdapter, ScenarioId, ScenarioVariant } from './types.js';

export const scenarioIds: ScenarioId[] = [
  'sync-filter',
  'derived-count',
  'diamond-dependency',
  'dependency-cascade',
  'stale-selection-diagnostics',
  'load-list',
  'save-form',
  'save-error-recovery',
  'complex-diagnostic-chain',
  'request-race',
  'request-error',
  'request-cancel',
  'navigation-race-diagnostics',
  'reload-after-save',
  'reset-on-navigation',
];

export const scenarioVariants: ScenarioVariant[] = ['baseline', 'modified', 'stress', 'defect'];

export async function runScenario(
  model: ModelAdapter,
  scenario: ScenarioId,
  variant: ScenarioVariant,
): Promise<void> {
  model.reset();

  switch (scenario) {
    case 'sync-filter':
      await model.setQuery(queryForVariant(variant, 'alpha', 'beta', '', 'gamma'));
      return;
    case 'derived-count':
      await model.setQuery(queryForVariant(variant, 'a', 'report', '', 'missing'));
      await model.loadList({ requestId: `${scenario}-${variant}-1` });
      return;
    case 'diamond-dependency':
      await model.setQuery('alpha');
      await model.loadList({ requestId: `${scenario}-${variant}-1` });
      await model.setQuery(queryForVariant(variant, 'alpha report', 'alpha invoice', '', 'beta'));
      if (variant === 'stress') {
        await model.setQuery('alpha');
      }
      return;
    case 'dependency-cascade':
      await model.setQuery('alpha');
      await model.loadList({ requestId: `${scenario}-${variant}-alpha` });
      await model.selectEntity('a1');
      await model.changeDraft('Alpha invoice cascade draft');
      await model.setQuery(queryForVariant(variant, 'beta', 'gamma', 'beta contract', 'beta'));
      await model.loadList({ requestId: `${scenario}-${variant}-next` });
      if (variant !== 'defect') {
        await model.selectEntity(variant === 'modified' ? 'g1' : 'b1');
        await model.changeDraft(variant === 'modified' ? 'Gamma note reviewed' : 'Beta contract reviewed');
      }
      return;
    case 'stale-selection-diagnostics':
      await model.setQuery('alpha');
      await model.loadList({ requestId: `${scenario}-${variant}-alpha` });
      await model.selectEntity('a2');
      if (variant !== 'defect') {
        await model.resetOnNavigation();
      }
      await model.setQuery(queryForVariant(variant, 'gamma', 'beta', 'gamma', 'gamma'));
      await model.loadList({ requestId: `${scenario}-${variant}-next` });
      if (variant !== 'defect') {
        await model.selectEntity(variant === 'modified' ? 'b1' : 'g1');
      }
      return;
    case 'load-list':
      await model.setQuery(queryForVariant(variant, 'alpha', '', 'a', 'missing'));
      await model.loadList({
        requestId: `${scenario}-${variant}-1`,
        delayMs: variant === 'stress' ? 10 : undefined,
      });
      return;
    case 'save-form':
      await model.setQuery('alpha');
      await model.loadList({ requestId: `${scenario}-${variant}-1` });
      await model.selectEntity('a1');
      await model.changeDraft(
        queryForVariant(
          variant,
          'Alpha invoice edited',
          'Alpha invoice reviewed',
          'Alpha invoice reviewed and verified',
          '',
        ),
      );
      await model.saveDraft({ delayMs: variant === 'stress' ? 10 : undefined });
      return;
    case 'save-error-recovery':
      await model.setQuery('alpha');
      await model.loadList({ requestId: `${scenario}-${variant}-1` });
      await model.selectEntity('a1');
      await model.changeDraft('error title');
      await model.saveDraft({ delayMs: variant === 'stress' ? 10 : undefined });
      if (variant !== 'defect') {
        await model.changeDraft(
          queryForVariant(
            variant,
            'Alpha invoice recovered',
            'Alpha invoice corrected',
            'Alpha invoice recovered after retry',
            'Alpha invoice recovered',
          ),
        );
        await model.saveDraft({ delayMs: variant === 'stress' ? 10 : undefined });
      }
      return;
    case 'complex-diagnostic-chain':
      await model.setQuery('alpha');
      await model.loadList({ requestId: `${scenario}-${variant}-alpha` });
      await model.selectEntity('a1');
      await model.changeDraft('Alpha invoice diagnostic pass');
      await model.saveDraft({ delayMs: variant === 'stress' ? 10 : undefined });
      await model.setQuery(queryForVariant(variant, 'beta', 'gamma', 'beta contract', 'beta'));
      await model.loadList({ requestId: `${scenario}-${variant}-next` });
      await model.selectEntity(variant === 'modified' ? 'g1' : 'b1');
      await model.changeDraft(
        variant === 'defect' ? 'error in diagnostic chain' : 'Diagnostic chain completed',
      );
      await model.saveDraft({ delayMs: variant === 'stress' ? 10 : undefined });
      if (variant === 'stress') {
        await model.loadList({ requestId: `${scenario}-${variant}-verify` });
      }
      return;
    case 'request-race': {
      await model.setQuery('a');
      const slow = model.loadList({
        requestId: `${scenario}-${variant}-slow`,
        delayMs: variant === 'stress' ? 30 : 20,
      });
      await model.setQuery('alpha');
      const fast = model.loadList({ requestId: `${scenario}-${variant}-fast`, delayMs: 1 });
      if (variant === 'stress') {
        await model.setQuery('alpha report');
        const fastest = model.loadList({ requestId: `${scenario}-${variant}-fastest`, delayMs: 0 });
        await Promise.allSettled([slow, fast, fastest]);
        return;
      }
      await Promise.allSettled([slow, fast]);
      return;
    }
    case 'request-error':
      await model.setQuery('alpha');
      await model.loadList({ requestId: `${scenario}-${variant}-fail`, fail: true });
      if (variant === 'stress') {
        await model.loadList({ requestId: `${scenario}-${variant}-retry` });
      }
      return;
    case 'request-cancel':
      await model.setQuery('alpha');
      const pending = model.loadList({ requestId: `${scenario}-${variant}-cancel`, delayMs: 20 });
      if (variant !== 'defect') {
        await model.cancelActiveRequest();
      }
      await pending;
      return;
    case 'navigation-race-diagnostics': {
      await model.setQuery('alpha');
      const pendingNavigation = model.loadList({
        requestId: `${scenario}-${variant}-pending`,
        delayMs: variant === 'stress' ? 30 : 20,
      });
      if (variant !== 'defect') {
        await model.cancelActiveRequest();
        await model.resetOnNavigation();
      }
      await pendingNavigation;
      if (variant === 'stress') {
        await model.setQuery('gamma');
        await model.loadList({ requestId: `${scenario}-${variant}-after-reset` });
      }
      return;
    }
    case 'reload-after-save':
      await model.setQuery('alpha');
      await model.loadList({ requestId: `${scenario}-${variant}-1` });
      await model.selectEntity('a2');
      await model.changeDraft(
        queryForVariant(
          variant,
          'Alpha report done',
          'Alpha report archived',
          'Alpha report archived and reloaded',
          '',
        ),
      );
      await model.saveDraft();
      await model.loadList({ requestId: `${scenario}-${variant}-2` });
      if (variant === 'stress') {
        await model.loadList({ requestId: `${scenario}-${variant}-3` });
      }
      return;
    case 'reset-on-navigation':
      await model.setQuery('alpha');
      await model.loadList({ requestId: `${scenario}-${variant}-1` });
      await model.selectEntity('a1');
      if (variant !== 'defect') {
        await model.resetOnNavigation();
      }
      return;
  }
}

function queryForVariant(
  variant: ScenarioVariant,
  baseline: string,
  modified: string,
  stress: string,
  defect: string,
): string {
  switch (variant) {
    case 'baseline':
      return baseline;
    case 'modified':
      return modified;
    case 'stress':
      return stress;
    case 'defect':
      return defect;
  }
}
