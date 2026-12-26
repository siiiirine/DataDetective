import { AppError } from '@/core/errors';
import { say } from '@/core/names';
import {
  booleanColumn, categoryColumn, cellText, createDataset, numberColumn, findColumn, replaceColumn, selectRows,
  type Column, type Dataset, type DictionaryColumn, type NumberColumn,
} from '@/data/column';
import { firstOccurrences } from '@/data/duplicates';
import { inferColumn, parseBoolean, parseDate, parseNumber } from '@/data/infer';
import { RawBuilder } from '@/data/parse/raw';
import { describeFilters, matcher } from '@/data/view';
import { finiteValues, quantile } from '@/stats/describe';
import { moments } from '@/stats/moments';
import type { NewColumn, Operation, OperationType } from './schema';

/**
 * What an operation learns from the data. Modelling uses this to prevent leakage:
 * - rowwise: each row depends only on itself
 * - fitted: learns from other rows, so it must be refitted inside each training fold
 * - rowset: removes rows
 */
export type Dependence = 'rowwise' | 'fitted' | 'rowset';
export const dependence: Record<OperationType, Dependence> = {
  'drop-missing-rows': 'rowset',
  'fill-missing': 'fitted',
  'fill-constant': 'rowwise',
  'mark-missing': 'rowwise',
  'clear-unreadable': 'rowwise',
  'extract-number': 'rowwise',
  'trim-whitespace': 'rowwise',
  'merge-labels': 'rowwise',
  'order-labels': 'rowwise',
  'split-choices': 'rowwise',
  'drop-labelled-rows': 'rowset',
  'drop-duplicates': 'rowset',
  'convert-type': 'rowwise',
  'cap-outliers': 'fitted',
  scale: 'fitted',
  transform: 'rowwise',
  'drop-columns': 'rowwise',
  'filter-rows': 'rowset',
  'rename-column': 'rowwise',
  'add-column': 'rowwise',
};

const invalid = (message: string) => new AppError('invalid-input', message);
const list = (names: string[]) => (names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', '));

/** For every calculated column, all columns that went into it, directly or through another one. Uses the current names. */
export function madeFrom(operations: readonly Operation[]): Map<string, Set<string>> {
  const made = new Map<string, Set<string>>();
  for (const op of operations) {
    if (op.type === 'add-column') {
      const { from } = op;
      const direct = [from.column, ...(from.kind === 'combine' ? [from.with] : from.kind === 'score' ? from.with : [])];
      made.set(op.name, new Set(direct.flatMap((name) => [name, ...(made.get(name) ?? [])])));
    } else if (op.type === 'rename-column') {
      const own = made.get(op.column);
      if (own) {
        made.delete(op.column);
        made.set(op.to, own);
      }
      for (const sources of made.values()) if (sources.delete(op.column)) sources.add(op.to);
    }
  }
  return made;
}

export function describeOperation(op: Operation): string {
  switch (op.type) {
    case 'drop-missing-rows':
      return `Remove rows where ${list(op.columns.map(say))} is missing`;
    case 'fill-missing':
      return { mean: `Fill ${say(op.column)} with its mean`, median: `Fill ${say(op.column)} with its median`, mode: `Fill ${say(op.column)} with its most frequent value`, forward: `Fill ${say(op.column)} from the row above`, backward: `Fill ${say(op.column)} from the row below` }[op.method];
    case 'fill-constant':
      return `Fill ${say(op.column)} with "${op.value}"`;
    case 'mark-missing':
      return `Treat ${list(op.values.map((v) => `"${v}"`))} in ${say(op.column)} as missing`;
    case 'clear-unreadable':
      return `Treat values of ${say(op.column)} that do not fit its type as missing`;
    case 'extract-number':
      return op.loose ? `Read the numbers in ${say(op.column)}, using the middle of ranges` : `Read the numbers in ${say(op.column)} without their units`;
    case 'trim-whitespace':
      return `Remove extra spaces in ${list(op.columns.map(say))}`;
    case 'merge-labels':
      return `Merge ${op.mapping.length} ${op.mapping.length === 1 ? 'label' : 'labels'} in ${say(op.column)}`;
    case 'order-labels':
      return `Put the answers of ${say(op.column)} in order: ${op.labels.length > 5 ? `${op.labels[0]!} < … < ${op.labels.at(-1)!}` : op.labels.join(' < ')}`;
    case 'split-choices':
      return `Split the answers in ${say(op.column)} into ${op.options.length} yes/no ${op.options.length === 1 ? 'column' : 'columns'}`;
    case 'drop-labelled-rows':
      return `Remove rows where ${say(op.column)} is ${list(op.labels.map((v) => `"${v.slice(0, 60)}"`))}`;
    case 'drop-duplicates':
      return 'Remove repeated rows, keeping the first of each';
    case 'convert-type':
      return `Change ${say(op.column)} to ${op.to.kind === 'boolean' ? 'yes/no' : op.to.kind}`;
    case 'cap-outliers':
      return `Limit extreme values of ${say(op.column)} to ${op.multiplier} × IQR from the quartiles`;
    case 'scale':
      return { standard: `Standardise ${say(op.column)} to mean 0 and deviation 1`, 'min-max': `Rescale ${say(op.column)} to between 0 and 1`, robust: `Rescale ${say(op.column)} by its median and IQR` }[op.method];
    case 'transform':
      return { log: `Take the logarithm of ${say(op.column)}`, log1p: `Take the logarithm of ${say(op.column)} + 1`, sqrt: `Take the square root of ${say(op.column)}` }[op.method];
    case 'drop-columns':
      return `Remove ${op.columns.length === 1 ? 'column' : 'columns'} ${list(op.columns.map(say))}`;
    case 'filter-rows':
      return `Keep rows where ${describeFilters(op.filters)}`;
    case 'add-column':
      return `Create ${op.name ? say(op.name) : 'a column'} from ${describeSource(op.from)}`;
    case 'rename-column':
      return `Rename ${say(op.column)} to ${say(op.to)}`;
  }
}

function describeSource(from: NewColumn): string {
  switch (from.kind) {
    case 'date-part':
      return `the ${{ year: 'year', quarter: 'quarter', month: 'month', weekday: 'day of the week', day: 'day of the month', hour: 'hour' }[from.part]} of ${say(from.column)}`;
    case 'combine':
      return `${say(from.column)} ${{ plus: '+', minus: '−', times: '×', divided: '÷' }[from.by]} ${say(from.with)}`;
    case 'ranges':
      return `ranges of ${say(from.column)}`;
    case 'score':
      return `the ${from.method === 'mean' ? 'average' : 'sum'} of ${list([from.column, ...from.with].map(say))}${from.reversed.length ? `, with ${list(from.reversed.map(say))} reversed` : ''}`;
    case 'text-size':
      return `the number of ${from.unit} in ${say(from.column)}`;
  }
}

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Every value depends on its own row only. A row without the source value stays empty. */
function newColumn(data: Dataset, name: string, from: NewColumn): Column {
  const column = findColumn(data, from.column);
  const rows = Array.from(data.rowIds.keys());
  if (from.kind === 'date-part') {
    if (column.kind !== 'date') throw invalid(`"${column.name}" is not a date column.`);
    const date = (row: number) => (column.valid[row] === 1 ? new Date(column.values[row]!) : null);
    if (from.part === 'weekday') return categoryColumn(name, rows.map((r) => ((d) => d && weekdays[d.getUTCDay()]!)(date(r))));
    if (from.part === 'month') return categoryColumn(name, rows.map((r) => ((d) => d && months[d.getUTCMonth()]!)(date(r))));
    const read = { year: (d: Date) => d.getUTCFullYear(), quarter: (d: Date) => Math.floor(d.getUTCMonth() / 3) + 1, day: (d: Date) => d.getUTCDate(), hour: (d: Date) => d.getUTCHours() }[from.part];
    return numberColumn(name, rows.map((r) => ((d) => d && read(d))(date(r))));
  }
  if (from.kind === 'text-size') {
    const { codes, dictionary, valid } = labels(column);
    const sizes = dictionary.map((text) => (from.unit === 'characters' ? [...text].length : (text.match(/\S+/g) ?? []).length));
    return numberColumn(name, rows.map((r) => (valid[r] === 1 ? sizes[codes[r]!]! : null)));
  }
  if (from.kind === 'score') {
    const items = [...new Set([from.column, ...from.with])].map((item) => {
      const source = findColumn(data, item);
      const turn = from.reversed.includes(item);
      if (from.levels) {
        const { codes, dictionary, valid } = labels(source);
        const place = dictionary.map((label) => ((at) => (at < 0 ? null : turn ? from.levels!.length - at : at + 1))(from.levels!.indexOf(label)));
        return (row: number) => (valid[row] === 1 ? place[codes[row]!]! : null);
      }
      const { values, valid } = numeric(data, item);
      return (row: number) => (valid[row] === 1 && Number.isFinite(values[row]) ? (turn ? from.low + from.high - values[row]! : values[row]!) : null);
    });
    // A score with an answer missing would not be comparable with the others, so it stays empty.
    return numberColumn(name, rows.map((r) => {
      const answers = items.map((item) => item(r));
      if (answers.includes(null)) return null;
      const sum = answers.reduce<number>((s, v) => s + v!, 0);
      return from.method === 'sum' ? sum : sum / answers.length;
    }));
  }
  const first = numeric(data, from.column);
  if (from.kind === 'ranges') {
    const cuts = [...new Set(from.cuts)].sort((a, b) => a - b);
    const names = [`below ${cuts[0]!}`, ...cuts.slice(1).map((cut, i) => `${cuts[i]!} to below ${cut}`), `${cuts.at(-1)!} or more`];
    return categoryColumn(name, rows.map((r) => (first.valid[r] === 1 ? names[cuts.filter((cut) => first.values[r]! >= cut).length]! : null)));
  }
  const second = numeric(data, from.with);
  const work = { plus: (a: number, b: number) => a + b, minus: (a: number, b: number) => a - b, times: (a: number, b: number) => a * b, divided: (a: number, b: number) => a / b }[from.by];
  // Dividing by zero has no answer, so the cell is empty rather than infinite.
  return numberColumn(name, rows.map((r) => (first.valid[r] === 1 && second.valid[r] === 1 ? ((v) => (Number.isFinite(v) ? v : null))(work(first.values[r]!, second.values[r]!)) : null)));
}

/** 1 where a cell is empty. Cells with unreadable text are not empty. */
function emptyCells(column: Column): Uint8Array {
  const empty = column.valid.map((valid) => 1 - valid);
  column.unreadable?.rows.forEach((row) => (empty[row] = 0));
  return empty;
}

function numeric(data: Dataset, name: string): NumberColumn {
  const column = findColumn(data, name);
  if (column.kind !== 'number') throw invalid(`"${name}" is not a number column.`);
  return column;
}

function keepRows(data: Dataset, keep: (row: number) => boolean): Dataset {
  const rows = new Uint32Array(data.rowCount);
  let count = 0;
  for (let i = 0; i < data.rowCount; i++) if (keep(i)) rows[count++] = i;
  if (count === 0) throw invalid('This would remove every row.');
  return count === data.rowCount ? data : selectRows(data, rows.slice(0, count));
}

function mapNumbers(data: Dataset, column: NumberColumn, change: (value: number) => number): Dataset {
  const values = column.values.map((value, i) => (column.valid[i] === 1 && Number.isFinite(value) ? change(value) : value));
  return replaceColumn(data, column.name, { ...column, values });
}

/** Applies one operation and returns a new dataset. The input is never modified. */
export function applyOperation(data: Dataset, op: Operation): Dataset {
  switch (op.type) {
    case 'drop-missing-rows': {
      const empty = op.columns.map((name) => emptyCells(findColumn(data, name)));
      return keepRows(data, (row) => empty.every((cells) => cells[row] === 0));
    }
    case 'filter-rows': {
      const tests = op.filters.map((filter) => matcher(data, filter));
      return keepRows(data, (row) => tests.every((test) => test(row)));
    }
    case 'drop-labelled-rows': {
      const column = findColumn(data, op.column);
      const wanted = new Set(op.labels);
      const texts = new Map(Array.from(column.unreadable?.rows ?? [], (row, i) => [row, column.unreadable!.texts[i]!]));
      return keepRows(data, (row) => ((text) => text === undefined || !wanted.has(text))(cellText(column, row) ?? texts.get(row)));
    }
    case 'order-labels': {
      const column = labels(findColumn(data, op.column));
      const levels = [...new Set(op.labels)];
      const unknown = levels.find((label) => !column.dictionary.includes(label));
      if (unknown !== undefined) throw invalid(`"${unknown}" does not occur in "${op.column}".`);
      return replaceColumn(data, op.column, { ...column, kind: 'category', levels });
    }
    case 'split-choices': {
      const column = labels(findColumn(data, op.column));
      const answers = column.dictionary.map((text) => new Set(splitAnswers(text, op.separator)));
      const added = [...new Set(op.options)].map((option) => {
        const name = `${op.column}: ${option}`;
        if (data.columns.some((c) => c.name === name)) throw invalid(`There is already a column called "${name}".`);
        return booleanColumn(name, Array.from(column.codes, (code, row) => (column.valid[row] === 1 ? answers[code]!.has(option) : null)));
      });
      return createDataset([...data.columns, ...added], data.rowIds);
    }
    case 'drop-duplicates': {
      const first = firstOccurrences(data);
      return keepRows(data, (row) => first[row] === row);
    }
    case 'drop-columns': {
      op.columns.forEach((name) => findColumn(data, name));
      const columns = data.columns.filter((c) => !op.columns.includes(c.name));
      if (columns.length === 0) throw invalid('This would remove every column.');
      return createDataset(columns, data.rowIds);
    }
    case 'rename-column': {
      const column = findColumn(data, op.column);
      return createDataset(data.columns.map((c) => (c === column ? { ...c, name: op.to } : c)), data.rowIds);
    }
    case 'add-column': {
      if (data.columns.some((c) => c.name === op.name)) throw invalid(`There is already a column called "${op.name}".`);
      return createDataset([...data.columns, newColumn(data, op.name, op.from)], data.rowIds);
    }
    case 'fill-missing':
      return fill(data, op.column, op.method);
    case 'fill-constant':
      return fillWith(data, findColumn(data, op.column), op.value);
    case 'mark-missing': {
      const column = findColumn(data, op.column);
      const wanted = new Set(op.values);
      const valid = column.valid.map((v, row) => (v === 1 && wanted.has(cellText(column, row)!) ? 0 : v));
      const { unreadable, ...rest } = column;
      const kept = unreadable ? [...unreadable.rows.keys()].filter((i) => !wanted.has(unreadable.texts[i]!)) : [];
      const left = kept.length ? { unreadable: { rows: Uint32Array.from(kept, (i) => unreadable!.rows[i]!), texts: kept.map((i) => unreadable!.texts[i]!) } } : {};
      return replaceColumn(data, column.name, { ...rest, valid, ...left });
    }
    case 'clear-unreadable': {
      const column = { ...findColumn(data, op.column) };
      delete column.unreadable;
      return replaceColumn(data, op.column, column);
    }
    case 'extract-number': {
      const column = findColumn(data, op.column);
      if (!op.loose) return retype(data, labels(column), { kind: 'number', comma: op.comma }, (text) => unitNumber(text)?.number ?? text);
      if (column.kind === 'date' || column.kind === 'boolean') throw invalid(`"${column.name}" holds ${column.kind === 'date' ? 'dates' : 'yes/no answers'}.`);
      const read = (text: string) => ((v) => (v === null ? text : String(v)))(looseNumber(text, op.comma));
      // Numbers that were read before are kept as they are. Only the other texts are read again.
      return retype(data, column, { kind: 'number' }, column.kind === 'number' ? (text) => (parseNumber(text) === null ? read(text) : text) : read);
    }
    case 'trim-whitespace':
      return op.columns.reduce((next, name) => relabel(next, labels(findColumn(next, name)), (text) => text.trim().replace(/\s+/g, ' ')), data);
    case 'merge-labels': {
      const mapping = new Map(op.mapping.map(({ from, to }) => [from, to]));
      return relabel(data, labels(findColumn(data, op.column)), (text) => mapping.get(text) ?? text);
    }
    case 'convert-type':
      return retype(data, findColumn(data, op.column), op.to);
    case 'cap-outliers': {
      const column = numeric(data, op.column);
      const fences = outlierFences(column, op.multiplier);
      if (!fences) throw invalid(`Half of "${op.column}" is the same value, so extreme values cannot be defined this way.`);
      return mapNumbers(data, column, (value) => Math.min(fences.high, Math.max(fences.low, value)));
    }
    case 'scale': {
      const column = numeric(data, op.column);
      const sorted = finiteValues(column.values, column.valid).sort();
      const { mean, variance, min, max } = moments(sorted);
      const [centre, size] = {
        standard: [mean, Math.sqrt(variance)],
        'min-max': [min, max - min],
        robust: [quantile(sorted, 0.5), quantile(sorted, 0.75) - quantile(sorted, 0.25)],
      }[op.method] as [number, number];
      if (!(size > 0)) throw invalid(`"${op.column}" does not vary enough to be rescaled this way.`);
      return mapNumbers(data, column, (value) => (value - centre) / size);
    }
    case 'transform': {
      const column = numeric(data, op.column);
      const allowed = { log: (v: number) => v > 0, log1p: (v: number) => v > -1, sqrt: (v: number) => v >= 0 }[op.method];
      const refused = finiteValues(column.values, column.valid).filter((v) => !allowed(v)).length;
      if (refused > 0) {
        const need = { log: 'above 0', log1p: 'above −1', sqrt: 'of 0 or more' }[op.method];
        throw invalid(`${refused} ${refused === 1 ? 'value is' : 'values are'} not allowed. This needs values ${need}.`);
      }
      return mapNumbers(data, column, { log: Math.log, log1p: Math.log1p, sqrt: Math.sqrt }[op.method]);
    }
  }
}

export const splitAnswers = (text: string, separator: string) => text.split(separator).map((part) => part.trim()).filter(Boolean);

const amount = String.raw`\d+(?:[.,]\d+)*`;
const range = new RegExp(String.raw`^[^\d]*?(${amount})[^\d]*?\s*(?:-|–|—|\bto\b|\bà\b|\band\b|\bet\b)\s*(${amount})[^\d]*$`, 'i');
const lone = new RegExp(String.raw`^(?:[^\d]*?\s)?([+-]?${amount})[^\d]*$|^[^\d+-]*(${amount})[^\d]*$`);
/** The number in a text such as "about 12 hours". Of a range such as "5-10", the middle. Null when the text holds none, or several. */
export function looseNumber(text: string, comma: 'decimal' | 'thousands' = 'thousands'): number | null {
  const whole = parseNumber(text, comma);
  if (whole !== null) return whole;
  const trimmed = text.trim();
  const ends = range.exec(trimmed);
  if (ends) {
    const [low, high] = [parseNumber(ends[1]!, comma), parseNumber(ends[2]!, comma)];
    return low === null || high === null || high < low ? null : (low + high) / 2;
  }
  const found = lone.exec(trimmed);
  return found ? parseNumber((found[1] ?? found[2])!, comma) : null;
}

export function outlierFences(column: NumberColumn, multiplier: number): { low: number; high: number } | null {
  const sorted = finiteValues(column.values, column.valid).sort();
  const [q1, q3] = [quantile(sorted, 0.25), quantile(sorted, 0.75)];
  return q3 > q1 ? { low: q1 - multiplier * (q3 - q1), high: q3 + multiplier * (q3 - q1) } : null;
}

/** Splits text such as "€1,200" or "45 kg" into a number and its unit. */
export function unitNumber(text: string): { number: string; unit: string } | null {
  const match = /^([+-]?)\s?([$€£¥]?)\s?([+-]?[\d.,]*\d)\s?(%|[$€£¥]|[A-Za-z°µ²³/]{1,6})?$/.exec(text.trim());
  if (!match) return null;
  const number = `${match[1]}${match[3]}`;
  const unit = match[2] || (match[4] ?? '');
  return unit && parseNumber(number) !== null ? { number, unit } : null;
}

function labels(column: Column): DictionaryColumn {
  if (!('codes' in column)) throw invalid(`"${column.name}" does not hold text.`);
  return column;
}

/** Rewrites each distinct text once. Texts that become empty become missing. */
function relabel(data: Dataset, column: DictionaryColumn, change: (text: string) => string): Dataset {
  const dictionary: string[] = [];
  const lookup = new Map<string, number>();
  const remap = column.dictionary.map((text) => {
    const next = change(text);
    if (next === '') return -1;
    let code = lookup.get(next);
    if (code === undefined) lookup.set(next, (code = dictionary.push(next) - 1));
    return code;
  });
  const valid = column.valid.map((v, i) => (v === 1 && remap[column.codes[i]!]! >= 0 ? 1 : 0));
  const codes = column.codes.map((code, i) => (valid[i] === 1 ? remap[code]! : 0));
  const levels = column.levels && [...new Set(column.levels.map(change))].filter((label) => label !== '');
  return replaceColumn(data, column.name, { ...column, dictionary, codes, valid, ...(levels ? { levels } : {}) });
}

function retype(data: Dataset, column: Column, to: Extract<Operation, { type: 'convert-type' }>['to'], change = (text: string) => text): Dataset {
  const builder = new RawBuilder();
  const texts = new Map(Array.from(column.unreadable?.rows ?? [], (row, i) => [row, column.unreadable!.texts[i]!]));
  for (let i = 0; i < data.rowCount; i++) {
    const text = cellText(column, i) ?? texts.get(i) ?? null;
    builder.push(text === null ? null : change(text));
  }
  return replaceColumn(data, column.name, inferColumn(builder.build(column.name), [], to).column);
}

function fillWith(data: Dataset, column: Column, value: string): Dataset {
  const empty = emptyCells(column);
  const valid = column.valid.map((v, i) => (empty[i] === 1 ? 1 : v));
  if ('codes' in column) {
    if (value === '') throw invalid('Enter a value to fill with.');
    const known = column.dictionary.indexOf(value);
    const code = known >= 0 ? known : column.dictionary.length;
    const dictionary = known >= 0 ? column.dictionary : [...column.dictionary, value];
    return replaceColumn(data, column.name, { ...column, dictionary, valid, codes: column.codes.map((c, i) => (empty[i] === 1 ? code : c)) });
  }
  const parsed =
    column.kind === 'number' ? parseNumber(value) : column.kind === 'date' ? (parseDate(value)?.ms ?? null) : ((v) => (v === null ? null : Number(v)))(parseBoolean(value));
  if (parsed === null) {
    throw invalid(`"${value}" is not ${{ number: 'a number', date: 'a date such as 2025-03-31', boolean: 'true or false' }[column.kind]}.`);
  }
  if (column.kind === 'boolean') return replaceColumn(data, column.name, { ...column, valid, values: column.values.map((v, i) => (empty[i] === 1 ? parsed : v)) });
  return replaceColumn(data, column.name, { ...column, valid, values: column.values.map((v, i) => (empty[i] === 1 ? parsed : v)) });
}

function fill(data: Dataset, name: string, method: Extract<Operation, { type: 'fill-missing' }>['method']): Dataset {
  const column = findColumn(data, name);
  if (!column.valid.includes(1)) throw invalid(`"${name}" has no values to learn from.`);
  if (method === 'forward' || method === 'backward') return carry(data, column, method);
  if (method === 'mode') {
    const counts = new Map<number, number>();
    const cells = 'codes' in column ? column.codes : column.values;
    for (let i = 0; i < cells.length; i++) if (column.valid[i] === 1) counts.set(cells[i]!, (counts.get(cells[i]!) ?? 0) + 1);
    const [best] = [...counts].reduce((a, b) => (b[1] > a[1] || (b[1] === a[1] && b[0] < a[0]) ? b : a));
    return setEmpty(data, column, best);
  }
  if (column.kind !== 'number' && column.kind !== 'date') throw invalid(`"${name}" has no ${method}. Use the most frequent value.`);
  const sorted = finiteValues(column.values, column.valid).sort();
  if (sorted.length === 0) throw invalid(`"${name}" has no finite values to learn from.`);
  return setEmpty(data, column, method === 'mean' ? moments(sorted).mean : quantile(sorted, 0.5));
}

function setEmpty(data: Dataset, column: Column, value: number): Dataset {
  const empty = emptyCells(column);
  const valid = column.valid.map((v, i) => (empty[i] === 1 ? 1 : v));
  if ('codes' in column) return replaceColumn(data, column.name, { ...column, valid, codes: column.codes.map((c, i) => (empty[i] === 1 ? value : c)) });
  if (column.kind === 'boolean') return replaceColumn(data, column.name, { ...column, valid, values: column.values.map((v, i) => (empty[i] === 1 ? value : v)) });
  return replaceColumn(data, column.name, { ...column, valid, values: (column.values).map((v, i) => (empty[i] === 1 ? value : v)) });
}

function carry(data: Dataset, column: Column, method: 'forward' | 'backward'): Dataset {
  const n = data.rowCount;
  const empty = emptyCells(column);
  const cells = 'codes' in column ? column.codes.slice() : column.values.slice();
  const valid = column.valid.slice();
  const step = method === 'forward' ? 1 : -1;
  for (let i = method === 'forward' ? 1 : n - 2; i >= 0 && i < n; i += step) {
    if (empty[i] !== 1 || valid[i - step] !== 1) continue;
    cells[i] = cells[i - step]!;
    valid[i] = 1;
  }
  const next = 'codes' in column ? { ...column, valid, codes: cells } : { ...column, valid, values: cells };
  return replaceColumn(data, column.name, next as Column);
}
