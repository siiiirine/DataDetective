# Architecture

DataDetective is a static website. There is no server, no database and no account: everything below runs in the visitor's browser.

```mermaid
flowchart LR
  subgraph Page
    UI[React interface] <--> S[Session: the open project]
  end
  S <-->|typed requests, progress, cancel| DW
  S <-->|only for models and forecasts| PW
  S <-->|only for images, signals and texts| MW
  subgraph DW[Data worker]
    P[Parsers] --> C[Column store] --> E[Analysis engine] --> T[Statistics]
  end
  subgraph PW[Python worker]
    PY[scikit-learn, LightGBM, statsmodels]
  end
  subgraph MW[Media worker]
    ME[Measures each item]
  end
  S <--> DB[(IndexedDB: projects and original files)]
  PW <--> CA[(Cache storage: Python files)]
```

## The ideas that shape the code

**The original file is never changed.** Cleaning is a list of recorded steps, and the current data is the file with those steps replayed. Undo moves a pointer along the list. Project files hold steps and settings, never code.

**Calculations do not know about the interface.** Statistics are plain functions that can be tested without a browser. Lint rules enforce this, so a violation fails the build.

**Heavy work never blocks the page.** Three workers do it. Each request can report progress and be cancelled.

**Claims are labelled.** A finding records whether it was measured, inferred with uncertainty, or is a rule of thumb, together with the rows used, the test, the effect size and its limits. The report is written from these records only.

**Models cannot see the test rows.** Cleaning steps that learn from a whole column, such as filling with a mean, are undone before modelling and learned again inside each training part.

**Nothing leaves the device.** A Content Security Policy allows connections to the site itself only, so even a mistake in the code could not send data elsewhere. The Python runtime is hosted with the site for the same reason. Browser tests fail if any outside request is attempted.

## Where things are

| Folder | Holds | May not import |
|---|---|---|
| `src/core` | Shared types and schemas | Statistics, engine, workers, storage, interface |
| `src/data` | Parsers, column store, type recognition | Interface |
| `src/stats` | Statistical functions | Interface |
| `src/engine` | Profiles, quality checks, discoveries, charts, analyses, notebook, write-up | Interface |
| `src/operations` | Cleaning steps: schema, application, preview | Interface |
| `src/media` | Reading and measuring images, signals and texts | Interface |
| `src/storage` | Projects in IndexedDB, export and import | Interface |
| `src/python` | The Python code for models and series | |
| `src/workers` | The three workers and the request protocol | |
| `src/session` | The open project and its actions | |
| `src/content` | Sample datasets, glossary, challenges | |
| `src/ui` | Buttons, forms, tables, charts | Features |
| `src/features` | One folder for each screen | Other features |
| `src/app` | Addresses and page frame | |

## The column store

Columns are typed arrays: numbers and dates as `Float64Array`, labels as a dictionary with `Int32Array` codes, yes/no values as `Uint8Array`. A separate mask marks missing cells, so a missing value is never confused with zero or empty text. A test loads one million rows with 20 columns and checks that the page stays responsive.

## Python in the browser

Models and forecasts use the real scikit-learn, LightGBM and statsmodels through [Pyodide](https://pyodide.org). The files (35 to 45 MB) are downloaded when first needed, with visible progress. Broken or silent downloads are repeated, files that arrived are kept, and later visits read them from the browser's cache.

## How a new test method is added

1. Write the function in `src/stats`, with tests against SciPy, statsmodels or R.
2. Add its name to `src/core/investigation.ts`, and its question, assumptions and limits to `src/stats/methods.ts`.
3. State which columns it accepts and how to explain its result in `src/engine/analyse.ts` or `designs.ts`.
4. Add the Python version to `src/engine/notebook.ts`. The notebook tests check that both give the same p-value.

The form, the result page, the report and the write-up then offer it without further changes.

## Further reading

- [How results are calculated](METHODS.md)
- [Original plan and measurements](PLAN.md)
