import type { Finding } from '@/core/finding';
import { seededRandom } from '@/core/random';
import { formatDate, selectRows, type Dataset } from '@/data/column';
import { quantile } from '@/stats/describe';
import { methods } from '@/stats/methods';
import { benjaminiHochberg } from '@/stats/multiple';
import { rank } from '@/stats/ranks';
import { anova, chiSquare, fisherExact, kruskalWallis, mannWhitney, pearson, spearman, spearmanOfRanks, type TestResult } from '@/stats/tests';
import type { ColumnProfile } from './profile';
import { findStructure } from './structure';
import {
  completeRows, crossTable, missingness, pick, sampleRows, splitBy, toVariable, unusable, type Grouping, type Measure, type Variable,
} from './variables';

export interface ExploreOptions {
  seed: number;
  sampleSize: number;
  maxColumns: number;
  part?: 'explore' | 'confirm';
}
export const exploreDefaults: ExploreOptions = { seed: 1, sampleSize: 20_000, maxColumns: 30 };

export interface Exploration {
  /** Every comparison made, including those that showed nothing. */
  findings: Finding[];
  /** Ids of the findings worth reading, best first. */
  discoveries: string[];
  tests: number;
  passed: number;
  /** Rank correlations between number columns. */
  matrix: { columns: string[]; values: (number | null)[][] };
  skipped: { column: string; reason: string }[];
  sample: { rows: number; total: number; seed: number } | null;
}

/** Below this strength a relationship is too weak to report, however small its p-value. */
export const weakest = 0.1;
export const falseDiscoveryRate = 0.05;
export const family = 'All tests in this exploration';

interface Candidate {
  finding: Finding;
  /** Common 0 to 1 scale across methods, corrected for chance where the raw effect is not. */
  strength: number;
  doubtful: boolean;
  tests: TestResult[];
  /** Chooses the final wording once adjusted p-values are known. */
  settle?: (adjusted: number[]) => void;
}

const round = (value: number) => Number(value.toPrecision(4));
const share = (part: number, total: number) => `${((100 * part) / total).toFixed(1)}%`;

export async function explore(
  data: Dataset, profiles: ColumnProfile[], version: string, options: ExploreOptions, tick: (label: string, fraction: number) => Promise<void>,
): Promise<Exploration> {
  const total = data.rowCount;
  const sampled = total > options.sampleSize;
  const used = sampled ? selectRows(data, sampleRows(total, options.sampleSize, seededRandom(options.seed))) : data;
  const skipped: Exploration['skipped'] = [];
  const kept = profiles.flatMap((profile, i) => {
    const reason = unusable(profile);
    if (reason) skipped.push({ column: profile.name, reason });
    return reason ? [] : [{ profile, column: used.columns[i]! }];
  });
  for (const { profile } of kept.splice(options.maxColumns)) {
    skipped.push({ column: profile.name, reason: `Only the first ${options.maxColumns} usable columns are compared.` });
  }
  const targets = new Set(kept.filter((k) => k.profile.roles.some((r) => r.role === 'target')).map((k) => k.profile.name));
  const missingShare = new Map(kept.map(({ profile: p }) => [p.name, (p.missing + p.unreadable) / p.rows]));
  const variables: Variable[] = [
    ...kept.map((k) => toVariable(k.column)),
    // Whether a value is missing can itself depend on other columns, which matters when cleaning.
    ...kept.filter(({ profile: p }) => p.missing / p.rows >= 0.02 && p.missing < p.rows).slice(0, 10).map((k) => missingness(k.column)),
  ];
  const numbers = variables.filter((v): v is Measure => v.group === 'number');
  const matrix: Exploration['matrix'] = {
    columns: numbers.map((v) => v.column),
    values: numbers.map((_, i) => numbers.map((__, j) => (i === j ? 1 : null))),
  };

  const candidates: Candidate[] = [];
  const pairs = variables.flatMap((a, i) => variables.slice(i + 1).map((b) => [a, b] as const)).filter(([a, b]) => a.column !== b.column);
  for (const [i, [a, b]] of pairs.entries()) {
    if (i % 5 === 0) await tick('Comparing columns', i / pairs.length);
    const rows = completeRows(a, b);
    if (rows.length < 10) continue;
    const scope: Finding['scope'] = {
      rowsUsed: rows.length,
      rowsTotal: total,
      excludedMissing: used.rowCount - rows.length,
      ...(sampled ? { sampledWithSeed: options.seed } : {}),
      ...(options.part ? { part: options.part } : {}),
    };
    const candidate = compare(a, b, rows, scope, version, targets);
    if (!candidate) continue;
    candidates.push(candidate);
    if (a.group === 'number' && b.group === 'number') {
      const [x, y] = [matrix.columns.indexOf(a.column), matrix.columns.indexOf(b.column)];
      matrix.values[x]![y] = matrix.values[y]![x] = candidate.tests[0]!.effect.value;
    }
  }

  // Every p-value that was calculated is corrected together, including those of unremarkable pairs.
  const adjusted = benjaminiHochberg(candidates.flatMap((c) => c.tests.map((t) => t.p)));
  let next = 0;
  const worthwhile: Candidate[] = [];
  for (const candidate of candidates) {
    const own = adjusted.slice(next, (next += candidate.tests.length));
    if (own.length) {
      candidate.finding.test!.pAdjusted = own[0]!;
      candidate.settle?.(own);
    }
    const { finding, strength, doubtful } = candidate;
    const { rowsUsed } = finding.scope;
    const precision = Math.max(0, 1 - 1.96 / Math.sqrt(Math.max(4, rowsUsed) - 3));
    const complete = finding.variables.reduce((product, name) => product * (1 - missingShare.get(name)!), 1);
    finding.importance = Math.min(1, candidate.strength * precision * Math.sqrt(complete) * (doubtful ? 0.6 : 1));
    const clear = finding.test ? finding.test.pAdjusted! < falseDiscoveryRate && strength >= weakest : strength >= Math.max(0.3, 4 / Math.sqrt(rowsUsed));
    if (clear) worthwhile.push(candidate);
    else finding.title = `No clear relationship between ${finding.variables.join(' and ')}`;
  }
  const shapes = describeShapes(kept.map((k) => k.profile), targets, version);
  await tick('Looking for groups', 1);
  const structure = findStructure(numbers.filter((v) => kept.some((k) => k.profile.name === v.column && k.profile.distinct > 5)), total, options.seed, version, {
    ...(sampled ? { sampledWithSeed: options.seed } : {}),
    ...(options.part ? { part: options.part } : {}),
  });
  const findings = [...candidates.map((c) => c.finding), ...shapes, ...structure];
  return {
    findings,
    discoveries: order([...worthwhile.map((c) => c.finding), ...shapes, ...structure]),
    tests: adjusted.length,
    passed: adjusted.filter((p) => p < falseDiscoveryRate).length,
    matrix,
    skipped,
    sample: sampled ? { rows: used.rowCount, total, seed: options.seed } : null,
  };
}

/** Best first, holding back findings about columns that already appeared, so one column does not fill the list. */
function order(findings: Finding[]): string[] {
  const left = [...findings];
  const seen = new Map<string, number>();
  const result: string[] = [];
  const value = (f: Finding) => f.importance * f.variables.reduce((product, name) => product * 0.85 ** (seen.get(name) ?? 0), 1);
  while (left.length) {
    const best = left.reduce((a, b) => (value(b) > value(a) ? b : a));
    left.splice(left.indexOf(best), 1);
    best.variables.forEach((name) => seen.set(name, (seen.get(name) ?? 0) + 1));
    result.push(best.id);
  }
  return result;
}

const label = (v: Variable) => (v.group === 'category' && v.missingness ? `missing ${v.column}` : v.column);

function compare(a: Variable, b: Variable, rows: Uint32Array, scope: Finding['scope'], version: string, targets: Set<string>): Candidate | null {
  const base = { id: `${label(a)} × ${label(b)}`, variables: [a.column, b.column], scope, importance: 0, datasetVersion: version };
  const candidate =
    a.group === 'category'
      ? b.group === 'category' ? twoGroupings(a, b, rows, base) : b.group === 'date' ? overTime(a, b, rows, base) : byGroup(b, a, rows, base)
      : b.group === 'category'
        ? a.group === 'date' ? overTime(b, a, rows, base) : byGroup(a, b, rows, base)
        : a.group === 'date' && b.group === 'date' ? null
          : a.group === 'date' ? trend(b, a, rows, base)
            : b.group === 'date' ? trend(a, b, rows, base) : twoNumbers(a, b, rows, base);
  const target = [a, b].find((v) => targets.has(v.column) && !(v.group === 'category' && v.missingness));
  const other = target === a ? b : a;
  if (candidate && target && candidate.strength >= 0.95 && candidate.finding.test && !(other.group === 'category' && other.missingness)) {
    const settle = candidate.settle;
    candidate.settle = (p) => {
      settle?.(p);
      Object.assign(candidate.finding, { kind: 'heuristic', type: 'leakage', title: `${other.column} almost determines ${target.column}` });
      candidate.finding.limitations.unshift(
        `If ${other.column} is only known after ${target.column}, using it to predict ${target.column} would give results that look excellent but fail in practice. The data alone cannot show this.`,
      );
    };
  }
  return candidate;
}
type Common = Pick<Finding, 'id' | 'variables' | 'scope' | 'importance' | 'datasetVersion'>;

function fromTest(result: TestResult, common: Common, type: string, title: string, evidence: Finding['evidence']): Finding {
  const info = methods[result.method];
  return {
    ...common,
    kind: 'inference',
    type,
    title,
    method: { id: result.method, version: '1', parameters: { confidence: result.confidence } },
    evidence,
    effect: result.effect,
    test: { statistic: result.statistic.value, ...(result.df ? { df: result.df } : {}), p: result.p, family },
    assumptions: info.assumptions.map((statement) => ({ statement, status: 'not-checked' })),
    limitations: [...info.limitations, ...result.warnings],
    nextActions: [{ label: 'See the chart', actionId: 'chart' }],
  };
}

interface Prepared {
  values: Float64Array;
  sorted: Float64Array;
  ranks: Float64Array;
}
const prepared = new WeakMap<Measure, Prepared>();

/** Sorting and ranking dominate the running time, so columns without gaps keep the result for their next comparison. */
function prepare(measure: Measure, rows: Uint32Array): Prepared {
  const known = prepared.get(measure);
  if (known?.values.length === rows.length) return known;
  const values = pick(measure.values, rows);
  const result = { values, sorted: Float64Array.from(values).sort(), ranks: rank(values).ranks };
  if (rows.length === measure.values.length) prepared.set(measure, result);
  return result;
}

function twoNumbers(a: Measure, b: Measure, rows: Uint32Array, common: Common): Candidate | null {
  const [p, q] = [prepare(a, rows), prepare(b, rows)];
  const [x, y] = [p.values, q.values];
  const monotonic = spearmanOfRanks(p.ranks, q.ranks);
  const linear = pearson(x, y);
  if (!monotonic || !linear) return null;
  const rho = monotonic.effect.value;
  const finding = fromTest(monotonic, common, 'relationship', rho > 0 ? `${b.column} tends to rise with ${a.column}` : `${b.column} tends to fall as ${a.column} rises`, [
    { label: 'Spearman correlation (steady rise or fall)', value: round(rho) },
    { label: 'Pearson correlation (straight line)', value: round(linear.effect.value) },
  ]);
  const candidate: Candidate = { finding, strength: Math.abs(rho), doubtful: false, tests: [monotonic] };
  if (Math.abs(linear.effect.value) >= 0.98) {
    candidate.strength = Math.abs(linear.effect.value);
    Object.assign(finding, { kind: 'heuristic', type: 'redundant', title: `${a.column} and ${b.column} carry almost the same information` });
    return candidate;
  }
  // A curve that rises and then falls has no overall direction, so its shape is tested separately, both ways.
  const curves = rows.length < 50 ? [] : [curve(a, b, p, q), curve(b, a, q, p)].filter((c) => c !== null);
  candidate.tests.push(...curves.map((c) => c.test));
  candidate.settle = (adjusted) => {
    const index = curves.reduce((best, c, i) => (adjusted[i + 1]! < falseDiscoveryRate && c.explained > (curves[best]?.explained ?? 0) ? i : best), -1);
    const best = curves[index];
    if (!best || best.explained - rho * rho < 0.1) return;
    candidate.strength = Math.sqrt(best.explained);
    const { id, scope, variables, importance, datasetVersion } = finding;
    Object.assign(
      finding,
      fromTest(best.test, { id, scope, variables, importance, datasetVersion }, 'curve', `${best.of} follows a curve across ${best.across}`, [
        ...finding.evidence,
        { label: `Variation in ${best.of} explained by ten ranges of ${best.across}`, value: `${(100 * best.explained).toFixed(1)}%` },
        ...best.medians,
      ]),
    );
    finding.test!.pAdjusted = adjusted[index + 1]!;
    finding.limitations.push('Ranks were used so that extreme values do not dominate. The curve is described by ten ranges, not by a formula.');
  };
  return candidate;
}

/** Tests whether ranks of y differ between ten equal-sized ranges of x. */
function curve(across: Measure, of: Measure, { values: x, sorted }: Prepared, { values: y, ranks }: Prepared) {
  const cuts = [...new Set(Array.from({ length: 9 }, (_, i) => quantile(sorted, (i + 1) / 10)))];
  const groups = Array.from({ length: cuts.length + 1 }, () => ({ ranks: [] as number[], values: [] as number[] }));
  x.forEach((value, i) => {
    let bin = 0;
    while (bin < cuts.length && value > cuts[bin]!) bin++;
    groups[bin]!.ranks.push(ranks[i]!);
    groups[bin]!.values.push(y[i]!);
  });
  const filled = groups.filter((g) => g.ranks.length > 1);
  const test = filled.length < 4 ? null : anova(filled.map((g) => Float64Array.from(g.ranks)));
  if (!test) return null;
  const median = (g: (typeof filled)[number]) => round(quantile(Float64Array.from(g.values).sort(), 0.5));
  const middle = filled[Math.floor(filled.length / 2)]!;
  return {
    across: across.column,
    of: of.column,
    test,
    // Corrected for the number of ranges, which alone explain some variation by chance.
    explained: Math.max(0, 1 - ((1 - test.effect.value) * (test.n - 1)) / (test.n - filled.length)),
    medians: [
      { label: `Median ${of.column} at the lowest ${across.column}`, value: median(filled[0]!) },
      { label: `Median ${of.column} in the middle`, value: median(middle) },
      { label: `Median ${of.column} at the highest ${across.column}`, value: median(filled.at(-1)!) },
    ],
  };
}

function byGroup(measure: Measure, grouping: Grouping, rows: Uint32Array, common: Common): Candidate | null {
  const groups = splitBy(measure, grouping, rows);
  if (groups.length < 2) return null;
  const two = groups.length === 2;
  const result = two ? mannWhitney(groups[0]!.values, groups[1]!.values) : kruskalWallis(groups.map((g) => g.values));
  if (!result) return null;
  const medians = groups
    .map((g) => ({ label: g.label, n: g.values.length, median: quantile(Float64Array.from(g.values).sort(), 0.5) }))
    .sort((p, q) => q.median - p.median);
  const shown = medians.length > 6 ? [...medians.slice(0, 3), ...medians.slice(-3)] : medians;
  const title = grouping.missingness
    ? `${measure.column} differs where ${grouping.column} is missing`
    : `${measure.column} differs between groups of ${grouping.column}`;
  const finding = fromTest(result, common, grouping.missingness ? 'missingness' : 'groups', title, shown.map((m) => ({ label: `Median ${measure.column}, ${m.label} (${m.n} rows)`, value: round(m.median) })));
  if (grouping.missingness) finding.limitations.push(missingAdvice(grouping.column));
  const [n, k] = [result.n, groups.length];
  return {
    finding,
    strength: two ? Math.abs(result.effect.value) : Math.sqrt(Math.max(0, (result.statistic.value - k + 1) / (n - k))),
    doubtful: groups.some((g) => g.values.length < 5),
    tests: [result],
  };
}

const missingAdvice = (column: string) => `Because the gaps in ${column} are not random, filling them or removing those rows could distort results.`;

function twoGroupings(a: Grouping, b: Grouping, rows: Uint32Array, common: Common): Candidate | null {
  const table = crossTable(a, b, rows);
  if (table.a.length < 2 || table.b.length < 2) return null;
  const { counts } = table;
  const { strength, smallest, cell } = association(counts);
  const exact = counts.length === 2 && counts[0]!.length === 2 && smallest < 5;
  const result = exact ? fisherExact(counts as [[number, number], [number, number]]) : chiSquare(counts);
  if (!result) return null;
  const [i, j] = cell;
  const inRow = counts[i]!.reduce((s, n) => s + n, 0);
  const inColumn = counts.reduce((s, r) => s + r[j]!, 0);
  const type = a.missingness || b.missingness ? 'missingness' : strength >= 0.98 ? 'redundant' : 'association';
  const say = (v: Grouping, value: string) => `${v.column} is ${value}`;
  const title =
    a.missingness && b.missingness
      ? `Gaps in ${a.column} and ${b.column} are linked`
      : a.missingness || b.missingness
        ? `Gaps in ${a.missingness ? a.column : b.column} depend on ${a.missingness ? b.column : a.column}`
        : type === 'redundant'
          ? `${a.column} and ${b.column} carry almost the same information`
          : `${a.column} and ${b.column} are linked`;
  const finding = fromTest(result, common, type, title, [
    { label: `${say(b, table.b[j]!)}, when ${say(a, table.a[i]!)}`, value: share(counts[i]![j]!, inRow) },
    { label: `${say(b, table.b[j]!)}, in all rows compared`, value: share(inColumn, rows.length) },
  ]);
  if (type === 'redundant') finding.kind = 'heuristic';
  if (a.missingness) finding.limitations.push(missingAdvice(a.column));
  if (b.missingness) finding.limitations.push(missingAdvice(b.column));
  return { finding, strength, doubtful: !exact && result.warnings.length > 0, tests: [result] };
}

/** Bias-corrected Cramér's V, the smallest expected count, and the cell furthest above expectation. */
function association(counts: number[][]): { strength: number; smallest: number; cell: [number, number] } {
  const rowSums = counts.map((r) => r.reduce((s, n) => s + n, 0));
  const columnSums = counts[0]!.map((_, j) => counts.reduce((s, r) => s + r[j]!, 0));
  const n = rowSums.reduce((s, v) => s + v, 0);
  let [chi, smallest, furthest] = [0, Infinity, -Infinity];
  let cell: [number, number] = [0, 0];
  counts.forEach((r, i) =>
    r.forEach((observed, j) => {
      const expected = (rowSums[i]! * columnSums[j]!) / n;
      const gap = (observed - expected) / Math.sqrt(expected);
      chi += gap * gap;
      smallest = Math.min(smallest, expected);
      if (gap > furthest) [furthest, cell] = [gap, [i, j]];
    }),
  );
  const [r, c] = [rowSums.length, columnSums.length];
  const phi = Math.max(0, chi / n - ((r - 1) * (c - 1)) / (n - 1));
  const size = Math.min(r - (r - 1) ** 2 / (n - 1), c - (c - 1) ** 2 / (n - 1)) - 1;
  return { strength: size > 0 ? Math.min(1, Math.sqrt(phi / size)) : 0, smallest, cell };
}

const timeLimits = [
  'Rows close in time often resemble each other, so an ordinary test would be misleading. This is a description, not a test.',
  'A change over time does not show what caused it.',
];

function trend(measure: Measure, time: Measure, rows: Uint32Array, common: Common): Candidate | null {
  const [t, y] = [pick(time.values, rows), pick(measure.values, rows)];
  const result = spearman(t, y);
  if (!result) return null;
  const rho = result.effect.value;
  const sorted = Float64Array.from(t).sort();
  const [first, last] = [quantile(sorted, 1 / 3), quantile(sorted, 2 / 3)];
  const median = (keep: (time: number) => boolean) => round(quantile(y.filter((_, i) => keep(t[i]!)).sort(), 0.5));
  return {
    finding: {
      ...common,
      kind: 'measurement',
      type: 'trend',
      title: `${measure.column} ${rho > 0 ? 'rises' : 'falls'} over time (${time.column})`,
      method: { id: 'spearman', version: '1', parameters: {} },
      evidence: [
        { label: 'Spearman correlation with time', value: round(rho) },
        { label: `Median up to ${formatDate(first)}`, value: median((v) => v <= first) },
        { label: `Median from ${formatDate(last)}`, value: median((v) => v >= last) },
      ],
      effect: { name: 'Spearman correlation', value: rho },
      assumptions: [],
      limitations: timeLimits,
      nextActions: [{ label: 'See the chart', actionId: 'chart' }],
    },
    strength: Math.abs(rho),
    doubtful: false,
    tests: [],
  };
}

function overTime(grouping: Grouping, time: Measure, rows: Uint32Array, common: Common): Candidate | null {
  const sorted = pick(time.values, rows).sort();
  const cuts = [...new Set([1, 2, 3, 4].map((i) => quantile(sorted, i / 5)))];
  const codes = time.values.map((value) => cuts.filter((cut) => value > cut).length);
  const starts = [sorted[0]!, ...cuts].map(formatDate);
  const periods: Grouping = { column: time.column, group: 'category', codes, labels: starts.map((s, i) => `period ${i + 1}, from ${s}`), ok: time.ok, missingness: false };
  const table = crossTable(periods, grouping, rows);
  if (table.a.length < 2 || table.b.length < 2) return null;
  const { strength, cell, smallest } = association(table.counts);
  const [i, j] = cell;
  const inRow = table.counts[i]!.reduce((s, n) => s + n, 0);
  return {
    finding: {
      ...common,
      kind: 'measurement',
      type: 'trend',
      title: grouping.missingness ? `Gaps in ${grouping.column} are concentrated in time (${time.column})` : `The mix of ${grouping.column} changes over time (${time.column})`,
      method: { id: 'cramers-v', version: '1', parameters: { periods: table.a.length } },
      evidence: [
        { label: `${grouping.column} is ${table.b[j]}, in ${table.a[i]}`, value: share(table.counts[i]![j]!, inRow) },
        { label: `${grouping.column} is ${table.b[j]}, overall`, value: share(table.counts.reduce((s, r) => s + r[j]!, 0), rows.length) },
      ],
      effect: { name: "Cramér's V, corrected for chance", value: strength },
      assumptions: [],
      limitations: timeLimits,
      nextActions: [{ label: 'See the chart', actionId: 'chart' }],
    },
    strength,
    doubtful: smallest < 5,
    tests: [],
  };
}

/** Rules of thumb about single columns. They rank below clear relationships. */
function describeShapes(profiles: ColumnProfile[], targets: Set<string>, version: string): Finding[] {
  return profiles.flatMap((p): Finding[] => {
    const present = p.numeric?.count ?? p.rows - p.missing - p.unreadable;
    const common = {
      variables: [p.name],
      kind: 'heuristic' as const,
      scope: { rowsUsed: present, rowsTotal: p.rows, excludedMissing: p.rows - present },
      assumptions: [],
      nextActions: [{ label: 'See the chart', actionId: 'chart' }],
      datasetVersion: version,
    };
    const { numeric, top } = p;
    if (numeric && present >= 30 && Math.abs(numeric.skewness) > 2) {
      return [
        {
          ...common,
          id: `shape:${p.name}`,
          type: 'skew',
          title: `${p.name} has a long tail of ${numeric.skewness > 0 ? 'high' : 'low'} values`,
          method: { id: 'skewness', version: '1', parameters: { threshold: 2 } },
          evidence: [
            { label: 'Skewness (0 is symmetric)', value: round(numeric.skewness) },
            { label: 'Mean', value: round(numeric.mean) },
            { label: 'Median', value: round(numeric.median) },
          ],
          importance: 0.15,
          limitations: ['The mean is pulled towards the tail, so the median describes a typical value better. A long tail is often natural, for example in incomes or prices.'],
        },
      ];
    }
    if (targets.has(p.name) && top && p.kind !== 'number' && top[0]!.count / present >= 0.8) {
      return [
        {
          ...common,
          id: `balance:${p.name}`,
          type: 'imbalance',
          title: `${p.name} is mostly "${top[0]!.value}"`,
          method: { id: 'largest-share', version: '1', parameters: { threshold: 0.8 } },
          evidence: [{ label: `Share of "${top[0]!.value}"`, value: share(top[0]!.count, present) }],
          importance: 0.3,
          limitations: ['A model that always predicts the most common value would seem accurate. Compare against that baseline.'],
        },
      ];
    }
    return [];
  });
}
