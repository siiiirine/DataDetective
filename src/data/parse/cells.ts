import { AppError } from '@/core/errors';
import { formatDate } from '../column';
import { aboveNotice, looksLikeHeader, rowsAbove } from './delimited';
import { cleanNames, RawBuilder, type RawTable } from './raw';

/** Text form used for all typed sources, so every format goes through the same type detection. */
export function canonicalText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return Number.isNaN(value) ? null : String(value);
  if (typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : formatDate(value.getTime());
  return JSON.stringify(value, (_, inner: unknown) => (typeof inner === 'bigint' ? inner.toString() : inner)) ?? null;
}

export function tableFromGrid(grid: readonly (readonly unknown[])[], headerSetting?: boolean, skipSetting?: number): RawTable & { header: boolean; skip: number } {
  const isBlank = (row: readonly unknown[]) => row.every((cell) => cell === null || cell === undefined || cell === '');
  const skip = skipSetting ?? (headerSetting === false ? 0 : rowsAbove(grid.slice(0, 200)));
  const above = grid.slice(0, skip).flatMap((row) => row.map(canonicalText).filter((t) => t?.trim()).join(' ') || []);
  const start = grid.findIndex((row, i) => i >= skip && !isBlank(row));
  if (start < 0) throw new AppError('invalid-input', 'This sheet is empty.');
  const first = grid[start]!;
  const header =
    headerSetting ?? (first.every((c) => c === null || typeof c === 'string') && looksLikeHeader(first.map((c) => canonicalText(c) ?? '')));
  const width = grid.reduce((max, row) => Math.max(max, row.length), 0);
  const { names, notices } = cleanNames(Array.from({ length: width }, (_, i) => (header ? canonicalText(first[i]) : null)));
  notices.unshift(...aboveNotice(above));
  const builders = names.map(() => new RawBuilder());
  let blank = 0;
  let rowCount = 0;
  for (let r = header ? start + 1 : start; r < grid.length; r++) {
    const row = grid[r]!;
    if (isBlank(row)) {
      blank++;
      continue;
    }
    for (let c = 0; c < width; c++) builders[c]!.push(canonicalText(row[c]));
    rowCount++;
  }
  if (blank) notices.push(`${blank} blank ${blank === 1 ? 'row was' : 'rows were'} skipped.`);
  return { columns: builders.map((b, i) => b.build(names[i]!)), rowCount, malformedCount: 0, malformed: [], notices, header, skip, above };
}

/** Builds columns from objects that may not all have the same keys. */
export function tableFromObjects(records: readonly unknown[]): RawTable {
  const builders = new Map<string, RawBuilder>();
  const malformed: RawTable['malformed'] = [];
  let malformedCount = 0;
  let nested = 0;
  const put = (key: string, value: unknown, row: number) => {
    let builder = builders.get(key);
    if (!builder) builders.set(key, (builder = new RawBuilder()));
    builder.padTo(row);
    builder.push(canonicalText(value));
  };
  records.forEach((record, row) => {
    if (!isObject(record)) {
      malformedCount++;
      if (malformed.length < 200) {
        malformed.push({ record: row + 1, problem: 'Is not an object with named fields; the row is empty', content: String(canonicalText(record)).slice(0, 300) });
      }
      return;
    }
    for (const [key, value] of Object.entries(record)) {
      if (isObject(value)) {
        nested++;
        for (const [inner, innerValue] of Object.entries(value)) put(`${key}.${inner}`, innerValue, row);
      } else put(key, value, row);
    }
  });
  if (builders.size === 0) throw new AppError('invalid-input', 'No named fields were found.');
  for (const builder of builders.values()) builder.padTo(records.length);
  const { names, notices } = cleanNames([...builders.keys()]);
  if (nested) notices.push('Nested objects were spread into columns named "parent.child".');
  return { columns: [...builders.values()].map((b, i) => b.build(names[i]!)), rowCount: records.length, malformedCount, malformed, notices };
}

export function parseJson(text: string): RawTable {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    const lines = text.split('\n').filter((line) => line.trim());
    if (lines.length < 2 || !lines[0]!.trim().endsWith('}')) {
      throw new AppError('invalid-input', `This is not valid JSON: ${(error as Error).message}`);
    }
    return parseJsonLines(lines);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) throw new AppError('invalid-input', 'The JSON list is empty.');
    return value.every(Array.isArray) ? tableFromGrid(value as unknown[][]) : tableFromObjects(value);
  }
  if (isObject(value)) {
    const entries = Object.entries(value);
    const lists = entries.filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]));
    // { "a": [1, 2], "b": [3, 4] } is a table stored by column.
    if (lists.length > 1 && lists.length === entries.length && new Set(lists.map(([, l]) => l.length)).size === 1) {
      const length = lists[0]![1].length;
      return tableFromObjects(Array.from({ length }, (_, i) => Object.fromEntries(lists.map(([k, l]) => [k, l[i]]))));
    }
    const records = lists.filter(([, list]) => list.some(isObject));
    if (records.length === 1) {
      const table = tableFromObjects(records[0]![1]);
      table.notices.push(`Rows were read from the "${records[0]![0]}" list; other top-level fields were not imported.`);
      return table;
    }
    if (records.length > 1) {
      throw new AppError('unsupported', `This JSON holds several tables (${records.map(([k]) => k).join(', ')}). Save one per file.`);
    }
  }
  throw new AppError('unsupported', 'This JSON is not a table. Use a list of objects.');
}

function parseJsonLines(lines: string[]): RawTable {
  const problems: RawTable['malformed'] = [];
  const records = lines.map((line, i): unknown => {
    try {
      return JSON.parse(line);
    } catch {
      problems.push({ record: i + 1, problem: 'Is not valid JSON; the row is empty', content: line.slice(0, 300) });
      return {};
    }
  });
  const table = tableFromObjects(records);
  return { ...table, malformedCount: table.malformedCount + problems.length, malformed: [...problems, ...table.malformed].slice(0, 200) };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date);
}
