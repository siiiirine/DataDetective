import { AppError } from '@/core/errors';
import type { Finding } from '@/core/finding';
import type { Analysis } from '@/core/investigation';
import { quantile } from '@/stats/describe';
import { moments } from '@/stats/moments';
import type { Pair } from '@/stats/pairwise';
import type { Coefficient } from '@/stats/regression';
import type * as tests from '@/stats/tests';
import type { ChartData } from './chart';
import { pick, type Variable } from './variables';

export interface AnalysisResult {
  finding: Finding;
  /** Figures behind the result, such as each group's size and average. */
  table: { columns: string[]; rows: (string | number | null)[][] };
  /** Which pairs or combinations differ, for tests that only say that something does. */
  pairs?: { title: string; note: string; columns: string[]; rows: (string | number | null)[][] };
  /** Drawn from the result itself, where no chart of two columns would show it. */
  chart?: ChartData;
  /** What the result means, in plain words. */
  interpretation: string;
  /** Checks of the assumptions that can be made from the data. */
  checks: { label: string; detail: string; status: 'met' | 'doubtful' }[];
  regression?: { coefficients: Coefficient[]; fitted: number[]; residuals: number[]; quantiles: [number, number][] };
}

export const invalid = (message: string) => new AppError('invalid-input', message);
/** Five digits are plenty to read. What is left of a zero after rounding errors is shown as zero. */
export const round = (v: number) => (Math.abs(v) < 1e-12 ? 0 : Number(v.toPrecision(5)));
/** For tables. Very small p-values are not worth telling apart, and none is exactly zero. */
export const smallP = (p: number) => (p < 0.001 ? '< 0.001' : Number(p.toFixed(3)));

export interface Context {
  request: Analysis;
  rows: Uint32Array;
  outcome: Variable;
  others: Variable[];
}
export interface Body {
  title: string;
  evidence: Finding['evidence'];
  result: { effect: tests.TestResult['effect']; statistic: number; df?: number[]; p: number | null; warnings: string[] };
  table: AnalysisResult['table'];
  interpretation: string;
  checks: AnalysisResult['checks'];
  pairs?: AnalysisResult['pairs'];
  chart?: ChartData;
  regression?: AnalysisResult['regression'];
}

export const spread = (values: Float64Array) => {
  const sorted = Float64Array.from(values).sort();
  const { mean, variance } = moments(sorted);
  return [sorted.length, round(mean), round(Math.sqrt(variance)), round(quantile(sorted, 0.5))];
};
export const strong = (p: number) => p < 0.05;
export const doubt = 'The data does not show this clearly. That is not proof that there is no difference: the sample may be too small.';

/** With about 30 rows or more, averages are reliable unless the shape is very lopsided. */
export function skewCheck(groups: { label: string; values: Float64Array }[]): AnalysisResult['checks'] {
  const small = groups.find((g) => {
    const { mean, variance } = moments(g.values);
    const skew = g.values.reduce((s, v) => s + ((v - mean) / Math.sqrt(variance)) ** 3, 0) / g.values.length;
    return Math.abs(skew) > Math.max(1, Math.sqrt(g.values.length) / 5);
  });
  return [{ label: 'Averages are a fair summary', detail: small ? `${small.label} is lopsided for its number of rows. A rank-based test is safer.` : 'No group is too lopsided for its number of rows.', status: small ? 'doubtful' : 'met' }];
}

/** One term for a number, and one per label except the most common for a category. */
export function designTerms(v: Variable, rows: Uint32Array, curved = false): { name: string; values: Float64Array }[] {
  if (v.group === 'category') {
    const counts = v.labels.map(() => 0);
    for (const row of rows) counts[v.codes[row]!]!++;
    const used = counts.flatMap((n, code) => (n > 0 ? [code] : [])).sort((a, b) => counts[b]! - counts[a]!);
    if (used.length > 20) throw invalid(`"${v.column}" has ${used.length} labels. The limit is 20.`);
    return used.slice(1).map((code) => ({ name: `${v.column} = ${v.labels[code]} (compared with ${v.labels[used[0]!]})`, values: Float64Array.from(rows, (row) => (v.codes[row] === code ? 1 : 0)) }));
  }
  const values = pick(v.values, rows);
  if (v.group === 'date') return [{ name: `${v.column}, per day`, values: values.map((ms) => ms / 86_400_000) }];
  if (!curved) return [{ name: v.column, values }];
  const { mean } = moments(values);
  return [{ name: v.column, values }, { name: `${v.column}, curved part`, values: values.map((x) => (x - mean) ** 2) }];
}


export function describePairs(pairs: Pair[], labels: string[]): string {
  const clear = pairs.filter((p) => strong(p.p)).sort((a, b) => a.p - b.p);
  if (!clear.length) return 'No single pair differs clearly once the number of pairs is taken into account.';
  const written = clear.slice(0, 4).map((p) => (p.difference > 0 ? `${labels[p.a]!} is higher than ${labels[p.b]!}` : `${labels[p.b]!} is higher than ${labels[p.a]!}`));
  return `Clear differences: ${written.join('; ')}${clear.length > 4 ? `; and ${clear.length - 4} more in the table` : ''}.`;
}

export function pairTable(title: string, note: string, pairs: Pair[], labels: string[], by: string): NonNullable<AnalysisResult['pairs']> {
  const intervals = pairs.some((p) => p.interval);
  return {
    title,
    note,
    columns: [by || 'Pair', 'Difference', ...(intervals ? ['Low', 'High'] : []), 'p-value, corrected'],
    rows: pairs.map((p) => [`${labels[p.a]!} − ${labels[p.b]!}`, round(p.difference), ...(intervals ? [p.interval ? round(p.interval[0]) : null, p.interval ? round(p.interval[1]) : null] : []), smallP(p.p)]),
  };
}
