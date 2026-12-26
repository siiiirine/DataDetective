import { AppError } from '@/core/errors';
import { formatDate } from '../column';
import { cleanNames, RawBuilder, type RawTable } from './raw';

/** Seconds from 14 October 1582, where SPSS starts counting, to 1970. */
const epoch = 12_219_379_200;
const dateFormats = new Set([20, 22, 23, 24, 28, 29, 30, 38, 39, 41]);

interface SavVariable {
  short: string;
  /** 0 for numbers, otherwise the number of bytes of a text. */
  width: number;
  /** Position among the 8-byte elements of a row. */
  at: number;
  label: string;
  format: number;
  missing: (value: number | string) => boolean;
}

/** Reads an SPSS file (.sav or .zsav), following the published description of the format by the PSPP project. */
export async function readSav(buffer: ArrayBuffer, tick: (fraction: number) => Promise<void> = () => Promise.resolve()): Promise<RawTable> {
  const damaged = () => new AppError('invalid-input', 'This SPSS file is damaged or incomplete.');
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  if (buffer.byteLength < 180) throw damaged();
  const little = [2, 3].includes(view.getInt32(64, true));
  if (!little && ![2, 3].includes(view.getInt32(64, false))) throw damaged();
  try {
    return await read();
  } catch (error) {
    if (error instanceof RangeError) throw damaged();
    throw error;
  }

  async function read(): Promise<RawTable> {
    let at = 176;
    const int = () => ((at += 4), view.getInt32(at - 4, little));
    const slice = (length: number) => {
      if (length < 0 || at + length > bytes.length) throw damaged();
      return bytes.subarray((at += length) - length, at);
    };
    const long = (position: number) => Number(view.getBigInt64(position, little));
    const compression = view.getInt32(72, little);
    const bias = view.getFloat64(84, little);
    const lowest = -Number.MAX_VALUE;

    // Texts are decoded after the dictionary, which names the encoding near its end.
    interface Found { short: Uint8Array; width: number; at: number; label: Uint8Array; format: number; missingCount: number; missing: Uint8Array[] }
    const found: Found[] = [];
    const byElement = new Map<number, number>();
    const labelSets: { pairs: { value: Uint8Array; label: Uint8Array }[]; elements: number[] }[] = [];
    let elements = 0;
    let encoding = '';
    let codePage = 0;
    let levels: number[] = [];
    let longNames: Uint8Array | null = null;
    let veryLong: Uint8Array | null = null;
    for (;;) {
      const type = int();
      if (type === 2) {
        const [width, hasLabel, missingCount, format] = [int(), int(), int(), int()];
        int();
        const short = slice(8);
        let label = new Uint8Array() as Uint8Array;
        if (hasLabel) {
          const length = int();
          label = slice(length);
          at += (4 - (length % 4)) % 4;
        }
        const missing = Array.from({ length: Math.abs(missingCount) }, () => slice(8));
        if (width >= 0) {
          byElement.set(elements + 1, found.length);
          found.push({ short, width, at: elements, label, format: (format >> 16) & 0xff, missingCount, missing });
        }
        elements++;
      } else if (type === 3) {
        const pairs = Array.from({ length: int() }, () => {
          const value = slice(8);
          const length = bytes[at++]!;
          const label = slice(length);
          at += (8 - ((length + 1) % 8)) % 8;
          return { value, label };
        });
        if (int() !== 4) throw damaged();
        labelSets.push({ pairs, elements: Array.from({ length: int() }, int) });
      } else if (type === 6) slice(80 * int());
      else if (type === 7) {
        const [subtype, size, count] = [int(), int(), int()];
        const from = at;
        const body = slice(size * count);
        if (subtype === 3 && count >= 8) codePage = view.getInt32(from + 28, little);
        else if (subtype === 11 && size === 4) levels = Array.from({ length: count }, (_, i) => view.getInt32(from + 4 * i, little));
        else if (subtype === 13) longNames = body;
        else if (subtype === 14) veryLong = body;
        else if (subtype === 20) encoding = String.fromCharCode(...body).trim();
      } else if (type === 999) {
        int();
        break;
      } else throw damaged();
    }
    if (found.length === 0) throw damaged();

    const decoder = makeDecoder(encoding, codePage);
    const text = (part: Uint8Array) => decoder.decode(part).replace(/[\s\0]+$/, '');
    const pairsOf = (body: Uint8Array | null, separator: RegExp) =>
      new Map((body ? decoder.decode(body) : '').split(separator).flatMap((entry) => ((cut) => (cut > 0 ? [[entry.slice(0, cut).replace(/^\0+/, '').toUpperCase(), entry.slice(cut + 1).replace(/\0/g, '')] as const] : []))(entry.indexOf('='))));
    const names = pairsOf(longNames, /\t/);
    const widths = pairsOf(veryLong, /\0\t|\t/);
    const number = (part: Uint8Array) => new DataView(part.buffer, part.byteOffset, 8).getFloat64(0, little);

    const variables: (SavVariable & { segments: number; measure: number; labels: Map<number | string, string> })[] = [];
    const perVariable = found.length > 0 && levels.length % found.length === 0 ? levels.length / found.length : 0;
    const owner = new Map<number, number>();
    for (let i = 0; i < found.length; ) {
      const v = found[i]!;
      const short = text(v.short).toUpperCase();
      const total = Number(widths.get(short) ?? 0);
      // A text above 255 bytes is stored as several variables in a row.
      const segments = total > 255 ? Math.ceil(total / 252) : 1;
      for (let s = 0; s < segments; s++) owner.set(i + s, variables.length);
      const single = v.missing.map((m) => (v.width > 0 ? text(m) : number(m)));
      const range = v.missingCount < 0 ? (single.slice(0, 2) as [number, number]) : null;
      const discrete = new Set<number | string>(range ? single.slice(2) : single);
      variables.push({
        short,
        width: total > 255 ? total : v.width,
        at: v.at,
        label: text(v.label),
        format: v.format,
        missing: (value) => discrete.has(value) || (range !== null && typeof value === 'number' && value >= range[0] && value <= range[1]),
        segments,
        measure: perVariable ? levels[i * perVariable]! : 0,
        labels: new Map(),
      });
      i += segments;
    }
    for (const set of labelSets) {
      for (const element of set.elements) {
        const variable = variables[owner.get(byElement.get(element) ?? -1) ?? -1];
        if (!variable) continue;
        for (const { value, label } of set.pairs) variable.labels.set(variable.width > 0 ? text(value) : number(value), text(label));
      }
    }

    const rowBytes = elements * 8;
    let rows: Rows;
    if (compression === 0) rows = plainRows(bytes, at, rowBytes);
    else if (compression === 1) rows = packedRows(bytes, at, rowBytes, bias, little);
    else if (compression === 2) rows = packedRows(await unpack(bytes, long(at + 8), view, little, long, damaged), 0, rowBytes, bias, little);
    else throw new AppError('unsupported', 'This SPSS file is packed in a way that cannot be read. Save it again in SPSS as .sav.');

    // Values are kept as they are first, because labels only apply when every value has one.
    const values = variables.map(() => [] as (number | string | null)[]);
    let userMissing = 0;
    let rowCount = 0;
    const expected = view.getInt32(80, little);
    for (let row = rows(); row && (expected < 0 || rowCount < expected); row = rows()) {
      const cells = new DataView(row.buffer, row.byteOffset, row.byteLength);
      variables.forEach((v, i) => {
        let value: number | string | null;
        if (v.width === 0) {
          const x = cells.getFloat64(8 * v.at, little);
          value = x === lowest || Number.isNaN(x) ? null : x;
        } else {
          const start = 8 * v.at;
          if (v.segments === 1) value = text(row.subarray(start, start + v.width)) || null;
          else {
            // Each part of a very long text fills 255 of its 256 bytes.
            const whole = new Uint8Array(v.width);
            for (let s = 0, to = 0; to < v.width; s++, to += 255) whole.set(row.subarray(start + 256 * s, start + 256 * s + Math.min(255, v.width - to)), to);
            value = text(whole) || null;
          }
        }
        if (value !== null && v.missing(value)) {
          userMissing++;
          value = null;
        }
        values[i]!.push(value);
      });
      if (++rowCount % 5000 === 0) await tick(expected > 0 ? rowCount / expected : 0);
    }

    const { names: clean, notices } = cleanNames(variables.map((v) => names.get(v.short) ?? v.short));
    let partly = 0;
    const columns = variables.map((v, i) => {
      const cells = values[i]!;
      const distinct = new Set(cells);
      distinct.delete(null);
      const named = v.labels.size > 0 && distinct.size > 0 && [...distinct].every((value) => v.labels.has(value!));
      if (v.labels.size > 0 && !named && [...distinct].some((value) => v.labels.has(value!))) partly++;
      const write = (value: number | string): string => {
        if (named) return v.labels.get(value)!;
        if (typeof value === 'string') return value;
        return dateFormats.has(v.format) ? formatDate(Math.round((value - epoch) * 1000)) : String(value);
      };
      const builder = new RawBuilder();
      for (const value of cells) builder.push(value === null ? null : write(value));
      const column = builder.build(clean[i]!);
      if (!named) return column;
      const inOrder = [...v.labels].filter(([value]) => !v.missing(value)).sort(([a], [b]) => (typeof a === 'number' && typeof b === 'number' ? a - b : a < b ? -1 : 1)).map(([, label]) => label);
      // SPSS marks which columns are ordinal. Without that mark, codes such as 1 = male are only names.
      return { ...column, labelled: { levels: v.measure === 2 ? [...new Set(inOrder)] : null } };
    });
    if (userMissing) notices.push(`${userMissing.toLocaleString('en')} ${userMissing === 1 ? 'cell holds a code' : 'cells hold codes'} that the SPSS file defines as missing. ${userMissing === 1 ? 'It is' : 'They are'} treated as missing.`);
    if (partly) notices.push(`${partly} ${partly === 1 ? 'column has' : 'columns have'} labels for only some of the values, so the values themselves are shown.`);
    const descriptions = Object.fromEntries(variables.flatMap((v, i) => (v.label && v.label !== clean[i] ? [[clean[i]!, v.label.slice(0, 500)]] : [])));
    return { columns, rowCount, malformedCount: 0, malformed: [], notices, descriptions };
  }
}

type Rows = () => Uint8Array | null;

function plainRows(bytes: Uint8Array, from: number, size: number): Rows {
  let at = from;
  return () => (at + size > bytes.length ? null : bytes.subarray((at += size) - size, at));
}

/** Each byte of a command block stands for one element: a small number, spaces, a missing value, or "written in full further on". */
function packedRows(bytes: Uint8Array, from: number, size: number, bias: number, little: boolean): Rows {
  let at = from;
  let commands = 0;
  let command = 8;
  let ended = false;
  return () => {
    if (ended) return null;
    const row = new Uint8Array(size);
    const cells = new DataView(row.buffer);
    for (let to = 0; to < size; ) {
      if (command === 8) {
        if (at + 8 > bytes.length) return null;
        commands = at;
        at += 8;
        command = 0;
      }
      const code = bytes[commands + command++]!;
      if (code === 0) continue;
      if (code === 252) {
        ended = true;
        return null;
      }
      if (code === 253) {
        if (at + 8 > bytes.length) return null;
        row.set(bytes.subarray(at, at + 8), to);
        at += 8;
      } else if (code === 254) row.fill(32, to, to + 8);
      else cells.setFloat64(to, code === 255 ? -Number.MAX_VALUE : code - bias, little);
      to += 8;
    }
    return row;
  };
}

const maximumUnpacked = 2_000_000_000;
/** A .zsav file holds the same blocks, packed in pieces that a table at the end lists. */
async function unpack(bytes: Uint8Array, trailer: number, view: DataView, little: boolean, long: (at: number) => number, damaged: () => AppError): Promise<Uint8Array> {
  const count = view.getInt32(trailer + 20, little);
  const pieces = Array.from({ length: count }, (_, i) => ({ from: long(trailer + 24 + 24 * i + 8), size: view.getInt32(trailer + 24 + 24 * i + 16, little), packed: view.getInt32(trailer + 24 + 24 * i + 20, little) }));
  const total = pieces.reduce((sum, p) => sum + p.size, 0);
  if (total > maximumUnpacked) throw new AppError('resource-limit', 'This file is too large to unpack in a browser tab.');
  const result = new Uint8Array(total);
  let to = 0;
  for (const piece of pieces) {
    const stream = new Blob([bytes.slice(piece.from, piece.from + piece.packed)]).stream().pipeThrough(new DecompressionStream('deflate'));
    const reader = stream.getReader();
    const end = to + piece.size;
    for (;;) {
      const { done, value } = await reader.read().catch(() => Promise.reject(damaged()));
      if (done) break;
      if (to + value.length > end) throw damaged();
      result.set(value, to);
      to += value.length;
    }
    if (to !== end) throw damaged();
  }
  return result;
}

function makeDecoder(name: string, codePage: number): TextDecoder {
  const byPage = codePage === 65001 ? 'utf-8' : codePage >= 1250 && codePage <= 1258 ? `windows-${codePage}` : codePage === 28591 ? 'iso-8859-1' : 'windows-1252';
  for (const label of [name, byPage]) {
    if (!label) continue;
    try {
      return new TextDecoder(label);
    } catch {
      // Not every name that SPSS writes is known to browsers; the code page says the same.
    }
  }
  return new TextDecoder('windows-1252');
}
