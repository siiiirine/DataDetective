import { AppError } from '@/core/errors';

interface Base {
  name: string;
  /** 1 where a value is present, 0 where it is missing. Never infer missingness from the value itself. */
  valid: Uint8Array;
  /** Cells that hold text the column type cannot represent. They count as unreadable, not as missing. */
  unreadable?: Unreadable;
}
export interface Unreadable {
  /** Row positions, ascending. */
  rows: Uint32Array;
  texts: string[];
}
export interface NumberColumn extends Base {
  kind: 'number';
  values: Float64Array;
}
export interface DateColumn extends Base {
  kind: 'date';
  /** Milliseconds since the Unix epoch, UTC. */
  values: Float64Array;
}
export interface BooleanColumn extends Base {
  kind: 'boolean';
  values: Uint8Array;
}
export interface DictionaryColumn extends Base {
  kind: 'category' | 'text';
  codes: Int32Array;
  dictionary: string[];
  /** Labels from lowest to highest, when they have an order. Labels that are not listed have no rank. */
  levels?: string[];
}
export type Column = NumberColumn | DateColumn | BooleanColumn | DictionaryColumn;

export interface Dataset {
  rowCount: number;
  columns: Column[];
  /** Position of each row in the original file, so a row stays traceable after others are removed. */
  rowIds: Uint32Array;
}

export function createDataset(columns: Column[], rowIds?: Uint32Array): Dataset {
  const rowCount = rowIds?.length ?? columns[0]?.valid.length ?? 0;
  const names = new Set<string>();
  for (const column of columns) {
    const length = 'codes' in column ? column.codes.length : column.values.length;
    if (length !== rowCount || column.valid.length !== rowCount) {
      throw new AppError('invalid-input', `Column "${column.name}" does not have ${rowCount} rows.`);
    }
    if (names.has(column.name)) throw new AppError('invalid-input', `Two columns are named "${column.name}".`);
    names.add(column.name);
  }
  return { rowCount, columns, rowIds: rowIds ?? Uint32Array.from({ length: rowCount }, (_, i) => i) };
}

/** NaN is stored as missing; infinities are kept, because they are a data problem worth reporting. */
export function numberColumn(name: string, input: ArrayLike<number | null>): NumberColumn {
  const values = new Float64Array(input.length);
  const valid = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const value = input[i];
    if (value === null || value === undefined || Number.isNaN(value)) continue;
    values[i] = value;
    valid[i] = 1;
  }
  return { kind: 'number', name, values, valid };
}

export function categoryColumn(name: string, input: ArrayLike<string | null>): DictionaryColumn {
  const codes = new Int32Array(input.length);
  const valid = new Uint8Array(input.length);
  const lookup = new Map<string, number>();
  for (let i = 0; i < input.length; i++) {
    const value = input[i];
    if (value === null || value === undefined) continue;
    let code = lookup.get(value);
    if (code === undefined) {
      code = lookup.size;
      lookup.set(value, code);
    }
    codes[i] = code;
    valid[i] = 1;
  }
  return { kind: 'category', name, codes, valid, dictionary: [...lookup.keys()] };
}

export function booleanColumn(name: string, input: ArrayLike<boolean | null>): BooleanColumn {
  return { kind: 'boolean', name, values: Uint8Array.from(input, (v) => (v ? 1 : 0)), valid: Uint8Array.from(input, (v) => (v === null ? 0 : 1)) };
}

/** Bytes held in typed arrays plus an estimate for dictionary strings. */
export function byteSize(dataset: Dataset): number {
  return dataset.columns.reduce((total, column) => {
    const data =
      'codes' in column
        ? column.codes.byteLength + column.dictionary.reduce((sum, text) => sum + 16 + text.length * 2, 0)
        : column.values.byteLength;
    return total + data + column.valid.byteLength;
  }, 0);
}

export function findColumn(dataset: Dataset, name: string): Column {
  const column = dataset.columns.find((c) => c.name === name);
  if (!column) throw new AppError('invalid-input', `There is no column named "${name}".`);
  return column;
}

/** Keeps the given row positions, in the given order. */
export function selectRows(dataset: Dataset, rows: Uint32Array): Dataset {
  const pick = <T extends Uint8Array | Int32Array | Float64Array | Uint32Array>(from: T, to: T): T => {
    for (let i = 0; i < rows.length; i++) to[i] = from[rows[i]!]!;
    return to;
  };
  const columns = dataset.columns.map((column): Column => {
    const { unreadable, ...rest } = column;
    const valid = pick(column.valid, new Uint8Array(rows.length));
    const moved = unreadable && moveUnreadable(unreadable, rows);
    const extra = moved ? { valid, unreadable: moved } : { valid };
    if ('codes' in rest) return { ...rest, ...extra, codes: pick(rest.codes, new Int32Array(rows.length)) };
    if (rest.kind === 'boolean') return { ...rest, ...extra, values: pick(rest.values, new Uint8Array(rows.length)) };
    return { ...rest, ...extra, values: pick(rest.values, new Float64Array(rows.length)) };
  });
  return createDataset(columns, pick(dataset.rowIds, new Uint32Array(rows.length)));
}

function moveUnreadable(unreadable: Unreadable, rows: Uint32Array): Unreadable | undefined {
  const texts = new Map<number, string>();
  unreadable.rows.forEach((row, i) => texts.set(row, unreadable.texts[i]!));
  const kept: number[] = [];
  const keptTexts: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const text = texts.get(rows[i]!);
    if (text === undefined) continue;
    kept.push(i);
    keptTexts.push(text);
  }
  return kept.length ? { rows: Uint32Array.from(kept), texts: keptTexts } : undefined;
}

/** Replaces a column, dropping unreadable records for cells that now hold a value. */
export function replaceColumn(dataset: Dataset, name: string, next: Column): Dataset {
  const { unreadable, ...rest } = next;
  let column: Column = rest;
  if (unreadable) {
    const keep = [...unreadable.rows.keys()].filter((i) => next.valid[unreadable.rows[i]!] !== 1);
    if (keep.length > 0) {
      column = {
        ...rest,
        unreadable: {
          rows: Uint32Array.from(keep, (i) => unreadable.rows[i]!),
          texts: keep.map((i) => unreadable.texts[i]!),
        },
      };
    }
  }
  return createDataset(
    dataset.columns.map((c) => (c.name === name ? column : c)),
    dataset.rowIds,
  );
}

export function countMissing(column: Column): number {
  let present = 0;
  for (let i = 0; i < column.valid.length; i++) present += column.valid[i]!;
  return column.valid.length - present - (column.unreadable?.rows.length ?? 0);
}

const DAY = 86_400_000;
export function formatDate(ms: number): string {
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return String(ms);
  const iso = date.toISOString();
  if (ms % DAY === 0) return iso.slice(0, 10);
  return iso.slice(0, 19).replace('T', ' ');
}

/** The cell as text, or null when it is missing or unreadable. */
export function cellText(column: Column, row: number): string | null {
  if (column.valid[row] !== 1) return null;
  if ('codes' in column) return column.dictionary[column.codes[row]!]!;
  const value = column.values[row]!;
  if (column.kind === 'date') return formatDate(value);
  return column.kind === 'boolean' ? (value === 1 ? 'true' : 'false') : String(value);
}

export function filterRows(column: NumberColumn | DateColumn, keep: (value: number) => boolean): Uint32Array {
  const rows = new Uint32Array(column.values.length);
  let count = 0;
  for (let i = 0; i < column.values.length; i++) {
    if (column.valid[i] === 1 && keep(column.values[i]!)) rows[count++] = i;
  }
  return rows.slice(0, count);
}

/** Row order for a sorted view. Ties keep their original order and missing values always come last. */
export function sortRows(column: Column, direction: 'ascending' | 'descending' = 'ascending'): Uint32Array {
  const keys = sortKeys(column);
  const present = new Uint32Array(keys.length);
  const missing: number[] = [];
  let count = 0;
  for (let i = 0; i < keys.length; i++) {
    if (column.valid[i] === 1) present[count++] = i;
    else missing.push(i);
  }
  const result = new Uint32Array(keys.length);
  result.set(radixSort(present.subarray(0, count), keys, direction === 'descending'));
  result.set(missing, count);
  return result;
}

/**
 * Stable radix sort of row numbers by their 64-bit float key, 16 bits at a time.
 * Several times faster than a comparator sort at a million rows.
 */
function radixSort(rows: Uint32Array, keys: ArrayLike<number>, descending: boolean): Uint32Array {
  const n = rows.length;
  const float = new Float64Array(1);
  const word = new Uint32Array(float.buffer); // little-endian: word[1] holds the sign and exponent
  const low = new Uint32Array(keys.length);
  const high = new Uint32Array(keys.length);
  const flip = descending ? 0xffffffff : 0;
  for (let i = 0; i < n; i++) {
    const row = rows[i]!;
    float[0] = keys[row]! + 0; // adding zero turns -0 into 0 so they tie
    // Reorder float bits so that unsigned comparison matches numeric order.
    const negative = word[1]! >>> 31 === 1;
    low[row] = (negative ? ~word[0]! : word[0]!) ^ flip;
    high[row] = (negative ? ~word[1]! : word[1]! ^ 0x80000000) ^ flip;
  }

  let source: Uint32Array = rows;
  let target: Uint32Array = new Uint32Array(n);
  const offsets = new Uint32Array(65536);
  for (const [part, shift] of [[low, 0], [low, 16], [high, 0], [high, 16]] as const) {
    offsets.fill(0);
    for (let i = 0; i < n; i++) offsets[(part[source[i]!]! >>> shift) & 0xffff]!++;
    if (n > 0 && offsets[(part[source[0]!]! >>> shift) & 0xffff] === n) continue; // all digits equal
    let start = 0;
    for (let digit = 0; digit < 65536; digit++) {
      const size = offsets[digit]!;
      offsets[digit] = start;
      start += size;
    }
    for (let i = 0; i < n; i++) {
      const row = source[i]!;
      target[offsets[(part[row]! >>> shift) & 0xffff]!++] = row;
    }
    [source, target] = [target, source];
  }
  return source;
}

function sortKeys(column: Column): ArrayLike<number> {
  if (!('codes' in column)) return column.values;
  const collator = new Intl.Collator('en', { numeric: true });
  const rank = new Int32Array(column.dictionary.length);
  column.dictionary
    .map((text, code) => ({ text, code }))
    .sort((a, b) => collator.compare(a.text, b.text))
    .forEach(({ code }, position) => (rank[code] = position));
  return column.codes.map((code) => rank[code] ?? 0);
}
