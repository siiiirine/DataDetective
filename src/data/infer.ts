import type { ColumnKind, TypeChoice } from '@/core/project';
import type { Column, Unreadable } from './column';
import { findOrder } from './scales';
import type { RawColumn } from './parse/raw';

const plainNumber = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/;
const thousands = /^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const decimalComma = /^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d+$/;
const spaced = /^[+-]?\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/;

export function parseNumber(input: string, comma: 'decimal' | 'thousands' = 'thousands'): number | null {
  let text = input.trim();
  if (spaced.test(text)) text = text.replace(/[ \u00a0\u202f]/g, '');
  if (plainNumber.test(text)) return Number(text);
  if (comma === 'thousands' && thousands.test(text)) return Number(text.replaceAll(',', ''));
  if (comma === 'decimal' && decimalComma.test(text)) return Number(text.replaceAll('.', '').replace(',', '.'));
  const infinite = /^([+-]?)inf(?:inity)?$/i.exec(text);
  return infinite ? (infinite[1] === '-' ? -Infinity : Infinity) : null;
}

const signs = /[$€£¥%]|(?<=\d\s?)(?:DA|DZD|EUR|USD|GBP|MAD|TND)$|^(?:DA|DZD|EUR|USD|GBP|MAD|TND)(?=\s?\d)/;
/** Leaves out a sign such as €, wherever it stands. */
export const withoutUnit = (text: string, unit: string | undefined) => (unit ? text.replace(unit, '').trim() : text);

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const time = String.raw`(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?\s*([AaPp][Mm])?\s*(Z|(?:GMT|UTC)?[+-]\d{1,2}(?::?\d{2})?|GMT|UTC)?)?`;
const yearFirst = new RegExp(String.raw`^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})${time}$`);
const yearLast = new RegExp(String.raw`^(\d{1,2})([-/.])(\d{1,2})\2(\d{4})${time}$`);
const dayMonthName = new RegExp(String.raw`^(\d{1,2})[ -]([A-Za-z]{3,9})\.?,?[ -](\d{4})${time}$`);
const monthNameDay = new RegExp(String.raw`^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})${time}$`);

type DateShape = 'fixed' | 'order-dependent';
interface DateReading {
  ms: number | null;
  shape: DateShape;
}

/**
 * Reads a date without guessing: 03/04/2025 needs an explicit order.
 * A text with the shape of a date but an impossible day, such as 2024-02-30, has a null value.
 */
export function parseDate(input: string, order: TypeChoice['dateOrder'] = 'dmy'): DateReading | null {
  const text = input.trim();
  let match = yearFirst.exec(text);
  if (match) return { ms: toMs(+match[1]!, +match[3]!, +match[4]!, match.slice(5)), shape: 'fixed' };
  match = yearLast.exec(text);
  if (match) {
    const [first, second] = [+match[1]!, +match[3]!];
    const [day, month] = order === 'mdy' ? [second, first] : [first, second];
    return { ms: toMs(+match[4]!, month, day, match.slice(5)), shape: 'order-dependent' };
  }
  match = dayMonthName.exec(text);
  if (match) return named(match[2]!, +match[1]!, +match[3]!, match.slice(4));
  match = monthNameDay.exec(text);
  return match ? named(match[1]!, +match[2]!, +match[3]!, match.slice(4)) : null;
}

const fullMonths = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
function named(name: string, day: number, year: number, rest: string[]): DateReading | null {
  const lower = name.toLowerCase();
  const month = lower === 'sept' ? 8 : months.includes(lower) ? months.indexOf(lower) : fullMonths.indexOf(lower);
  return month < 0 ? null : { ms: toMs(year, month + 1, day, rest), shape: 'fixed' };
}

function toMs(year: number, month: number, day: number, [h, m, s, fraction, half, zone]: (string | undefined)[]): number | null {
  let hour = Number(h ?? 0);
  if (half) {
    if (hour < 1 || hour > 12) return null;
    hour = (hour % 12) + (half.toLowerCase() === 'pm' ? 12 : 0);
  }
  const minute = Number(m ?? 0);
  const second = Number(s ?? 0);
  if (hour > 23 || minute > 59 || second > 59) return null;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  // Rolling over (30 February becoming 1 March) means the date does not exist.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const milli = Math.floor(Number(`0.${fraction ?? 0}`) * 1000);
  let ms = date.getTime() + ((hour * 60 + minute) * 60 + second) * 1000 + milli;
  const offset = zone ? /([+-])(\d{1,2}):?(\d{2})?$/.exec(zone) : null;
  if (offset) {
    const shift = (Number(offset[2]) * 60 + Number(offset[3] ?? 0)) * 60_000;
    ms += offset[1] === '-' ? shift : -shift;
  }
  return ms;
}

const booleans = new Map<string, boolean>(
  ([['true', 'false'], ['yes', 'no'], ['y', 'n'], ['t', 'f']] as const).flatMap(([yes, no]) => [[yes, true], [no, false]] as const),
);
export const parseBoolean = (text: string): boolean | null => booleans.get(text.trim().toLowerCase()) ?? null;

export interface Inference {
  kind: ColumnKind;
  /** Share of non-missing cells that fit the chosen type. */
  confidence: number;
  reason: string;
  /** Set when the user picked the type instead of accepting the detected one. */
  chosen: boolean;
  /** A question only the user can settle. */
  question?: 'date-order';
  /** Texts treated as missing, with how often each occurred. */
  missingTokens: { text: string; count: number }[];
}

/** A type is accepted when at least this share of cells fits; the rest are listed as unreadable. */
const tolerance = 0.95;

export function inferColumn(raw: RawColumn, missingTokens: readonly string[], choice?: TypeChoice): { column: Column; inference: Inference } {
  const counts = new Float64Array(raw.dictionary.length);
  for (let i = 0; i < raw.codes.length; i++) if (raw.codes[i]! >= 0) counts[raw.codes[i]!]!++;
  const tokens = new Set(missingTokens);
  const isMissing = raw.dictionary.map((text) => tokens.has(text.trim()));
  const tokenCounts = raw.dictionary.flatMap((text, i) => (isMissing[i] ? [{ text: text.trim(), count: counts[i]! }] : []));
  const total = counts.reduce((sum, count, i) => sum + (isMissing[i] ? 0 : count), 0);
  const share = (fits: (text: string) => boolean) =>
    total === 0 ? 0 : raw.dictionary.reduce((sum, text, i) => sum + (!isMissing[i] && fits(text) ? counts[i]! : 0), 0) / total;

  const decided: Decision = choice
    ? { ...choice, reason: 'You chose this type.', question: undefined }
    : raw.labelled
      ? { kind: 'category', reason: 'The file gives every value a label.' }
      : decide(raw.dictionary.filter((_, i) => !isMissing[i]), share, total);
  const { column, fits } = convert(raw, isMissing, decided);
  if (column.kind === 'category') {
    const levels = raw.labelled?.levels ?? findOrder(column.dictionary);
    if (levels && levels.length > 1) {
      column.levels = levels;
      decided.reason += ` They have an order: ${levels.join(' < ')}.`;
    }
  }
  const inference: Inference = {
    kind: decided.kind,
    confidence: total === 0 ? 1 : fits / total,
    reason: decided.reason,
    chosen: choice !== undefined,
    missingTokens: tokenCounts,
  };
  if (decided.question) inference.question = decided.question;
  return { column, inference };
}

type Decision = TypeChoice & { reason: string; question?: Inference['question'] | undefined };

function decide(values: string[], share: (fits: (text: string) => boolean) => number, total: number): Decision {
  if (total === 0) return { kind: 'text', reason: 'The column is empty.' };
  const percent = (value: number) => (value === 1 ? 'All values' : `${(Math.floor(value * 1000) / 10).toFixed(1)}% of values`);

  if (values.every((v) => parseBoolean(v) !== null)) {
    return { kind: 'boolean', reason: `Only holds ${values.slice(0, 2).join(' and ')}.` };
  }

  // Postcodes and codes lose information as numbers.
  if (values.some((v) => /^0\d+$/.test(v.trim())) && share((v) => /^\d+$/.test(v.trim())) >= tolerance) {
    return { ...labelKind(values, total), reason: 'Some values start with zero, so they are codes rather than quantities.' };
  }
  const plain = share((v) => parseNumber(v, 'thousands') !== null);
  const comma = share((v) => parseNumber(v, 'decimal') !== null);
  if (Math.max(plain, comma) >= tolerance) {
    const decimal = comma > plain;
    const hasComma = values.some((v) => v.includes(','));
    const note = decimal
      ? ' Commas are read as decimals.'
      : hasComma
        ? values.some((v) => /,\d{3},|,\d{3}\./.test(v))
          ? ' Commas are read as thousands separators.'
          : ' Commas are read as thousands separators; change this if they mark decimals.'
        : '';
    return { kind: 'number', comma: decimal ? 'decimal' : 'thousands', reason: `${percent(Math.max(plain, comma))} are numbers.${note}` };
  }

  const unit = commonSign(values);
  if (unit) {
    const read = (mode: 'decimal' | 'thousands') => share((v) => parseNumber(withoutUnit(v, unit), mode) !== null);
    const [plainUnit, commaUnit] = [read('thousands'), read('decimal')];
    const best = Math.max(plainUnit, commaUnit);
    if (best >= tolerance) {
      const decimal = commaUnit > plainUnit;
      return { kind: 'number', comma: decimal ? 'decimal' : 'thousands', unit, reason: `${percent(best)} are numbers once the “${unit}” is left out.${decimal ? ' Commas are read as decimals.' : ''}` };
    }
  }

  const dates = share((v) => parseDate(v) !== null);
  if (dates >= tolerance) {
    const ordered = values.filter((v) => parseDate(v)?.shape === 'order-dependent');
    const fails = (order: 'dmy' | 'mdy') => ordered.filter((v) => parseDate(v, order)?.ms === null).length;
    if (ordered.length > 0) {
      const [dmy, mdy] = [fails('dmy'), fails('mdy')];
      if (dmy === mdy) {
        return {
          ...labelKind(values, total),
          question: 'date-order',
          reason: `Looks like dates, but ${ordered[0]} could be read two ways. Choose which comes first, the day or the month.`,
        };
      }
      const dateOrder = dmy < mdy ? 'dmy' : 'mdy';
      return { kind: 'date', dateOrder, reason: `${percent(dates)} are dates with the ${dateOrder === 'dmy' ? 'day' : 'month'} first; other readings give impossible dates.` };
    }
    return { kind: 'date', reason: `${percent(dates)} are dates.` };
  }
  return labelKind(values, total);
}

/** The sign that at least half of the values carry. */
function commonSign(values: string[]): string | null {
  const counts = new Map<string, number>();
  for (const value of values) {
    const sign = signs.exec(value.trim())?.[0];
    if (sign) counts.set(sign, (counts.get(sign) ?? 0) + 1);
  }
  const [best] = [...counts].sort((a, b) => b[1] - a[1]);
  return best && best[1] >= values.length / 2 ? best[0] : null;
}

function labelKind(values: string[], total: number): Decision {
  const averageLength = values.reduce((sum, v) => sum + v.length, 0) / values.length;
  const repeats = total / values.length;
  if (averageLength <= 40 && (values.length <= 20 ? repeats >= 1.5 : repeats >= 5)) {
    return { kind: 'category', reason: `${values.length.toLocaleString('en')} distinct ${values.length === 1 ? 'label' : 'labels'} that repeat.` };
  }
  return { kind: 'text', reason: 'Values are mostly different from one another.' };
}

function convert(raw: RawColumn, isMissing: boolean[], choice: TypeChoice): { column: Column; fits: number } {
  const n = raw.codes.length;
  const valid = new Uint8Array(n);
  let fits = 0;
  if (choice.kind === 'category' || choice.kind === 'text') {
    const remap = new Int32Array(raw.dictionary.length);
    const dictionary: string[] = [];
    raw.dictionary.forEach((text, i) => {
      if (!isMissing[i]) remap[i] = dictionary.push(text) - 1;
    });
    const codes = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const code = raw.codes[i]!;
      if (code < 0 || isMissing[code]) continue;
      codes[i] = remap[code]!;
      valid[i] = 1;
      fits++;
    }
    return { column: { kind: choice.kind, name: raw.name, codes, dictionary, valid }, fits };
  }

  const read: (text: string) => number | null =
    choice.kind === 'number'
      ? (text) => parseNumber(withoutUnit(text, choice.unit), choice.comma)
      : choice.kind === 'date'
        ? (text) => parseDate(text, choice.dateOrder)?.ms ?? null
        : (text) => {
            const value = parseBoolean(text) ?? (text.trim() === '1' ? true : text.trim() === '0' ? false : null);
            return value === null ? null : Number(value);
          };
  const parsed = raw.dictionary.map((text, i) => (isMissing[i] ? null : read(text)));
  const values = choice.kind === 'boolean' ? new Uint8Array(n) : new Float64Array(n);
  const badRows: number[] = [];
  const texts: string[] = [];
  for (let i = 0; i < n; i++) {
    const code = raw.codes[i]!;
    if (code < 0 || isMissing[code]) continue;
    const value = parsed[code];
    if (value === null || value === undefined) {
      badRows.push(i);
      texts.push(raw.dictionary[code]!);
      continue;
    }
    values[i] = value;
    valid[i] = 1;
    fits++;
  }
  const unreadable: { unreadable?: Unreadable } = badRows.length ? { unreadable: { rows: Uint32Array.from(badRows), texts } } : {};
  const base = { name: raw.name, valid, ...unreadable };
  const column: Column =
    choice.kind === 'boolean'
      ? { ...base, kind: 'boolean', values: values as Uint8Array }
      : { ...base, kind: choice.kind, values: values as Float64Array };
  return { column, fits };
}
