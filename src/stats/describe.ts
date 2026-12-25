import { moments } from './moments';

export interface NumericSummary {
  count: number;
  /** Infinite values are counted here and left out of every other figure. */
  infinite: number;
  mean: number;
  variance: number;
  sd: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  /** Bias-corrected skewness (G1) and excess kurtosis (G2). NaN when undefined. */
  skewness: number;
  kurtosis: number;
  zeros: number;
  negatives: number;
}

/** Present, finite values as a new array. */
export function finiteValues(values: ArrayLike<number>, valid?: Uint8Array): Float64Array {
  const result = new Float64Array(values.length);
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    if ((!valid || valid[i] === 1) && Number.isFinite(values[i])) result[count++] = values[i]!;
  }
  return result.slice(0, count);
}

/** Quantile by linear interpolation, the default in R, NumPy and Excel. */
export function quantile(sorted: ArrayLike<number>, p: number): number {
  if (sorted.length === 0) return NaN;
  const position = (sorted.length - 1) * p;
  const low = Math.floor(position);
  const a = sorted[low]!;
  const b = sorted[Math.min(low + 1, sorted.length - 1)]!;
  return a + (b - a) * (position - low);
}

export function describeSorted(sorted: Float64Array, infinite = 0): NumericSummary {
  const { count: n, mean, variance, min, max } = moments(sorted);
  const sd = Math.sqrt(variance);
  let cubes = 0;
  let fourths = 0;
  let zeros = 0;
  let negatives = 0;
  for (const value of sorted) {
    const z = (value - mean) / sd;
    cubes += z ** 3;
    fourths += z ** 4;
    if (value === 0) zeros++;
    if (value < 0) negatives++;
  }
  const varies = sd > 0;
  return {
    count: n,
    infinite,
    mean,
    variance,
    sd,
    min,
    q1: quantile(sorted, 0.25),
    median: quantile(sorted, 0.5),
    q3: quantile(sorted, 0.75),
    max,
    skewness: varies && n > 2 ? (n / ((n - 1) * (n - 2))) * cubes : NaN,
    kurtosis:
      varies && n > 3
        ? ((n * (n + 1)) / ((n - 1) * (n - 2) * (n - 3))) * fourths - (3 * (n - 1) ** 2) / ((n - 2) * (n - 3))
        : NaN,
    zeros,
    negatives,
  };
}

export interface Histogram {
  edges: number[];
  counts: number[];
}

/** Freedman-Diaconis bin width, limited to a readable number of bins. Whole numbers get whole-number bins. */
export function histogram(sorted: Float64Array, requested?: number): Histogram {
  const n = sorted.length;
  if (n === 0) return { edges: [], counts: [] };
  const min = sorted[0]!;
  const max = sorted[n - 1]!;
  if (min === max) return { edges: [min - 0.5, max + 0.5], counts: [n] };
  const span = max - min;
  const width = (2 * (quantile(sorted, 0.75) - quantile(sorted, 0.25))) / Math.cbrt(n);
  let bins = requested ?? Math.min(60, Math.max(5, width > 0 ? Math.ceil(span / width) : Math.ceil(Math.log2(n)) + 1));
  let start = min;
  let step = span / bins;
  if (span < 1e9 && sorted.every(Number.isInteger)) {
    step = Math.max(1, Math.ceil((span + 1) / bins));
    bins = Math.ceil((span + 1) / step);
    start = min - 0.5;
  }
  const counts = new Array<number>(bins).fill(0);
  for (const value of sorted) counts[Math.min(bins - 1, Math.floor((value - start) / step))]!++;
  return { edges: Array.from({ length: bins + 1 }, (_, i) => start + i * step), counts };
}

/** Gaussian kernel density with Silverman's bandwidth. Values are first grouped on a fine grid for speed. */
export function density(sorted: Float64Array, points = 128): { x: number[]; y: number[]; bandwidth: number } | null {
  const n = sorted.length;
  if (n < 5) return null;
  const { sd, q1, q3 } = describeSorted(sorted);
  const spread = Math.min(sd, (q3 - q1) / 1.349 || sd);
  const bandwidth = 0.9 * spread * n ** -0.2;
  if (!(bandwidth > 0)) return null;
  const from = sorted[0]! - 3 * bandwidth;
  const to = sorted[n - 1]! + 3 * bandwidth;
  const cells = Math.min(20_000, Math.max(1024, Math.ceil((10 * (to - from)) / bandwidth)));
  const cell = (to - from) / (cells - 1);
  const weights = new Float64Array(cells);
  for (const value of sorted) {
    const position = (value - from) / cell;
    const low = Math.min(cells - 2, Math.floor(position));
    weights[low]! += 1 - (position - low);
    weights[low + 1]! += position - low;
  }
  const reach = Math.ceil((5 * bandwidth) / cell);
  const x = Array.from({ length: points }, (_, i) => from + ((to - from) * i) / (points - 1));
  const y = x.map((at) => {
    const centre = Math.round((at - from) / cell);
    let sum = 0;
    for (let i = Math.max(0, centre - reach); i <= Math.min(cells - 1, centre + reach); i++) {
      if (weights[i]) sum += weights[i]! * Math.exp(-0.5 * ((from + i * cell - at) / bandwidth) ** 2);
    }
    return sum / (n * bandwidth * Math.sqrt(2 * Math.PI));
  });
  return { x, y, bandwidth };
}
