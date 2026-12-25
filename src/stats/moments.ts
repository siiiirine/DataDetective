export interface Moments {
  count: number;
  mean: number;
  /** Sample variance (n - 1). NaN when fewer than two values. */
  variance: number;
  min: number;
  max: number;
}

/** Welford's algorithm: stays accurate when the values are large compared with their spread. */
export function moments(values: ArrayLike<number>, valid?: Uint8Array): Moments {
  let count = 0;
  let mean = 0;
  let squares = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    if (valid && valid[i] !== 1) continue;
    const value = values[i]!;
    count++;
    const delta = value - mean;
    mean += delta / count;
    squares += delta * (value - mean);
    if (value < min) min = value;
    if (value > max) max = value;
  }
  if (count === 0) return { count, mean: NaN, variance: NaN, min: NaN, max: NaN };
  return { count, mean, variance: count > 1 ? squares / (count - 1) : NaN, min, max };
}
