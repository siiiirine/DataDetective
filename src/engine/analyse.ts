import type { Finding } from '@/core/finding';
import type { Analysis, AnalysisMethod, Part } from '@/core/investigation';
import type { ColumnKind } from '@/core/project';
import { say } from '@/core/names';
import { findColumn, type Column, type Dataset } from '@/data/column';
import { methods } from '@/stats/methods';
import { quantile } from '@/stats/describe';
import { moments } from '@/stats/moments';
import { inflation, regress, unevenSpread } from '@/stats/regression';
import { dunn, gamesHowell, tukey, unusualCells } from '@/stats/pairwise';
import * as tests from '@/stats/tests';
import { describePairs, designTerms, doubt, invalid, pairTable, round, skewCheck, smallP, spread, strong, type AnalysisResult, type Body, type Context } from './analysisParts';
import { analyseDesign } from './designs';
import type { ColumnProfile } from './profile';
import { sharedOrder } from './sets';
import { crossTable, missingness, pick, splitBy, toScores, toVariable, type Grouping, type Measure, type Variable } from './variables';

export { designTerms, type AnalysisResult };

/** "rank" takes numbers and categories that have an order. */
type Need = 'number' | 'rank' | 'category' | 'any';
/** What each method accepts. "count" is how many other columns it takes. "rest" applies from the second of them on. */
export const methodNeeds: Record<AnalysisMethod, { group: string; outcome: Need; other: Need; rest?: Need; also?: string; count: [number, number]; reference?: string }> = {
  'welch-t': { group: 'Compare groups', outcome: 'number', other: 'category', count: [1, 1] },
  'mann-whitney': { group: 'Compare groups', outcome: 'rank', other: 'category', count: [1, 1] },
  'welch-anova': { group: 'Compare groups', outcome: 'number', other: 'category', count: [1, 1] },
  anova: { group: 'Compare groups', outcome: 'number', other: 'category', count: [1, 1] },
  'kruskal-wallis': { group: 'Compare groups', outcome: 'rank', other: 'category', count: [1, 1] },
  'brown-forsythe': { group: 'Compare groups', outcome: 'number', other: 'category', count: [1, 1] },
  'paired-t': { group: 'Compare two measurements of the same rows', outcome: 'number', other: 'number', count: [1, 1] },
  wilcoxon: { group: 'Compare two measurements of the same rows', outcome: 'rank', other: 'rank', count: [1, 1] },
  pearson: { group: 'Relate two numbers', outcome: 'number', other: 'number', count: [1, 1] },
  spearman: { group: 'Relate two numbers', outcome: 'rank', other: 'rank', count: [1, 1] },
  kendall: { group: 'Relate two numbers', outcome: 'rank', other: 'rank', count: [1, 1] },
  'chi-square': { group: 'Relate two categories', outcome: 'category', other: 'category', count: [1, 1] },
  'fisher-exact': { group: 'Relate two categories', outcome: 'category', other: 'category', count: [1, 1] },
  'two-proportions': { group: 'Relate two categories', outcome: 'category', other: 'category', count: [1, 1] },
  'one-sample-t': { group: 'Check one column', outcome: 'number', other: 'any', count: [0, 0], reference: 'Reference value' },
  'one-proportion': { group: 'Check one column', outcome: 'category', other: 'any', count: [0, 0], reference: 'Reference share (0 to 1)' },
  normality: { group: 'Check one column', outcome: 'number', other: 'any', count: [0, 0] },
  regression: { group: 'Explain a number with several columns', outcome: 'number', other: 'any', count: [1, 20], also: 'Also include these columns, so their effect is held constant' },
  'two-way-anova': { group: 'Compare groups', outcome: 'number', other: 'category', count: [2, 2], also: 'Choose the second grouping' },
  ancova: { group: 'Compare groups', outcome: 'number', other: 'category', rest: 'any', count: [2, 10], also: 'Choose the columns to hold constant, such as age or a score from before' },
  'repeated-anova': { group: 'Compare three or more measurements of the same rows', outcome: 'number', other: 'number', count: [2, 11], also: 'Choose the other measurements, in the order they were taken' },
  friedman: { group: 'Compare three or more measurements of the same rows', outcome: 'rank', other: 'rank', count: [2, 11], also: 'Choose the other measurements, in the order they were taken' },
  'mixed-anova': { group: 'Compare how groups change', outcome: 'number', other: 'category', rest: 'number', count: [2, 11], also: 'Choose the later measurements, in the order they were taken. The outcome is the first' },
  mcnemar: { group: 'Compare two measurements of the same rows', outcome: 'category', other: 'category', count: [1, 1] },
  reliability: { group: 'Check a questionnaire', outcome: 'rank', other: 'rank', count: [1, 40], also: 'Choose the other questions of the scale' },
  logistic: { group: 'Explain a yes/no outcome with several columns', outcome: 'category', other: 'any', count: [1, 20], also: 'Also include these columns, so their effect is held constant' },
};
export function fits(need: Need, kind: ColumnKind, ordered = false): boolean {
  if (need === 'any') return kind !== 'text';
  if (need === 'number') return kind === 'number';
  if (need === 'rank') return kind === 'number' || ordered;
  return kind === 'category' || kind === 'boolean';
}

/** What decides which methods apply to a column. */
export interface Side {
  kind: ColumnKind;
  /** The number of different values. */
  groups: number;
  ordered?: boolean;
}
type Choice = { method: AnalysisMethod; reason: string };
export const sideOf = (p: ColumnProfile): Side => ({ kind: p.kind, groups: p.distinct, ordered: !!p.levels });
/** Puts the column that can be measured or ranked first, as most tests expect. */
export function outcomeFirst(x: ColumnProfile, y: ColumnProfile): [ColumnProfile, ColumnProfile] {
  const rank = (p: ColumnProfile) => (p.kind === 'number' ? 2 : p.levels ? 1 : 0);
  return rank(x) > rank(y) ? [x, y] : [y, x];
}

/** Suitable methods for a question about two columns, the safest default first. */
export function recommendMethods(outcome: Side, other: Side | null): Choice[] {
  const number = outcome.kind === 'number';
  if (other === null) return number ? [{ method: 'one-sample-t', reason: 'Compares the average with a value you choose.' }] : [{ method: 'one-proportion', reason: 'Compares a share with a value you choose.' }];
  const ranked = (side: Side) => side.kind === 'number' || side.ordered;
  if (number && other.kind === 'number') {
    return [
      { method: 'spearman', reason: 'Works for any steady rise or fall, and extreme values do not dominate.' },
      { method: 'pearson', reason: 'Choose this if a straight line is what matters.' },
      { method: 'regression', reason: 'Gives the size of the change, and can hold other columns constant.' },
      { method: 'paired-t', reason: 'Choose this if both columns measure the same thing in the same unit, such as before and after.' },
    ];
  }
  if (ranked(outcome) && ranked(other)) {
    return [
      { method: 'spearman', reason: 'Uses only the order of the answers, not made-up distances between them.' },
      { method: 'kendall', reason: 'Also uses only the order, and is steadier with few rows and many equal answers.' },
      { method: 'wilcoxon', reason: 'Choose this if both columns are the same question, asked twice.' },
    ];
  }
  const grouped = fits('category', other.kind);
  if (outcome.ordered && grouped) {
    return other.groups === 2
      ? [{ method: 'mann-whitney', reason: 'Compares two groups by the order of the answers, not by made-up distances between them.' }]
      : [{ method: 'kruskal-wallis', reason: 'Compares several groups by the order of the answers, not by made-up distances between them.' }];
  }
  if (number && grouped) {
    return other.groups === 2
      ? [
          { method: 'welch-t', reason: 'Compares averages without assuming equal spread.' },
          { method: 'mann-whitney', reason: 'Safer for small groups with extreme values.' },
        ]
      : [
          { method: 'welch-anova', reason: 'Compares several averages without assuming equal spread, and shows which pairs differ.' },
          { method: 'kruskal-wallis', reason: 'Safer for small groups with extreme values.' },
        ];
  }
  if (fits('category', outcome.kind) && grouped) return [{ method: 'chi-square', reason: 'Tests whether two categories are related.' }, { method: 'fisher-exact', reason: 'Exact, for two yes/no columns with few rows.' }];
  if (fits('category', outcome.kind) && other.kind === 'number') return outcome.groups === 2 ? [{ method: 'logistic', reason: 'Shows how the odds of the outcome change with a number, and can hold other columns constant.' }, ...recommendMethods(other, outcome)] : recommendMethods(other, outcome);
  return [];
}

/** Every method that can use these columns, recommended ones first. */
export function possibleMethods(outcome: Side, other: Side | null): Choice[] {
  const twoGroups: AnalysisMethod[] = ['welch-t', 'mann-whitney', 'fisher-exact', 'two-proportions', 'mcnemar'];
  const twoOutcomes: AnalysisMethod[] = ['fisher-exact', 'two-proportions', 'mcnemar', 'logistic'];
  const possible = (Object.entries(methodNeeds) as [AnalysisMethod, (typeof methodNeeds)[AnalysisMethod]][])
    .filter(([method, need]) => {
      if (!fits(need.outcome, outcome.kind, outcome.ordered)) return false;
      if (other === null) return need.count[1] === 0;
      if (need.count[1] === 0 || !fits(need.other, other.kind, other.ordered)) return false;
      return !(twoGroups.includes(method) && other.groups !== 2) && !(twoOutcomes.includes(method) && outcome.groups !== 2);
    })
    .map(([method]) => method);
  const recommended = recommendMethods(outcome, other).filter((r) => possible.includes(r.method));
  return [...recommended, ...possible.filter((m) => !recommended.some((r) => r.method === m)).map((method) => ({ method, reason: methods[method].question }))];
}

export function analyse(data: Dataset, request: Analysis, version: string, part: Part = null): AnalysisResult {
  const need = methodNeeds[request.method];
  const info = methods[request.method];
  if (request.others.length < need.count[0] || request.others.length > need.count[1]) throw invalid(need.count[0] === 0 || need.count[1] === 1 ? `${info.name} needs ${need.count[1] === 1 ? 'two columns' : 'one column'}.` : `${info.name} needs ${need.count[0] === need.count[1] ? need.count[0] : `${need.count[0]} to ${need.count[1]}`} other ${need.count[1] === 1 ? 'column' : 'columns'}. ${need.also ?? ''}.`);
  if (request.others.includes(request.outcome) || new Set(request.others).size < request.others.length) throw invalid('Choose different columns.');
  const outcomeColumn = findColumn(data, request.outcome);
  const others = request.others.map((name) => findColumn(data, name));
  const kind = (column: Column) => (column.name === request.gaps ? 'boolean' : column.kind);
  const levels = (column: Column) => (column.kind === 'category' && column.name !== request.gaps ? column.levels : undefined);
  if (!fits(need.outcome, kind(outcomeColumn), !!levels(outcomeColumn))) throw invalid(`${info.name} needs a ${need.outcome === 'rank' ? 'number or ordered' : need.outcome} column as the outcome, and "${request.outcome}" is not one.`);
  const needOf = (i: number) => (i === 0 ? need.other : (need.rest ?? need.other));
  for (const [i, column] of others.entries()) if (!fits(needOf(i), kind(column), !!levels(column))) throw invalid(`${info.name} cannot use "${column.name}", because it holds ${column.kind === 'text' ? 'free text' : column.kind === 'category' ? 'categories without an order' : column.kind === 'boolean' ? 'yes/no answers' : `${column.kind}s`}.`);
  // Labels with an order take part by their position wherever a method works with ranks.
  const orders: Analysis['orders'] = {};
  const ranked = [outcomeColumn, ...others].filter((column, i) => levels(column) && (i === 0 ? need.outcome : needOf(i - 1)) === 'rank');
  const shared = sharedOrder(ranked.map((column) => levels(column)!));
  if (!shared && ['wilcoxon', 'friedman', 'reliability'].includes(request.method)) throw invalid('These questions use different answers, so their positions cannot be compared. Choose questions with the same answers.');
  const variables = [outcomeColumn, ...others].map((column): Variable => {
    if (column.name === request.gaps) return missingness(column);
    if (!ranked.includes(column)) return toVariable(column);
    orders[column.name] = shared ?? levels(column)!;
    return toScores(column, orders[column.name])!;
  });
  const outcome = variables[0]!;
  const rows = Uint32Array.from({ length: data.rowCount }, (_, i) => i).filter((row) => variables.every((v) => v.ok[row] === 1));

  const context: Context = { request, rows, outcome, others: variables.slice(1) };
  const body = request.method === 'regression' ? regression(context) : (analyseDesign(context) ?? simple(context));
  const { result } = body;
  const checks = body.checks;
  const finding: Finding = {
    id: `${request.method}:${request.outcome}:${request.others.join(',')}`,
    kind: 'inference',
    type: request.method,
    title: body.title,
    variables: [request.outcome, ...request.others],
    method: { id: request.method, version: '1', parameters: { ...request, orders } },
    evidence: body.evidence,
    effect: result.effect,
    ...(result.p === null ? {} : { test: { statistic: result.statistic, ...(result.df ? { df: result.df } : {}), p: result.p } }),
    scope: { rowsUsed: rows.length, rowsTotal: data.rowCount, excludedMissing: data.rowCount - rows.length, ...(part ? { part: part.use } : {}) },
    importance: 0.5,
    assumptions: [...info.assumptions.map((statement) => ({ statement, status: 'not-checked' as const })), ...checks.map((c) => ({ statement: `${c.label}. ${c.detail}`, status: c.status }))],
    limitations: [
      ...info.limitations,
      ...result.warnings,
      ...(Object.keys(orders).length ? ['Answers with an order count by their position: 1 for the lowest, 2 for the next, and so on.'] : []),
      ...(part || result.p === null ? [] : ['If exploring this same data suggested the question, the p-value is too optimistic. Hold back rows before exploring to test ideas fairly.']),
    ],
    nextActions: [],
    datasetVersion: version,
  };
  return { finding, table: body.table, interpretation: body.interpretation, checks, ...(body.pairs ? { pairs: body.pairs } : {}), ...(body.chart ? { chart: body.chart } : {}), ...(body.regression ? { regression: body.regression } : {}) };
}

function simple({ request, rows, outcome, others }: Context): Body {
  const { method, confidence, reference } = request;
  const need = Object.fromEntries((['outcome', 'other'] as const).map((side) => [side, methodNeeds[method][side].replace('rank', 'number')])) as Record<'outcome' | 'other', Need>;
  const other = others[0];
  const named = (column: string) => (column === request.gaps ? `gaps in ${say(column)}` : say(column));
  const name = named(request.outcome);
  const by = other ? named(other.column) : '';
  const none = () => invalid('There is not enough data for this test, or the values do not vary.');
  const wrap = (r: tests.TestResult | null): Body['result'] & { p: number; raw: tests.TestResult } => {
    if (!r) throw none();
    return { effect: r.effect, statistic: r.statistic.value, ...(r.df ? { df: r.df } : {}), p: r.p, warnings: r.warnings, raw: r };
  };
  const estimate = (r: tests.TestResult): Finding['evidence'] =>
    r.estimate
      ? [
          { label: r.estimate.name, value: round(r.estimate.value) },
          ...(r.estimate.interval ? [{ label: `${Math.round(100 * confidence)}% confidence interval`, value: `${round(r.estimate.interval[0])} to ${round(r.estimate.interval[1])}` }] : []),
        ]
      : [];

  if (need.outcome === 'number' && need.other === 'any') {
    const x = pick((outcome as Measure).values, rows);
    const r = wrap(method === 'normality' ? tests.normality(x) : tests.oneSampleT(x, reference, confidence));
    const table = { columns: ['Column', 'Rows', 'Mean', 'Standard deviation', 'Median'], rows: [[name, ...spread(x)]] };
    if (method === 'normality') {
      return { title: `Shape of ${name}`, evidence: [{ label: 'Skewness', value: round(r.effect.value) }], result: r, table, checks: [], interpretation: strong(r.p) ? `${name} does not follow a normal distribution. Many methods still work well with large samples, so look at the chart before changing anything.` : `There is no clear sign that ${name} departs from a normal distribution.` };
    }
    return { title: `Average ${name} compared with ${reference}`, evidence: [...estimate(r.raw), ...medianInterval(x, confidence)], result: r, table, checks: skewCheck([{ label: name, values: x }]), interpretation: strong(r.p) ? `The average of ${name} is ${r.effect.value > 0 ? 'above' : 'below'} ${reference}.` : `${doubt}` };
  }

  if (need.outcome === 'number' && need.other === 'number') {
    const [x, y] = [pick((other as Measure).values, rows), pick((outcome as Measure).values, rows)];
    const table = { columns: ['Column', 'Rows', 'Mean', 'Standard deviation', 'Median'], rows: [[name, ...spread(y)], [by, ...spread(x)]] };
    if (method === 'paired-t' || method === 'wilcoxon') {
      const r = wrap(method === 'paired-t' ? tests.pairedT(y, x, confidence) : tests.wilcoxonSignedRank(y, x, confidence));
      const higher = r.effect.value > 0;
      return { title: `${name} compared with ${by}, row by row`, evidence: [...estimate(r.raw), { label: r.effect.name, value: round(r.effect.value) }], result: r, table, checks: skewCheck([{ label: 'the differences', values: y.map((v, i) => v - x[i]!) }]), interpretation: strong(r.p) ? `${name} tends to be ${higher ? 'higher' : 'lower'} than ${by} in the same row.` : doubt };
    }
    const r = wrap(method === 'pearson' ? tests.pearson(x, y, confidence) : method === 'spearman' ? tests.spearman(x, y, confidence) : tests.kendall(x, y, confidence));
    const [pearson, spearman] = [tests.pearson(x, y)?.effect.value ?? 0, tests.spearman(x, y)?.effect.value ?? 0];
    const gap = Math.abs(pearson - spearman) > 0.15;
    return {
      title: `${name} and ${by}`,
      evidence: [{ label: r.effect.name, value: round(r.effect.value) }],
      result: r,
      table,
      checks: [{ label: 'Straight line or steady change', detail: gap ? 'Pearson and Spearman disagree, which points to a curve or to extreme values. Look at the chart.' : 'Pearson and Spearman agree, so a curve or extreme values do not drive the result.', status: gap ? 'doubtful' : 'met' }],
      interpretation: strong(r.p) ? `${name} tends to ${r.effect.value > 0 ? 'rise' : 'fall'} as ${by} rises. The relationship is ${size(Math.abs(r.effect.value))}.` : doubt,
    };
  }

  if (need.outcome === 'number') {
    const groups = splitBy(outcome as Measure, other as Grouping, rows).sort((a, b) => b.values.length - a.values.length || (a.label < b.label ? -1 : 1));
    const two = method === 'welch-t' || method === 'mann-whitney';
    if (groups.length < 2) throw invalid(`"${by}" has only one group in the rows used.`);
    if (two && groups.length !== 2) throw invalid(`This test compares two groups, and "${by}" has ${groups.length}. Use Welch's ANOVA or Kruskal-Wallis.`);
    if (!two && groups.some((g) => g.values.length < 2) && method !== 'kruskal-wallis') throw invalid(`The group "${groups.find((g) => g.values.length < 2)!.label}" has only one row. Merge small groups first, or use Kruskal-Wallis.`);
    const lists = groups.map((g) => g.values);
    const [a, b] = lists as [Float64Array, Float64Array];
    const r = wrap(
      method === 'welch-t' ? tests.welchT(a, b, confidence)
        : method === 'mann-whitney' ? tests.mannWhitney(a, b, confidence)
          : method === 'anova' ? tests.anova(lists, confidence)
            : method === 'welch-anova' ? tests.welchAnova(lists, confidence)
              : method === 'brown-forsythe' ? tests.brownForsythe(lists) : tests.kruskalWallis(lists, confidence),
    );
    const bySize = [...groups].sort((p, q) => moments(q.values).mean - moments(p.values).mean);
    const equal = method === 'anova' ? tests.brownForsythe(lists) : null;
    const spreadMeans = method === 'brown-forsythe';
    const comparison = two || spreadMeans ? null : comparePairs(method, groups, confidence, by);
    return {
      title: `${spreadMeans ? 'Spread of ' : ''}${name} by ${by}`,
      evidence: two ? [...estimate(r.raw), { label: r.effect.name, value: round(r.effect.value) }] : [{ label: r.effect.name, value: round(r.effect.value) }],
      result: r,
      table: { columns: [by, 'Rows', 'Mean', 'Standard deviation', 'Median'], rows: groups.map((g) => [g.label, ...spread(g.values)]) },
      checks: [
        ...(method === 'mann-whitney' || method === 'kruskal-wallis' ? [] : skewCheck(groups)),
        ...(equal ? [{ label: 'Similar spread in all groups', detail: strong(equal.p) ? "The groups differ in spread. Welch's ANOVA does not need equal spread." : 'No clear difference in spread was found.', status: strong(equal.p) ? ('doubtful' as const) : ('met' as const) }] : []),
      ],
      interpretation: !strong(r.p) ? doubt
        : spreadMeans ? `The groups of ${by} differ in how spread out ${name} is.`
          : two ? `${name} tends to be ${r.effect.value > 0 ? 'higher' : 'lower'} for ${groups[0]!.label} than for ${groups[1]!.label}.`
            : `${name} is not the same in all groups. ${bySize[0]!.label} has the highest average and ${bySize.at(-1)!.label} the lowest.${comparison ? ` ${comparison.text}` : ''}`,
      ...(comparison?.pairs ? { pairs: comparison.pairs } : {}),
    };
  }

  const y = outcome as Grouping;
  if (method === 'one-proportion') {
    const labels = [...new Set(Array.from(rows, (row) => y.labels[y.codes[row]!]!))];
    const success = request.success ?? labels[0]!;
    if (!labels.includes(success)) throw invalid(`"${success}" does not occur in ${name}.`);
    if (!(reference > 0 && reference < 1)) throw invalid('Enter a reference share between 0 and 1, such as 0.5.');
    const hits = rows.filter((row) => y.labels[y.codes[row]!] === success).length;
    const r = wrap(tests.oneProportion(hits, rows.length, reference, confidence));
    return { title: `Share of "${success}" in ${name} compared with ${reference}`, evidence: estimate(r.raw), result: r, checks: [], table: { columns: [name, 'Rows', 'Share'], rows: [[success, hits, round(hits / rows.length)], ['all others', rows.length - hits, round(1 - hits / rows.length)]] }, interpretation: strong(r.p) ? `The share of "${success}" is ${hits / rows.length > reference ? 'above' : 'below'} ${reference}.` : doubt };
  }
  const table = crossTable(other as Grouping, y, rows);
  if (table.a.length < 2 || table.b.length < 2) throw invalid('Both columns need at least two different values in the rows used.');
  const square = table.a.length === 2 && table.b.length === 2;
  if (method !== 'chi-square' && !square) throw invalid(`${methods[method].name} needs two columns with exactly two values each. Use the chi-square test.`);
  const [[a, b], [c, d]] = table.counts as [[number, number], [number, number]];
  const r = wrap(method === 'chi-square' ? tests.chiSquare(table.counts, confidence) : method === 'fisher-exact' ? tests.fisherExact([[a, b], [c, d]], confidence) : tests.twoProportions(a, a + b, c, c + d, confidence));
  const totals = table.counts.map((row) => row.reduce((s, n) => s + n, 0));
  const grand = totals.reduce((s, n) => s + n, 0);
  const cells = method !== 'chi-square' || square || table.a.length * table.b.length > 100 ? [] : unusualCells(table.counts).sort((p, q) => p.p - q.p || Math.abs(q.residual) - Math.abs(p.residual));
  const clear = cells.filter((cell) => strong(cell.p));
  const smallest = Math.min(...totals.flatMap((t) => table.b.map((_, j) => (t * table.counts.reduce((s, row) => s + row[j]!, 0)) / grand)));
  return {
    title: `${name} and ${by}`,
    evidence: [...estimate(r.raw), { label: r.effect.name, value: round(r.effect.value) }],
    result: r,
    table: { columns: [`${by} \\ ${name}`, ...table.b.map((v) => `${v} (share)`), 'Rows'], rows: table.counts.map((row, i) => [table.a[i]!, ...row.map((n) => round(n / totals[i]!)), totals[i]!]) },
    checks: method === 'fisher-exact' ? [] : [{ label: 'At least 5 rows expected in each combination', detail: `The smallest expected count is ${round(smallest)}.`, status: smallest < 5 ? 'doubtful' : 'met' }],
    interpretation: strong(r.p) ? `The mix of ${name} is not the same in every group of ${by}. ${clear.length ? `The clearest departure: ${table.b[clear[0]!.column]!} is ${clear[0]!.residual > 0 ? 'more' : 'less'} common than expected for ${table.a[clear[0]!.row]!}.` : 'The table shows the shares.'}` : doubt,
    ...(cells.length ? { pairs: { title: 'Which combinations stand out', note: 'Residuals compare each count with what chance would give: above about 2 or below −2 is unusual. The p-values are corrected for the number of combinations (Holm).', columns: [by, name, 'Rows', 'Expected', 'Residual', 'p-value, corrected'], rows: cells.slice(0, 20).map((cell) => [table.a[cell.row]!, table.b[cell.column]!, table.counts[cell.row]![cell.column]!, round(cell.expected), round(cell.residual), smallP(cell.p)]) } } : {}),
  };
}

const mostGroups = 10;
/** The pairs behind a test of several groups, by the comparison that belongs with it. */
function comparePairs(method: AnalysisMethod, groups: { label: string; values: Float64Array }[], confidence: number, by: string): { text: string; pairs?: NonNullable<AnalysisResult['pairs']> } {
  if (groups.length < 3) return { text: '' };
  if (groups.length > mostGroups) return { text: `Pairs are compared for up to ${mostGroups} groups. Merge some to see which differ.` };
  const lists = groups.map((g) => g.values);
  const found = method === 'anova' ? tukey(lists, confidence) : method === 'welch-anova' ? gamesHowell(lists, confidence) : dunn(lists);
  const [title, note] =
    method === 'anova'
      ? ["Which groups differ (Tukey's HSD)", 'The p-values and intervals are corrected for the number of pairs.']
      : method === 'welch-anova'
        ? ['Which groups differ (Games-Howell)', 'The p-values and intervals are corrected for the number of pairs. Equal spread is not assumed.']
        : ["Which groups differ (Dunn's test)", "Differences are between average ranks. The p-values are corrected for the number of pairs (Holm)."];
  return { text: describePairs(found, groups.map((g) => g.label)), pairs: pairTable(title, note, found, groups.map((g) => g.label), by) };
}

/** Resamples the rows 2,000 times. Only for moderate sizes, where it takes well under a second. */
function medianInterval(x: Float64Array, confidence: number): Finding['evidence'] {
  if (x.length > 5000) return [];
  const interval = tests.bootstrapInterval(x, (sample) => quantile(Float64Array.from(sample).sort(), 0.5), { seed: 1, confidence });
  return interval ? [{ label: `${Math.round(100 * confidence)}% bootstrap interval of the median`, value: `${round(interval[0])} to ${round(interval[1])}` }] : [];
}

const size = (r: number) => (r < 0.3 ? 'weak' : r < 0.6 ? 'moderate' : 'strong');

function regression({ request, rows, outcome, others }: Context): Body {
  const y = pick((outcome as Measure).values, rows);
  const terms = others.flatMap((v) => designTerms(v, rows, request.curved));
  if (terms.length === 0) throw invalid('The predictors do not vary in the rows used.');
  const fit = regress(terms, y, request.confidence);
  const vif = inflation(terms);
  const uneven = unevenSpread(terms, fit.residuals);
  const influential = fit.cooks.filter((c) => c > 1).length;
  const worst = vif.indexOf(Math.max(...vif));
  const clear = fit.coefficients.slice(1).filter((c) => strong(c.p));
  const order = Array.from(fit.residuals).sort((a, b) => a - b);
  const step = Math.max(1, Math.ceil(order.length / 2000));
  return {
    title: `${say(request.outcome)} explained by ${request.others.map(say).join(', ')}`,
    evidence: [
      { label: 'Share of variation explained (R²)', value: round(fit.rSquared) },
      { label: 'Adjusted for the number of terms', value: round(fit.adjusted) },
      { label: 'Typical error', value: round(fit.sigma) },
    ],
    result: { effect: { name: 'R²', value: fit.rSquared }, statistic: fit.f, df: [...fit.df], p: fit.p, warnings: rows.length < 10 * terms.length ? ['There are fewer than 10 rows per term, so the model may fit noise.'] : [] },
    table: {
      columns: ['Term', 'Change in outcome per unit', 'Low', 'High', 'p-value', 'Overlap (VIF)'],
      rows: fit.coefficients.map((c, i) => [c.name, round(c.value), round(c.interval[0]), round(c.interval[1]), round(c.p), i === 0 || !Number.isFinite(vif[i - 1]!) ? null : round(vif[i - 1]!)]),
    },
    checks: [
      { label: 'Predictors do not repeat each other', detail: vif[worst]! > 5 ? `${terms[worst]!.name} overlaps strongly with the others (VIF ${round(vif[worst]!)}), so their separate effects are uncertain.` : `The highest overlap (VIF) is ${round(vif[worst]!)}. Below 5 is usually fine.`, status: vif[worst]! > 5 ? 'doubtful' : 'met' },
      { label: 'Errors have a similar spread everywhere', detail: strong(uneven.p) ? 'The spread changes with the predictors (Breusch-Pagan test), so intervals may be too narrow or too wide.' : 'No clear change in spread was found (Breusch-Pagan test).', status: strong(uneven.p) ? 'doubtful' : 'met' },
      { label: 'No single row dominates', detail: influential ? `${influential} ${influential === 1 ? 'row has' : 'rows have'} a strong influence (Cook's distance above 1). Check them.` : "No row has a Cook's distance above 1.", status: influential ? 'doubtful' : 'met' },
    ],
    interpretation: `The model explains ${(100 * fit.rSquared).toFixed(0)}% of the variation in ${say(request.outcome)}. ${clear.length ? `With the other terms held constant, ${clear.slice(0, 3).map((c) => `${c.name} goes with a ${c.value > 0 ? 'higher' : 'lower'} ${say(request.outcome)}`).join('; ')}.` : 'No single term has a clear effect.'}`,
    regression: {
      coefficients: fit.coefficients,
      fitted: Array.from(fit.fitted),
      residuals: Array.from(fit.residuals),
      quantiles: order.flatMap((r, i): [number, number][] => (i % step === 0 ? [[normalQuantile((i + 0.5) / order.length), r / fit.sigma]] : [])),
    },
  };
}

/** Acklam's approximation, accurate to about 1e-9, which is ample for a chart. */
export function normalQuantile(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const poly = (k: number[], x: number) => k.reduce((s, v) => s * x + v, 0);
  if (p < 0.02425) return poly(c, Math.sqrt(-2 * Math.log(p))) / (poly(d, Math.sqrt(-2 * Math.log(p))) * Math.sqrt(-2 * Math.log(p)) + 1);
  if (p > 1 - 0.02425) return -normalQuantile(1 - p);
  const q = p - 0.5;
  return (poly(a, q * q) * q) / (poly(b, q * q) * q * q + 1);
}

export interface Alternative {
  column: string;
  /** Strength of the link on a 0 to 1 scale, alone and with this column held constant. */
  before: number;
  after: number;
  rows: number;
  reversed: boolean;
}

/** For each other column: what is left of a relationship once that column is held constant. */
export function alternatives(data: Dataset, outcomeName: string, factorName: string, candidates: string[]): Alternative[] {
  const outcome = toVariable(findColumn(data, outcomeName));
  const factor = toVariable(findColumn(data, factorName));
  if (outcome.group === 'category' && new Set(Array.from(outcome.codes).filter((_, i) => outcome.ok[i] === 1)).size !== 2) {
    throw invalid(`This check needs a number or a yes/no column as the outcome. "${outcomeName}" has more than two labels.`);
  }
  return candidates.flatMap((name): Alternative[] => {
    const control = toVariable(findColumn(data, name));
    const rows = Uint32Array.from({ length: data.rowCount }, (_, i) => i).filter((row) => outcome.ok[row] === 1 && factor.ok[row] === 1 && control.ok[row] === 1);
    try {
      const y = outcome.group === 'category' ? designTerms(outcome, rows)[0]!.values : pick(outcome.values, rows);
      const x = designTerms(factor, rows);
      const z = designTerms(control, rows);
      const alone = regress(x, y);
      const base = regress(z, y);
      const both = regress([...x, ...z], y);
      const partial = Math.max(0, (both.rSquared - base.rSquared) / (1 - base.rSquared));
      const reversed = x.length === 1 && alone.coefficients[1]!.value * both.coefficients[1]!.value < 0 && both.coefficients[1]!.p < 0.05;
      return [{ column: name, before: Math.sqrt(alone.rSquared), after: Math.sqrt(partial), rows: rows.length, reversed }];
    } catch {
      return []; // the column repeats the factor or does not vary, so it cannot be held constant
    }
  }).sort((a, b) => Number(b.reversed) - Number(a.reversed) || a.after - a.before - (b.after - b.before));
}
