import { AppError } from '@/core/errors';
import { cellText, findColumn, type Column, type Dataset } from '@/data/column';
import { quote } from '@/data/export';
import { figureMeasures, summarise, type FigureMeasure } from './figure';

export const dateSteps = { year: 'Year', quarter: 'Quarter', month: 'Month', day: 'Day' } as const;
export type DateStep = keyof typeof dateSteps;
export const shareOf = { none: 'The figures themselves', row: 'Share of each row', column: 'Share of each column', all: 'Share of everything' } as const;
export type ShareOf = keyof typeof shareOf;

export interface PivotRequest {
  rows: string[];
  column: string | null;
  measure: FigureMeasure;
  value: string | null;
  dates: DateStep;
  share: ShareOf;
}
export interface Cell {
  /** Null when no row has a value here, which is not the same as zero. */
  value: number | null;
  rows: number;
}
export interface Pivot {
  rowNames: string[];
  columnName: string | null;
  columns: string[];
  rows: { labels: string[]; cells: Cell[]; total: Cell }[];
  totals: Cell[];
  total: Cell;
  /** Rows without a value to summarise. */
  leftOut: number;
}

export const limits = { rows: 500, columns: 40 };
const missing = 'Missing';

/** Text and rank of the group each row belongs to. */
function grouping(column: Column, step: DateStep): (row: number) => { label: string; order: number | string } {
  if (column.kind === 'date') {
    return (row) => {
      if (column.valid[row] !== 1) return { label: missing, order: Infinity };
      const iso = new Date(column.values[row]!).toISOString();
      const label = step === 'year' ? iso.slice(0, 4) : step === 'month' ? iso.slice(0, 7) : step === 'day' ? iso.slice(0, 10) : `${iso.slice(0, 4)} Q${Math.ceil(Number(iso.slice(5, 7)) / 3)}`;
      return { label, order: label };
    };
  }
  return (row) => {
    const label = cellText(column, row);
    if (label === null) return { label: missing, order: Infinity };
    return { label, order: column.kind === 'number' ? column.values[row]! : label };
  };
}
const byOrder = (a: number | string, b: number | string) =>
  a === Infinity ? (b === Infinity ? 0 : 1) : b === Infinity ? -1 : typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), 'en', { numeric: true });

/** Totals are calculated from the rows themselves, so a total average is not an average of averages. */
export function computePivot(data: Dataset, request: PivotRequest): Pivot {
  const { measure, value, share } = request;
  const names = [...new Set(request.rows)];
  if (names.length === 0) throw new AppError('invalid-input', 'Choose a column for the rows of the table.');
  const source = measure === 'count' ? null : findColumn(data, value ?? '');
  if (source && source.kind !== 'number') throw new AppError('invalid-input', `"${value}" does not hold numbers, so it has no ${figureMeasures[measure].toLowerCase()}.`);
  if (share !== 'none' && measure !== 'count' && measure !== 'sum') throw new AppError('invalid-input', 'Only counts and totals can be shown as shares.');
  const across = request.column === null || names.includes(request.column) ? null : request.column;
  const rowGroups = names.map((name) => grouping(findColumn(data, name), request.dates));
  const columnGroup = across === null ? null : grouping(findColumn(data, across), request.dates);

  const rows = new Map<string, { labels: string[]; orders: (number | string)[]; cells: Map<string, number[]> }>();
  const columns = new Map<string, number | string>();
  let leftOut = 0;
  for (let i = 0; i < data.rowCount; i++) {
    if (source && !(source.valid[i] === 1 && Number.isFinite(source.values[i]))) {
      leftOut++;
      continue;
    }
    const groups = rowGroups.map((g) => g(i));
    const key = JSON.stringify(groups.map((g) => g.label));
    let row = rows.get(key);
    if (!row) {
      if (rows.size >= limits.rows) throw new AppError('resource-limit', `More than ${limits.rows} rows would be needed. Choose a column with fewer different values, or create ranges of it under Clean.`);
      rows.set(key, (row = { labels: groups.map((g) => g.label), orders: groups.map((g) => g.order), cells: new Map() }));
    }
    const column = columnGroup ? columnGroup(i) : { label: '', order: 0 };
    if (!columns.has(column.label)) {
      if (columns.size >= limits.columns) throw new AppError('resource-limit', `More than ${limits.columns} columns would be needed. Use "${across}" for the rows instead, or create ranges of it under Clean.`);
      columns.set(column.label, column.order);
    }
    const cell = row.cells.get(column.label);
    if (cell) cell.push(source ? source.values[i]! : 1);
    else row.cells.set(column.label, [source ? source.values[i]! : 1]);
  }

  const order = [...columns].sort((a, b) => byOrder(a[1], b[1])).map(([label]) => label);
  const sorted = [...rows.values()].sort((a, b) => a.orders.reduce<number>((result, o, k) => result || byOrder(o, b.orders[k]!), 0));
  // Nobody counted is a true zero. An average of nobody does not exist.
  const cell = (values: number[]): Cell => ({ value: values.length ? summarise(values, measure) : measure === 'count' ? 0 : null, rows: values.length });
  const all = (lists: number[][]) => cell(lists.flat());
  const raw = sorted.map((row) => ({ labels: row.labels, cells: order.map((c) => cell(row.cells.get(c) ?? [])), total: all([...row.cells.values()]) }));
  const totals = order.map((c) => all(sorted.map((row) => row.cells.get(c) ?? [])));
  const total = all(sorted.flatMap((row) => [...row.cells.values()]));
  const part = (c: Cell, whole: Cell): Cell => ({ rows: c.rows, value: c.value === null || !whole.value ? null : c.value / whole.value });
  const base = { rowNames: names, columnName: across, columns: order, leftOut };
  if (share === 'none') return { ...base, rows: raw, totals, total };
  return {
    ...base,
    rows: raw.map((r) => ({ labels: r.labels, cells: r.cells.map((c, j) => part(c, share === 'row' ? r.total : share === 'column' ? totals[j]! : total)), total: part(r.total, share === 'row' ? r.total : total) })),
    totals: totals.map((t) => part(t, share === 'column' ? t : total)),
    total: part(total, total),
  };
}

/** The table as text for a spreadsheet or a file. */
export function pivotText(pivot: Pivot, separator: '\t' | ','): string {
  const clean = (text: string) => (separator === ',' ? quote(text) : text.replace(/[\t\r\n]+/g, ' '));
  const show = (c: Cell) => (c.value === null ? '' : String(Number(c.value.toPrecision(12))));
  const wide = pivot.columnName !== null;
  const line = (cells: string[]) => cells.map(clean).join(separator);
  return [
    line([...pivot.rowNames, ...(wide ? pivot.columns : []), 'Total']),
    ...pivot.rows.map((r) => line([...r.labels, ...(wide ? r.cells.map(show) : []), show(r.total)])),
    line(['Total', ...pivot.rowNames.slice(1).map(() => ''), ...(wide ? pivot.totals.map(show) : []), show(pivot.total)]),
  ].join('\r\n');
}
