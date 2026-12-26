import { normalTwoSided, normalUpper, tTwoSided } from './distributions';
import { moments } from './moments';
import { holm } from './multiple';
import { rank } from './ranks';
import { logGamma } from './special';
import { pairedT, wilcoxonSignedRank, type Interval } from './tests';

type Values = Float64Array;
export interface Pair {
  a: number;
  b: number;
  /** In the units of the data, or as average ranks where the test uses ranks. */
  difference: number;
  interval?: Interval;
  /** Corrected for the number of pairs. */
  p: number;
}

/** Points and weights of the 16-point Gauss-Legendre rule on -1 to 1; the other half mirrors these. */
const nodes = [0.0950125098376374, 0.2816035507792589, 0.4580167776572274, 0.6178762444026438, 0.755404408355003, 0.8656312023878318, 0.9445750230732326, 0.9894009349916499];
const weights = [0.1894506104550685, 0.1826034150449236, 0.1691565193950025, 0.1495959888165767, 0.1246289712555339, 0.0951585116824928, 0.0622535239386479, 0.0271524594117541];
function grid(from: number, to: number, panels: number): { x: number; w: number }[] {
  const half = (to - from) / panels / 2;
  return Array.from({ length: panels }, (_, p) => from + (2 * p + 1) * half).flatMap((centre) => nodes.flatMap((node, i) => [{ x: centre - half * node, w: half * weights[i]! }, { x: centre + half * node, w: half * weights[i]! }]));
}
const normalGrid = grid(-8, 8, 8).map(({ x, w }) => ({ x, w: (w * Math.exp((-x * x) / 2)) / Math.sqrt(2 * Math.PI), below: normalUpper(-x) }));

/** The chance that the range of k standard normal values stays below w. */
function rangeBelow(w: number, k: number): number {
  if (w <= 0) return 0;
  let sum = 0;
  for (const z of normalGrid) sum += z.w * (z.below - normalUpper(w - z.x)) ** (k - 1);
  return Math.min(1, k * sum);
}

/** Upper tail of the studentized range, which Tukey's and Games and Howell's comparisons are based on. */
export function studentizedRangeUpper(q: number, k: number, df: number): number {
  if (!(q > 0)) return 1;
  if (!Number.isFinite(q)) return 0;
  if (df > 100_000) return Math.max(0, 1 - rangeBelow(q, k));
  const constant = Math.LN2 + (df / 2) * Math.log(df / 2) - logGamma(df / 2);
  const width = 9 / Math.sqrt(df);
  let below = 0;
  for (const { x: s, w } of grid(Math.max(0, 1 - width), 1 + width, 5)) below += w * Math.exp(constant + (df - 1) * Math.log(s) - (df * s * s) / 2) * rangeBelow(q * s, k);
  return Math.min(1, Math.max(0, 1 - below));
}

export function studentizedRangeCritical(alpha: number, k: number, df: number): number {
  let [low, high] = [0, 4];
  while (studentizedRangeUpper(high, k, df) > alpha && high < 1e4) [low, high] = [high, high * 2];
  for (let i = 0; i < 22; i++) {
    const middle = (low + high) / 2;
    if (studentizedRangeUpper(middle, k, df) > alpha) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

const pairsOf = (k: number) => Array.from({ length: k }, (_, a) => Array.from({ length: k - a - 1 }, (__, i) => [a, a + i + 1] as const)).flat();

/** Tukey's honestly significant differences, after an ANOVA. Unequal group sizes follow Kramer. */
export function tukey(groups: Values[], confidence = 0.95): Pair[] {
  const stats = groups.map((g) => moments(g));
  const df = stats.reduce((s, g) => s + g.count, 0) - groups.length;
  const mse = stats.reduce((s, g) => s + (g.count > 1 ? g.variance * (g.count - 1) : 0), 0) / df;
  const critical = studentizedRangeCritical(1 - confidence, groups.length, df);
  return pairsOf(groups.length).map(([a, b]) => {
    const difference = stats[a]!.mean - stats[b]!.mean;
    const se = Math.sqrt((mse / 2) * (1 / stats[a]!.count + 1 / stats[b]!.count));
    return { a, b, difference, interval: [difference - critical * se, difference + critical * se], p: studentizedRangeUpper(Math.abs(difference) / se, groups.length, df) };
  });
}

/** Games and Howell's comparisons, which do not assume equal spread. They belong with Welch's ANOVA. */
export function gamesHowell(groups: Values[], confidence = 0.95): Pair[] {
  const stats = groups.map((g) => moments(g));
  return pairsOf(groups.length).map(([a, b]) => {
    const [x, y] = [stats[a]!, stats[b]!];
    const [u, v] = [x.variance / x.count, y.variance / y.count];
    const df = (u + v) ** 2 / (u ** 2 / (x.count - 1) + v ** 2 / (y.count - 1));
    const se = Math.sqrt((u + v) / 2);
    const difference = x.mean - y.mean;
    const margin = studentizedRangeCritical(1 - confidence, groups.length, df) * se;
    return { a, b, difference, interval: [difference - margin, difference + margin], p: studentizedRangeUpper(Math.abs(difference) / se, groups.length, df) };
  });
}

/** Dunn's comparisons of average ranks after a Kruskal-Wallis test, with Holm's correction. */
export function dunn(groups: Values[]): Pair[] {
  const n = groups.reduce((s, g) => s + g.length, 0);
  const all = new Float64Array(n);
  let at = 0;
  const starts = groups.map((g) => {
    all.set(g, at);
    return (at += g.length) - g.length;
  });
  const { ranks, tieSum } = rank(all);
  const means = groups.map((g, i) => ranks.subarray(starts[i], starts[i]! + g.length).reduce((s, r) => s + r, 0) / g.length);
  const variance = (n * (n + 1)) / 12 - tieSum / (12 * (n - 1));
  const pairs = pairsOf(groups.length);
  const p = holm(pairs.map(([a, b]) => normalTwoSided((means[a]! - means[b]!) / Math.sqrt(variance * (1 / groups[a]!.length + 1 / groups[b]!.length)))));
  return pairs.map(([a, b], i) => ({ a, b, difference: means[a]! - means[b]!, p: p[i]! }));
}

/** Every pair of repeated measurements, with Holm's correction. */
export function repeatedPairs(columns: Values[], ranks: boolean, confidence = 0.95): Pair[] {
  const pairs = pairsOf(columns.length);
  const results = pairs.map(([a, b]) => (ranks ? wilcoxonSignedRank(columns[a]!, columns[b]!, confidence) : pairedT(columns[a]!, columns[b]!, confidence)));
  const p = holm(results.map((r) => r?.p ?? 1));
  return pairs.map(([a, b], i) => ({ a, b, difference: moments(columns[a]!).mean - moments(columns[b]!).mean, ...(results[i]?.estimate?.interval ? { interval: results[i].estimate.interval } : {}), p: p[i]! }));
}

/** Cells of a table that hold more or fewer rows than chance would give, by adjusted residuals with Holm's correction. */
export function unusualCells(counts: number[][]): { row: number; column: number; residual: number; expected: number; p: number }[] {
  const rows = counts.map((r) => r.reduce((s, n) => s + n, 0));
  const columns = counts[0]!.map((_, j) => counts.reduce((s, r) => s + r[j]!, 0));
  const total = rows.reduce((s, n) => s + n, 0);
  const cells = counts.flatMap((r, row) =>
    r.map((n, column) => {
      const expected = (rows[row]! * columns[column]!) / total;
      return { row, column, expected, residual: (n - expected) / Math.sqrt(expected * (1 - rows[row]! / total) * (1 - columns[column]! / total)) };
    }),
  );
  const p = holm(cells.map((c) => normalTwoSided(c.residual)));
  return cells.map((c, i) => ({ ...c, p: p[i]! }));
}

/** Two-sided p-values of t statistics, corrected together. */
export const correctedT = (tests: { t: number; df: number }[]) => holm(tests.map(({ t, df }) => tTwoSided(t, df)));
