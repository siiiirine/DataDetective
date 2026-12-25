import { AppError } from '@/core/errors';
import type { ImportSettings } from '@/core/project';
import { cellText, findColumn, type Column, type Dataset } from './column';
import { quote } from './export';

export type Combination =
  /** Adds the columns of the second table to rows with the same key. "all" also keeps rows found in only one table. */
  | { type: 'join'; keys: { left: string; right: string }[]; keep: 'left' | 'both' | 'all'; loose: boolean }
  /** Puts the rows of the second table below the first. Columns are matched by name. */
  | { type: 'append'; mark: boolean };

export interface Combined {
  rows: number;
  columns: { name: string; from: 'both' | 'first' | 'second' }[];
  /** Rows of each table that found a partner. For appending, these are zero. */
  matched: { first: number; second: number };
  unmatched: { first: string[]; second: string[] };
  /** Keys that occur several times in a table, which multiplies rows. */
  repeated: { first: number; second: number };
  cautions: string[];
  sample: (string | null)[][];
}
export interface CombinedFile {
  csv: string;
  settings: ImportSettings;
}

export const maxCombinedRows = 2_000_000;
const invalid = (message: string) => new AppError('invalid-input', message);
const n = (value: number) => value.toLocaleString('en');

/** The cell as it should be written to a file, including texts that did not fit the type. */
function reader(column: Column): (row: number) => string | null {
  const texts = new Map(Array.from(column.unreadable?.rows ?? [], (row, i) => [row, column.unreadable!.texts[i]!]));
  return (row) => (row < 0 ? null : (cellText(column, row) ?? texts.get(row) ?? null));
}

const simplify = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** For each row, a text that is equal when all key cells are. Rows with an empty key have none and never match. */
function keysOf(data: Dataset, names: string[], loose: boolean): (string | null)[] {
  const read = names.map((name) => reader(findColumn(data, name)));
  return Array.from({ length: data.rowCount }, (_, row) => {
    const cells = read.map((r) => r(row));
    return cells.some((c) => c === null) ? null : JSON.stringify(loose ? cells.map((c) => simplify(c!)) : cells);
  });
}

function group(keys: (string | null)[]): Map<string, number[]> {
  const rows = new Map<string, number[]>();
  keys.forEach((key, row) => {
    if (key === null) return;
    const known = rows.get(key);
    if (known) known.push(row);
    else rows.set(key, [row]);
  });
  return rows;
}

function plan(first: Dataset, second: Dataset, how: Combination) {
  const unique = (name: string, used: Set<string>) => {
    let next = name;
    for (let i = 2; used.has(next); i++) next = `${name} (${i})`;
    used.add(next);
    return next;
  };
  if (how.type === 'append') {
    const names = [...first.columns.map((c) => c.name), ...second.columns.map((c) => c.name).filter((name) => !first.columns.some((c) => c.name === name))];
    const total = first.rowCount + second.rowCount;
    if (total > maxCombinedRows) throw new AppError('resource-limit', `The result would have ${n(total)} rows. The limit is ${n(maxCombinedRows)}.`);
    const columns = names.map((name) => {
      const [a, b] = [first, second].map((d) => d.columns.find((c) => c.name === name)) as [Column | undefined, Column | undefined];
      return { name, from: a && b ? ('both' as const) : a ? ('first' as const) : ('second' as const), kind: a && b && a.kind !== b.kind ? ('text' as const) : (a ?? b)!.kind, a, b };
    });
    const pairs = { left: Int32Array.from({ length: total }, (_, i) => (i < first.rowCount ? i : -1)), right: Int32Array.from({ length: total }, (_, i) => (i < first.rowCount ? -1 : i - first.rowCount)) };
    const mixed = columns.filter((c) => c.a && c.b && c.a.kind !== c.b.kind).map((c) => c.name);
    const cautions = [
      ...(columns.every((c) => c.from !== 'both') ? ['The tables have no column name in common. They may not belong below each other.'] : []),
      ...(mixed.length ? [`${mixed.join(', ')} ${mixed.length === 1 ? 'has' : 'have'} a different type in each table and will be kept as text.`] : []),
      ...columns.filter((c) => c.from !== 'both').slice(0, 5).map((c) => `${c.name} is only in the ${c.from} table, so it is empty for the other rows.`),
    ];
    return { columns, pairs, marker: how.mark ? unique('source table', new Set(names)) : null, matched: { first: 0, second: 0 }, unmatched: { first: [], second: [] }, repeated: { first: 0, second: 0 }, cautions };
  }

  if (how.keys.length === 0) throw invalid('Choose at least one pair of columns to match by.');
  const keys = { first: keysOf(first, how.keys.map((k) => k.left), how.loose), second: keysOf(second, how.keys.map((k) => k.right), how.loose) };
  const groups = { first: group(keys.first), second: group(keys.second) };
  let total = 0;
  let matchedFirst = 0;
  for (const key of keys.first) {
    const partners = key === null ? 0 : (groups.second.get(key)?.length ?? 0);
    if (partners) matchedFirst++;
    total += partners || (how.keep === 'both' ? 0 : 1);
  }
  const alone = keys.second.flatMap((key, row) => (key !== null && groups.first.has(key) ? [] : [row]));
  if (how.keep === 'all') total += alone.length;
  if (total > maxCombinedRows) throw new AppError('resource-limit', `The result would have ${n(total)} rows, because the same key occurs many times in both tables. The limit is ${n(maxCombinedRows)}.`);

  const pairs = { left: new Int32Array(total), right: new Int32Array(total) };
  let at = 0;
  keys.first.forEach((key, row) => {
    const partners = key === null ? undefined : groups.second.get(key);
    if (!partners && how.keep === 'both') return;
    for (const partner of partners ?? [-1]) {
      pairs.left[at] = row;
      pairs.right[at++] = partner;
    }
  });
  if (how.keep === 'all') {
    for (const row of alone) {
      pairs.left[at] = -1;
      pairs.right[at++] = row;
    }
  }

  const used = new Set<string>();
  const rightKeys = new Set(how.keys.map((k) => k.right));
  const partnerOf = new Map(how.keys.map((k) => [k.left, findColumn(second, k.right)]));
  const columns = [
    ...first.columns.map((c) => {
      const b = partnerOf.get(c.name);
      return { name: unique(c.name, used), from: b ? ('both' as const) : ('first' as const), kind: b && b.kind !== c.kind ? ('text' as const) : c.kind, a: c, b };
    }),
    ...second.columns.filter((c) => !rightKeys.has(c.name)).map((c) => ({ name: unique(c.name, used), from: 'second' as const, kind: c.kind, a: undefined, b: c })),
  ];
  const lonely = (own: (string | null)[], others: Map<string, number[]>) => [...new Set(own.filter((key) => key !== null && !others.has(key)))].slice(0, 5).map((key) => (JSON.parse(key!) as string[]).join(', '));
  const several = (map: Map<string, number[]>) => [...map.values()].filter((rows) => rows.length > 1).length;
  const repeated = { first: several(groups.first), second: several(groups.second) };
  const empty = keys.first.filter((k) => k === null).length;
  const cautions = [
    ...(matchedFirst === 0 ? ['No row found a partner. Check that both columns hold the same kind of key.'] : []),
    ...([...groups.first].some(([key, rows]) => rows.length > 1 && (groups.second.get(key)?.length ?? 0) > 1) ? ['Some keys occur several times in both tables. Every such pair of rows is combined, which counts the same record more than once.'] : repeated.second && total > first.rowCount ? ['Some keys occur several times in the second table, so rows of the first table are repeated. Totals and averages of its columns will change.'] : []),
    ...(how.keep !== 'all' && alone.length ? [`${n(alone.length)} ${alone.length === 1 ? 'row' : 'rows'} of the second table ${alone.length === 1 ? 'has' : 'have'} no partner and will be left out.`] : []),
    ...(how.keep === 'both' && matchedFirst < first.rowCount ? [`${n(first.rowCount - matchedFirst)} rows of the first table have no partner and will be left out. If they differ from the rest, the result is no longer representative.`] : []),
    ...(empty ? [`${n(empty)} rows of the first table have an empty key and cannot be matched.`] : []),
  ];
  return { columns, pairs, marker: null, matched: { first: matchedFirst, second: second.rowCount - alone.length }, unmatched: { first: lonely(keys.first, groups.second), second: lonely(keys.second, groups.first) }, repeated, cautions };
}

function cells({ columns, pairs, marker }: ReturnType<typeof plan>, names: [string, string]) {
  const read = columns.map(({ a, b }) => ({ a: a && reader(a), b: b && reader(b) }));
  return (row: number): (string | null)[] => {
    const [left, right] = [pairs.left[row]!, pairs.right[row]!];
    const values = read.map(({ a, b }) => (left >= 0 && a ? a(left) : b ? b(right) : null));
    return marker === null ? values : [...values, left >= 0 ? names[0] : names[1]];
  };
}

/** What combining would do, without doing it. */
export function previewCombination(first: Dataset, second: Dataset, how: Combination, names: [string, string]): Combined {
  const planned = plan(first, second, how);
  const row = cells(planned, names);
  const { matched, unmatched, repeated, cautions } = planned;
  const rows = planned.pairs.left.length;
  return {
    rows, matched, unmatched, repeated, cautions,
    columns: [...planned.columns.map(({ name, from }) => ({ name, from })), ...(planned.marker === null ? [] : [{ name: planned.marker, from: 'both' as const }])],
    sample: Array.from({ length: Math.min(8, rows) }, (_, i) => row(i)),
  };
}

/** The combined table as a file, with the types already known so that nothing is guessed again. */
export function combine(first: Dataset, second: Dataset, how: Combination, names: [string, string]): CombinedFile {
  const planned = plan(first, second, how);
  const rows = planned.pairs.left.length;
  if (rows === 0) throw invalid('No row would be left. Choose other columns to match by, or keep all rows of the first table.');
  const row = cells(planned, names);
  const header = [...planned.columns.map((c) => c.name), ...(planned.marker === null ? [] : [planned.marker])];
  const lines = [header.map(quote).join(',')];
  for (let i = 0; i < rows; i++) {
    const values = row(i).map((cell) => quote(cell ?? ''));
    lines.push(values.length === 1 && values[0] === '' ? '""' : values.join(','));
  }
  return {
    csv: `${lines.join('\r\n')}\r\n`,
    settings: {
      delimiter: ',',
      header: true,
      encoding: 'utf-8',
      missingTokens: [],
      types: Object.fromEntries(planned.columns.map(({ name, kind }) => [name, { kind, ...(kind === 'date' ? { dateOrder: 'ymd' as const } : kind === 'number' ? { comma: 'thousands' as const } : {}) }])),
    },
  };
}

/** Columns with the same name, or else the pair whose values overlap most. */
export function suggestKeys(first: Dataset, second: Dataset): { left: string; right: string }[] {
  const values = (column: Column) => {
    const read = reader(column);
    const found = new Set<string>();
    for (let row = 0; row < Math.min(column.valid.length, 5000); row++) {
      const text = read(row);
      if (text !== null) found.add(simplify(text));
    }
    return found;
  };
  const usable = (c: Column) => c.kind !== 'boolean' && c.valid.length > 0;
  const [a, b] = [first, second].map((d) => d.columns.filter(usable).slice(0, 60).map((c) => ({ name: c.name, values: values(c) }))) as [{ name: string; values: Set<string> }[], { name: string; values: Set<string> }[]];
  let best: { left: string; right: string; score: number } | null = null;
  for (const x of a) {
    for (const y of b) {
      const small = Math.min(x.values.size, y.values.size);
      if (small < 2) continue;
      let shared = 0;
      for (const v of x.values) if (y.values.has(v)) shared++;
      // Many different values make a better key than two or three that happen to agree.
      const score = (shared / small) * Math.log(1 + shared) * (simplify(x.name) === simplify(y.name) ? 2 : 1);
      if (shared && (!best || score > best.score)) best = { left: x.name, right: y.name, score };
    }
  }
  return best ? [{ left: best.left, right: best.right }] : [];
}
