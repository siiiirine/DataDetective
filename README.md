<div align="center">

# DataDetective

**Investigate. Discover. Understand your data.**

A free tool that helps students and researchers analyse data in the browser.<br>
No account, no installation, and your data never leaves your device.

### [Open DataDetective](https://datadetective.siri-builds.workers.dev)

[![Checks](https://github.com/siiiirine/DataDetective/actions/workflows/ci.yml/badge.svg)](https://github.com/siiiirine/DataDetective/actions/workflows/ci.yml)
[![Licence: Apache 2.0](https://img.shields.io/badge/licence-Apache_2.0-blue.svg)](LICENSE)

[Features](#what-you-can-do) · [Can I trust the results?](#can-i-trust-the-results) · [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md) · [Contributing](CONTRIBUTING.md)

</div>

![Demo: tutored students seem to score lower, until their prior level is taken into account](docs/images/demo.gif)

*Do tutored students score higher? At first they seem to score lower. DataDetective checks what else could explain it, and finds that the direction reverses once prior level is held constant.*

## Why it exists

Many people have a survey, an experiment or a spreadsheet to analyse, but no statistics licence and nobody to ask which test to use. DataDetective opens the file, shows what needs fixing, suggests a method that fits, and explains the result and its limits in plain words.

**Try it in two minutes:** open [the sample datasets](https://datadetective.siri-builds.workers.dev/datasets), choose *Does tutoring work?* and follow the suggested questions.

## What you can do

| | |
|---|---|
| ![A cleaning step previewed before it is applied](docs/images/clean.png) | ![A possible explanation is checked](docs/images/investigate.png) |
| **Clean without fear.** Every fix shows its effect first and can be undone. The original file is never changed. | **Test an idea.** 26 methods, from t-tests to mixed ANOVA, logistic regression and Cronbach's alpha, with other explanations checked. |
| ![Five models compared with a baseline](docs/images/model.png) | ![A forecast with its uncertainty](docs/images/forecast.png) |
| **Compare models.** Real scikit-learn and LightGBM in the browser, always against a baseline, with explanations. | **Look ahead.** Trends, seasons, lasting changes and forecasts judged on past data. |
| ![The overview of a dataset](docs/images/overview.png) | ![The chart builder in the dark theme](docs/images/explore-dark.png) |
| **Get your bearings.** What the file holds, what to check first and what stands out. | **Explore.** Ranked discoveries, 15 types of chart and summary tables, in a light or dark theme. |

**Opens** CSV, Excel, JSON, Parquet and SPSS files, zipped Google Forms downloads and pasted cells, as well as folders of images, signals and texts.

**Made for questionnaires.** Puts answers in order, splits multiple-choice answers and builds scores with reversed questions.

**Ready to hand in.** Save a report or slides, copy results in APA style, or continue in a Python notebook that repeats the work.

**Helps you learn.** Plan how many people a study needs, find the test that fits, and look up 42 terms with their common mistakes. There are 16 sample datasets, 3 worked examples and 7 challenges.

## Can I trust the results?

- **Checked against established software.** Statistics are tested against SciPy, statsmodels and published values. The exported notebook runs in real Python during testing and must give the same p-value for each of the 25 methods that have one.
- **Careful by design.** Results come with effect sizes, the number of rows used and what the method assumes. Automatic discoveries are corrected for the number of tests. An association is never presented as a cause.
- **Private by design.** The site's security policy blocks connections to other servers, and browser tests fail if the app attempts one.
- **Open about limits.** [METHODS.md](docs/METHODS.md) explains how each result is calculated and where it can mislead.

It helps you think, but it does not replace a statistician for decisions about health, safety or money.

## How it works

The whole app is a static site. Your file is read by a worker in your browser, cleaning is a list of steps that can be replayed, and Python runs through [Pyodide](https://pyodide.org) when a model or forecast needs it.

```mermaid
flowchart LR
  F[Your file] --> D[Read and check] --> C[Clean] --> E[Explore and test] --> R[Report, slides, notebook]
  C --> M[Models and forecasts in Python] --> R
  subgraph Browser[Everything stays in your browser]
    D
    C
    E
    M
    R
  end
```

Built with React, TypeScript, ECharts and Pyodide. More in [ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Run it yourself

You need Node 22.12 or later.

```sh
git clone https://github.com/siiiirine/DataDetective.git
cd DataDetective
npm install
npm run setup:python
npm run dev
```

`setup:python` downloads the Python runtime once and verifies each package, so the app itself never contacts another server.

<details>
<summary><b>Put it online</b></summary>

`npm run build` downloads the Python runtime if it is missing and creates a static site in `dist/`. On Cloudflare, connect the repository and use `npm run build` as the build command; `wrangler.jsonc` holds the rest.

Any other static host works if it sends the headers in `public/_headers` and answers unknown addresses with `index.html`. GitHub Pages cannot send custom headers, so the security policy would be missing there.

To test a published site, set the environment variable `SITE_URL` to its address and run `npm run test:e2e`.

</details>

<details>
<summary><b>Commands for checking</b></summary>

| Command | What it checks |
|---|---|
| `npm run typecheck` | Types |
| `npm run lint` | Code rules and module boundaries |
| `npm test` | Calculations and contracts |
| `npm run test:python` | Models and forecasts, with the packages the app ships |
| `npm run test:e2e` | The built app in Chromium, Firefox and WebKit (run `npm run build` first) |
| `npm run reference` | Regenerates the SciPy values that the statistics are tested against |
| `npm run check:licences` | Dependency licences |
| `npm run check:bundle` | First-screen download size |

Browser tests need `npx playwright install` once. `node scripts/screenshots.mjs` renews the pictures on this page.

</details>

<details>
<summary><b>Images, signals and texts: supported files</b></summary>

Choose files, a folder or a zip archive. Each item is measured and becomes one row of a table, so every other stage works on it too.

| Kind | Read from |
|---|---|
| Images | PNG, JPEG, GIF, WebP, BMP, AVIF; `.npy` or `.npz` arrays of shape (N, H, W), (N, H, W, C) or (N, C, H, W) |
| Signals | Uncompressed WAV; `.npy` or `.npz` arrays of shape (N, T), (N, T, C) or (N, C, T); one CSV, text or `.npy` file per signal; rows of an open table |
| Texts | One text file each, or a column of an open table |

Labels come from folder names, a CSV file beside the items, a label array such as `y_train`, or names such as `cat.12.jpg`. Folders and arrays named train, validation or test become splits. PyTorch, TFRecord, HDF5 and MATLAB files are not read: save the arrays with `np.savez("data.npz", x_train=..., y_train=...)`.

This part checks data before training. It does not train neural networks.

</details>

<details>
<summary><b>Limits</b></summary>

- A dataset has to fit in the browser's memory. One million rows and 20 columns is tested; much larger files may fail.
- Models use at most 50,000 rows, and automatic comparisons 20,000 rows and 30 columns unless you change this in Settings. Results say when they come from a sample.
- At most 50,000 images, signals or texts are measured; from larger sets a random sample is taken. Comparisons for doubtful labels use up to 4,000 items.
- Images need a browser with OffscreenCanvas: Chrome, Edge, Firefox 105 or Safari 16.4 and later. The test engine for Safari on Windows lacks it, so image tests are skipped there.
- Only small previews of images are saved. The original files are not copied.
- The first model or forecast downloads 35 to 45 MB of Python tools, which the browser then keeps. After that, starting Python takes a few seconds on each visit.
- Questions under Ask are matched by rules, not by a language model, so unusual wording may not be understood.
- The notebook repeats reading, cleaning, tests and simple charts. Models, forecasts and discoveries are not in it.
- Combined tables have at most 2 million rows, and summary tables 500 rows and 40 columns.
- Title rows above a table and total rows below it are recognised by rules. Check what was left out: the Overview shows it.
- SPSS value labels, question texts and missing codes are read. Stata and SAS files are not: save them as CSV.
- The interface and the questions under Ask are in English only. Data can be in any language.
- Maps show points without a background, because loading one would reveal your data's location to a server.

</details>

## Roadmap

Next comes watching real people use it, a way to give feedback inside the app and an easier start. French, Arabic and Word export are planned after that. See [ROADMAP.md](docs/ROADMAP.md).

## Get involved

Got stuck, found a mistake or miss something? [Tell us here](https://github.com/siiiirine/DataDetective/issues/new/choose). Please never attach private data. To change the code, read [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[Apache-2.0](LICENSE). The licences of bundled packages are in `licences.txt` in the built site, and those of the Python packages inside each package file.
