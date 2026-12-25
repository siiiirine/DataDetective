import { incompleteBeta, upperGamma } from './special';

/** Upper-tail probabilities are computed directly, so tiny p-values keep their precision. */

export function normalUpper(z: number): number {
  if (Number.isNaN(z)) return NaN;
  const tail = 0.5 * upperGamma(0.5, (z * z) / 2);
  return z >= 0 ? tail : 1 - tail;
}
export const normalTwoSided = (z: number): number => (Number.isNaN(z) ? NaN : upperGamma(0.5, (z * z) / 2));

export function tTwoSided(t: number, df: number): number {
  if (Number.isNaN(t) || !(df > 0)) return NaN;
  if (!Number.isFinite(t)) return 0;
  const total = df + t * t;
  return incompleteBeta(df / 2, 0.5, df / total, (t * t) / total);
}
export function tUpper(t: number, df: number): number {
  const tail = tTwoSided(t, df) / 2;
  return t >= 0 ? tail : 1 - tail;
}

export function fUpper(f: number, df1: number, df2: number): number {
  if (Number.isNaN(f) || !(df1 > 0) || !(df2 > 0)) return NaN;
  if (f <= 0) return 1;
  if (!Number.isFinite(f)) return 0;
  const total = df2 + df1 * f;
  return incompleteBeta(df2 / 2, df1 / 2, df2 / total, (df1 * f) / total);
}

export const chiSquareUpper = (x: number, df: number): number => (Number.isNaN(x) || !(df > 0) ? NaN : upperGamma(df / 2, x / 2));

/** Finds where a decreasing upper-tail function equals the given probability. */
function invertUpper(upper: (x: number) => number, probability: number): number {
  let low = 0;
  let high = 1;
  while (upper(high) > probability && high < 1e300) {
    low = high;
    high *= 2;
  }
  for (let i = 0; i < 200; i++) {
    const middle = (low + high) / 2;
    if (middle === low || middle === high) break;
    if (upper(middle) > probability) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

/** Value exceeded with the given probability, for probabilities up to one half. */
export const normalCritical = (tail: number): number => invertUpper(normalUpper, tail);
export const tCritical = (tail: number, df: number): number => (df > 0 ? invertUpper((x) => tUpper(x, df), tail) : NaN);
