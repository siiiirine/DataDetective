# Contributing

The most useful contribution is telling us where you got stuck. [Open an issue](https://github.com/siiiirine/DataDetective/issues/new/choose) and describe what you wanted to find out, what you did and what happened. **Never attach private data.** A few invented rows that show the same problem are better.

## Changing the code

You need Node 22.12 or later.

```sh
npm install
npm run setup:python
npm run dev
```

Before opening a pull request, run:

```sh
npm run typecheck
npm run lint
npm test
```

For changes to screens, also run `npx playwright install` once, then `npm run build` and `npm run test:e2e`.

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains where things are and how to add a test method.

## What a change needs

- **Correct numbers.** New calculations are tested against SciPy, statsmodels, R or a published example.
- **Honest wording.** Say how many rows were used, show the effect size beside a p-value, and never present an association as a cause.
- **No outside requests.** The browser tests fail if one is made.
- **Everyone can use it.** Screens work with a keyboard, in both themes and at 360 pixels wide.

By contributing, you agree that your work is published under the [Apache-2.0 licence](LICENSE).
