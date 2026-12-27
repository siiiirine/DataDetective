# DataDetective: original plan and measurements

This is the plan the first version was built from, kept as a record. For the current state, read [ARCHITECTURE.md](ARCHITECTURE.md), [METHODS.md](METHODS.md) and [ROADMAP.md](ROADMAP.md).

Status: approved 2026-12-25. All phases (0 to 8) are complete as version 1.0.0. Sections 1 to 6 and 8 to 12 record the plan as approved; results and changes are noted under each phase.
Dependency facts were checked against the npm registry and jsDelivr on 2026-12-25. Anything marked **(target)** or **(to confirm)** has not been measured.

## 0. Repository analysis

The project started from nothing: no code and no history to preserve or migrate.

| Local tool | Found | Consequence |
|---|---|---|
| Node | 22.21.1 | Fine for Vite 8 and Vitest 5. React Router 8 needs 22.22.0 or later, so the plan uses TanStack Router |
| npm | 10.9.4 | Used as the package manager; pnpm is not installed |
| git | 2.51.0 | Repository to be initialised in Phase 0 |
| Python | 3.12.0 | Optional. Reference values come from the SciPy bundled with the app (`npm run reference`) |

## 1. Where this plan departs from the specification

These are the decisions most worth challenging.

| # | Specification | Problem | Plan |
|---|---|---|---|
| 1 | ml.js for machine learning | Its random forest and tree packages date from 2022, logistic regression from 2020, KNN and naive Bayes from 2019, and libsvm-js from 2018 | Run real scikit-learn 1.8 in the browser through Pyodide, loaded only when the user opens Modelling. About 27 MB on first use, then cached |
| 2 | DuckDB-WASM and Arrow at the core | npm's `latest` tag is a dev prerelease. The WASM file is 35.9 MB uncompressed, over Cloudflare Pages' 25 MiB per-file limit. It would also create a second copy of the data | One typed-array column store in a worker. DuckDB stays a later option for files that outgrow it |
| 3 | SheetJS for Excel | The npm copy (0.18.5, 2022) has a known prototype-pollution vulnerability; fixed versions are published only on SheetJS's own CDN | `read-excel-file` (MIT, actively released). `.xlsx` only, not legacy `.xls` |
| 4 | Plotly, ECharts and D3 together | Three charting systems mean three visual styles. Plotly alone is 1.41 MB compressed; full ECharts is 0.30 MB | ECharts only, with custom series for violin and density plots |
| 5 | Check assumptions, then pick the test | Choosing a test from a normality pre-test distorts error rates, and with large samples normality is nearly always rejected | Robust defaults: Welch rather than Student, with rank-based alternatives offered. Diagnostics are shown but do not silently switch the test |
| 6 | One Data Quality Score | A single number hides its weighting and invites overtrust | Separate completeness, uniqueness, validity and consistency scores with visible formulas. The overall figure is secondary and expands to its parts |
| 7 | SHAP | `shap` is not in the Pyodide distribution | Permutation importance and partial dependence for every model; exact tree contributions through LightGBM, which is in the distribution |
| 8 | 14 navigation items for 18 labs | Exposes internal structure to beginners | Six stages: **Data, Clean, Explore, Investigate, Model, Report**. Projects, gallery and settings sit outside the stages |
| 9 | EDA Engine and Pattern Hunter as separate labs | Both run the same computations | One analysis engine. Explore shows everything; Discoveries shows the ranked subset |
| 10 | Local language model for Ask Your Data | Large download, and small models misread questions unpredictably | A deterministic parser that maps questions to permitted operations and always shows its interpretation. Language models only if this proves insufficient |
| 11 | Community and sharing lab | Needs moderation and hosting to be useful | Exportable project files that omit raw data by default. Public examples live in the repository |
| 12 | PDF export library | Generated PDFs tend to have poor text and pagination | Self-contained HTML report with a print stylesheet; the browser saves it as PDF |

## 2. Product requirements

**Problem.** The first hours with an unfamiliar dataset are repetitive, easy to get wrong, and rarely documented.

**Promise.** Open a file and get an explained, reproducible investigation of it, without the data leaving the browser.

**Primary user for the first release:** a data science student with a CSV or Excel file who needs to know what is in it, what is wrong with it, and what to look at next. Analysts and researchers come next, through reproducibility and Advanced Mode.

### Requirements

| ID | Requirement | Acceptance check |
|---|---|---|
| R1 | Free, with no account, key or paid service | Full workflow completes with no sign-in |
| R2 | Data stays local | Content Security Policy blocks connections to other origins; an automated test asserts no outside requests during a full session |
| R3 | Nothing changes silently | Every operation has a preview, affected-row count, undo and a history entry |
| R4 | Every result is explained | A result cannot be displayed without its method, assumptions, limitations and next step |
| R5 | Sampling is disclosed | Every result carries "all N rows" or "sample of n from N" |
| R6 | Results are reproducible | Reopening a project and replaying it gives identical output |
| R7 | Interface stays responsive | Long work runs in workers and can be cancelled |
| R8 | Malformed input is reported | Bad records are counted, listed and never silently dropped |
| R9 | Accessible | Keyboard operation, WCAG AA contrast, table alternative for every chart |

**Guided and Advanced modes** share the same screens and results. Guided shows recommendations and explanations; Advanced opens the parameters. The mode never changes a computed number.

**Not goals:** real-time collaboration, database connections, deep learning, causal inference, and datasets larger than browser memory.

## 3. Feature dependency map

```mermaid
flowchart TD
  P[File parsing] --> S[Column store]
  S --> T[Type and role inference]
  T --> F[Profile]
  F --> Q[Quality checks]
  Q --> C[Cleaning operations]
  C -->|new version| S
  F --> E[Bivariate and multivariate analysis]
  ST[Statistics library] --> E
  E --> D[Ranked discoveries]
  D --> I[Investigate / Detective Mode]
  ST --> I
  F --> V[Chart builder]
  C --> M[Modelling pipeline]
  PY[Pyodide worker] --> M
  M --> X[Explainability]
  X --> W[What-if]
  PY --> TS[Forecasting]
  I --> R[Report]
  D --> R
  M --> R
  C --> R
  S --> PR[Project save and replay]
  C --> PR
```

The critical path is column store, statistics library, then findings. An error there reaches every other feature, so those are built and validated first.

### All 18 labs

| Lab | Stage | Delivered |
|---|---|---|
| 01 Dataset Explorer | Data | v0.1 |
| 02 Data Quality Inspector | Clean | v0.1 |
| 03 Cleaning Workshop | Clean | v0.1 core; feature creation v0.2 |
| 04 Automated EDA | Explore | v0.1 univariate and bivariate; PCA, VIF, clusters v0.2 |
| 05 Pattern Hunter | Explore | v0.1, merged with 04 |
| 06 Detective Mode | Investigate | v0.1 |
| 07 Visualization Studio | Explore | v0.1 eight chart types; remainder v0.2 onwards |
| 08 Statistical Laboratory | Investigate | v0.1 core tests; regression diagnostics v0.2 |
| 09 Feature Engineering | Model | v0.2, inside the pipeline |
| 10 Machine Learning Arena | Model | v0.2 |
| 11 Explainability | Model | v0.2 |
| 12 Time Machine | Explore / Model | v0.3 |
| 13 What-If Playground | Model | v0.3 |
| 14 Data Storyteller | Report | v0.1 HTML and print to PDF; model sections v0.2 |
| 15 Experiment Manager | Projects | v0.1 history and project files; model runs v0.2 |
| 16 Dataset Gallery | Gallery | v0.1 small set; grows as licences are checked |
| 17 Challenge Arena | Gallery | v0.4 |
| 18 Community and Sharing | Report | v0.1 export; public examples v0.4 |
| Ask Your Data | Global | v0.3 |

## 4. Technical architecture

```mermaid
flowchart LR
  subgraph Main thread
    UI[React interface] --> ST[Project state]
  end
  ST <-->|typed requests, progress, cancel| DW
  ST <-->|on demand| PW
  subgraph DW[Data worker]
    PA[Parsers] --> CS[Column store]
    CS --> EN[Analysis engine]
    EN --> SL[Statistics]
  end
  subgraph PW[Python worker]
    SK[scikit-learn / statsmodels]
  end
  CS <--> DB[(IndexedDB / OPFS)]
```

### Data versions

- The original file is stored unchanged. It is never edited.
- Cleaning is an ordered list of operations. The cleaned dataset is the original with that list replayed.
- Undo and redo move a pointer along the list, so there is no separate undo state to drift out of step.
- A dataset version is identified by the original's hash plus the hash of its operations. Cached results use this as their key, so stale results cannot appear after a change.
- The model-ready matrix is not a stored dataset. It is a pipeline fitted inside each training fold.

### Column store

| Type | Storage |
|---|---|
| Number | `Float64Array` |
| Date | `Float64Array` of epoch milliseconds |
| Category, text | Dictionary plus `Int32Array` codes |
| Boolean | `Uint8Array` |
| All | A separate validity mask, so missing is never confused with zero, empty text or NaN |

Values that fail type conversion are kept and listed rather than becoming missing.

### Core contracts

```ts
type ClaimKind =
  | 'measurement'      // computed directly from the data
  | 'inference'        // statistical, carries uncertainty
  | 'heuristic'        // rule of thumb, may be wrong
  | 'recommendation'
  | 'hypothesis';      // needs investigation

interface Finding {
  id: string;
  kind: ClaimKind;
  type: string;
  title: string;
  variables: string[];
  method: { id: string; version: string; parameters: Record<string, unknown> };
  evidence: Evidence[];
  effect?: { name: string; value: number; interval?: [number, number] };
  test?: { statistic: number; df?: number[]; p: number; pAdjusted?: number; family?: string };
  scope: { rowsUsed: number; rowsTotal: number; excludedMissing: number; sampledWithSeed?: number };
  importance: number;
  assumptions: AssumptionCheck[];
  limitations: string[];
  nextActions: Action[];
  datasetVersion: string;
}

interface Operation<P> {
  id: string;
  parameters: P;
  // 'rowwise': each row depends only on itself (trim, parse, rename)
  // 'fitted': learns from the column (mean imputation, scaling, capping)
  // 'rowset': adds or removes rows (filter, de-duplicate)
  dependence: 'rowwise' | 'fitted' | 'rowset';
  preview(data: Dataset): OperationPreview;
  apply(data: Dataset): Dataset;
}
```

`dependence` is what makes leakage prevention enforceable. A mean imputed during cleaning has already seen the test rows. When modelling starts, `fitted` operations are lifted out of the cleaning history and refitted within each training fold; `rowset` operations that used the target raise a warning.

### Intelligence engine

`inspect → plan → run → collect → rank → suggest`. Each analysis registers what inputs it accepts, its cost, and how it produces findings. The planner chooses analyses from the profile, so a new method appears in Explore, Investigate and Report without changes to those screens.

Ranking uses effect size, interval width, data quality of the variables, and redundancy. Statistical significance is a filter, not the ranking.

### Security

- Content Security Policy limits all connections to the app's own origin. Pyodide and its packages are therefore self-hosted, not loaded from a CDN.
- Imported project files are validated against a schema. They contain operation names and parameters, never code.
- Dataset text is always rendered as text, never as HTML.
- CSV exports offer escaping for cells that spreadsheets would treat as formulas.
- No analytics.

## 5. Repository structure

One package. A monorepo adds overhead without benefit until something is published separately.

```text
datadetective/
├── docs/                   plan, methods reference, decision records
├── public/
│   ├── datasets/           gallery files, each with source and licence
│   └── pyodide/            self-hosted at build time, not committed
├── src/
│   ├── app/                routes, shell, providers
│   ├── core/               shared types and schemas; imports nothing else
│   ├── data/               parsers, column store, type inference
│   ├── stats/              pure statistical functions
│   ├── engine/             analysis registry, planner, ranking
│   ├── operations/         cleaning and transformation operations
│   ├── workers/            data worker, Python worker, request protocol
│   ├── python/             reviewed Python modules for modelling
│   ├── storage/            projects, import, export
│   ├── charts/             chart specifications, theme, export
│   ├── ui/                 design system
│   └── features/           data, clean, explore, investigate, model, report
├── tests/
│   ├── fixtures/           test datasets
│   ├── reference/          SciPy values and the script that generates them
│   └── e2e/
└── .github/workflows/
```

Lint rules enforce the boundaries: `core`, `data`, `stats`, `engine` and `operations` may not import React, and features may not import each other.

## 6. Roadmap

Each phase ends with something usable. Sizes are relative to one another, not durations.

| Phase | Size | Contents | Finished when |
|---|---|---|---|
| 0 Foundation | S | Tooling, contracts, design system, worker protocol, CI, technical checks below | An empty app deploys and all checks pass |
| 1 Data | L | Parsing, column store, type inference, table, profile, project save | Every fixture file loads or fails with a clear message |
| 2 Statistics | M | Distributions, tests, effect sizes, intervals, multiple-testing correction | Results match SciPy within stated tolerances |
| 3 Clean | L | Quality checks, operations, preview, history | Any history replays to an identical dataset |
| 4 Explore | L | Analysis engine, EDA, discoveries, chart builder | Planted patterns are found; pure noise yields few discoveries |
| 5 Investigate and Report | L | Detective Mode, HTML report, sample gallery | **v0.1 public release** |
| 6 Model | L | Python worker, pipelines, comparison, explainability | **v0.2**; leakage tests pass |
| 7 Time and scenarios | M | Time series, what-if, Ask Your Data | **v0.3** |
| 8 Learning and sharing | M | Challenges, public examples | **v0.4** |

**Technical checks in Phase 0**, each able to change the plan:

1. scikit-learn runs in a self-hosted Pyodide worker under the strict security policy.
2. `read-excel-file` handles dates, multiple sheets and large files correctly.
3. TypeScript 7 works with the chosen lint tooling; otherwise pin an earlier version.
4. Column store memory and speed at one million rows.

### Phase 0 results

Measured on 2026-12-25 on one Windows 11 development machine. All browser tests pass in Chromium, Firefox and WebKit, with similar timings in each.

| Check | Result | Consequence |
|---|---|---|
| scikit-learn under the strict policy | Works: scikit-learn 1.8.0 on Python 3.14.2, with no outside requests | Modelling design confirmed |
| First start of Python | 13 to 30 s across runs, much of it importing scikit-learn; the test models then train in under 0.3 s | Start loading when the user enters Model, not when they press Train, and show progress |
| Excel reader | Dates, leading zeros, accents and multiple sheets are correct. 100,000 rows × 10 columns took 4.8 s in Node | Adopted. Pass `trim: false`, since the default silently removes spaces. Report formulas that have no stored result |
| TypeScript 7 | Lint tooling supports versions below 6.1 | Pinned to 6.0 |
| 1 million rows × 20 columns | 164 MB; summary of 16 columns 0.15 to 0.3 s, filter under 0.05 s, sort 0.1 to 0.25 s; longest page pause about 50 ms | Targets met on this machine; slower devices still to be measured |
| First-screen JavaScript | 98 KB compressed | Within the 250 KB budget |

### Phase 1 to 4 results

Finished on 2026-12-25. On the same development machine, all 69 browser tests pass (23 in each of Chromium, Firefox and WebKit). For a CSV file of 100,000 rows × 20 columns (14 MB), measured in Node: import 1.2 s, profile 0.4 s, quality checks 2.7 s, automatic comparisons 3.5 s, charts and previews under 0.5 s. That file held only random values: 524 tests gave no discovery. The first screen is now 131 KB compressed.

| Phase | Finished when | Evidence |
|---|---|---|
| 1 Data | Every fixture loads or fails clearly | `tests/unit/import.test.ts`, `tests/e2e/data.spec.ts` |
| 2 Statistics | Results match SciPy 1.18 | `tests/unit/statistics.test.ts`: relative tolerance 1e-9, or 1e-5 for values near one billion with a spread of 1, where stored numbers themselves run out of digits |
| 3 Clean | Any history replays to an identical dataset | `tests/unit/cleaning.test.ts` replays random histories and checks that inputs are never modified |
| 4 Explore | Planted patterns are found; noise yields few discoveries | `tests/unit/explore.test.ts`: 60 noise datasets, and planted linear, curved, group, association and missing-value patterns |

Changes from the plan:

- **Own distribution functions** in `src/stats/special.ts` instead of the `@stdlib` packages, checked against SciPy and exact formulas.
- **Pages of 100 rows** instead of a virtual grid. This works with keyboards and screen readers and needs no extra library.
- **Four separate quality scores**, each with its formula, and no overall score: an average would hide which problem matters.
- **Rank-based tests for automatic discoveries**, so that extreme values do not create or hide findings.
- **Relationships with dates are described, not tested**, because rows close in time are rarely independent.
- **zod runs without generated code** (`src/core/zod.ts`), because the security policy forbids `eval`.

Known limits: automatic comparisons cover the first 30 usable columns, categories of up to 20 labels, and a random sample of 20,000 rows. The interface states each limit when it applies. The assumptions listed with a finding are not checked automatically.

### Phase 5 to 8 results

Finished on 2026-12-25. All 123 browser tests pass (41 in each of Chromium, Firefox and WebKit), with 310 unit tests and both Python suites. The first screen is 138 KB compressed.

| Phase | Evidence |
|---|---|
| 5 Investigate and Report | `tests/unit/investigate.test.ts`, `report.test.ts`: text from a file can never become markup, and results from an earlier version of the data are marked |
| 6 Model | `tests/python/test_model.py`: changing test rows does not change what was learned. `tests/unit/modelling.test.ts` and `additions.test.ts`: cleaning steps, and columns calculated from them, cannot carry test rows into training |
| 7 Time, What-if, Ask | `tests/python/test_series.py`: no future values are used, the known change in the Nile series is found, and curved series give no false change. `tests/unit/ask.test.ts` |
| 8 Learning and sharing | `tests/unit/challenges.test.ts`: every challenge starts unsolved and can be solved, and each written claim in the worked examples is compared with the calculation |

Changes from the plan:

- **Eight stages** instead of six. Ask and Time became stages of their own, because each has its own questions and settings.
- **Shapley contributions by sampling** for every model instead of exact ones for trees only, so that models can be compared in the same terms.
- **All 15 chart types** of the specification that suit a dataset are included. Map points have no background map, because loading one would contact a server.
- **Groups and odd combinations** are looked for during exploration, without starting Python.
- **Sharing** is done with files: with the data, without it, or as a starting point that holds questions and steps but no results.
- **UMAP and a local language model** are left out, for the reasons given in [METHODS.md](METHODS.md).

### Addition: images, signals, texts and a new interface

Requested after version 1.0.0 was finished, for checking deep learning data.

- **One table underneath.** Each item becomes a row of measurements (`src/media/measure.ts`), so no other stage had to change. Previews are stored apart from the table (`src/media/pack.ts`).
- **Formats without new libraries.** Zip, NumPy and WAV files are read by small parsers in `src/media`, tested against files made by NumPy and Pillow.
- **Originals are never changed.** Corrected labels and left-out items are decisions stored in the project, and only affect the exported list and numbers.
- **Interface.** Graphite surfaces, with colour kept for data and warnings. Section 12 describes the earlier design. Stages moved to the side, pages change with view transitions, and Ctrl+K reaches everything. People who ask their system for less movement get none.

### Version 2: from opening a file to handing in the work

The first version was treated as a draft and checked against what a student does from receiving data to submitting a thesis. Added: the overview as the landing page, pasted tables, combining tables, summary tables, a Python notebook, APA sentences with a data dictionary, slides, and the Learn page with study planning. No new dependency was needed.

Page fades are off in WebKit (`src/ui/motion.ts`): its test engine crashed the tab when a page grew during a view transition. Switch them back on when "with motion on" passes there without that exception.

## 7. Dependencies and licences

| Package | Version | Licence | Use | Loaded |
|---|---|---|---|---|
| react | 19.3.1 | MIT | Interface | Start |
| vite / typescript | 8.4.6 / 6.0.3 | MIT / Apache-2.0 | Build | Dev |
| tailwindcss | 4.3.5 | MIT | Styling | Build |
| @tanstack/react-router | 1.172.1 | MIT | Routing | Start |
| zustand | 5.1.1 | MIT | State | Start |
| zod | 4.6.7 | MIT | Validating imported files | Start |
| idb | 8.0.4 | ISC | Storage | Start |
| papaparse | 5.7.2 | MIT | CSV | On import |
| chardet | 2.2.2 | MIT | Encoding detection | On import |
| read-excel-file | 9.3.32 | MIT | Excel | On import |
| hyparquet, hyparquet-compressors | 1.35.3, 1.1.5 | MIT | Parquet | On import |
| @fontsource/ibm-plex-sans, ibm-plex-mono, @fontsource-variable/bricolage-grotesque | 5.3.1, 5.3.2, see `package.json` | OFL-1.1 | Self-hosted fonts | Start |
| echarts | 6.1.0 | Apache-2.0 | Charts, 0.30 MB compressed | First chart |
| pyodide | 314.0.8 (Python 3.14.2) | MPL-2.0 | Modelling runtime | Model |
| scikit-learn, scipy, numpy, lightgbm | 1.8.0, 1.18.0, 2.4.6, 4.6.0 | BSD-3-Clause (numpy also 0BSD, MIT, Zlib and CC0 parts), LightGBM MIT | Modelling | Model |
| statsmodels, with pandas and patsy | 0.14.6, 3.0.2, 1.0.2 | BSD-3-Clause, BSD-3-Clause, BSD-2-Clause | Decomposition, smoothing, ARIMA | Time |
| joblib, threadpoolctl, packaging, python-dateutil, pytz, six | as pinned by Pyodide 314.0.8 | BSD-3-Clause, BSD-3-Clause, Apache-2.0 or BSD-2-Clause, Apache-2.0 or BSD-3-Clause, MIT, MIT | Needed by the packages above | Model, Time |
| vitest, @playwright/test, fast-check | 5.1.2, 1.66.1, 5.0.1 | MIT / Apache-2.0 / MIT | Testing | Dev |

**Rejected:** `radix-ui` (native elements proved sufficient), `xlsx` from npm (vulnerable), `exceljs` (last release 2023), the ml.js algorithm packages (age), `jstat` (last release 2022), Plotly (size), TensorFlow.js and ONNX Runtime (no feature needs them), `jspdf` (print stylesheet instead), `comlink` (it has no cancellation; a small typed protocol in `src/workers/protocol.ts` replaces it), TypeScript 7 (the lint tooling supports versions below 6.1).

**Project licence:** Apache-2.0 is recommended for its explicit patent grant. Pyodide's MPL-2.0 covers its own files and does not restrict the project's licence. CI will fail on licences outside an approved list.

## 8. Browser compatibility and performance

Supported: the current and previous major versions of Chrome, Edge, Firefox and Safari. Automated tests run on Chromium, Firefox and WebKit. Phones can read reports and profiles; cleaning and modelling are designed for larger screens.

| Constraint | Effect | Response |
|---|---|---|
| WebAssembly memory is capped at 4 GB and browsers may allow less | Large models can fail | Estimate memory first; warn, then sample only with the user's agreement |
| Shared memory needs special headers that GitHub Pages cannot set | No threads or soft interrupts there | Neither is required. The data worker stops at checkpoints and keeps its data; the Python worker is terminated and restarted |
| Browsers can evict local storage | Projects can be lost | Request persistent storage, show its status, prompt for export |
| Private browsing limits storage | Saving may fail | Detect it and offer file export |
| Python download of about 27 MB | Slow first use of Modelling | Load on demand, show size and progress, cache for offline use |

**Hosting:** Cloudflare Pages is recommended because it supports the security headers. The 25 MiB file limit is met: the largest file, SciPy, is 13.9 MB. GitHub Pages also works, with a weaker policy set in the page itself, a 1 GB site limit and a soft limit of 100 GB of traffic a month.

| Measure | Target |
|---|---|
| Initial JavaScript, compressed | under 250 KB (target) |
| Profile of 100,000 rows × 20 columns | under 3 s (target) |
| Filter or sort of 1 million rows | under 1 s (target) |
| Main-thread blocking | no task over 100 ms (target) |
| Import size | warning above 100 MB, limit set from Phase 0 measurements |

## 9. Scientific correctness risks

Ordered by how likely they are to mislead a user.

| Risk | Control |
|---|---|
| **Exploring and confirming on the same data.** A pattern found by searching will look significant when tested on the same rows | Detective Mode can reserve a random holdout before exploration. Without it, results are labelled exploratory and cannot be marked "supported" |
| **Leakage through cleaning** | The `dependence` field above, with tests that fail if test rows influence a fitted value |
| **Many tests** | Benjamini-Hochberg correction across every test run, including those not displayed, with the count shown |
| **Large samples make trivial effects significant** | Rank by effect size with intervals; p-values never appear alone |
| **Dependent rows**, such as repeated measures or time series | Detect likely identifiers and time columns, warn that independence is doubtful, avoid ordinary tests on trending series |
| **Wrong type inference**, such as postcodes or codes read as numbers | Show the inferred type, confidence and reason; keep leading zeros; one-click override |
| **Ambiguous dates**, such as 03/04/2025 | Never guess silently; ask when the column does not settle it |
| **Missingness mechanism** | State that it cannot be proven from the data; show how imputation changes spread and relationships |
| **Clusters found in noise** | Compare with a no-structure reference; allow the answer "no clear clusters" |
| **Choosing a model on the test set** | Compare on shared cross-validation folds, use the test set once, always include a simple baseline |
| **Accuracy on imbalanced classes** | Lead with balanced metrics and PR-AUC |
| **Causal language** | Report wording comes from reviewed templates by claim type; "causes" is not available |
| **Numerical instability** | Stable variance algorithms, log-scale tails, tests with extreme values |

A hypothesis can be *open*, *supported by this data*, *not supported*, or *inconclusive*. There is no "confirmed" state.

## 10. First public release (v0.1)

**A student can open a file, see what is wrong with it, fix it with a full history, find its main patterns, investigate one question properly, and export a report.**

Included:

- CSV, XLSX, JSON and Parquet import, with adjustable parsing and malformed-row reporting
- Profile, table with search, sort and filter, and type overrides
- Quality checks with severity, examples and recommended actions
- About a dozen cleaning operations with preview, undo and history
- Automatic univariate and bivariate analysis, and ranked discoveries
- Eight chart types: bar, line, scatter, histogram, density, box, violin, heatmap
- Core tests: Welch t, paired t, Mann-Whitney, Wilcoxon, ANOVA, Kruskal-Wallis, chi-square, proportions, and three correlations
- Detective Mode with questions, hypotheses, evidence and timeline
- HTML report, project files, and four to six licence-checked sample datasets

Excluded: machine learning, forecasting, what-if, challenges and Ask Your Data. Unfinished areas will not appear in the interface.

Machine learning waits because its reliability depends on the data, cleaning and leakage work beneath it, and because v0.1 is already useful without it.

**Release gates:** reference tests pass; no outside network requests; three browsers pass; accessibility checks pass; at least five people outside the project complete the workflow on their own data.

## 11. Testing strategy

| Layer | Approach |
|---|---|
| Statistics | Compare with stored SciPy values and published examples across normal, tied, tiny, skewed and extreme inputs. Default relative tolerance 1e-9, looser only with a written reason |
| Properties | Generated inputs check invariants: order does not change a mean, correlation is symmetric, undo after apply restores the data |
| Discovery engine | Pure-noise datasets check the false-discovery rate; planted-signal datasets check detection |
| Leakage | Alter only test rows and assert that fitted parameters do not change |
| Parsing | Encodings, delimiters, quotes, ragged rows, empty files, duplicate headers, and generated random input |
| Reproducibility | Save, reopen and replay gives an identical hash |
| Interface | Real-browser tests for each state: loading, empty, error, invalid, unsupported, cancelled, resource limit |
| End to end | Full workflow in Chromium, Firefox and WebKit, asserting no outside requests |
| Performance | Tracked benchmarks at 10,000, 100,000 and 1 million rows |

Fixtures cover every category in the specification: numerical, categorical, mixed, missing, duplicate, extreme outliers, imbalanced, regression, clustering, time series, high-cardinality, constant, tiny, large and malformed. Large files are generated by a seeded script rather than committed.

A feature is complete when its calculations are validated, its error states work, it runs on a realistic dataset, and its method is documented.

## 12. Design direction

- Charcoal and deep navy surfaces, violet for actions, electric blue for data. A light theme is included because reports are printed and shared.
- The workspace has three areas: stages on the left, work in the centre, and an evidence panel on the right that collects findings and explains the current one.
- Each claim type has its own label and icon, so a heuristic never looks like a measurement.
- Chart colours are checked for colour-vision deficiency and contrast in both themes.
- First visit: one drop area, one line on privacy, and sample datasets that open a real investigation.

## Sources

- [DuckDB-WASM limits](https://duckdb.org/docs/current/clients/wasm/known_issues)
- [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/)
- [GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)
- [GitHub Pages header support discussion](https://github.com/orgs/community/discussions/13309)
- [SheetJS CVE-2023-30533](https://cdn.sheetjs.com/advisories/CVE-2023-30533.html) and [CVE-2024-22363](https://cdn.sheetjs.com/advisories/CVE-2024-22363.html)
- [Pyodide interrupts](https://pyodide.org/en/stable/usage/keyboard-interrupts.html)
