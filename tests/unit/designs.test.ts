// Compares the statistics of designed studies and surveys with SciPy and statsmodels, run in real Python.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PyodideInterface } from 'pyodide';
import { beforeAll, describe, expect, it } from 'vitest';
import { seededRandom } from '@/core/random';
import { friedman, logistic, mcnemar, reliability, repeatedMeasures } from '@/stats/designs';
import { dunn, gamesHowell, studentizedRangeCritical, studentizedRangeUpper, tukey, unusualCells } from '@/stats/pairwise';

const packages = fileURLToPath(new URL('../../public/pyodide/', import.meta.url));
const random = seededRandom(11);
const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const draw = (n: number, mean: number, sd: number) => Float64Array.from({ length: n }, () => Math.round(1000 * (mean + sd * normal())) / 1000);
const plain = (groups: Float64Array[]) => JSON.stringify(groups.map((g) => Array.from(g)));

describe.runIf(existsSync(`${packages}pyodide-lock.json`))('against SciPy and statsmodels', () => {
  let python: PyodideInterface;
  beforeAll(async () => {
    const { loadPyodide } = await import('pyodide');
    python = await loadPyodide({ packageCacheDir: packages, stdout: () => undefined });
    await python.loadPackage(['statsmodels'], { messageCallback: () => undefined });
    python.runPython('import json, warnings, numpy as np, pandas as pd, statsmodels.api as sm\nfrom scipy import stats\nwarnings.simplefilter("ignore")');
  }, 90_000);
  const ask = <T,>(code: string) => JSON.parse(python.runPython(code) as string) as T;
  const close = (mine: number[], theirs: number[], digits = 6) => {
    expect(mine).toHaveLength(theirs.length);
    mine.forEach((v, i) => expect(v, `value ${i}`).toBeCloseTo(theirs[i]!, digits));
  };

  it('studentized range', () => {
    const cases = [[3.5, 3, 20], [1.2, 4, 57], [5, 10, 8], [4, 3, 2], [0.4, 5, 200], [6, 6, 117], [2.77, 2, 1000], [9, 3, 1], [3, 20, 40], [4.1, 5, 90_000]];
    close(cases.map(([q, k, df]) => studentizedRangeUpper(q!, k!, df!)), ask(`json.dumps([float(stats.studentized_range.sf(*c)) for c in ${JSON.stringify(cases)}])`));
    close([[0.05, 3, 20], [0.01, 6, 11.4]].map(([a, k, df]) => studentizedRangeCritical(a!, k!, df!)), ask('json.dumps([float(stats.studentized_range.isf(0.05, 3, 20)), float(stats.studentized_range.isf(0.01, 6, 11.4))])'), 4);
  });

  it('comparisons of pairs', () => {
    const groups = [draw(12, 10, 2), draw(15, 12, 2), draw(9, 11, 3), draw(20, 14, 1)];
    for (const [own, equal] of [[tukey, 'True'], [gamesHowell, 'False']] as const) {
      const theirs = ask<number[][]>(`t = stats.tukey_hsd(*${plain(groups)}, equal_var=${equal}); c = t.confidence_interval(0.95)
json.dumps([[float(m[a, b]) for m in (t.pvalue, c.low, c.high)] for a in range(4) for b in range(a + 1, 4)])`);
      own(groups).forEach((pair, i) => close([pair.p, ...pair.interval!], theirs[i]!, 4));
    }
    const tied = groups.map((g) => g.map(Math.round));
    const theirs = ask<number[]>(`from statsmodels.stats.multitest import multipletests
g = [np.array(x) for x in ${plain(tied)}]; r = stats.rankdata(np.concatenate(g)); n = len(r); at = np.cumsum([0] + [len(x) for x in g])
_, t = np.unique(r, return_counts=True); v = n * (n + 1) / 12 - (t**3 - t).sum() / (12 * (n - 1)); m = [r[at[i]:at[i + 1]].mean() for i in range(4)]
json.dumps(multipletests([2 * stats.norm.sf(abs(m[a] - m[b]) / np.sqrt(v * (1 / len(g[a]) + 1 / len(g[b])))) for a in range(4) for b in range(a + 1, 4)], method="holm")[1].tolist())`);
    close(dunn(tied).map((p) => p.p), theirs);
    const table = [[20, 5, 9], [8, 14, 11]];
    close(unusualCells(table).map((c) => c.residual), ask(`json.dumps(sm.stats.Table(np.array(${JSON.stringify(table)})).standardized_resids.ravel().tolist())`));
  });

  it('repeated measurements, in one group and in several', () => {
    const base = draw(33, 0, 2);
    const columns = [0, 0.8, 1.1, 2].map((shift, j) => draw(33, 20 + shift, 1 + j / 2).map((v, i) => Math.round(1000 * (v + base[i]! + (i % 3 === 1 ? 0.5 * j : 0))) / 1000));
    const groups = Array.from({ length: 33 }, (_, i) => (i < 9 ? 0 : i % 3));
    const one = repeatedMeasures(columns, groups.map(() => 0), 1)!;
    const setup = `w = np.array(${plain(columns)}).T; g = np.array(${JSON.stringify(groups)}); n, k = w.shape
d = pd.DataFrame({"y": w.ravel(), "s": np.repeat(np.arange(n), k), "t": np.tile(np.arange(k), n), "g": np.repeat(g, k)})
def eps(c):
    c = c - c.mean(0) - c.mean(1)[:, None] + c.mean(); return np.trace(c) ** 2 / ((k - 1) * (c ** 2).sum())
`;
    const single = ask<number[]>(`${setup}from statsmodels.stats.anova import AnovaRM
f = AnovaRM(d, "y", "s", within=["t"]).fit().anova_table["F Value"].iloc[0]; e = eps(np.cov(w.T))
json.dumps([float(f), float(e), float(stats.f.sf(f, (k - 1) * e, (k - 1) * (n - 1) * e))])`);
    close([one.time.f, one.epsilon, one.time.p], single);
    const mixed = repeatedMeasures(columns, groups, 3)!;
    const theirs = ask<number[]>(`${setup}import statsmodels.formula.api as smf
full = smf.ols("y ~ C(s) + C(t) * C(g)", d).fit(); less = smf.ols("y ~ C(s) + C(t)", d).fit()
error = full.ssr; df2 = (n - 3) * (k - 1); f = ((less.ssr - error) / (2 * (k - 1))) / (error / df2)
e = eps(sum(np.cov(w[g == i].T) * ((g == i).sum() - 1) for i in range(3)) / (n - 3))
b = stats.f_oneway(*[w[g == i].mean(1) for i in range(3)])
json.dumps([float(x) for x in (f, e, stats.f.sf(f, 2 * (k - 1) * e, df2 * e), b.statistic, b.pvalue)])`);
    close([mixed.interaction!.f, mixed.epsilon, mixed.interaction!.p, mixed.group!.f, mixed.group!.p], theirs);
    // With two measurements, a different change is the same as a difference between the changes.
    const two = repeatedMeasures(columns.slice(0, 2), groups, 3)!;
    close([two.interaction!.f], ask(`${setup}json.dumps([float(stats.f_oneway(*[(w[:, 1] - w[:, 0])[g == i] for i in range(3)]).statistic)])`));
    const rounded = columns.map((c) => c.map(Math.round));
    const f = friedman(rounded)!;
    close([f.statistic.value, f.p], ask(`json.dumps([float(x) for x in stats.friedmanchisquare(*${plain(rounded)})])`));
  });

  it('answers that changed, and scales of several questions', () => {
    for (const [gained, lost] of [[3, 12], [7, 7], [0, 5], [260, 310]] as const) {
      close([mcnemar(gained, lost, 700)!.p], ask(`from statsmodels.stats.contingency_tables import mcnemar\njson.dumps([float(mcnemar([[40, ${gained}], [${lost}, 30]], exact=True).pvalue)])`));
    }
    const trait = draw(80, 0, 1);
    const items = [1, 1, 0.8, 0.2, 1.3].map((load) => draw(80, 3, 1).map((v, i) => Math.round(v + load * trait[i]!)));
    const mine = reliability(items)!;
    const theirs = ask<number[]>(`x = np.array(${plain(items)}).T; n, k = x.shape
def alpha(m): return m.shape[1] / (m.shape[1] - 1) * (1 - m.var(0, ddof=1).sum() / m.sum(1).var(ddof=1))
a = alpha(x); rest = [np.delete(x, j, 1) for j in range(k)]
json.dumps([a, 1 - (1 - a) * stats.f.isf(0.025, n - 1, (n - 1) * (k - 1)), 1 - (1 - a) * stats.f.isf(0.975, n - 1, (n - 1) * (k - 1))] + [float(np.corrcoef(x[:, j], rest[j].sum(1))[0, 1]) for j in range(k)] + [float(alpha(r)) for r in rest])`);
    close([mine.alpha, ...mine.interval, ...mine.items.map((i) => i.correlation), ...mine.items.map((i) => i.without!)], theirs);
  });

  it('logistic regression', () => {
    const a = draw(140, 50, 12);
    const b = draw(140, 0, 1).map((v) => Number(v > 0.3));
    const y = a.map((v, i) => Number(random() < 1 / (1 + Math.exp(-(0.06 * (v - 52) + 0.9 * b[i]!)))));
    const mine = logistic([{ name: 'a', values: a }, { name: 'b', values: b }], y);
    const theirs = ask<number[]>(`x = np.array(${plain([a, b])}).T; m = sm.Logit(np.array(${JSON.stringify(Array.from(y))}), sm.add_constant(x)).fit(disp=0, tol=1e-12)
json.dumps([float(v) for v in [*m.params, *m.bse, *m.pvalues, *m.conf_int().ravel(), m.llr, m.llr_pvalue, m.prsquared]])`);
    const c = mine.coefficients;
    close([...c.map((v) => v.value), ...c.map((v) => v.se), ...c.map((v) => v.p), ...c.flatMap((v) => v.interval), mine.chi, mine.p, mine.mcfadden], theirs, 5);
    expect(() => logistic([{ name: 'a', values: a }], a.map((v) => Number(v > 50)))).toThrow(/perfectly/);
    // Every row with the label is a "yes", so its odds have no upper limit, although other rows are mixed.
    const always = a.map((_, i) => Number(i < 9));
    expect(() => logistic([{ name: 'always', values: always }], y.map((v, i) => (i < 9 ? 1 : v)))).toThrow(/perfectly/);
    // Two columns that are almost the same have large, opposite effects, and are still estimated.
    const close2 = a.map((v, i) => v + 0.05 * b[i]! + 0.01 * (i % 7));
    const near = logistic([{ name: 'a', values: a }, { name: 'close', values: close2 }], y);
    close(near.coefficients.map((v) => v.z), ask(`x = np.array(${plain([a, close2])}).T; json.dumps(sm.Logit(np.array(${JSON.stringify(Array.from(y))}), sm.add_constant(x)).fit(disp=0, tol=1e-12, maxiter=100).tvalues.tolist())`), 4);
    expect(() => logistic([{ name: 'a', values: a }, { name: 'twice', values: a.map((v) => 2 * v) }], y)).toThrow(/twice/);
  });
});
