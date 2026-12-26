import { z } from '@/core/zod';
import { AppError } from '@/core/errors';
import type { ColumnKind } from '@/core/project';
import { seededRandom } from '@/core/random';
import { findColumn, formatDate, selectRows, type Dataset } from '@/data/column';
import { describeFilters, filterSchema, matcher } from '@/data/view';
import { density, describeSorted, histogram, quantile } from '@/stats/describe';
import { leastSquares } from '@/stats/tests';
import { inOrder, completeRows, pick, sampleRows, toVariable, type Grouping, type Measure, type Variable } from './variables';

export const chartTypes = ['bar', 'line', 'scatter', 'histogram', 'density', 'box', 'violin', 'heatmap', 'area', 'bubble', 'pairs', 'parallel', 'pie', 'treemap', 'map'] as const;
export type ChartType = (typeof chartTypes)[number];
export const measures = ['count', 'mean', 'median', 'sum', 'missing'] as const;
export type MeasureName = (typeof measures)[number];

export const chartSpecSchema = z.object({
  type: z.enum(chartTypes),
  x: z.string(),
  y: z.string().nullable().default(null),
  color: z.string().nullable().default(null),
  measure: z.enum(measures).default('count'),
  bins: z.number().int().min(2).max(100).nullable().default(null),
  /** How bars of several colours are arranged. */
  layout: z.enum(['grouped', 'stacked', 'share']).optional(),
  sort: z.enum(['value', 'name']).optional(),
  /** The number shown by the size of a bubble. */
  size: z.string().nullable().optional(),
  /** All columns of charts that show many at once. */
  columns: z.array(z.string()).max(8).optional(),
  filters: z.array(filterSchema).max(10).optional(),
});
export type ChartSpec = z.infer<typeof chartSpecSchema>;

type Group = 'number' | 'category' | 'date';
const groupOf = (kind: ColumnKind): Group => (kind === 'number' || kind === 'date' ? kind : 'category');

/** What each chart needs. "y" and "color" list the accepted kinds; null means the setting is not used. */
export const chartNeeds: Record<ChartType, { label: string; use: string; x: Group[]; y: Group[] | null; yRequired: boolean; color: number }> = {
  bar: { label: 'Bar', use: 'Compare groups', x: ['category'], y: ['number', 'category', 'date'], yRequired: false, color: 6 },
  line: { label: 'Line', use: 'Follow a change over time or along a number', x: ['date', 'number'], y: ['number', 'category', 'date'], yRequired: false, color: 6 },
  scatter: { label: 'Scatter', use: 'See how two numbers relate, row by row', x: ['number', 'date'], y: ['number'], yRequired: true, color: 3 },
  histogram: { label: 'Histogram', use: 'See how values are spread', x: ['number', 'date'], y: null, yRequired: false, color: 0 },
  density: { label: 'Density', use: 'Compare the shape of a number between groups', x: ['number'], y: null, yRequired: false, color: 6 },
  box: { label: 'Box', use: 'Compare middle, spread and extremes between groups', x: ['category'], y: ['number'], yRequired: true, color: 0 },
  violin: { label: 'Violin', use: 'Compare full shapes between groups', x: ['category'], y: ['number'], yRequired: true, color: 0 },
  heatmap: { label: 'Heatmap', use: 'See which combinations are common', x: ['category', 'number', 'date'], y: ['category', 'number', 'date'], yRequired: true, color: 0 },
  area: { label: 'Area', use: 'Follow a total and its parts over time', x: ['date', 'number'], y: ['number', 'category', 'date'], yRequired: false, color: 6 },
  bubble: { label: 'Bubble', use: 'Compare three numbers at once, for a small number of rows', x: ['number'], y: ['number'], yRequired: true, color: 3 },
  pairs: { label: 'Pair plot', use: 'Look at several numbers against each other', x: ['number'], y: ['number'], yRequired: false, color: 3 },
  parallel: { label: 'Parallel lines', use: 'Follow each row across several numbers', x: ['number'], y: ['number'], yRequired: false, color: 3 },
  pie: { label: 'Pie', use: 'Show the parts of a whole, for a few groups', x: ['category'], y: ['number', 'category', 'date'], yRequired: false, color: 0 },
  treemap: { label: 'Treemap', use: 'Show the parts of a whole, for many groups', x: ['category'], y: ['number', 'category', 'date'], yRequired: false, color: 0 },
  map: { label: 'Map of points', use: 'Place rows by longitude (across) and latitude (second column)', x: ['number'], y: ['number'], yRequired: true, color: 3 },
};
/** Charts of one figure for each group or period. */
export const summarises = (type: ChartType) => ['bar', 'line', 'area', 'pie', 'treemap'].includes(type);
/** Charts whose parts add up to a whole, which only makes sense for counts and sums. */
export const addsUp = ({ type, color, layout }: Pick<ChartSpec, 'type' | 'color' | 'layout'>) =>
  ['area', 'pie', 'treemap'].includes(type) || (type === 'bar' && color !== null && layout !== undefined && layout !== 'grouped');
export const looksLikeCoordinates = (x: string, y: string) => /^(lon|lng|long|longitude)$|longitude|_lon$|_lng$/i.test(x) && /^lat$|latitude|_lat$/i.test(y);

/** Why this chart cannot be drawn with these columns, or null when it can. */
export function chartProblem(type: ChartType, x: ColumnKind, y: ColumnKind | null): string | null {
  const need = chartNeeds[type];
  const words: Record<Group, string> = { number: 'number', category: 'category', date: 'date' };
  const list = (groups: Group[]) => groups.map((g) => words[g]).join(' or ');
  if (!need.x.includes(groupOf(x))) return `Needs a ${list(need.x)} column across.`;
  if (need.yRequired && y === null) return `Needs a second column of type ${list(need.y!)}.`;
  if (need.yRequired && !need.y!.includes(groupOf(y!))) return `Needs a ${list(need.y!)} column as the second one.`;
  if (!need.y && y !== null) return 'Shows one column only.';
  return null;
}

/** Chart types that suit the chosen columns, best first, each with the reason. */
export function recommendCharts(x: ColumnKind, y: ColumnKind | null, groups = 2): { type: ChartType; reason: string }[] {
  const [a, b] = [groupOf(x), y && groupOf(y)];
  const options: { type: ChartType; reason: string }[] =
    b === null
      ? a === 'category'
        ? [{ type: 'bar', reason: 'Bar length makes group sizes easy to compare.' }]
        : a === 'date'
          ? [{ type: 'line', reason: 'Shows how many rows fall in each period.' }, { type: 'histogram', reason: 'Shows how dates are spread.' }]
          : [{ type: 'histogram', reason: 'Shows the spread, gaps and extremes of one number.' }, { type: 'density', reason: 'A smooth view of the same spread.' }]
      : a === 'category' && b === 'number'
        ? groups <= 8
          ? [{ type: 'box', reason: 'Shows the typical value and the spread, not only an average.' }, { type: 'violin', reason: 'Also reveals several peaks within a group.' }, { type: 'bar', reason: 'Simplest view of one figure per group.' }]
          : [{ type: 'bar', reason: 'With many groups, one figure each stays readable.' }, { type: 'box', reason: 'Adds the spread within each group.' }]
        : a === 'number' && b === 'number'
          ? [{ type: 'scatter', reason: 'Shows every row, so curves and unusual points are visible.' }, { type: 'heatmap', reason: 'Clearer than points when there are many rows.' }]
          : a === 'date' && b === 'number'
            ? [{ type: 'line', reason: 'Follows the figure from period to period.' }, { type: 'scatter', reason: 'Shows single rows behind the trend.' }]
            : [{ type: 'heatmap', reason: 'Shows how often each combination occurs.' }];
  return options.filter(({ type }) => chartProblem(type, x, y) === null);
}

/** The most suitable chart for one or two columns, putting them in a readable order. */
export function defaultChart(columns: { name: string; kind: ColumnKind }[]): ChartSpec {
  const order: Record<Group, number> = { date: 0, category: 1, number: 2 };
  const [x, y] = [...columns].sort((a, b) => order[groupOf(a.kind)] - order[groupOf(b.kind)]);
  const type = recommendCharts(x!.kind, y?.kind ?? null)[0]?.type ?? 'heatmap';
  return { type, x: x!.name, y: y?.name ?? null, color: null, measure: y && ['bar', 'line'].includes(type) && y.kind === 'number' ? 'median' : 'count', bins: null };
}

export type Shape =
  | { kind: 'bars'; labels: string[]; series: { name: string; values: (number | null)[] }[]; stacked?: boolean }
  | {
      kind: 'lines';
      time: boolean;
      series: { name: string; points: [number, number | null][]; dashed?: boolean; dots?: boolean }[];
      area: boolean;
      stacked?: boolean;
      /** A shaded range, such as an interval around a forecast. */
      band?: { name: string; points: [number, number, number][] };
      /** Vertical lines at moments worth pointing out. */
      marks?: { x: number; label: string }[];
    }
  | { kind: 'points'; time: boolean; series: { name: string; points: [x: number, y: number, size?: number][] }[]; line: { slope: number; intercept: number; from: number; to: number } | null; size?: { label: string; max: number }; geo?: boolean }
  | { kind: 'bins'; time: boolean; edges: number[]; counts: number[] }
  | { kind: 'boxes'; groups: { name: string; low: number; q1: number; median: number; q3: number; high: number; outliers: number[]; n: number }[] }
  | { kind: 'violins'; groups: { name: string; x: number[]; y: number[]; median: number; q1: number; q3: number; n: number }[] }
  | { kind: 'cells'; x: string[]; y: string[]; counts: number[][] }
  | { kind: 'parts'; as: 'pie' | 'treemap'; items: { name: string; value: number }[]; total: number }
  /** Several number columns at once, one list of values per row. */
  | { kind: 'columns'; as: 'pairs' | 'parallel'; columns: string[]; series: { name: string; rows: number[][] }[]; histograms: { edges: number[]; counts: number[] }[] };

export interface ChartData {
  title: string;
  xLabel: string;
  yLabel: string;
  shape: Shape;
  /** What was left out, grouped or sampled. */
  notes: string[];
  /** The one note without which the drawing would mislead. It is among the notes as well. */
  warning?: string;
  rowsUsed: number;
  rowsTotal: number;
  table: { columns: string[]; rows: (string | number | null)[][] };
}

const DAY = 86_400_000;
const pointLimit = 5000;
const plain = (value: number) => Number(value.toPrecision(5));
export const other = 'All other groups';

export function computeChart(all: Dataset, input: ChartSpec, seed = 1): ChartData {
  let data = all;
  const filters = input.filters ?? [];
  if (filters.length > 0) {
    const tests = filters.map((f) => matcher(all, f));
    data = selectRows(all, Uint32Array.from(all.rowIds.keys()).filter((row) => tests.every((test) => test(row))));
    if (data.rowCount === 0) throw new AppError('invalid-input', 'No row matches these filters.');
  }
  const need = chartNeeds[input.type];
  const spec = { ...input, y: need.y ? input.y : null, color: need.color ? input.color : null };
  const [xColumn, yColumn] = [findColumn(data, spec.x), spec.y === null ? null : findColumn(data, spec.y)];
  const problem = chartProblem(spec.type, xColumn.kind, yColumn?.kind ?? null);
  if (problem) throw new AppError('invalid-input', problem);
  const summarised = summarises(spec.type);
  if (addsUp(spec) && spec.measure !== 'count' && spec.measure !== 'sum') throw new AppError('invalid-input', 'Parts only add up for a number of rows or a sum. Choose one of those, or another chart.');
  if (summarised && spec.measure !== 'count') {
    if (!yColumn) throw new AppError('invalid-input', 'Choose the column to summarise.');
    if (spec.measure !== 'missing' && yColumn.kind !== 'number') throw new AppError('invalid-input', `"${yColumn.name}" is not a number column, so it has no ${spec.measure}.`);
  }

  const x = toVariable(xColumn);
  const y = yColumn && toVariable(yColumn);
  const color = spec.color === null ? null : toVariable(findColumn(data, spec.color));
  if (color && color.group !== 'category') throw new AppError('invalid-input', 'Colour can only show a category.');
  const notes: string[] = filters.length ? [`Only rows where ${describeFilters(filters)}: ${data.rowCount.toLocaleString('en')} of ${all.rowCount.toLocaleString('en')}.`] : [];
  if (spec.type === 'pairs' || spec.type === 'parallel') return manyColumns({ data, spec, notes, seed, rows: new Uint32Array() }, color && color.group === 'category' ? color : null, need.color, all.rowCount);
  // Missing values of y are the subject when counting them, and irrelevant when only counting rows.
  const needsY = y && !(summarised && (spec.measure === 'missing' || spec.measure === 'count'));
  let rows = needsY ? completeRows(x, y) : completeRows(x, x);
  if (color) rows = rows.filter((row) => color.ok[row] === 1);
  if (rows.length === 0) throw new AppError('invalid-input', 'No row has a value in every chosen column.');
  if (rows.length < data.rowCount) notes.push(`${(data.rowCount - rows.length).toLocaleString('en')} rows without a usable value in the chosen columns are left out.`);
  const base = { notes, rowsUsed: rows.length, rowsTotal: all.rowCount };
  const context: Context = { data, spec, rows, notes, seed };

  const series = color ? topGroups(color, rows, need.color, notes) : null;
  switch (spec.type) {
    case 'bar':
      return { ...base, ...bars(context, x as Grouping, y, series) };
    case 'line':
    case 'area':
      return { ...base, ...lines(context, x as Measure, y, series) };
    case 'scatter':
      return { ...base, ...scatter(context, x as Measure, y as Measure, series) };
    case 'histogram':
      return { ...base, ...bins(context, x as Measure) };
    case 'density':
      return { ...base, ...densities(context, x as Measure, series) };
    case 'box':
      return { ...base, ...boxes(context, x as Grouping, y as Measure) };
    case 'violin':
      return { ...base, ...violins(context, x as Grouping, y as Measure) };
    case 'heatmap':
      return { ...base, ...cells(context, x, y!) };
    case 'pie':
    case 'treemap':
      return { ...base, ...parts(context, x as Grouping, y) };
    case 'bubble':
    case 'map': {
      const drawn = positions(context, x as Measure, y as Measure, series);
      return { ...base, rowsUsed: drawn.used, ...drawn.chart };
    }
  }
}

interface Context {
  data: Dataset;
  spec: ChartSpec;
  rows: Uint32Array;
  notes: string[];
  seed: number;
}
type Drawn = Omit<ChartData, 'notes' | 'rowsUsed' | 'rowsTotal'>;
/** Maps each row to a position in "names". */
interface Groups {
  names: string[];
  of: (row: number) => number;
}

/** Keeps the largest groups and joins the rest, so colours and labels stay distinguishable. */
function topGroups(grouping: Grouping, rows: Uint32Array, limit: number, notes: string[]): Groups {
  const counts = new Float64Array(grouping.labels.length);
  for (const row of rows) counts[grouping.codes[row]!]!++;
  const used = [...counts.keys()].filter((code) => counts[code]! > 0).sort((a, b) => counts[b]! - counts[a]! || a - b);
  const kept = used.length > limit ? used.slice(0, limit - 1) : used;
  if (grouping.levels) {
    const place = inOrder(grouping);
    kept.sort((a, b) => place.indexOf(a) - place.indexOf(b));
  }
  const position = new Int32Array(grouping.labels.length).fill(kept.length);
  kept.forEach((code, i) => (position[code] = i));
  const names = kept.map((code) => grouping.labels[code]!);
  if (kept.length < used.length) {
    names.push(other);
    notes.push(`The ${used.length - kept.length} smallest groups of ${grouping.column} are shown together.`);
  }
  return { names, of: (row) => position[grouping.codes[row]!]! };
}

const measureLabel = ({ measure, y }: ChartSpec) =>
  ({ count: 'Number of rows', mean: `Mean of ${y}`, median: `Median of ${y}`, sum: `Sum of ${y}`, missing: `Share of ${y} missing (%)` })[measure];

/** Collects the rows of each cell, then reduces them to one figure. */
class Cells {
  private readonly rows: number[] = [];
  private readonly missing: number[] = [];
  private readonly values: number[][] = [];
  constructor(size: number, private readonly spec: ChartSpec, private readonly y: Variable | null) {
    for (let i = 0; i < size; i++) {
      this.rows.push(0);
      this.missing.push(0);
      this.values.push([]);
    }
  }
  add(cell: number, row: number) {
    this.rows[cell]!++;
    if (this.spec.measure === 'missing') this.missing[cell]! += 1 - this.y!.ok[row]!;
    else if (this.spec.measure !== 'count') this.values[cell]!.push((this.y as Measure).values[row]!);
  }
  figure(cell: number): number | null {
    const n = this.rows[cell]!;
    if (this.spec.measure === 'count') return n;
    if (n === 0) return null;
    if (this.spec.measure === 'missing') return (100 * this.missing[cell]!) / n;
    const values = this.values[cell]!;
    const sum = values.reduce((a, b) => a + b, 0);
    if (this.spec.measure === 'sum') return sum;
    return this.spec.measure === 'mean' ? sum / n : quantile(Float64Array.from(values).sort(), 0.5);
  }
}

function bars({ spec, rows, notes }: Context, x: Grouping, y: Variable | null, color: Groups | null): Drawn {
  const groups = topGroups(x, rows, 25, notes);
  const names = color?.names ?? [measureLabel(spec)];
  const stacked = color !== null && addsUp(spec);
  const collected = new Cells(groups.names.length * names.length, spec, y);
  for (const row of rows) collected.add(groups.of(row) * names.length + (color?.of(row) ?? 0), row);
  const at = (group: number, series: number) => collected.figure(group * names.length + series);
  // Largest first; the joined remainder always comes last.
  const order = groups.names.map((_, i) => i);
  const last = (i: number) => Number(groups.names[i] === other);
  if (spec.sort === 'name') order.sort((a, b) => last(a) - last(b) || byName.compare(groups.names[a]!, groups.names[b]!));
  else if (!color && !x.levels) order.sort((a, b) => last(a) - last(b) || (at(b, 0) ?? 0) - (at(a, 0) ?? 0));
  const whole = order.map((i) => names.reduce((sum, _, s) => sum + (at(i, s) ?? 0), 0));
  if (stacked && order.some((i) => names.some((_, s) => (at(i, s) ?? 0) < 0))) throw new AppError('invalid-input', 'Some sums are negative, so they cannot be stacked. Place the bars side by side.');
  const share = color !== null && spec.layout === 'share';
  const shown = (position: number, s: number) => {
    const value = at(order[position]!, s);
    return share ? (whole[position]! > 0 ? (100 * (value ?? 0)) / whole[position]! : null) : value;
  };
  const yLabel = share ? `Share of ${spec.measure === 'sum' ? spec.y : 'rows'} (%)` : measureLabel(spec);
  const labels = order.map((i) => groups.names[i]!);
  return {
    title: `${yLabel} by ${x.column}${spec.color ? ` and ${spec.color}` : ''}`,
    xLabel: x.column,
    yLabel,
    shape: { kind: 'bars', labels, series: names.map((name, s) => ({ name, values: order.map((_, i) => shown(i, s)) })), ...(stacked ? { stacked } : {}) },
    table: { columns: [x.column, ...names], rows: labels.map((label, i) => [label, ...names.map((_, s) => rounded(shown(i, s)))]) },
  };
}
const byName = new Intl.Collator('en', { numeric: true });
const rounded = (value: number | null) => (value === null ? null : plain(value));

type Period = 'day' | 'week' | 'month' | 'quarter' | 'year';
function periodFor(span: number): Period {
  const days = span / DAY;
  return days <= 100 ? 'day' : days <= 700 ? 'week' : days <= 3700 ? 'month' : days <= 15_000 ? 'quarter' : 'year';
}
function startOf(ms: number, period: Period): number {
  const date = new Date(ms);
  const [year, month] = [date.getUTCFullYear(), date.getUTCMonth()];
  if (period === 'day') return Math.floor(ms / DAY) * DAY;
  // 1970-01-05 was a Monday.
  if (period === 'week') return Math.floor((ms / DAY - 4) / 7) * 7 * DAY + 4 * DAY;
  return Date.UTC(year, period === 'year' ? 0 : period === 'quarter' ? month - (month % 3) : month);
}
function nextPeriod(ms: number, period: Period): number {
  const months = { month: 1, quarter: 3, year: 12 };
  if (period === 'day') return ms + DAY;
  if (period === 'week') return ms + 7 * DAY;
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months[period]);
}

function lines({ spec, rows, notes }: Context, x: Measure, y: Variable | null, color: Groups | null): Drawn {
  const time = x.group === 'date';
  const sorted = pick(x.values, rows).sort();
  const [min, max] = [sorted[0]!, sorted.at(-1)!];
  let positions: number[] = [];
  let keyOf: (value: number) => number;
  let unit = '';
  if (time) {
    const period = periodFor(max - min);
    unit = ` per ${period}`;
    for (let at = startOf(min, period); at <= max; at = nextPeriod(at, period)) positions.push(at);
    keyOf = (value) => startOf(value, period);
    if (startOf(min, period) < min || nextPeriod(positions.at(-1)!, period) - DAY > max) notes.push(`The first or last ${period} may be incomplete, which can look like a rise or fall.`);
    if (positions.length > 5000) throw new AppError('resource-limit', 'These dates span too many periods to draw.');
  } else {
    const distinct = [...new Set(sorted)];
    if (distinct.length <= 60) {
      positions = distinct;
      keyOf = (value) => value;
    } else {
      const step = (max - min) / 40;
      positions = Array.from({ length: 40 }, (_, i) => min + (i + 0.5) * step);
      keyOf = (value) => positions[Math.min(39, Math.floor((value - min) / step))]!;
      notes.push(`${x.column} is grouped into 40 equal ranges, each drawn at its middle.`);
    }
  }
  const index = new Map(positions.map((p, i) => [p, i]));
  const names = color?.names ?? [measureLabel(spec)];
  const collected = new Cells(positions.length * names.length, spec, y);
  for (const row of rows) collected.add(index.get(keyOf(x.values[row]!))! * names.length + (color?.of(row) ?? 0), row);
  const at = (i: number, s: number) => collected.figure(i * names.length + s);
  if (spec.measure !== 'count' && positions.some((_, i) => names.some((__, s) => at(i, s) === null))) notes.push('A gap in a line means there are no rows there. It does not mean zero.');
  const shown = time ? formatDate : plain;
  const area = spec.type === 'area';
  const stacked = area && names.length > 1;
  if (stacked && positions.some((_, i) => names.some((__, s) => (at(i, s) ?? 0) < 0))) throw new AppError('invalid-input', 'Some sums are negative, so they cannot be stacked. Choose a line chart.');
  // Parts can only be stacked where every part has a figure; no rows add nothing to a sum.
  const figure = (i: number, s: number) => (area && spec.measure === 'sum' ? (at(i, s) ?? 0) : at(i, s));
  return {
    title: `${measureLabel(spec)}${time ? unit : ` by ${x.column}`}${spec.color ? `, by ${spec.color}` : ''}`,
    xLabel: x.column,
    yLabel: measureLabel(spec),
    shape: { kind: 'lines', time, area, ...(stacked ? { stacked } : {}), series: names.map((name, s) => ({ name, points: positions.map((p, i) => [p, figure(i, s)]) })) },
    table: { columns: [x.column, ...names], rows: positions.map((p, i) => [shown(p), ...names.map((_, s) => rounded(figure(i, s)))]) },
  };
}

function parts({ spec, rows, notes }: Context, x: Grouping, y: Variable | null): Drawn {
  const pie = spec.type === 'pie';
  const groups = topGroups(x, rows, pie ? 6 : 40, notes);
  const collected = new Cells(groups.names.length, spec, y);
  for (const row of rows) collected.add(groups.of(row), row);
  const items = groups.names.map((name, i) => ({ name, value: collected.figure(i) ?? 0 }));
  if (items.some((i) => i.value < 0)) throw new AppError('invalid-input', 'Some sums are negative, so they are not parts of a whole. Choose a bar chart.');
  const total = items.reduce((sum, i) => sum + i.value, 0);
  if (total === 0) throw new AppError('invalid-input', 'Every group adds up to zero, so there is nothing to divide.');
  items.sort((a, b) => Number(a.name === other) - Number(b.name === other) || b.value - a.value);
  notes.push(pie ? 'Angles are harder to compare than lengths. Use bars when small differences matter.' : 'Areas are harder to compare than lengths. Use bars when small differences matter.');
  return {
    title: `${measureLabel(spec)} by ${x.column}`,
    xLabel: x.column,
    yLabel: measureLabel(spec),
    shape: { kind: 'parts', as: pie ? 'pie' : 'treemap', items, total },
    table: { columns: [x.column, measureLabel(spec), 'Share (%)'], rows: items.map((i) => [i.name, plain(i.value), plain((100 * i.value) / total)]) },
  };
}

/** Bubbles, and points on a map. */
function positions({ data, rows: complete, notes, spec, seed }: Context, x: Measure, y: Measure, color: Groups | null): { used: number; chart: Drawn } {
  const geo = spec.type === 'map';
  let rows = complete;
  let size: Measure | null = null;
  if (!geo) {
    const found = spec.size ? toVariable(findColumn(data, spec.size)) : null;
    if (!found) throw new AppError('invalid-input', 'Choose the number column that sets the size of the bubbles.');
    if (found.group !== 'number') throw new AppError('invalid-input', 'The size of a bubble can only show a number.');
    size = found;
    rows = rows.filter((row) => found.ok[row] === 1);
    if (rows.length < complete.length) notes.push(`${(complete.length - rows.length).toLocaleString('en')} rows without a value of ${found.column} are left out.`);
    if (rows.length === 0) throw new AppError('invalid-input', 'No row has a value in every chosen column.');
    if (rows.some((row) => found.values[row]! < 0)) throw new AppError('invalid-input', `"${found.column}" has negative values, which a size cannot show.`);
    notes.push(`The area of a bubble shows ${found.column}.`);
  } else {
    if (rows.some((row) => Math.abs(x.values[row]!) > 180 || Math.abs(y.values[row]!) > 90)) {
      throw new AppError('invalid-input', 'These are not coordinates in degrees. Longitude goes from −180 to 180 and latitude from −90 to 90.');
    }
    notes.push('Points are placed by their coordinates. There is no background map, because loading one would tell an outside server where your data is.');
  }
  const limit = geo ? pointLimit : 500;
  const shown = rows.length > limit ? sampleRows(rows.length, limit, seededRandom(seed)).map((i) => rows[i]!) : rows;
  if (shown.length < rows.length) notes.push(`A random ${limit.toLocaleString('en')} of ${rows.length.toLocaleString('en')} rows are drawn.`);
  const names = color?.names ?? [y.column];
  const series = names.map((name) => ({ name, points: [] as [number, number, number?][] }));
  for (const row of shown) series[color?.of(row) ?? 0]!.points.push(size ? [x.values[row]!, y.values[row]!, size.values[row]!] : [x.values[row]!, y.values[row]!]);
  const max = size ? shown.reduce((m, row) => Math.max(m, size.values[row]!), 0) : 0;
  return {
    used: rows.length,
    chart: {
      title: geo ? `Where the rows are${spec.color ? `, by ${spec.color}` : ''}` : `${y.column} against ${x.column}, sized by ${size!.column}`,
      xLabel: x.column,
      yLabel: y.column,
      shape: { kind: 'points', time: false, series, line: null, ...(size ? { size: { label: size.column, max } } : {}), ...(geo ? { geo } : {}) },
      table: {
        columns: [x.column, y.column, ...(size ? [size.column] : []), ...(spec.color ? [spec.color] : [])],
        rows: Array.from(shown.subarray(0, 200), (row) => [x.values[row]!, y.values[row]!, ...(size ? [size.values[row]!] : []), ...(color ? [color.names[color.of(row)]!] : [])]),
      },
    },
  };
}

/** The columns of a chart that shows several: those chosen, or the first few numbers. */
export function columnsShown(spec: ChartSpec, columns: { name: string; kind: ColumnKind }[]): string[] {
  const limit = spec.type === 'pairs' ? 4 : 8;
  const numbers = columns.filter((c) => c.kind === 'number').map((c) => c.name);
  const chosen = spec.columns ?? [...new Set([spec.x, ...(spec.y ? [spec.y] : []), ...numbers])].slice(0, spec.type === 'pairs' ? 3 : 6);
  return chosen.filter((name) => numbers.includes(name)).slice(0, limit);
}

function manyColumns({ data, spec, notes, seed }: Context, color: Grouping | null, colors: number, total: number): ChartData {
  const pairs = spec.type === 'pairs';
  const names = columnsShown(spec, data.columns);
  if (names.length < 2) throw new AppError('invalid-input', 'Choose at least two number columns.');
  const measures = names.map((name) => toVariable(findColumn(data, name)) as Measure);
  const rows = Uint32Array.from(data.rowIds.keys()).filter((row) => measures.every((m) => m.ok[row] === 1) && (!color || color.ok[row] === 1));
  if (rows.length === 0) throw new AppError('invalid-input', 'No row has a value in every chosen column.');
  if (rows.length < data.rowCount) notes.push(`${(data.rowCount - rows.length).toLocaleString('en')} rows without a value in every chosen column are left out.`);
  const groups = color ? topGroups(color, rows, colors, notes) : { names: ['All rows'], of: () => 0 };
  const limit = pairs ? 1000 : 400;
  const shown = rows.length > limit ? sampleRows(rows.length, limit, seededRandom(seed)).map((i) => rows[i]!) : rows;
  if (shown.length < rows.length) notes.push(`A random ${limit.toLocaleString('en')} of ${rows.length.toLocaleString('en')} rows are drawn.${pairs ? ' The bars on the diagonal use all of them.' : ''}`);
  if (!pairs) notes.push('Every line is one row. Each axis has its own scale. Drag along an axis to highlight the rows in that range.');
  const series = groups.names.map((name) => ({ name, rows: [] as number[][] }));
  for (const row of shown) series[groups.of(row)]!.rows.push(measures.map((m) => m.values[row]!));
  const sorted = measures.map((m) => pick(m.values, rows).sort());
  return {
    title: `${pairs ? 'Pairs of' : 'Rows across'} ${names.join(', ')}${spec.color ? `, by ${spec.color}` : ''}`,
    xLabel: '',
    yLabel: '',
    notes,
    rowsUsed: rows.length,
    rowsTotal: total,
    shape: { kind: 'columns', as: pairs ? 'pairs' : 'parallel', columns: names, series, histograms: pairs ? sorted.map((values) => histogram(values, 12)) : [] },
    table: summaryTable('Column', names, sorted),
  };
}

function scatter({ rows, notes, spec, seed }: Context, x: Measure, y: Measure, color: Groups | null): Drawn {
  const shown = rows.length > pointLimit ? sampleRows(rows.length, pointLimit, seededRandom(seed)).map((i) => rows[i]!) : rows;
  if (shown.length < rows.length) notes.push(`A random ${pointLimit.toLocaleString('en')} of ${rows.length.toLocaleString('en')} points are drawn. The fitted line uses all of them.`);
  const names = color?.names ?? [y.column];
  const series = names.map((name) => ({ name, points: [] as [number, number][] }));
  for (const row of shown) series[color?.of(row) ?? 0]!.points.push([x.values[row]!, y.values[row]!]);
  const values = pick(x.values, rows);
  const fit = color || x.group === 'date' ? null : leastSquares(values, pick(y.values, rows));
  const sorted = values.sort();
  if (fit) notes.push(`Dashed line: straight-line fit, ${y.column} = ${plain(fit.intercept)} ${fit.slope < 0 ? '−' : '+'} ${plain(Math.abs(fit.slope))} × ${x.column}.`);
  const time = x.group === 'date';
  return {
    title: `${y.column} against ${x.column}${spec.color ? `, by ${spec.color}` : ''}`,
    xLabel: x.column,
    yLabel: y.column,
    shape: { kind: 'points', time, series, line: fit && { slope: fit.slope, intercept: fit.intercept, from: sorted[0]!, to: sorted.at(-1)! } },
    table: {
      columns: [x.column, y.column, ...(spec.color ? [spec.color] : [])],
      rows: Array.from(shown.subarray(0, 200), (row) => [time ? formatDate(x.values[row]!) : x.values[row]!, y.values[row]!, ...(color ? [color.names[color.of(row)]!] : [])]),
    },
  };
}

function bins({ rows, spec }: Context, x: Measure): Drawn {
  const time = x.group === 'date';
  const { edges, counts } = histogram(pick(x.values, rows).sort(), spec.bins ?? undefined);
  const text = (value: number) => (time ? formatDate(value) : String(plain(value)));
  return {
    title: `Distribution of ${x.column}`,
    xLabel: x.column,
    yLabel: 'Number of rows',
    shape: { kind: 'bins', time, edges, counts },
    table: { columns: ['From', 'To', 'Number of rows'], rows: counts.map((n, i) => [text(edges[i]!), text(edges[i + 1]!), n]) },
  };
}

function valuesBy(groups: Groups, x: Measure, rows: Uint32Array): Float64Array[] {
  const lists = groups.names.map((): number[] => []);
  for (const row of rows) lists[groups.of(row)]!.push(x.values[row]!);
  return lists.map((list) => Float64Array.from(list).sort());
}

function densities({ rows, notes, spec }: Context, x: Measure, color: Groups | null): Drawn {
  const groups = color ?? { names: [x.column], of: () => 0 };
  const lists = valuesBy(groups, x, rows);
  const series = lists.flatMap((values, i) => {
    const curve = density(values);
    if (!curve) notes.push(`${groups.names[i]} has too few different values for a curve.`);
    return curve ? [{ name: groups.names[i]!, points: curve.x.map((at, j): [number, number] => [at, curve.y[j]!]) }] : [];
  });
  if (series.length === 0) throw new AppError('invalid-input', `"${x.column}" has too few different values for a smooth curve. Try a histogram.`);
  notes.push('Curves are smoothed, so they extend slightly beyond the smallest and largest values.');
  return {
    title: `Distribution of ${x.column}${spec.color ? ` by ${spec.color}` : ''}`,
    xLabel: x.column,
    yLabel: 'Density',
    shape: { kind: 'lines', time: false, area: series.length === 1, series },
    table: summaryTable(spec.color ?? 'Column', groups.names, lists),
  };
}

function summaryTable(first: string, names: string[], lists: Float64Array[]): ChartData['table'] {
  return {
    columns: [first, 'Rows', 'Minimum', 'Lower quartile', 'Median', 'Upper quartile', 'Maximum', 'Mean'],
    rows: lists.map((values, i) => {
      const s = describeSorted(values);
      return [names[i]!, s.count, ...[s.min, s.q1, s.median, s.q3, s.max, s.mean].map(plain)];
    }),
  };
}

function boxes({ rows, notes }: Context, x: Grouping, y: Measure): Drawn {
  const groups = topGroups(x, rows, 20, notes);
  const lists = valuesBy(groups, y, rows);
  let hidden = 0;
  const shape = lists.map((values, i) => {
    const [q1, median, q3] = [0.25, 0.5, 0.75].map((p) => quantile(values, p)) as [number, number, number];
    const reach = 1.5 * (q3 - q1);
    const inside = values.filter((v) => v >= q1 - reach && v <= q3 + reach);
    const outside = values.filter((v) => v < q1 - reach || v > q3 + reach);
    // The most extreme are always kept.
    const outliers = outside.length > 200 ? [...outside.subarray(0, 100), ...outside.subarray(-100)] : [...outside];
    hidden += outside.length - outliers.length;
    return { name: groups.names[i]!, low: inside[0] ?? q1, q1, median, q3, high: inside.at(-1) ?? q3, outliers, n: values.length };
  });
  notes.push('Boxes hold the middle half of the values. Lines reach the furthest value within 1.5 box heights; dots lie beyond and are not necessarily errors.');
  // A few extreme values can press every box flat. They are then named instead of drawn.
  const [low, high] = [Math.min(...shape.map((g) => g.low)), Math.max(...shape.map((g) => g.high))];
  const reach = 5 * (high - low);
  const far = lists.flatMap((values) => [...values.filter((v) => v < low - reach || v > high + reach)]);
  let warning: string | undefined;
  if (reach > 0 && far.length > 0) {
    for (const g of shape) g.outliers = g.outliers.filter((v) => v >= low - reach && v <= high + reach);
    const [from, to] = [Math.min(...far), Math.max(...far)].map((v) => plain(v).toLocaleString('en', { maximumFractionDigits: 20 }));
    warning = `Not drawn, so that the boxes stay readable: ${far.length === 1 ? `one extreme value of ${from}` : `${far.length.toLocaleString('en')} extreme values ${from === to ? `of ${from}` : `from ${from} to ${to}`}`}. Find out whether ${far.length === 1 ? 'it is an error' : 'they are errors'}.`;
    notes.unshift(warning);
  }
  if (hidden > 0) notes.push(`${hidden.toLocaleString('en')} less extreme dots are not drawn.`);
  return { title: `${y.column} by ${x.column}`, xLabel: x.column, yLabel: y.column, shape: { kind: 'boxes', groups: shape }, ...(warning === undefined ? {} : { warning }), table: summaryTable(x.column, groups.names, lists) };
}

function violins({ rows, notes }: Context, x: Grouping, y: Measure): Drawn {
  const groups = topGroups(x, rows, 12, notes);
  const lists = valuesBy(groups, y, rows);
  const shape = lists.flatMap((values, i) => {
    const curve = density(values, 80);
    if (!curve) notes.push(`${groups.names[i]} has too few different values for a shape.`);
    const at = (p: number) => quantile(values, p);
    return curve ? [{ name: groups.names[i]!, x: curve.x, y: curve.y, median: at(0.5), q1: at(0.25), q3: at(0.75), n: values.length }] : [];
  });
  if (shape.length === 0) throw new AppError('invalid-input', 'No group has enough different values for a shape. Try a box chart.');
  notes.push('Every shape has the same maximum width, so width does not show group size. The bar marks the middle half and the dot the median.');
  return { title: `${y.column} by ${x.column}`, xLabel: x.column, yLabel: y.column, shape: { kind: 'violins', groups: shape }, table: summaryTable(x.column, groups.names, lists) };
}

/** Categories keep their labels; numbers and dates are cut into equal ranges. */
function axisGroups(v: Variable, rows: Uint32Array, notes: string[]): Groups {
  if (v.group === 'category') return topGroups(v, rows, 20, notes);
  const { edges } = histogram(pick(v.values, rows).sort(), 15);
  const step = edges[1]! - edges[0]!;
  // Just enough decimals to tell neighbouring ranges apart.
  const decimals = Math.min(12, Math.max(0, Math.ceil(-Math.log10(step)) + 1));
  const text = (value: number) => (v.group === 'date' ? formatDate(value).slice(0, 10) : value.toFixed(decimals));
  const last = edges.length - 2;
  return { names: edges.slice(0, -1).map((e, i) => `${text(e)} to ${text(edges[i + 1]!)}`), of: (row) => Math.min(last, Math.max(0, Math.floor((v.values[row]! - edges[0]!) / step))) };
}

function cells({ rows, notes }: Context, x: Variable, y: Variable): Drawn {
  const [across, up] = [axisGroups(x, rows, notes), axisGroups(y, rows, notes)];
  const counts = up.names.map(() => new Array<number>(across.names.length).fill(0));
  for (const row of rows) counts[up.of(row)]![across.of(row)]!++;
  return {
    title: `Rows for each combination of ${x.column} and ${y.column}`,
    xLabel: x.column,
    yLabel: y.column,
    shape: { kind: 'cells', x: across.names, y: up.names, counts },
    table: { columns: [`${y.column} \\ ${x.column}`, ...across.names], rows: up.names.map((name, i) => [name, ...counts[i]!]) },
  };
}
