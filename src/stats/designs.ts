import { AppError } from '@/core/errors';
import { chiSquareUpper, fUpper, normalCritical, normalTwoSided } from './distributions';
import { moments } from './moments';
import { fCritical } from './power';
import { rank } from './ranks';
import type { Interval, TestResult } from './tests';

type Values = Float64Array;
const sum = (values: ArrayLike<number>) => {
  let total = 0;
  for (let i = 0; i < values.length; i++) total += values[i]!;
  return total;
};

/** Greenhouse and Geisser's correction: 1 when all differences between measurements vary equally, and lower otherwise. */
function greenhouse(covariance: number[][]): number {
  const k = covariance.length;
  const rows = covariance.map((r) => sum(r) / k);
  const grand = sum(rows) / k;
  let trace = 0;
  let squares = 0;
  covariance.forEach((r, i) =>
    r.forEach((value, j) => {
      const centred = value - rows[i]! - rows[j]! + grand;
      if (i === j) trace += centred;
      squares += centred ** 2;
    }),
  );
  return squares > 0 ? Math.min(1, Math.max(1 / (k - 1), trace ** 2 / ((k - 1) * squares))) : 1;
}

export interface EffectRow {
  f: number;
  df: [number, number];
  p: number;
  /** Share of the variation left by the other effects that this one explains. */
  partial: number;
}
const effectRow = (ss: number, df1: number, error: number, df2: number, epsilon = 1): EffectRow => {
  const f = ss / df1 / (error / df2);
  return { f, df: [df1 * epsilon, df2 * epsilon], p: fUpper(f, df1 * epsilon, df2 * epsilon), partial: ss / (ss + error) };
};

/**
 * One group of subjects or several, each measured several times. With several groups, the interaction says whether they changed differently.
 * "columns" holds one array per measurement; "groups" gives the group of each subject.
 */
export function repeatedMeasures(columns: Values[], groups: ArrayLike<number>, groupCount: number): { time: EffectRow; group: EffectRow | null; interaction: EffectRow | null; epsilon: number } | null {
  const k = columns.length;
  const n = columns[0]!.length;
  if (k < 2 || n - groupCount < 1) return null;
  const size = new Float64Array(groupCount);
  for (let i = 0; i < n; i++) size[groups[i]!]!++;
  if (size.some((s) => s < 2)) return null;
  const subject = Float64Array.from({ length: n }, (_, i) => columns.reduce((s, c) => s + c[i]!, 0) / k);
  const cell = columns.map((c) => {
    const means = new Float64Array(groupCount);
    for (let i = 0; i < n; i++) means[groups[i]!]! += (c[i]! - subject[i]!) / size[groups[i]!]!;
    return means;
  });
  const overall = columns.map((c) => sum(c.map((v, i) => v - subject[i]!)) / n);
  // What is left once each subject and each group's own course over time are taken out.
  const residuals = columns.map((c, j) => c.map((v, i) => v - subject[i]! - cell[j]![groups[i]!]!));
  const error = residuals.reduce((s, r) => s + r.reduce((t, v) => t + v * v, 0), 0);
  const time = n * overall.reduce((s, m) => s + m * m, 0);
  const interaction = cell.reduce((s, means, j) => s + means.reduce((t, m, g) => t + size[g]! * (m - overall[j]!) ** 2, 0), 0);
  if (!(error > 1e-12 * (time + interaction + error))) return null;
  const epsilon = greenhouse(residuals.map((a) => residuals.map((b) => a.reduce((s, v, i) => s + v * b[i]!, 0) / (n - groupCount))));
  const df2 = (n - groupCount) * (k - 1);
  let group: EffectRow | null = null;
  if (groupCount > 1) {
    const means = new Float64Array(groupCount);
    for (let i = 0; i < n; i++) means[groups[i]!]! += subject[i]! / size[groups[i]!]!;
    const grand = sum(subject) / n;
    const between = means.reduce((s, m, g) => s + size[g]! * (m - grand) ** 2, 0);
    const within = subject.reduce((s, m, i) => s + (m - means[groups[i]!]!) ** 2, 0);
    group = effectRow(between, groupCount - 1, within, n - groupCount);
  }
  return {
    time: effectRow(time, k - 1, error, df2, epsilon),
    group,
    interaction: groupCount > 1 ? effectRow(interaction, (groupCount - 1) * (k - 1), error, df2, epsilon) : null,
    epsilon,
  };
}

/** Friedman's test: repeated measurements compared by their ranks within each subject. */
export function friedman(columns: Values[], confidence = 0.95): TestResult | null {
  const k = columns.length;
  const n = columns[0]!.length;
  if (k < 3 || n < 2) return null;
  const totals = new Float64Array(k);
  let ties = 0;
  for (let i = 0; i < n; i++) {
    const { ranks, tieSum } = rank(Float64Array.from(columns, (c) => c[i]!));
    ranks.forEach((r, j) => (totals[j]! += r));
    ties += tieSum;
  }
  const correction = 1 - ties / (n * k * (k * k - 1));
  if (!(correction > 0)) return null;
  const q = ((12 / (n * k * (k + 1))) * totals.reduce((s, t) => s + t * t, 0) - 3 * n * (k + 1)) / correction;
  return {
    method: 'friedman',
    n,
    statistic: { symbol: 'χ²', value: q },
    df: [k - 1],
    p: chiSquareUpper(q, k - 1),
    effect: { name: "Kendall's W", value: Math.min(1, Math.max(0, q / (n * (k - 1)))) },
    confidence,
    warnings: n < 10 ? ['There are fewer than 10 subjects, so the p-value is approximate.'] : [],
  };
}

/** McNemar's exact test for a yes/no answer given twice by the same subjects. "gained" went from no to yes, "lost" from yes to no. */
export function mcnemar(gained: number, lost: number, n: number, confidence = 0.95): TestResult | null {
  const changed = gained + lost;
  if (changed === 0) return null;
  let term = 0.5 ** Math.min(changed, 1000);
  let p: number;
  if (changed > 1000) p = normalTwoSided((gained - lost) / Math.sqrt(changed));
  else {
    let tail = 0;
    for (let i = 0; i <= Math.min(gained, lost); i++) {
      tail += term;
      term *= (changed - i) / (i + 1);
    }
    p = Math.min(1, 2 * tail);
  }
  const difference = (gained - lost) / n;
  const margin = (normalCritical((1 - confidence) / 2) * Math.sqrt(changed - (gained - lost) ** 2 / n)) / n;
  return {
    method: 'mcnemar',
    n,
    statistic: { symbol: 'smaller count', value: Math.min(gained, lost) },
    p,
    effect: { name: 'Change in the share', value: difference, interval: [Math.max(-1, difference - margin), Math.min(1, difference + margin)] },
    confidence,
    warnings: changed < 10 ? [`Only ${changed} ${changed === 1 ? 'subject' : 'subjects'} changed the answer, so the interval is rough.`] : [],
  };
}

export interface Reliability {
  alpha: number;
  interval: Interval;
  /** For each item: how it goes with the sum of the others, and alpha without it. */
  items: { correlation: number; without: number | null }[];
  /** Items that run against most of the others, judged by what all of them share. */
  opposed: number[];
}
/** Cronbach's alpha with Feldt's interval. */
export function reliability(items: Values[], confidence = 0.95): Reliability | null {
  const k = items.length;
  const n = items[0]!.length;
  if (k < 2 || n < 3) return null;
  const variances = items.map((x) => moments(x).variance);
  if (variances.some((v) => !(v > 0))) return null;
  const total = Float64Array.from({ length: n }, (_, i) => items.reduce((s, x) => s + x[i]!, 0));
  const alphaOf = (count: number, parts: number, whole: number) => (count / (count - 1)) * (1 - parts / whole);
  const all = moments(total).variance;
  if (!(all > 0)) return null;
  const alpha = alphaOf(k, sum(variances), all);
  const [df1, df2] = [n - 1, (n - 1) * (k - 1)];
  const tail = (1 - confidence) / 2;
  return {
    alpha,
    opposed: opposedItems(items),
    interval: [1 - (1 - alpha) * fCritical(tail, df1, df2), 1 - (1 - alpha) / fCritical(tail, df2, df1)],
    items: items.map((x, j) => {
      const rest = total.map((t, i) => t - x[i]!);
      const { mean, variance } = moments(rest);
      const own = moments(x).mean;
      const shared = x.reduce((s, v, i) => s + (v - own) * (rest[i]! - mean), 0) / (n - 1);
      return { correlation: variance > 0 ? shared / Math.sqrt(variance * variances[j]!) : 0, without: k > 2 && variance > 0 ? alphaOf(k - 1, sum(variances) - variances[j]!, variance) : null };
    }),
  };
}

/** Signs of the items in the first principal component, found by repeated multiplication. The smaller side is returned. */
function opposedItems(items: Values[]): number[] {
  const n = items[0]!.length;
  const scaled = items.map((x) => {
    const { mean, variance } = moments(x);
    return x.map((v) => (v - mean) / Math.sqrt(variance * (n - 1)));
  });
  const shared = scaled.map((a) => scaled.map((b) => a.reduce((s, v, i) => s + v * b[i]!, 0)));
  let weights = shared.reduce((best, row) => (row.reduce((s, r) => s + r * r, 0) > best.reduce((s, r) => s + r * r, 0) ? row : best));
  for (let round = 0; round < 200; round++) {
    const next = shared.map((row) => row.reduce((s, r, j) => s + r * weights[j]!, 0));
    const length = Math.hypot(...next);
    weights = next.map((v) => v / length);
  }
  // Items that share next to nothing with the rest have no direction to speak of.
  const side = (sign: number) => weights.flatMap((w, i) => (sign * w > 0.1 ? [i] : []));
  const [up, down] = [side(1), side(-1)];
  return down.length < up.length || (down.length === up.length && up[0] === 0) ? down : up;
}

export interface Logistic {
  coefficients: { name: string; value: number; se: number; z: number; p: number; interval: Interval }[];
  /** Likelihood ratio test against a model without predictors. */
  chi: number;
  df: number;
  p: number;
  mcfadden: number;
  /** The chance that a random "yes" row gets a higher prediction than a random "no" row. */
  auc: number;
  fitted: Float64Array;
}

/** Logistic regression by maximum likelihood. "y" holds 0 and 1. */
export function logistic(predictors: { name: string; values: Values }[], y: Values, confidence = 0.95): Logistic {
  const n = y.length;
  const p = predictors.length + 1;
  const invalid = (message: string) => new AppError('invalid-input', message);
  if (n <= p) throw invalid(`A model with ${p - 1} terms needs more than ${p} complete rows. There are ${n}.`);
  const yes = sum(y);
  if (yes === 0 || yes === n) throw invalid('The outcome has only one value in the rows used.');
  const scales = predictors.map(({ name, values }) => {
    const { mean, variance } = moments(values);
    if (!(variance > 0)) throw invalid(`"${name}" does not vary in the rows used.`);
    return { mean, sd: Math.sqrt(variance) };
  });
  const x = [new Float64Array(n).fill(1), ...predictors.map(({ values }, j) => values.map((v) => (v - scales[j]!.mean) / scales[j]!.sd))];
  const beta = new Float64Array(p);
  beta[0] = Math.log(yes / (n - yes));
  const fitted = new Float64Array(n);
  const likelihood = (b: Float64Array) => {
    let total = 0;
    for (let i = 0; i < n; i++) {
      let eta = 0;
      for (let j = 0; j < p; j++) eta += b[j]! * x[j]![i]!;
      fitted[i] = 1 / (1 + Math.exp(-eta));
      total += y[i]! * eta - (eta > 0 ? eta + Math.log1p(Math.exp(-eta)) : Math.log1p(Math.exp(eta)));
    }
    return total;
  };
  const none = yes * Math.log(yes / n) + (n - yes) * Math.log(1 - yes / n);
  let current = likelihood(beta);
  let inverse: number[][] = [];
  const separated = () => invalid('Some predictors separate the two outcomes perfectly, so their effect has no upper limit and cannot be estimated. Remove or merge the ones that do.');
  for (let round = 0; ; round++) {
    const gradient = x.map((column) => column.reduce((s, v, i) => s + v * (y[i]! - fitted[i]!), 0));
    const hessian = x.map((a) => x.map((b) => a.reduce((s, v, i) => s + v * b[i]! * fitted[i]! * (1 - fitted[i]!), 0)));
    if (current > -1e-6 * n) throw separated();
    inverse = invert(hessian, (j) => invalid(j === 0 ? 'The predictors repeat each other. Remove one of them.' : `"${predictors[j - 1]!.name}" can be calculated from the other terms, so its effect cannot be separated. Remove one of them.`));
    const step = inverse.map((row) => row.reduce((s, v, j) => s + v * gradient[j]!, 0));
    // Shorter steps are tried whenever a full one would fit worse.
    let next: number;
    let size = 1;
    const from = Float64Array.from(beta);
    do {
      step.forEach((s, j) => (beta[j] = from[j]! + size * s));
      next = likelihood(beta);
      size /= 2;
    } while (next < current - 1e-12 * Math.abs(current) && size > 1e-6);
    const gain = next - current;
    current = next;
    if (Math.abs(gain) < 1e-12 * (Math.abs(current) + 1) && step.every((s, j) => Math.abs(s) < 1e-7 * (1 + Math.abs(beta[j]!)))) break;
    // Ordinary data settles within about ten rounds. Effects without a limit keep growing by a steady amount.
    if (round >= 20) throw separated();
  }
  const critical = normalCritical((1 - confidence) / 2);
  const estimate = (name: string, value: number, se: number) => ({ name, value, se, z: value / se, p: normalTwoSided(value / se), interval: [value - critical * se, value + critical * se] as Interval });
  const weights = [1, ...scales.map((s) => -s.mean / s.sd)];
  let variance = 0;
  weights.forEach((a, i) => weights.forEach((b, j) => (variance += a * b * inverse[i]![j]!)));
  const { ranks } = rank(fitted);
  const chi = 2 * (current - none);
  return {
    coefficients: [
      estimate('Intercept', weights.reduce((s, w, j) => s + w * beta[j]!, 0), Math.sqrt(variance)),
      ...predictors.map(({ name }, j) => estimate(name, beta[j + 1]! / scales[j]!.sd, Math.sqrt(inverse[j + 1]![j + 1]!) / scales[j]!.sd)),
    ],
    chi,
    df: p - 1,
    p: chiSquareUpper(chi, p - 1),
    mcfadden: 1 - current / none,
    auc: (ranks.reduce((s, r, i) => s + r * y[i]!, 0) - (yes * (yes + 1)) / 2) / (yes * (n - yes)),
    fitted,
  };
}

/** Inverse of a symmetric, positive definite matrix by Cholesky factors. */
function invert(matrix: number[][], problem: (column: number) => AppError): number[][] {
  const n = matrix.length;
  const lower = matrix.map(() => new Array<number>(n).fill(0));
  for (let j = 0; j < n; j++) {
    for (let i = j; i < n; i++) {
      let value = matrix[i]![j]!;
      for (let k = 0; k < j; k++) value -= lower[i]![k]! * lower[j]![k]!;
      if (i === j) {
        if (!(value > 1e-10 * matrix[j]![j]!)) throw problem(j);
        lower[j]![j] = Math.sqrt(value);
      } else lower[i]![j] = value / lower[j]![j]!;
    }
  }
  const result = matrix.map(() => new Array<number>(n).fill(0));
  for (let c = 0; c < n; c++) {
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let value = i === c ? 1 : 0;
      for (let k = 0; k < i; k++) value -= lower[i]![k]! * y[k]!;
      y[i] = value / lower[i]![i]!;
    }
    for (let i = n - 1; i >= 0; i--) {
      let value = y[i]!;
      for (let k = i + 1; k < n; k++) value -= lower[k]![i]! * result[k]![c]!;
      result[i]![c] = value / lower[i]![i]!;
    }
  }
  return result;
}
