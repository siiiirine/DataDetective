import { AppError } from '@/core/errors';
import { chiSquareUpper, fUpper, tCritical, tTwoSided } from './distributions';
import { moments } from './moments';
import type { Interval } from './tests';

export interface Coefficient {
  name: string;
  value: number;
  se: number;
  t: number;
  p: number;
  interval: Interval;
}
export interface Regression {
  n: number;
  coefficients: Coefficient[];
  rSquared: number;
  adjusted: number;
  /** Residual standard error. */
  sigma: number;
  f: number;
  df: [number, number];
  p: number;
  fitted: Float64Array;
  residuals: Float64Array;
  leverage: Float64Array;
  /** Cook's distance: how much one row changes all estimates. */
  cooks: Float64Array;
}

/** Ordinary least squares with an intercept, solved by Householder QR for numerical stability. */
export function regress(predictors: { name: string; values: Float64Array }[], y: Float64Array, confidence = 0.95): Regression {
  const n = y.length;
  const p = predictors.length + 1;
  if (n <= p) throw new AppError('invalid-input', `A model with ${p - 1} terms needs more than ${p} complete rows. There are ${n}.`);
  // Centring and scaling first keeps very different magnitudes from losing digits.
  const scales = predictors.map(({ name, values }) => {
    const { mean, variance } = moments(values);
    if (!(variance > 0)) throw new AppError('invalid-input', `"${name}" does not vary in the rows used.`);
    return { mean, sd: Math.sqrt(variance) };
  });
  const a = [new Float64Array(n).fill(1), ...predictors.map(({ values }, j) => values.map((v) => (v - scales[j]!.mean) / scales[j]!.sd))];
  const q = Float64Array.from(y);
  const reflectors: Float64Array[] = [];
  const reflect = (v: Float64Array, column: Float64Array, from: number) => {
    let dot = 0;
    for (let i = from; i < n; i++) dot += v[i]! * column[i]!;
    for (let i = from; i < n; i++) column[i]! -= 2 * dot * v[i]!;
  };
  for (let k = 0; k < p; k++) {
    const column = a[k]!;
    let norm = 0;
    for (let i = k; i < n; i++) norm += column[i]! ** 2;
    norm = Math.sqrt(norm);
    if (norm < 1e-7 * Math.sqrt(n)) {
      throw new AppError('invalid-input', `"${predictors[k - 1]!.name}" can be calculated exactly from the other terms, so its effect cannot be separated. Remove one of them.`);
    }
    const v = new Float64Array(n);
    for (let i = k; i < n; i++) v[i] = column[i]!;
    v[k]! += column[k]! >= 0 ? norm : -norm;
    let size = 0;
    for (let i = k; i < n; i++) size += v[i]! ** 2;
    size = Math.sqrt(size);
    for (let i = k; i < n; i++) v[i]! /= size;
    for (let j = k; j < p; j++) reflect(v, a[j]!, k);
    reflect(v, q, k);
    reflectors.push(v);
  }
  const beta = new Float64Array(p);
  for (let i = p - 1; i >= 0; i--) {
    let sum = q[i]!;
    for (let j = i + 1; j < p; j++) sum -= a[j]![i]! * beta[j]!;
    beta[i] = sum / a[i]![i]!;
  }
  // Inverse of R, whose rows give the variances of the estimates.
  const inverse = Array.from({ length: p }, () => new Float64Array(p));
  for (let c = 0; c < p; c++) {
    for (let i = c; i >= 0; i--) {
      let sum = i === c ? 1 : 0;
      for (let j = i + 1; j <= c; j++) sum -= a[j]![i]! * inverse[j]![c]!;
      inverse[i]![c] = sum / a[i]![i]!;
    }
  }
  // Apply the reflections in reverse to unit vectors to obtain Q, one column at a time.
  const leverage = new Float64Array(n);
  const fitted = new Float64Array(n);
  for (let c = 0; c < p; c++) {
    const e = new Float64Array(n);
    e[c] = 1;
    for (let k = p - 1; k >= 0; k--) reflect(reflectors[k]!, e, k);
    for (let i = 0; i < n; i++) {
      leverage[i]! += e[i]! ** 2;
      fitted[i]! += e[i]! * q[c]!;
    }
  }
  const residuals = y.map((v, i) => v - fitted[i]!);
  const rss = residuals.reduce((s, r) => s + r * r, 0);
  const tss = moments(y).variance * (n - 1);
  const df: [number, number] = [p - 1, n - p];
  const mse = rss / df[1];
  const critical = tCritical((1 - confidence) / 2, df[1]);
  const estimate = (name: string, value: number, se: number): Coefficient => ({
    name,
    value,
    se,
    t: value / se,
    p: tTwoSided(value / se, df[1]),
    interval: [value - critical * se, value + critical * se],
  });
  const covariance = (i: number, j: number) => mse * inverse[i]!.reduce((s, v, c) => s + v * inverse[j]![c]!, 0);
  const coefficients = predictors.map(({ name }, j) => estimate(name, beta[j + 1]! / scales[j]!.sd, Math.sqrt(covariance(j + 1, j + 1)) / scales[j]!.sd));
  // The intercept in original units combines all scaled estimates.
  const weights = [1, ...scales.map((s) => -s.mean / s.sd)];
  let interceptVariance = 0;
  weights.forEach((wi, i) => weights.forEach((wj, j) => (interceptVariance += wi * wj * covariance(i, j))));
  const rSquared = tss > 0 ? Math.max(0, 1 - rss / tss) : 0;
  const f = p > 1 ? (tss - rss) / df[0] / mse : NaN;
  return {
    n,
    coefficients: [estimate('Intercept', weights.reduce((s, w, i) => s + w * beta[i]!, 0), Math.sqrt(interceptVariance)), ...coefficients],
    rSquared,
    adjusted: 1 - ((1 - rSquared) * (n - 1)) / df[1],
    sigma: Math.sqrt(mse),
    f,
    df,
    p: p > 1 ? fUpper(f, df[0], df[1]) : NaN,
    fitted,
    residuals,
    leverage,
    cooks: residuals.map((r, i) => (r * r * leverage[i]!) / (p * mse * (1 - leverage[i]!) ** 2)),
  };
}

/** Variance inflation factors: how much uncertainty grows because predictors overlap. Infinity when one repeats others. */
export function inflation(predictors: { name: string; values: Float64Array }[]): number[] {
  if (predictors.length < 2) return predictors.map(() => 1);
  return predictors.map((target, i) => {
    try {
      const { rSquared } = regress(predictors.filter((_, j) => j !== i), target.values);
      return rSquared > 1 - 1e-12 ? Infinity : 1 / (1 - rSquared);
    } catch {
      return Infinity;
    }
  });
}

/** Breusch-Pagan test, in Koenker's form, for a spread of residuals that depends on the predictors. */
export function unevenSpread(predictors: { name: string; values: Float64Array }[], residuals: Float64Array): { statistic: number; df: number; p: number } {
  const { rSquared, n } = regress(predictors, residuals.map((r) => r * r));
  return { statistic: n * rSquared, df: predictors.length, p: chiSquareUpper(n * rSquared, predictors.length) };
}
