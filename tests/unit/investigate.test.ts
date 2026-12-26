import { describe, expect, it } from 'vitest';
import { analysisSchema, investigationSchema, verdictProblem, type Investigation } from '@/core/investigation';
import { seededRandom } from '@/core/random';
import { categoryColumn, createDataset, numberColumn } from '@/data/column';
import { alternatives, analyse, normalQuantile } from '@/engine/analyse';
import { explore, exploreDefaults } from '@/engine/explore';
import { takePart } from '@/engine/parts';
import { profileDataset } from '@/engine/profile';
import { suggestQuestions } from '@/engine/questions';
import { inflation, regress, unevenSpread } from '@/stats/regression';
import reference from '../reference/reference.json';

const near = (actual: number, expected: number, tolerance = 1e-7) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance * Math.max(Math.abs(expected), 1e-12));

describe('linear regression matches the textbook matrix formulas', () => {
  const r = reference.regression;
  const terms = r.x.map((values, i) => ({ name: `x${i}`, values: Float64Array.from(values) }));
  const fit = regress(terms, Float64Array.from(r.y));
  it('coefficients, errors and p-values', () => {
    r.slopes.forEach((v, i) => near(fit.coefficients[i + 1]!.value, v));
    r.se.forEach((v, i) => near(fit.coefficients[i + 1]!.se, v));
    r.p.forEach((v, i) => near(fit.coefficients[i + 1]!.p, v, 1e-6));
    near(fit.rSquared, r.r2);
    near(fit.p, r.fP, 1e-6);
  });
  it('diagnostics', () => {
    r.cooks.forEach((v, i) => near(fit.cooks[i]!, v, 1e-6));
    inflation(terms).forEach((v, i) => near(v, r.vif[i]!));
    const bp = unevenSpread(terms, fit.residuals);
    near(bp.statistic, r.bp[0]!, 1e-6);
    near(bp.p, r.bp[1]!, 1e-6);
    expect(fit.leverage.reduce((s, v) => s + v, 0)).toBeCloseTo(4, 9);
    r.quantiles.forEach(([q, z]) => expect(normalQuantile(q!)).toBeCloseTo(z!, 7));
  });
  it('refuses predictors that repeat each other or too few rows', () => {
    const x = Float64Array.from([1, 2, 3, 4, 5, 6]);
    const y = Float64Array.from([1, 3, 2, 5, 4, 6]);
    expect(() => regress([{ name: 'a', values: x }, { name: 'b', values: x.map((v) => 2 * v + 1) }], y)).toThrow(/calculated exactly/);
    expect(inflation([{ name: 'a', values: x }, { name: 'b', values: x.map((v) => 2 * v + 1) }])).toEqual([Infinity, Infinity]);
    expect(() => regress([{ name: 'a', values: x.subarray(0, 2) }], y.subarray(0, 2))).toThrow(/more than/);
  });
});

/** Ice cream and drownings both follow temperature and are otherwise unrelated. */
function confounded(rows: number) {
  const random = seededRandom(5);
  const z = Array.from({ length: rows }, () => random() * 10);
  const noise = () => random() * 4;
  return createDataset([
    numberColumn('temperature', z),
    numberColumn('ice cream', z.map((v) => v + noise())),
    numberColumn('drownings', z.map((v) => v + noise())),
    numberColumn('unrelated', z.map(() => random())),
    numberColumn('gappy', z.map((v) => (v > 6 && random() < 0.7 ? null : v + noise()))),
    categoryColumn('group', z.map((v) => (v > 5 ? 'hot' : 'cold'))),
  ]);
}

describe('investigation', () => {
  const data = confounded(1000);
  const ask = (input: object) => analyse(data, analysisSchema.parse(input), 'v');

  it('splits rows the same way every time, near the chosen share, whatever the order', () => {
    const part = { seed: 7, share: 0.3 };
    const confirm = takePart(data, { ...part, use: 'confirm' });
    const open = takePart(data, { ...part, use: 'explore' });
    expect(confirm.rowCount + open.rowCount).toBe(1000);
    expect(Math.abs(confirm.rowCount - 300)).toBeLessThan(60);
    const ids = new Set(confirm.rowIds);
    expect([...open.rowIds].some((id) => ids.has(id))).toBe(false);
    // Removing rows by cleaning must not move any other row to the other side.
    const again = takePart(takePart(data, { seed: 99, share: 0.5, use: 'explore' }), { ...part, use: 'confirm' });
    expect([...again.rowIds].every((id) => ids.has(id))).toBe(true);
  });

  it('finds the column that explains a misleading link', () => {
    const found = alternatives(data, 'drownings', 'ice cream', ['temperature', 'unrelated']);
    const by = Object.fromEntries(found.map((a) => [a.column, a]));
    expect(by['temperature']!.before).toBeGreaterThan(0.7);
    expect(by['temperature']!.after).toBeLessThan(0.1);
    expect(by['unrelated']!.after).toBeGreaterThan(0.7);
    expect(found[0]!.column).toBe('temperature');
  });

  it('runs every method on suitable columns', () => {
    const number = { outcome: 'drownings' };
    const cases = [
      { method: 'one-sample-t', ...number, reference: 3 }, { method: 'normality', ...number },
      { method: 'paired-t', ...number, others: ['ice cream'] }, { method: 'wilcoxon', ...number, others: ['ice cream'] },
      ...['welch-t', 'mann-whitney', 'anova', 'welch-anova', 'kruskal-wallis', 'brown-forsythe'].map((method) => ({ method, ...number, others: ['group'] })),
      ...['pearson', 'spearman', 'kendall'].map((method) => ({ method, ...number, others: ['ice cream'] })),
      ...['chi-square', 'fisher-exact', 'two-proportions'].map((method) => ({ method, outcome: 'gappy', gaps: 'gappy', others: ['group'] })),
      { method: 'one-proportion', outcome: 'group', reference: 0.5, success: 'hot' },
      { method: 'regression', ...number, others: ['ice cream', 'group', 'temperature'], curved: true },
      { method: 'welch-t', outcome: 'temperature', others: ['gappy'], gaps: 'gappy' },
      { method: 'ancova', ...number, others: ['group', 'temperature'] },
      { method: 'repeated-anova', ...number, others: ['ice cream', 'temperature'] },
      { method: 'friedman', ...number, others: ['ice cream', 'temperature'] },
      { method: 'mixed-anova', ...number, others: ['group', 'ice cream'] },
      { method: 'logistic', outcome: 'group', others: ['unrelated'] },
    ];
    for (const input of cases) {
      const { finding, table, interpretation } = ask(input);
      expect(finding.test!.p, input.method).toBeGreaterThanOrEqual(0);
      expect(finding.test!.p, input.method).toBeLessThanOrEqual(1);
      expect(table.rows.length, input.method).toBeGreaterThan(0);
      expect(interpretation, input.method).not.toMatch(/undefined|NaN/);
      expect(interpretation).not.toMatch(/prove[sd]? that|causes/);
    }
    expect(ask({ method: 'welch-t', ...number, others: ['group'] }).interpretation).toMatch(/drownings tends to be (higher|lower) for/);
  });

  it('describes the right direction', () => {
    expect(ask({ method: 'spearman', outcome: 'drownings', others: ['ice cream'] }).interpretation).toContain('tends to rise');
    const text = ask({ method: 'welch-t', outcome: 'drownings', others: ['group'] }).interpretation;
    expect(/higher for hot than for cold|lower for cold than for hot/.test(text)).toBe(true);
  });

  it('explains why a request cannot be answered', () => {
    expect(() => ask({ method: 'pearson', outcome: 'group', others: ['drownings'] })).toThrow(/needs a number column/);
    expect(() => ask({ method: 'welch-t', outcome: 'drownings', others: ['temperature'] })).toThrow(/cannot use/);
    expect(() => ask({ method: 'pearson', outcome: 'drownings', others: ['drownings'] })).toThrow(/different columns/);
    expect(() => ask({ method: 'one-proportion', outcome: 'group', reference: 3 })).toThrow(/between 0 and 1/);
    expect(() => ask({ method: 'two-way-anova', outcome: 'drownings', others: ['group', 'gappy'], gaps: 'gappy' })).toThrow(/none for cold with missing/);
    expect(() => ask({ method: 'two-way-anova', outcome: 'drownings', others: ['group'] })).toThrow(/2 other columns/);
  });

  it('asks questions that can all be run as suggested', async () => {
    const profiles = profileDataset(data);
    const exploration = await explore(data, profiles, 'v', exploreDefaults, () => Promise.resolve());
    const questions = suggestQuestions(exploration, profiles);
    expect(questions.length).toBeGreaterThan(3);
    expect(questions.some((q) => q.question.startsWith('Why are values of gappy missing'))).toBe(true);
    for (const q of questions) if (q.start) expect(() => analyse(data, q.start!, 'v'), q.question).not.toThrow();
  });

  it('does not accept support from the rows that suggested the idea', () => {
    const test = (part?: 'explore' | 'confirm') => {
      const analysis = analysisSchema.parse({ method: 'pearson', outcome: 'drownings', others: ['ice cream'] });
      const { finding, interpretation } = analyse(data, analysis, 'v', part ? { seed: 1, share: 0.3, use: part } : null);
      return { id: '1', at: 1, type: 'test' as const, analysis, finding, interpretation };
    };
    const make = (entries: Investigation['entries']) => investigationSchema.parse({ id: 'a', createdAt: 1, question: 'q', hypothesis: '', verdict: 'open', start: null, entries });
    expect(verdictProblem(make([]), 'inconclusive')).toMatch(/Run at least one/);
    expect(verdictProblem(make([test()]), 'supported')).toMatch(/held-back/);
    expect(verdictProblem(make([test('explore')]), 'supported')).toMatch(/held-back/);
    expect(verdictProblem(make([test('explore')]), 'not-supported')).toBeNull();
    expect(verdictProblem(make([test('confirm')]), 'supported')).toBeNull();
  });
});
