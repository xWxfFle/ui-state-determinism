# UI State Determinism Experiment

Экспериментальная площадка для статьи о прозрачности и детерминизме логических цепочек в SPA. Цель - данные для разведочного факторного анализа по библиотекам управления состоянием, сценариям и вариантам реализации.

Дизайн матрицы и список сценариев - в `EXPERIMENT_DESIGN.md`. Правила расчёта признаков - в `FEATURE_CALCULATION.md`.

## Запуск

1. Установить зависимости: `npm install`.
2. Проверить TypeScript: `npm run build`.
3. Собрать наблюдения: `npm run collect`.
4. Проверить автоматически рассчитанные признаки в `data/raw-observations.csv`.
5. Установить Python-зависимости: `pip install -r analysis/requirements.txt`.
6. Запустить анализ: `npm run analyze`.

Базовый набор:

- 4 библиотеки: Redux Toolkit, MobX, Zustand, Effector;
- 15 сценариев логической цепочки;
- 4 варианта реализации: `baseline`, `modified`, `stress`, `defect`.

Итого 240 наблюдений. Варианты `stress` и `defect` расширяют дисперсию признаков: первый усложняет прохождение сценария, второй вносит контролируемое нарушение инварианта.

В каждой строке сырой матрицы считаются 15 полей признаков:

- 8 оценочных по шкале 0-3;
- 5 количественных;
- 2 вспомогательных: `stale_response_applied` и `replay_passed`.

В PCA/EFA входят 13 признаков; вспомогательные поля в факторизацию не подаются. Константные признаки остаются в сырых наблюдениях, но из PCA/EFA исключаются.

Основные артефакты:

- `data/raw-observations.csv` - исходная матрица наблюдений;
- `data/feature-correlation.csv` - корреляционная матрица 13 признаков PCA/EFA;
- `data/feature-msa.csv` - индивидуальные MSA признаков;
- `data/analysis-diagnostics.csv` - KMO и критерий Бартлетта;
- `data/pca-eigenvalues.csv` - собственные значения PCA и пороги Хорна;
- `data/factor-loadings.csv` - факторные нагрузки после varimax-вращения;
- `data/factor-scores.csv` - регрессионные факторные скоры;
- `data/profiles-reference.csv` - профили baseline на эталоне (поиск, сохранение, уход);
- `data/ordinal-spearman-check.csv` - сверка Pearson / Spearman на порядковых шкалах;
- `data/robustness-diagnostics.csv` - проверка устойчивости на подвыборках.

Число факторов выбирается параллельным анализом Хорна (среднее λ случайных матриц), не правилом Кайзера.

## Окружение последнего прогона

- Node.js: `22.14.0`
- npm: `10.9.2`
- Python: `3.13.2`
- Redux Toolkit: `2.12.0`
- MobX: `6.16.1`
- Zustand: `5.0.14`
- Effector: `23.4.4`
- TypeScript: `6.0.3`
- tsx: `4.23.0`
- pandas: `2.3.3`
- numpy: `2.2.4`
- scikit-learn: `1.7.2`
