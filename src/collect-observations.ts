import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createEffectorModel } from './models/effector.model.js';
import { createMobxModel } from './models/mobx.model.js';
import { createReduxToolkitModel } from './models/redux-toolkit.model.js';
import { createZustandModel } from './models/zustand.model.js';
import { buildObservation, toCsv } from './shared/metrics.js';
import { runScenario, scenarioIds, scenarioVariants } from './shared/scenarios.js';
import type { ExperimentObservation, ModelAdapter } from './shared/types.js';

const modelFactories: Array<() => ModelAdapter> = [
  createReduxToolkitModel,
  createMobxModel,
  createZustandModel,
  createEffectorModel,
];

const rows: ExperimentObservation[] = [];

for (const createModel of modelFactories) {
  for (const scenario of scenarioIds) {
    for (const variant of scenarioVariants) {
      const model = createModel();
      await runScenario(model, scenario, variant);
      rows.push(buildObservation(model, scenario, variant));
    }
  }
}

const outputPath = resolve('data/raw-observations.csv');
await mkdir(dirname(outputPath), { recursive: true });
await writeFile(outputPath, toCsv(rows), 'utf8');

console.log(`Wrote ${rows.length} observations to ${outputPath}`);
