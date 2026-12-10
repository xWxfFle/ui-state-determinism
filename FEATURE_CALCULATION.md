# Правила расчёта признаков

Правила перевода критериев прозрачности и детерминизма в признаки. Реализация - `src/shared/metrics.ts`, наблюдения - `data/raw-observations.csv`.

В сырой матрице 15 полей: 8 оценочных по шкале 0-3, 5 количественных и 2 вспомогательных. Константные признаки из PCA/EFA исключаются. После пересчёта без метки варианта `serializability_score` константа (все 3) и в факторизацию не входит. `stale_response_applied` и `replay_passed` в факторизацию не подаются.

Источники на строку наблюдения: трасса сценария; финальное состояние модели; статический анализ исходного файла модели. Инвариант сценария проверяется по финальному состоянию на любом варианте, в том числе на `baseline`. Метка `defect` в правила расчёта не входит.

## Оценочные признаки 0-3

| Признак | Кодовая логика | Смысл шкалы |
|---------|----------------|-------------|
| `mutation_traceability_score` | `scoreMutationTraceability()` | Учитывает наличие event-записи, state-записи и достаточного числа `trace.add(...)` в коде. 0 - нет наблюдаемой связи события и мутации; 3 - событие, изменение состояния и трассировка представлены явно. |
| `dependency_explicitness_score` | `scoreDependencyExplicitness()` | Учитывает явные dependency-паттерны в коде, guard для async-сценариев и runtime-связь через state trace. При нарушении инварианта начисляется штраф. |
| `state_reproducibility_score` | `scoreStateReproducibility()` | Складывает сериализуемость состояния, terminal state, replay-прохождение и штраф за нарушение инварианта. |
| `serializability_score` | Проверка `JSON.stringify(state)` | 3 - состояние сериализуемо; 0 - сериализация невозможна. Метка варианта в правило не входит. |
| `effect_isolation_score` | `scoreEffectIsolation()` | Учитывает изолированные effect-паттерны: `createAsyncThunk`, `createEffect`, `runInAction`, async actions. Штраф только при нарушении инварианта сценария, без чтения метки варианта. |
| `update_order_predictability_score` | `scoreUpdateOrder()` | Оценивает защиту порядка обновлений по stale response и guard-сигналам, без опоры на terminal и replay, чтобы не дублировать воспроизводимость состояния. |
| `tool_observability_score` | `scoreToolObservability()` | Сравнивает ожидаемые и фактически наблюдаемые типы сигналов event, effect, guard, state, а также наличие source trace points. |
| `async_determinism_score` | `scoreAsyncDeterminism()` | Для async-сценариев учитывает terminal state, replay-прохождение и guard-защиту. При stale response или нарушенном инварианте значение равно 0. |

## Количественные признаки

| Признак | Кодовая логика | Смысл |
|---------|----------------|-------|
| `changed_files_count` | `estimateChangedFiles()` | Приближённая оценка локальности по форме сценария (есть ли эффект). Метка варианта не входит. |
| `changed_lines_count` | `estimateChangedLines()` | Приближённый объём: длина трассы, размер исходного файла модели и число операций сценария. Метка варианта не входит. |
| `mutation_points_count` | `traceCounts.state + ceil(source.mutationPoints / 4)` | Число наблюдаемых и статически найденных точек мутации состояния. Метка варианта не входит. |
| `effect_points_count` | `traceCounts.effect + ceil(source.effectPoints / 6)` | Число наблюдаемых и статически найденных точек побочных эффектов. |
| `trace_steps_to_root_cause` | `max(1, trace.length)` | Длина трассы, по которой можно восстановить причину. |

## Вспомогательные признаки

| Признак | Смысл |
|---------|-------|
| `stale_response_applied` | 1, если сценарий применил устаревший ответ, например slow или pending request. |
| `replay_passed` | 1, если не обнаружены stale response и нарушение инварианта сценария. |

## Пример трассы: `request-cancel`

Базовый вариант на Zustand:

```json
[
  { "step": 1, "kind": "event", "label": "queryChanged", "payload": { "query": "alpha" } },
  { "step": 2, "kind": "state", "label": "query updated", "payload": { "query": "alpha" } },
  { "step": 3, "kind": "effect", "label": "search requested", "payload": { "requestId": "request-cancel-baseline-cancel" } },
  { "step": 4, "kind": "event", "label": "request cancelled" },
  { "step": 5, "kind": "guard", "label": "stale response ignored", "payload": { "requestId": "request-cancel-baseline-cancel" } }
]
```

Финальное состояние: `loading = false`, `activeRequestId = null`, `lastAppliedRequestId = null`, `replay_passed = 1`.

Дефектный вариант на Zustand:

```json
[
  { "step": 1, "kind": "event", "label": "queryChanged", "payload": { "query": "alpha" } },
  { "step": 2, "kind": "state", "label": "query updated", "payload": { "query": "alpha" } },
  { "step": 3, "kind": "effect", "label": "search requested", "payload": { "requestId": "request-cancel-defect-cancel" } },
  { "step": 4, "kind": "state", "label": "search result applied", "payload": { "requestId": "request-cancel-defect-cancel" } }
]
```

Финальное состояние: `activeRequestId = "request-cancel-defect-cancel"`, `lastAppliedRequestId = "request-cancel-defect-cancel"`, `replay_passed = 0`.

## Примеры уровней 0-3

На сценарии `request-cancel` для Zustand в `data/raw-observations.csv` видны разные уровни шкалы:

| Уровень | Пример | Объяснение |
|---------|--------|------------|
| 0 | `async_determinism_score = 0` в defect-варианте | Активный запрос не отменён, результат применён, инвариант нарушен, `replay_passed = 0`. |
| 1 | `tool_observability_score = 1` в defect-варианте | Есть базовые trace-сигналы event, state и effect, но нет guard-сигнала отмены или игнорирования ответа. |
| 2 | `tool_observability_score = 2` на сценарии с эффектом без guard | Часть ожидаемых сигналов трассы есть, полного покрытия нет. |
| 3 | `state_reproducibility_score = 3` в baseline-варианте | Состояние сериализуемо, терминально и replay-инвариант пройден. |

Шкала 0-3 задана правилами этого пилотного стенда. На другие проекты её не следует переносить без повторной проверки.
