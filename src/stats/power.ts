import { fUpper, normalCritical, normalUpper } from './distributions';
import { incompleteBeta, logGamma } from './special';

/** Chance that a noncentral F value exceeds a limit: a Poisson mixture of ordinary beta probabilities. */
export function noncentralFUpper(limit: number, df1: number, df2: number, lambda: number): number {
  const x = (df1 * limit) / (df1 * limit + df2);
  const y = df2 / (df1 * limit + df2);
  const half = lambda / 2;
  const start = Math.floor(half);
  const weight = (j: number) => Math.exp(-half + (half > 0 ? j * Math.log(half) : j === 0 ? 0 : -Infinity) - logGamma(j + 1));
  let below = 0;
  // From the largest weight outwards, until further terms cannot matter.
  for (let j = start; j < start + 10_000; j++) {
    const w = weight(j);
    below += w * incompleteBeta(df1 / 2 + j, df2 / 2, x, y);
    if (w < 1e-13) break;
  }
  for (let j = start - 1; j >= 0; j--) {
    const w = weight(j);
    below += w * incompleteBeta(df1 / 2 + j, df2 / 2, x, y);
    if (w < 1e-13) break;
  }
  return Math.min(1, Math.max(0, 1 - below));
}

/** The value of F that is exceeded with probability "alpha". */
export function fCritical(alpha: number, df1: number, df2: number): number {
  let [low, high] = [0, 1];
  while (fUpper(high, df1, df2) > alpha) high *= 2;
  for (let i = 0; i < 80; i++) {
    const middle = (low + high) / 2;
    if (fUpper(middle, df1, df2) > alpha) low = middle;
    else high = middle;
  }
  return (low + high) / 2;
}

const normalBelow = (z: number) => normalUpper(-z);

export const designs = ['two-means', 'paired', 'anova', 'two-shares', 'correlation', 'estimate-share', 'estimate-mean'] as const;
export type Design = (typeof designs)[number];
export interface StudyPlan {
  design: Design;
  /** Hedges' g or Cohen's d, Cohen's f, or a correlation, depending on the design. */
  effect: number;
  groups: number;
  shares: [number, number];
  /** Half the width of the interval wanted, and the standard deviation expected, when estimating. */
  margin: number;
  spread: number;
  /** Size of the whole group being surveyed, if it is small enough to matter. */
  population: number | null;
  alpha: number;
  power: number;
}

/** Chance of a significant result with "n" people in each group, or in total for designs with one group. Two-sided. */
export function powerOf(plan: StudyPlan, n: number): number {
  const { design, effect, alpha } = plan;
  if (design === 'two-means') return n < 2 ? 0 : noncentralFUpper(fCritical(alpha, 1, 2 * n - 2), 1, 2 * n - 2, (n / 2) * effect ** 2);
  if (design === 'paired') return n < 2 ? 0 : noncentralFUpper(fCritical(alpha, 1, n - 1), 1, n - 1, n * effect ** 2);
  if (design === 'anova') {
    const k = plan.groups;
    return n < 2 ? 0 : noncentralFUpper(fCritical(alpha, k - 1, k * (n - 1)), k - 1, k * (n - 1), k * n * effect ** 2);
  }
  const z = normalCritical(alpha / 2);
  if (design === 'two-shares') {
    const [a, b] = plan.shares;
    const middle = (a + b) / 2;
    const [apart, together] = [Math.sqrt(a * (1 - a) + b * (1 - b)), Math.sqrt(2 * middle * (1 - middle))];
    return normalBelow((Math.sqrt(n) * Math.abs(a - b) - z * together) / apart);
  }
  if (design === 'correlation') return n < 4 ? 0 : normalBelow(Math.abs(Math.atanh(effect)) * Math.sqrt(n - 3) - z);
  return NaN;
}

export const estimates = (design: Design) => design === 'estimate-share' || design === 'estimate-mean';
export const groupsIn = ({ design, groups }: Pick<StudyPlan, 'design' | 'groups'>) => (design === 'anova' ? groups : design === 'two-means' || design === 'two-shares' ? 2 : 1);

/** What is wrong with the numbers entered, if anything. */
export function planProblem(p: StudyPlan): string | null {
  const between = (v: number, low: number, high: number) => Number.isFinite(v) && v > low && v < high;
  if (!between(p.alpha, 0, 0.5)) return 'The accepted risk of a false alarm must be between 0 and 0.5, usually 0.05.';
  if (!estimates(p.design) && !between(p.power, p.alpha, 1)) return 'The wanted chance of finding the effect must be below 1 and above the risk of a false alarm, usually 0.8.';
  if (p.design === 'two-shares' && !(p.shares.every((s) => between(s, 0, 1)) && p.shares[0] !== p.shares[1])) return 'Enter two different shares between 0 and 1.';
  if (p.design === 'correlation' && !(p.effect !== 0 && between(p.effect, -1, 1))) return 'A correlation lies between -1 and 1, and must not be 0.';
  if (['two-means', 'paired', 'anova'].includes(p.design) && !(Number.isFinite(p.effect) && p.effect !== 0)) return 'Enter an effect size other than 0.';
  if (p.design === 'anova' && !(Number.isInteger(p.groups) && p.groups >= 3 && p.groups <= 50)) return 'Enter between 3 and 50 groups.';
  if (p.design === 'estimate-share' && !(between(p.margin, 0, 0.5) && between(p.shares[0], 0, 1))) return 'Enter a margin below 0.5 and an expected share between 0 and 1.';
  if (p.design === 'estimate-mean' && !(p.margin > 0 && p.spread > 0 && Number.isFinite(p.margin / p.spread))) return 'Enter a margin and a standard deviation above 0.';
  if (p.population !== null && !(Number.isInteger(p.population) && p.population > 1)) return 'The size of the whole group must be a whole number above 1.';
  return null;
}

export const largestStudy = 1_000_000;

/** The smallest number in each group that reaches the wanted power or margin. Null when it would be beyond a million. */
export function sampleSize(plan: StudyPlan): number | null {
  if (estimates(plan.design)) {
    const z = normalCritical(plan.alpha / 2);
    const variance = plan.design === 'estimate-share' ? plan.shares[0] * (1 - plan.shares[0]) : plan.spread ** 2;
    const endless = (z * z * variance) / plan.margin ** 2;
    const n = Math.ceil((plan.population ? endless / (1 + (endless - 1) / plan.population) : endless) - 1e-9);
    return n > largestStudy ? null : Math.max(2, n);
  }
  let high = 4;
  while (powerOf(plan, high) < plan.power) {
    high *= 2;
    if (high > largestStudy) return null;
  }
  let low = 1;
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (powerOf(plan, middle) < plan.power) low = middle;
    else high = middle;
  }
  return high;
}
