import { chiSquareUpper, fUpper, normalCritical, normalTwoSided, tCritical, tTwoSided } from './distributions';
import { quantile } from './describe';
import type { MethodId } from './methods';
import { moments } from './moments';
import { rank } from './ranks';
import { logGamma } from './special';
import { seededRandom } from '@/core/random';

export type Interval = [number, number];
export interface TestResult {
  method: MethodId;
  /** Observations that entered the calculation. */
  n: number;
  statistic: { symbol: string; value: number };
  df?: number[];
  p: number;
  effect: { name: string; value: number; interval?: Interval };
  /** A quantity in the units of the data, when there is one. */
  estimate?: { name: string; value: number; interval?: Interval };
  confidence: number;
  /** Things about this particular dataset that weaken the result. */
  warnings: string[];
}
type Values = Float64Array;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Small-sample correction that turns Cohen's d into Hedges' g. */
const hedges = (df: number) => Math.exp(logGamma(df / 2) - logGamma((df - 1) / 2)) * Math.sqrt(2 / df);

export function oneSampleT(x: Values, reference = 0, confidence = 0.95): TestResult | null {
  const { count: n, mean, variance } = moments(x);
  if (n < 2 || !(variance > 0)) return null;
  const se = Math.sqrt(variance / n);
  const t = (mean - reference) / se;
  const df = n - 1;
  const margin = tCritical((1 - confidence) / 2, df) * se;
  const g = ((mean - reference) / Math.sqrt(variance)) * (df > 1 ? hedges(df) : 1);
  const spread = normalCritical((1 - confidence) / 2) * Math.sqrt(1 / n + (g * g) / (2 * n));
  return {
    method: 'one-sample-t',
    n,
    statistic: { symbol: 't', value: t },
    df: [df],
    p: tTwoSided(t, df),
    effect: { name: "Hedges' g", value: g, interval: [g - spread, g + spread] },
    estimate: { name: 'Mean difference', value: mean - reference, interval: [mean - reference - margin, mean - reference + margin] },
    confidence,
    warnings: n < 30 ? ['With fewer than 30 values, a strongly skewed distribution can distort this result.'] : [],
  };
}

export function pairedT(x: Values, y: Values, confidence = 0.95): TestResult | null {
  const result = oneSampleT(x.map((value, i) => value - y[i]!), 0, confidence);
  return result && { ...result, method: 'paired-t' };
}

/** Welch's test: does not assume that the groups vary equally. */
export function welchT(x: Values, y: Values, confidence = 0.95): TestResult | null {
  const a = moments(x);
  const b = moments(y);
  if (a.count < 2 || b.count < 2 || !(a.variance + b.variance > 0)) return null;
  const [va, vb] = [a.variance / a.count, b.variance / b.count];
  const se = Math.sqrt(va + vb);
  const difference = a.mean - b.mean;
  const df = (va + vb) ** 2 / (va ** 2 / (a.count - 1) + vb ** 2 / (b.count - 1));
  const margin = tCritical((1 - confidence) / 2, df) * se;
  const n = a.count + b.count;
  const pooled = Math.sqrt(((a.count - 1) * a.variance + (b.count - 1) * b.variance) / (n - 2));
  const g = (difference / pooled) * hedges(n - 2);
  const spread = normalCritical((1 - confidence) / 2) * Math.sqrt(n / (a.count * b.count) + (g * g) / (2 * n));
  const t = difference / se;
  return {
    method: 'welch-t',
    n,
    statistic: { symbol: 't', value: t },
    df: [df],
    p: tTwoSided(t, df),
    effect: { name: "Hedges' g", value: g, interval: [g - spread, g + spread] },
    estimate: { name: 'Mean difference', value: difference, interval: [difference - margin, difference + margin] },
    confidence,
    warnings: Math.min(a.count, b.count) < 30 ? ['A group has fewer than 30 values, so strong skew could distort this result.'] : [],
  };
}

export function mannWhitney(x: Values, y: Values, confidence = 0.95): TestResult | null {
  const [n1, n2] = [x.length, y.length];
  if (n1 < 1 || n2 < 1) return null;
  const all = new Float64Array(n1 + n2);
  all.set(x);
  all.set(y, n1);
  const { ranks, tieSum, tied } = rank(all);
  let rankSum = 0;
  for (let i = 0; i < n1; i++) rankSum += ranks[i]!;
  const u = rankSum - (n1 * (n1 + 1)) / 2;
  const n = n1 + n2;
  const larger = Math.max(u, n1 * n2 - u);
  let p: number;
  if (!tied && n1 <= 20 && n2 <= 20) p = Math.min(1, 2 * exactMannWhitneyUpper(larger, n1, n2));
  else {
    const sd = Math.sqrt(((n1 * n2) / 12) * (n + 1 - tieSum / (n * (n - 1))));
    if (!(sd > 0)) return null;
    p = Math.min(1, normalTwoSided(Math.max(0, larger - (n1 * n2) / 2 - 0.5) / sd));
  }
  // Probability that a value from x exceeds one from y, with the Hanley-McNeil standard error.
  const a = u / (n1 * n2);
  const q1 = a / (2 - a);
  const q2 = (2 * a * a) / (1 + a);
  const se = Math.sqrt(Math.max(0, (a * (1 - a) + (n1 - 1) * (q1 - a * a) + (n2 - 1) * (q2 - a * a)) / (n1 * n2)));
  const spread = 2 * normalCritical((1 - confidence) / 2) * se;
  const r = 2 * a - 1;
  return {
    method: 'mann-whitney',
    n,
    statistic: { symbol: 'U', value: u },
    p,
    effect: { name: 'Rank-biserial correlation', value: r, interval: [clamp(r - spread, -1, 1), clamp(r + spread, -1, 1)] },
    confidence,
    warnings: [],
  };
}

/** Counts every arrangement of ranks by dynamic programming. */
function exactMannWhitneyUpper(u: number, n1: number, n2: number): number {
  let ways = Array.from({ length: n1 + 1 }, (_, i): number[] => (i === 0 ? [1] : []));
  for (let k = 1; k <= n1 + n2; k++) {
    const next = ways.map((row) => row.slice());
    // Taking rank k for group one adds (k - 1 - members already taken) to U.
    for (let taken = 1; taken <= Math.min(k, n1); taken++) {
      const add = k - taken;
      if (add > n2) continue;
      ways[taken - 1]!.forEach((count, value) => {
        next[taken]![value + add] = (next[taken]![value + add] ?? 0) + count;
      });
    }
    ways = next;
  }
  const counts = ways[n1]!;
  let total = 0;
  let tail = 0;
  for (let value = 0; value <= n1 * n2; value++) {
    const count = counts[value] ?? 0;
    total += count;
    if (value >= u) tail += count;
  }
  return tail / total;
}

export function wilcoxonSignedRank(x: Values, y: Values, confidence = 0.95): TestResult | null {
  const differences = x.map((value, i) => value - y[i]!).filter((d) => d !== 0);
  const n = differences.length;
  if (n < 1) return null;
  const { ranks, tieSum, tied } = rank(differences.map(Math.abs));
  let positive = 0;
  ranks.forEach((r, i) => (positive += differences[i]! > 0 ? r : 0));
  const total = (n * (n + 1)) / 2;
  const smaller = Math.min(positive, total - positive);
  let p: number;
  if (!tied && n === x.length && n <= 50) {
    let ways = new Float64Array(total + 1);
    ways[0] = 1;
    for (let k = 1; k <= n; k++) {
      const next = ways.slice();
      for (let s = k; s <= total; s++) next[s]! += ways[s - k]!;
      ways = next;
    }
    let tail = 0;
    for (let s = 0; s <= smaller; s++) tail += ways[s]!;
    p = Math.min(1, (2 * tail) / 2 ** n);
  } else {
    const sd = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24 - tieSum / 48);
    p = normalTwoSided((smaller - total / 2) / sd);
  }
  const warnings = n < x.length ? [`${x.length - n} pairs with no difference were left out, as this test requires.`] : [];
  return {
    method: 'wilcoxon',
    n,
    statistic: { symbol: 'W', value: smaller },
    p,
    effect: { name: 'Matched rank-biserial correlation', value: (2 * positive) / total - 1 },
    confidence,
    warnings,
  };
}

/** Share of the total variation that lies between groups. */
export function etaSquared(groups: Values[]): number {
  const stats = groups.map((g) => moments(g));
  const n = stats.reduce((sum, s) => sum + s.count, 0);
  const grand = stats.reduce((sum, s) => sum + s.count * s.mean, 0) / n;
  const between = stats.reduce((sum, s) => sum + s.count * (s.mean - grand) ** 2, 0);
  const within = stats.reduce((sum, s) => sum + (s.count > 1 ? s.variance * (s.count - 1) : 0), 0);
  return between / (between + within);
}

export function anova(groups: Values[], confidence = 0.95): TestResult | null {
  const stats = groups.map((g) => moments(g));
  const n = stats.reduce((sum, s) => sum + s.count, 0);
  const k = groups.length;
  if (k < 2 || n <= k || stats.some((s) => s.count < 1)) return null;
  const eta = etaSquared(groups);
  if (Number.isNaN(eta) || eta === 1) return null;
  const f = (eta / (k - 1)) / ((1 - eta) / (n - k));
  return {
    method: 'anova',
    n,
    statistic: { symbol: 'F', value: f },
    df: [k - 1, n - k],
    p: fUpper(f, k - 1, n - k),
    effect: { name: 'Eta squared', value: eta },
    confidence,
    warnings: [],
  };
}

/** Welch's ANOVA: does not assume that the groups vary equally. */
export function welchAnova(groups: Values[], confidence = 0.95): TestResult | null {
  const stats = groups.map((g) => moments(g));
  const k = groups.length;
  if (k < 2 || stats.some((s) => s.count < 2 || !(s.variance > 0))) return null;
  const weights = stats.map((s) => s.count / s.variance);
  const total = weights.reduce((a, b) => a + b, 0);
  const centre = stats.reduce((sum, s, i) => sum + weights[i]! * s.mean, 0) / total;
  const lambda = stats.reduce((sum, s, i) => sum + (1 - weights[i]! / total) ** 2 / (s.count - 1), 0);
  const between = stats.reduce((sum, s, i) => sum + weights[i]! * (s.mean - centre) ** 2, 0) / (k - 1);
  const f = between / (1 + (2 * (k - 2) * lambda) / (k * k - 1));
  const df2 = (k * k - 1) / (3 * lambda);
  return {
    method: 'welch-anova',
    n: stats.reduce((sum, s) => sum + s.count, 0),
    statistic: { symbol: 'F', value: f },
    df: [k - 1, df2],
    p: fUpper(f, k - 1, df2),
    effect: { name: 'Eta squared', value: etaSquared(groups) },
    confidence,
    warnings: stats.some((s) => s.count < 30) ? ['A group has fewer than 30 values, so strong skew could distort this result.'] : [],
  };
}

export function kruskalWallis(groups: Values[], confidence = 0.95): TestResult | null {
  const n = groups.reduce((sum, g) => sum + g.length, 0);
  if (groups.length < 2 || groups.some((g) => g.length < 1) || n < 3) return null;
  const all = new Float64Array(n);
  let at = 0;
  for (const group of groups) {
    all.set(group, at);
    at += group.length;
  }
  const { ranks, tieSum } = rank(all);
  let sum = 0;
  at = 0;
  for (const group of groups) {
    let total = 0;
    for (let i = 0; i < group.length; i++) total += ranks[at++]!;
    sum += total ** 2 / group.length;
  }
  const h = ((12 / (n * (n + 1))) * sum - 3 * (n + 1)) / (1 - tieSum / (n ** 3 - n));
  if (!Number.isFinite(h)) return null;
  return {
    method: 'kruskal-wallis',
    n,
    statistic: { symbol: 'H', value: h },
    df: [groups.length - 1],
    p: chiSquareUpper(h, groups.length - 1),
    effect: { name: 'Epsilon squared', value: clamp(h / (n - 1), 0, 1) },
    confidence,
    warnings: groups.some((g) => g.length < 5) ? ['A group has fewer than 5 values, so the p-value is approximate.'] : [],
  };
}

/** Brown-Forsythe test for equal spread, based on distances from each group's median. */
export function brownForsythe(groups: Values[]): TestResult | null {
  const result = anova(
    groups.map((group) => {
      const median = quantile(Float64Array.from(group).sort(), 0.5);
      return group.map((value) => Math.abs(value - median));
    }),
  );
  return result && { ...result, method: 'brown-forsythe' };
}

/** D'Agostino and Pearson's test, which combines skewness and kurtosis. Needs at least 20 values. */
export function normality(x: Values): TestResult | null {
  const n = x.length;
  const { mean, variance } = moments(x);
  if (n < 20 || !(variance > 0)) return null;
  const sd = Math.sqrt((variance * (n - 1)) / n);
  let m3 = 0;
  let m4 = 0;
  for (const value of x) {
    const z = (value - mean) / sd;
    m3 += z ** 3 / n;
    m4 += z ** 4 / n;
  }
  const y = m3 * Math.sqrt(((n + 1) * (n + 3)) / (6 * (n - 2)));
  const beta = (3 * (n * n + 27 * n - 70) * (n + 1) * (n + 3)) / ((n - 2) * (n + 5) * (n + 7) * (n + 9));
  const w2 = Math.sqrt(2 * (beta - 1)) - 1;
  const zSkew = Math.asinh(y / Math.sqrt(2 / (w2 - 1))) / Math.sqrt(0.5 * Math.log(w2));
  const expected = (3 * (n - 1)) / (n + 1);
  const spread = (24 * n * (n - 2) * (n - 3)) / ((n + 1) ** 2 * (n + 3) * (n + 5));
  const b = ((6 * (n * n - 5 * n + 2)) / ((n + 7) * (n + 9))) * Math.sqrt((6 * (n + 3) * (n + 5)) / (n * (n - 2) * (n - 3)));
  const a = 6 + (8 / b) * (2 / b + Math.sqrt(1 + 4 / (b * b)));
  const ratio = (1 - 2 / a) / (1 + ((m4 - expected) / Math.sqrt(spread)) * Math.sqrt(2 / (a - 4)));
  const zKurtosis = (1 - 2 / (9 * a) - Math.cbrt(ratio)) / Math.sqrt(2 / (9 * a));
  const k2 = zSkew ** 2 + zKurtosis ** 2;
  return {
    method: 'normality',
    n,
    statistic: { symbol: 'K²', value: k2 },
    df: [2],
    p: chiSquareUpper(k2, 2),
    effect: { name: 'Skewness', value: m3 },
    confidence: 0.95,
    warnings: n > 1000 ? ['With this many values, even harmless departures from a normal shape are detected.'] : [],
  };
}

/** Table rows and columns that are entirely zero must be removed first. */
export function chiSquare(table: number[][], confidence = 0.95): TestResult | null {
  const rows = table.map((r) => r.reduce((a, b) => a + b, 0));
  const columns = table[0]?.map((_, c) => table.reduce((sum, r) => sum + r[c]!, 0)) ?? [];
  const n = rows.reduce((a, b) => a + b, 0);
  const [r, c] = [rows.length, columns.length];
  if (r < 2 || c < 2 || rows.includes(0) || columns.includes(0)) return null;
  let statistic = 0;
  let small = 0;
  table.forEach((row, i) =>
    row.forEach((observed, j) => {
      const expected = (rows[i]! * columns[j]!) / n;
      statistic += (observed - expected) ** 2 / expected;
      if (expected < 5) small++;
    }),
  );
  const df = (r - 1) * (c - 1);
  // Bergsma's correction: the plain statistic is biased upwards, above all in small samples.
  const phi = Math.max(0, statistic / n - df / (n - 1));
  const size = Math.min(r - (r - 1) ** 2 / (n - 1), c - (c - 1) ** 2 / (n - 1)) - 1;
  return {
    method: 'chi-square',
    n,
    statistic: { symbol: 'χ²', value: statistic },
    df: [df],
    p: chiSquareUpper(statistic, df),
    effect: { name: "Cramér's V (bias-corrected)", value: size > 0 ? Math.min(1, Math.sqrt(phi / size)) : 0 },
    confidence,
    warnings:
      small / (r * c) > 0.2 ? [`${small} of ${r * c} cells have an expected count below 5, so the p-value may be unreliable.`] : [],
  };
}

/** Exact test for a table of two rows and two columns. */
export function fisherExact(table: [[number, number], [number, number]], confidence = 0.95): TestResult | null {
  const [[a, b], [c, d]] = table;
  const [r1, r2, c1, n] = [a + b, c + d, a + c, a + b + c + d];
  if (!r1 || !r2 || !c1 || c1 === n) return null;
  const choose = (m: number, k: number) => logGamma(m + 1) - logGamma(k + 1) - logGamma(m - k + 1);
  const log = (x: number) => choose(r1, x) + choose(r2, c1 - x) - choose(n, c1);
  const observed = log(a);
  let p = 0;
  for (let x = Math.max(0, c1 - r2); x <= Math.min(r1, c1); x++) {
    const candidate = log(x);
    if (candidate <= observed + 1e-7) p += Math.exp(candidate);
  }
  // The added half keeps the ratio and its interval finite when a cell is empty.
  const half = a && b && c && d ? 0 : 0.5;
  const ratio = Math.log(((a + half) * (d + half)) / ((b + half) * (c + half)));
  const margin = normalCritical((1 - confidence) / 2) * Math.sqrt([a, b, c, d].reduce((sum, v) => sum + 1 / (v + half), 0));
  return {
    method: 'fisher-exact',
    n,
    statistic: { symbol: 'OR', value: Math.exp(ratio) },
    p: Math.min(1, p),
    effect: { name: 'Odds ratio', value: Math.exp(ratio), interval: [Math.exp(ratio - margin), Math.exp(ratio + margin)] },
    confidence,
    warnings: half ? ['A cell is empty, so 0.5 was added to each cell to estimate the odds ratio.'] : [],
  };
}

export function wilsonInterval(successes: number, n: number, confidence = 0.95): Interval {
  const z = normalCritical((1 - confidence) / 2);
  const p = successes / n;
  const centre = (p + (z * z) / (2 * n)) / (1 + (z * z) / n);
  const margin = (z / (1 + (z * z) / n)) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, centre - margin), Math.min(1, centre + margin)];
}

export function oneProportion(successes: number, n: number, reference = 0.5, confidence = 0.95): TestResult | null {
  if (n < 1 || !(reference > 0 && reference < 1)) return null;
  const log = (k: number) =>
    logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1) + k * Math.log(reference) + (n - k) * Math.log1p(-reference);
  const observed = log(successes);
  let p = 0;
  for (let k = 0; k <= n; k++) {
    const candidate = log(k);
    if (candidate <= observed + 1e-7) p += Math.exp(candidate);
  }
  const share = successes / n;
  const arcsine = 2 * Math.asin(Math.sqrt(share)) - 2 * Math.asin(Math.sqrt(reference));
  return {
    method: 'one-proportion',
    n,
    statistic: { symbol: 'k', value: successes },
    p: Math.min(1, p),
    effect: { name: "Cohen's h", value: arcsine },
    estimate: { name: 'Proportion', value: share, interval: wilsonInterval(successes, n, confidence) },
    confidence,
    warnings: [],
  };
}

export function twoProportions(s1: number, n1: number, s2: number, n2: number, confidence = 0.95): TestResult | null {
  if (n1 < 1 || n2 < 1) return null;
  const [p1, p2] = [s1 / n1, s2 / n2];
  const pooled = (s1 + s2) / (n1 + n2);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / n1 + 1 / n2));
  if (!(se > 0)) return null;
  const z = (p1 - p2) / se;
  const [l1, u1] = wilsonInterval(s1, n1, confidence);
  const [l2, u2] = wilsonInterval(s2, n2, confidence);
  const difference = p1 - p2;
  const smallest = Math.min(s1, n1 - s1, s2, n2 - s2);
  return {
    method: 'two-proportions',
    n: n1 + n2,
    statistic: { symbol: 'z', value: z },
    p: normalTwoSided(z),
    effect: { name: "Cohen's h", value: 2 * Math.asin(Math.sqrt(p1)) - 2 * Math.asin(Math.sqrt(p2)) },
    // Newcombe's interval behaves well even for proportions near 0 or 1.
    estimate: {
      name: 'Difference in proportions',
      value: difference,
      interval: [difference - Math.hypot(p1 - l1, u2 - p2), difference + Math.hypot(u1 - p1, p2 - l2)],
    },
    confidence,
    warnings: smallest < 5 ? ['An outcome occurs fewer than 5 times in a group. An exact test is safer.'] : [],
  };
}

function correlationOf(x: Values, y: Values): number {
  const [a, b] = [moments(x), moments(y)];
  let sum = 0;
  for (let i = 0; i < x.length; i++) sum += (x[i]! - a.mean) * (y[i]! - b.mean);
  return clamp(sum / ((x.length - 1) * Math.sqrt(a.variance) * Math.sqrt(b.variance)), -1, 1);
}

function fisherInterval(r: number, se: number, confidence: number): Interval {
  if (Math.abs(r) >= 1) return [r, r];
  const margin = normalCritical((1 - confidence) / 2) * se;
  return [Math.tanh(Math.atanh(r) - margin), Math.tanh(Math.atanh(r) + margin)];
}

export function pearson(x: Values, y: Values, confidence = 0.95): TestResult | null {
  const n = x.length;
  const r = n < 4 ? NaN : correlationOf(x, y);
  if (Number.isNaN(r)) return null;
  const t = r * Math.sqrt((n - 2) / ((1 - r) * (1 + r)));
  return {
    method: 'pearson',
    n,
    statistic: { symbol: 't', value: t },
    df: [n - 2],
    p: tTwoSided(t, n - 2),
    effect: { name: "Pearson's r", value: r, interval: fisherInterval(r, 1 / Math.sqrt(n - 3), confidence) },
    confidence,
    warnings: [],
  };
}

export const spearman = (x: Values, y: Values, confidence = 0.95) => spearmanOfRanks(rank(x).ranks, rank(y).ranks, confidence);

/** For callers that compare one column with many others and keep its ranks. */
export function spearmanOfRanks(x: Values, y: Values, confidence = 0.95): TestResult | null {
  const result = pearson(x, y, confidence);
  if (!result) return null;
  const rho = result.effect.value;
  return {
    ...result,
    method: 'spearman',
    // Bonett and Wright's standard error, which allows for working with ranks.
    effect: { name: "Spearman's ρ", value: rho, interval: fisherInterval(rho, Math.sqrt((1 + rho ** 2 / 2) / (result.n - 3)), confidence) },
    warnings: result.n < 10 ? ['With fewer than 10 pairs, the p-value is approximate.'] : [],
  };
}

/** Kendall's tau-b in O(n log n), counting discordant pairs as merge-sort exchanges. */
export function kendall(x: Values, y: Values, confidence = 0.95): TestResult | null {
  const n = x.length;
  if (n < 5) return null;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => x[a]! - x[b]! || y[a]! - y[b]!);
  const ys = Float64Array.from(order, (i) => y[i]!);
  let bothTied = 0;
  for (let i = 0; i < n; ) {
    let j = i;
    while (j + 1 < n && x[order[j + 1]!] === x[order[i]!] && ys[j + 1] === ys[i]) j++;
    bothTied += ((j - i + 1) * (j - i)) / 2;
    i = j + 1;
  }
  const tiesX = tieSizes(Float64Array.from(x).sort());
  const tiesY = tieSizes(Float64Array.from(y).sort());
  const pairs = (sizes: number[]) => sizes.reduce((sum, t) => sum + (t * (t - 1)) / 2, 0);
  const discordant = countExchanges(ys);
  const total = (n * (n - 1)) / 2;
  const [tx, ty] = [pairs(tiesX), pairs(tiesY)];
  const s = total - tx - ty + bothTied - 2 * discordant;
  const tau = clamp(s / Math.sqrt(total - tx) / Math.sqrt(total - ty), -1, 1);
  if (Number.isNaN(tau)) return null;
  const sum = (sizes: number[], f: (t: number) => number) => sizes.reduce((acc, t) => acc + f(t), 0);
  const v0 = n * (n - 1) * (2 * n + 5);
  const vt = (sizes: number[]) => sum(sizes, (t) => t * (t - 1) * (2 * t + 5));
  const variance =
    (v0 - vt(tiesX) - vt(tiesY)) / 18 +
    (2 * tx * 2 * ty) / (2 * n * (n - 1)) +
    (sum(tiesX, (t) => t * (t - 1) * (t - 2)) * sum(tiesY, (t) => t * (t - 1) * (t - 2))) / (9 * n * (n - 1) * (n - 2));
  const z = s / Math.sqrt(variance);
  return {
    method: 'kendall',
    n,
    statistic: { symbol: 'z', value: z },
    p: normalTwoSided(z),
    effect: { name: "Kendall's τ-b", value: tau, interval: fisherInterval(tau, Math.sqrt(0.437 / (n - 4)), confidence) },
    confidence,
    warnings: n < 10 ? ['With fewer than 10 pairs, the p-value is approximate.'] : [],
  };
}

function tieSizes(sorted: Values): number[] {
  const sizes: number[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[i]) j++;
    if (j > i) sizes.push(j - i + 1);
    i = j + 1;
  }
  return sizes;
}

function countExchanges(values: Values): number {
  let source: Values = values.slice();
  let target: Values = new Float64Array(values.length);
  let exchanges = 0;
  for (let width = 1; width < values.length; width *= 2) {
    for (let start = 0; start < values.length; start += 2 * width) {
      const middle = Math.min(start + width, values.length);
      const end = Math.min(start + 2 * width, values.length);
      let [left, right] = [start, middle];
      for (let k = start; k < end; k++) {
        if (left < middle && (right >= end || source[left]! <= source[right]!)) target[k] = source[left++]!;
        else {
          target[k] = source[right++]!;
          exchanges += middle - left;
        }
      }
    }
    [source, target] = [target, source];
  }
  return exchanges;
}

export interface Line {
  slope: number;
  intercept: number;
  slopeInterval: Interval;
  rSquared: number;
}
export function leastSquares(x: Values, y: Values, confidence = 0.95): Line | null {
  const n = x.length;
  if (n < 3) return null;
  const [a, b] = [moments(x), moments(y)];
  if (!(a.variance > 0)) return null;
  const r = b.variance > 0 ? correlationOf(x, y) : 0;
  const slope = r * Math.sqrt(b.variance / a.variance);
  const se = Math.sqrt(((1 - r * r) * b.variance) / a.variance / (n - 2));
  const margin = tCritical((1 - confidence) / 2, n - 2) * se;
  return { slope, intercept: b.mean - slope * a.mean, slopeInterval: [slope - margin, slope + margin], rSquared: r * r };
}

/** Percentile bootstrap interval. The seed makes it repeatable. */
export function bootstrapInterval(
  x: Values,
  statistic: (sample: Values) => number,
  { seed, resamples = 2000, confidence = 0.95 }: { seed: number; resamples?: number; confidence?: number },
): Interval | null {
  if (x.length < 2) return null;
  const random = seededRandom(seed);
  const sample = new Float64Array(x.length);
  const results = new Float64Array(resamples);
  for (let b = 0; b < resamples; b++) {
    for (let i = 0; i < x.length; i++) sample[i] = x[Math.floor(random() * x.length)]!;
    results[b] = statistic(sample);
  }
  results.sort();
  return [quantile(results, (1 - confidence) / 2), quantile(results, (1 + confidence) / 2)];
}
