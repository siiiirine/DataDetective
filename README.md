# DataDetective

**Investigate. Discover. Understand your data.**

A free, open-source tool for investigating datasets entirely in your browser. No account, no uploads, no paid services. Statistics, machine learning and forecasting all run on your own device.

## What it does

| Stage | You can |
|---|---|
| **Overview** | See what the data holds, what to check first, what stands out and what to ask next |
| **Images, Signals, Texts** | Look at the items of a deep learning dataset, find copies across splits, doubtful labels and damaged files, and prepare splits and normalisation |
| **Data** | Open CSV, Excel, JSON, Parquet and SPSS (.sav, .zsav) files, or paste cells from a spreadsheet; see how they were read, correct column types, search and filter, and combine two tables |
| **Ask** | Type a question in English and see how it was understood, or choose the calculation yourself |
| **Clean** | Find faults, preview every fix, undo any step, remove total rows, put survey answers in order, split multiple-choice answers, add questions into a score, create columns, compare the result with the original |
| **Explore** | Read ranked discoveries corrected for the number of tests, and build 15 types of chart and summary tables (pivot tables) |
| **Investigate** | State a hypothesis, test it with one of 26 methods (from t-tests to repeated-measures and mixed ANOVA, logistic regression and Cronbach's alpha), see which groups differ, look for other explanations, and check it on rows held back |
| **Model** | Compare models with a baseline, explain them, try "what if", find groups and odd rows |
| **Time** | See trend and seasons, find lasting changes and faults, and compare forecasting methods |
| **Report** | Save an HTML report or PDF that contains only what was really calculated, present it as slides, copy results in APA style, describe every column, and continue in a Python notebook |
| **Learn** | Work out how many people a study needs, find the test that fits, and look up 42 terms with their common mistakes |

There are also 16 sample datasets, 3 worked examples and 7 challenges with answers that are checked against real results.

**Your data stays with you.** The security policy blocks connections to other servers, and automated tests fail if the app attempts one. Projects are stored in your browser. Export the ones you want to keep, because clearing the site data deletes them.

## Images, signals and texts

Choose files, a folder or a zip archive. Each item is measured and becomes one row of a table, so every other stage works on it too.

| Kind | Read from |
|---|---|
| Images | PNG, JPEG, GIF, WebP, BMP, AVIF; `.npy` or `.npz` arrays of shape (N, H, W), (N, H, W, C) or (N, C, H, W) |
| Signals | Uncompressed WAV; `.npy` or `.npz` arrays of shape (N, T), (N, T, C) or (N, C, T); one CSV, text or `.npy` file per signal; rows of an open table |
| Texts | One text file each, or a column of an open table |

Labels come from folder names, a CSV file beside the items, a label array such as `y_train`, or names such as `cat.12.jpg`. Folders and arrays named train, validation or test become splits. PyTorch, TFRecord, HDF5 and MATLAB files are not read: save the arrays with `np.savez("data.npz", x_train=..., y_train=...)`.

This part checks data before training. It does not train neural networks.

How each result is calculated, and where it can mislead, is described in [docs/METHODS.md](docs/METHODS.md). Decisions and measurements are in [docs/PLAN.md](docs/PLAN.md).

## Run it

Requires Node 22.12 or later.

```sh
npm install
npm run setup:python
npm run dev
```

`setup:python` downloads the Python runtime once and verifies each package, so the app itself never contacts another server.

## Put it online

`npm run build` downloads the Python runtime if it is missing and creates a static site in `dist/`. On Cloudflare, connect the repository and use `npm run build` as the build command; `wrangler.jsonc` holds the rest.

Any other static host works if it sends the headers in `public/_headers` and answers unknown addresses with `index.html`. To test a published site, run `SITE_URL=https://your-address npm run test:e2e`. GitHub Pages cannot send custom headers, so the security policy would be missing there.

## Checks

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

Browser tests need `npx playwright install` once.

## Limits

- A dataset has to fit in the browser's memory. One million rows and 20 columns is tested; much larger files may fail.
- Models use at most 50,000 rows, and automatic comparisons 20,000 rows and 30 columns unless you change this in Settings. Results say when they come from a sample.
- At most 50,000 images, signals or texts are measured; from larger sets a random sample is taken. Comparisons for doubtful labels use up to 4,000 items.
- Images need a browser with OffscreenCanvas: Chrome, Edge, Firefox 105 or Safari 16.4 and later. The test engine for Safari on Windows lacks it, so image tests are skipped there.
- Only small previews of images are saved. The original files are not copied.
- The first model or forecast of a visit takes 15 to 40 seconds, while Python starts.
- Questions under Ask are matched by rules, not by a language model, so unusual wording may not be understood.
- The notebook repeats reading, cleaning, tests and simple charts. Models, forecasts and discoveries are not in it.
- Combined tables have at most 2 million rows, and summary tables 500 rows and 40 columns.
- Title rows above a table and total rows below it are recognised by rules. Check what was left out: the Overview shows it.
- SPSS value labels, question texts and missing codes are read. Stata and SAS files are not: save them as CSV.
- The interface and the questions under Ask are in English only. Data can be in any language.
- Maps show points without a background, because loading one would reveal your data's location to a server.

## Licence

[Apache-2.0](LICENSE). The licences of bundled packages are in `licences.txt` in the built site, and those of the Python packages inside each package file.
