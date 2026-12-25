import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { density, describeSorted, histogram } from '@/stats/describe';
import { chiSquareUpper, fUpper, normalCritical, normalUpper, tCritical, tTwoSided } from '@/stats/distributions';
import { moments } from '@/stats/moments';
import { benjaminiHochberg, holm } from '@/stats/multiple';
import * as tests from '@/stats/tests';
import { seededRandom } from '@/core/random';
import reference from '../reference/reference.json';

/** Relative comparison, with an absolute floor for values that should be zero. */
function close(actual: number | undefined, expected: number, tolerance = 1e-9) {
  const scale = Math.max(Math.abs(expected), 1e-300);
  if (actual === undefined || !(Math.abs(actual - expected) <= tolerance * scale || Math.abs(actual - expected) < 1e-15)) {
    expect.fail(`expected ${expected}, got ${actual}`);
  }
}
const f64 = (values: number[]) => Float64Array.from(values);

describe(`distributions match SciPy ${reference.versions.scipy}`, () => {
  it('Student t', () => reference.t.forEach(([t, df, p]) => close(tTwoSided(t!, df!), p!)));
  it('Student t equals its closed forms, including where SciPy loses digits', () => {
    for (const t of [1e-8, 0.3, 2, 50, 1e4]) {
      close(tTwoSided(t, 1), 1 - (2 / Math.PI) * Math.atan(t), t > 100 ? 1e-7 : 1e-13);
      close(tTwoSided(t, 2), 2 / (2 + t * t) / (1 + t / Math.sqrt(2 + t * t)), 1e-12);
    }
  });
  it('F', () => reference.f.forEach(([f, a, b, p]) => close(fUpper(f!, a!, b!), p!)));
  it('chi-square', () => reference.chi2.forEach(([x, df, p]) => close(chiSquareUpper(x!, df!), p!)));
  it('normal', () => reference.normal.forEach(([z, p]) => close(normalUpper(z!), p!)));
  it('critical values', () => {
    reference.tCritical.forEach(([p, df, t]) => close(tCritical(p!, df!), t!));
    reference.normalCritical.forEach(([p, z]) => close(normalCritical(p!), z!));
  });
});

describe.each(Object.entries(reference.twoGroups))('two groups: %s', (name, r) => {
  const [x, y] = [f64(r.x), f64(r.y)];
  // Near 1e9 a mean is only stored to about 1e-7. With a spread of 1, that error reaches the sixth digit of p in any program.
  const tolerance = name === 'shifted' ? 1e-5 : 1e-9;
  it('Welch t', () => {
    const t = tests.welchT(x, y)!;
    const [statistic, df, p, low, high] = r.welch;
    close(t.statistic.value, statistic!, tolerance);
    close(t.df![0], df!, tolerance);
    close(t.p, p!, tolerance);
    close(t.estimate!.interval![0], low!, tolerance);
    close(t.estimate!.interval![1], high!, tolerance);
  });
  it('one-sample t', () => {
    const t = tests.oneSampleT(x, r.reference)!;
    close(t.statistic.value, r.oneSample[0]!, tolerance);
    close(t.p, r.oneSample[1]!, tolerance);
  });
  it('Mann-Whitney', () => {
    const u = tests.mannWhitney(x, y)!;
    close(u.statistic.value, r.mannWhitney[0]!);
    close(u.p, r.mannWhitney[1]!);
  });
  it('Brown-Forsythe', () => {
    const b = tests.brownForsythe([x, y])!;
    close(b.statistic.value, r.brownForsythe[0]!, tolerance);
    close(b.p, r.brownForsythe[1]!, tolerance);
  });
  it('descriptive statistics', () => {
    const d = describeSorted(x.slice().sort());
    [d.mean, d.variance, d.skewness, d.kurtosis, d.q1, d.median, d.q3].forEach((v, i) => close(v, r.describe[i]!, tolerance));
  });
  it.runIf(r.normality)('normality', () => {
    const k = tests.normality(x)!;
    close(k.statistic.value, r.normality![0]!, tolerance);
    close(k.p, r.normality![1]!, tolerance);
  });
});

describe.each(Object.entries(reference.paired))('paired values: %s', (_, r) => {
  const [x, y] = [f64(r.x), f64(r.y)];
  it('Pearson, with interval', () => {
    const t = tests.pearson(x, y)!;
    [t.effect.value, t.p, ...t.effect.interval!].forEach((v, i) => close(v, r.pearson[i]!));
  });
  it('Spearman', () => {
    const t = tests.spearman(x, y)!;
    [t.effect.value, t.p].forEach((v, i) => close(v, r.spearman[i]!));
  });
  it('Kendall', () => {
    const t = tests.kendall(x, y)!;
    [t.effect.value, t.p].forEach((v, i) => close(v, r.kendall[i]!));
  });
  it('Wilcoxon signed-rank', () => {
    const t = tests.wilcoxonSignedRank(x, y)!;
    [t.statistic.value, t.p].forEach((v, i) => close(v, r.wilcoxon[i]!));
  });
  it('paired t', () => {
    const t = tests.pairedT(x, y)!;
    [t.statistic.value, t.p].forEach((v, i) => close(v, r.pairedT[i]!));
  });
  it('least squares line', () => {
    const line = tests.leastSquares(x, y)!;
    const se = (line.slopeInterval[1] - line.slope) / tCritical(0.025, x.length - 2);
    [line.slope, line.intercept, line.rSquared, se].forEach((v, i) => close(v, r.line[i]!));
  });
});

describe.each(Object.entries(reference.groups))('several groups: %s', (_, r) => {
  const groups = r.groups.map(f64);
  it.each([
    ['ANOVA', tests.anova, r.anova],
    ['Welch ANOVA', tests.welchAnova, r.welch],
    ['Kruskal-Wallis', tests.kruskalWallis, r.kruskal],
    ['Brown-Forsythe', tests.brownForsythe, r.brownForsythe],
  ])('%s', (_name, test, expected) => {
    const result = test(groups)!;
    close(result.statistic.value, expected[0]!);
    close(result.p, expected[1]!);
  });
});

describe('counts and proportions', () => {
  it('chi-square', () => {
    for (const { table, chi2 } of reference.tables) {
      const t = tests.chiSquare(table)!;
      [t.statistic.value, t.df![0]!, t.p].forEach((v, i) => close(v, chi2[i]!));
    }
  });
  it("bias-corrected Cramér's V is smaller than the plain one and near zero for unrelated data", () => {
    for (const { table, v } of reference.tables) expect(tests.chiSquare(table)!.effect.value).toBeLessThan(v);
    expect(tests.chiSquare([[50, 50], [50, 50]])!.effect.value).toBe(0);
    expect(tests.chiSquare([[500, 0], [0, 500]])!.effect.value).toBeCloseTo(1, 10);
  });
  it('Fisher exact', () => {
    for (const [table, p] of reference.fisher as [[[number, number], [number, number]], number][]) close(tests.fisherExact(table)!.p, p);
  });
  it('one proportion', () => {
    for (const [k, n, p0, p, low, high] of reference.oneProportion) {
      const t = tests.oneProportion(k!, n!, p0)!;
      close(t.p, p!);
      close(t.estimate!.interval![0], low!);
      close(t.estimate!.interval![1], high!);
    }
  });
  it('two proportions', () => {
    for (const [a, n, b, m, chi2, p] of reference.twoProportions) {
      const t = tests.twoProportions(a!, n!, b!, m!)!;
      close(t.statistic.value ** 2, chi2!);
      close(t.p, p!);
    }
    // Newcombe (1998), Statistics in Medicine 17, example (a), method 10.
    const [low, high] = tests.twoProportions(56, 70, 48, 80)!.estimate!.interval!;
    expect(low).toBeCloseTo(0.0524, 4);
    expect(high).toBeCloseTo(0.3339, 4);
  });
  it('multiple-testing corrections', () => {
    const { p, bh } = reference.multiple;
    benjaminiHochberg(p).forEach((v, i) => close(v, bh[i]!));
    // By hand: 0.01 × 3, then 0.02 × 2, then the larger of 0.03 × 1 and the previous result.
    holm([0.03, 0.01, 0.02]).forEach((v, i) => close(v, [0.04, 0.03, 0.04][i]!));
    expect(benjaminiHochberg([])).toEqual([]);
  });
});

describe('behaviour', () => {
  it('returns null instead of a number when a test cannot be computed', () => {
    const constant = f64([3, 3, 3, 3, 3]);
    expect(tests.welchT(constant, constant)).toBeNull();
    expect(tests.welchT(f64([1]), f64([1, 2]))).toBeNull();
    expect(tests.mannWhitney(constant, constant)).toBeNull();
    expect(tests.pearson(constant, f64([1, 2, 3, 4, 5]))).toBeNull();
    expect(tests.kendall(constant, f64([1, 2, 3, 4, 5]))).toBeNull();
    expect(tests.kruskalWallis([constant, constant])).toBeNull();
    expect(tests.anova([constant, constant])).toBeNull();
    expect(tests.chiSquare([[1, 0], [2, 0]])).toBeNull();
    expect(tests.normality(f64([1, 2, 3]))).toBeNull();
    expect(tests.wilcoxonSignedRank(constant, constant)).toBeNull();
  });

  it('handles perfect relationships', () => {
    const x = f64([1, 2, 3, 4, 5, 6]);
    expect(tests.pearson(x, x)).toMatchObject({ p: 0, effect: { value: 1, interval: [1, 1] } });
    expect(tests.kendall(x, x.map((v) => -v))!.effect.value).toBeCloseTo(-1, 14);
  });

  it('correlations are symmetric and stay within bounds', async () => {
    const pair = fc.tuple(fc.integer({ min: -9, max: 9 }), fc.integer({ min: -9, max: 9 }));
    await fc.assert(
      fc.property(fc.array(pair, { minLength: 5, maxLength: 60 }), (rows) => {
        const [x, y] = [f64(rows.map((r) => r[0])), f64(rows.map((r) => r[1]))];
        for (const test of [tests.pearson, tests.spearman, tests.kendall]) {
          const [a, b] = [test(x, y), test(y, x)];
          expect(a === null).toBe(b === null);
          if (!a || !b) continue;
          expect(a.effect.value).toBeCloseTo(b.effect.value, 12);
          expect(Math.abs(a.effect.value)).toBeLessThanOrEqual(1);
          expect(a.p).toBeGreaterThanOrEqual(0);
          expect(a.p).toBeLessThanOrEqual(1);
        }
      }),
    );
  });

  it('Welch keeps its error rate when spreads and sizes differ', () => {
    const random = seededRandom(11);
    const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
    let rejected = 0;
    const runs = 4000;
    for (let i = 0; i < runs; i++) {
      const x = Float64Array.from({ length: 12 }, () => 5 * normal());
      const y = Float64Array.from({ length: 60 }, normal);
      if (tests.welchT(x, y)!.p < 0.05) rejected++;
    }
    expect(rejected / runs).toBeGreaterThan(0.04);
    expect(rejected / runs).toBeLessThan(0.06);
  });

  it('the bootstrap interval is repeatable and close to the t interval', () => {
    const x = f64(reference.twoGroups.normal.x);
    const mean = (sample: Float64Array) => moments(sample).mean;
    const interval = tests.bootstrapInterval(x, mean, { seed: 5 })!;
    expect(tests.bootstrapInterval(x, mean, { seed: 5 })).toEqual(interval);
    const exact = tests.oneSampleT(x)!.estimate!.interval!;
    expect(interval[0]).toBeCloseTo(exact[0], 0);
    expect(interval[1]).toBeCloseTo(exact[1], 0);
  });

  it('histograms count every value once and densities integrate to one', async () => {
    await fc.assert(
      fc.property(fc.array(fc.double({ min: -1e6, max: 1e6, noNaN: true }), { minLength: 1, maxLength: 200 }), (values) => {
        const sorted = f64(values).sort();
        const { counts, edges } = histogram(sorted);
        expect(counts.reduce((a, b) => a + b, 0)).toBe(values.length);
        expect(edges).toHaveLength(counts.length + 1);
        expect(edges[0]).toBeLessThanOrEqual(sorted[0]!);
      }),
    );
    const curve = density(f64(reference.twoGroups.normal.x).sort())!;
    const area = curve.y.reduce((sum, y) => sum + y, 0) * (curve.x[1]! - curve.x[0]!);
    expect(area).toBeCloseTo(1, 3);
  });
});
