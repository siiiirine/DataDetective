import { AppError } from '@/core/errors';
import { cellText, findColumn, sortRows, type Dataset } from '@/data/column';
import { decodeText } from '@/data/parse/encoding';
import { parseDelimited } from '@/data/parse/delimited';
import { extension, listEntries, type Entry } from './archive';
import { parseNpy, parseWav, type NumberArray } from './npy';
import type { MediaKind, Source } from './types';

export type Content =
  | { type: 'file'; blob: Blob }
  | { type: 'pixels'; rgba: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }
  | { type: 'signal'; channels: Float32Array[]; rate: number | null }
  | { type: 'text'; text: string };
export interface RawItem {
  name: string;
  label: string;
  split: string;
  load: () => Promise<Content> | Content;
}
export interface Reading {
  id: string;
  label: string;
}
export interface Plan {
  kind: MediaKind | 'table';
  count: number;
  /** How the files were understood, in one sentence each. */
  notes: string[];
  /** Ways to read the numbers when the shape alone does not settle it. The first is the most likely. */
  readings: Reading[];
}
export interface Gathered {
  plan: Plan;
  channels: string[];
  items: (reading: string, size: number) => RawItem[];
  /** The only file, when it is an ordinary table. */
  table?: Entry;
}

const imageTypes = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'tif', 'tiff', 'heic', 'ico', 'svg']);
const tableTypes = new Set(['csv', 'tsv', 'xlsx', 'json', 'jsonl', 'parquet']);
const splitOf = (word: string) => (/^(train|training)$/i.test(word) ? 'train' : /^(val|valid|validation|dev)$/i.test(word) ? 'validation' : /^(test|testing)$/i.test(word) ? 'test' : '');
const baseName = (path: string) => path.split('/').at(-1)!;
const stem = (path: string) => baseName(path).replace(/\.[^.]+$/, '');

/** Reads labels and splits from the folders, as in "train/cats/12.jpg", or from names such as "cat.12.jpg". */
export function placeFiles(paths: string[]): { places: { label: string; split: string }[]; from: 'folders' | 'names' | null; splits: boolean } {
  const parts = paths.map((path) => {
    const folders = path.split('/').slice(0, -1);
    const at = folders.findIndex((f) => splitOf(f));
    return { split: at < 0 ? '' : splitOf(folders[at]!), folders: folders.filter((_, i) => i !== at) };
  });
  let shared = 0;
  while (parts.every((p) => p.folders.length > shared && p.folders[shared] === parts[0]!.folders[shared])) shared++;
  let places = parts.map((p) => ({ split: p.split, label: p.folders[shared] ?? '' }));
  const splits = parts.some((p) => p.split);
  if (places.some((p) => p.label)) return { places, from: 'folders', splits };
  const prefixes = paths.map((path) => /^([\p{L}_-]*\p{L})[ ._-]*\d+$/u.exec(stem(path))?.[1]?.toLowerCase() ?? '');
  const kinds = new Set(prefixes);
  if (!kinds.has('') && kinds.size > 1 && kinds.size <= paths.length / 4) {
    places = places.map((p, i) => ({ ...p, label: prefixes[i]! }));
    return { places, from: 'names', splits };
  }
  return { places, from: null, splits };
}

const text = async (entry: Entry) => decodeText(new Uint8Array(await (await entry.read()).arrayBuffer())).text;

/** Labels listed in a table beside the files, matched by file name. */
async function labelTable(tables: Entry[], paths: string[]) {
  const keys = new Map(paths.flatMap((p, i) => [[p.toLowerCase(), i], [baseName(p).toLowerCase(), i], [stem(p).toLowerCase(), i]] as const));
  const labels = new Map<number, string>();
  let used = '';
  for (const entry of tables.slice(0, 5)) {
    const table = await parseDelimited(await text(entry), {}).catch(() => null);
    if (!table || table.columns.length < 2 || !table.rowCount) continue;
    const cell = (c: number, r: number) => table.columns[c]!.dictionary[table.columns[c]!.codes[r]!] ?? '';
    const rows = Array.from({ length: Math.min(200, table.rowCount) }, (_, r) => r);
    const key = table.columns.findIndex((_, c) => rows.filter((r) => keys.has(cell(c, r).toLowerCase())).length >= rows.length / 2);
    if (key < 0) continue;
    const others = table.columns.map((_, c) => c).filter((c) => c !== key);
    const named = others.find((c) => /label|class|target|categor|species|breed|diagnos|^y$/i.test(table.columns[c]!.name));
    const column = named ?? others.find((c) => table.columns[c]!.dictionary.length <= Math.max(2, table.rowCount / 4));
    if (column === undefined) continue;
    for (let r = 0; r < table.rowCount; r++) {
      const at = keys.get(cell(key, r).toLowerCase());
      if (at !== undefined && cell(column, r)) labels.set(at, cell(column, r));
    }
    used ||= `Labels come from the column "${table.columns[column]!.name}" of ${baseName(entry.path)}.`;
  }
  return labels.size ? { labels, used } : null;
}

const numeric = (sample: string) => {
  const words = sample.slice(0, 4000).split(/[\s,;|]+/).filter(Boolean);
  return words.length > 0 && words.filter((w) => /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$|^nan$/i.test(w)).length >= 0.8 * words.length;
};

/** Columns of a text file as channels. A column that only counts time is left out. */
export function signalFromText(name: string, content: string): Float32Array[] {
  const lines = content.split(/\r\n?|\n/).filter((l) => l.trim());
  const delimiter = [',', ';', '\t'].find((d) => lines[0]?.includes(d));
  const split = (line: string) => (delimiter ? line.split(delimiter) : line.trim().split(/\s+/)).map((w) => w.trim());
  if (!lines.length) throw new AppError('invalid-input', `"${name}" is empty.`);
  const first = split(lines[0]!);
  const header = first.some((w) => w !== '' && Number.isNaN(Number(w)) && !/^nan$/i.test(w));
  if (header) lines.shift();
  // One line of numbers is one channel written across.
  const rows = lines.length === 1 && !header ? split(lines[0]!).map((w) => [w]) : lines.map(split);
  const width = Math.max(0, ...rows.slice(0, 100).map((r) => r.length));
  const channels: Float32Array[] = [];
  for (let c = 0; c < width; c++) {
    if (header && width > 1 && /^(time|timestamp|date|datetime|index|step|t|unnamed: 0|)$/i.test(first[c] ?? '')) continue;
    channels.push(Float32Array.from(rows, (r) => (r[c] === undefined || r[c] === '' ? NaN : Number(r[c]))));
  }
  if (!rows.length || !channels.some((x) => x.some(Number.isFinite))) throw new AppError('invalid-input', `"${name}" holds no numbers.`);
  return channels;
}

const asLabel = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6))));

/** Labels for the first dimension of an array: plain, in a column, or one column per label. */
function labelsOf(a: NumberArray): string[] | null {
  const n = a.shape[0]!;
  const width = a.shape.slice(1).reduce((x, y) => x * y, 1);
  if (a.texts) return width === 1 ? a.texts : null;
  if (width === 1) return Array.from({ length: n }, (_, i) => asLabel(a.numbers![i]!));
  if (a.shape.length !== 2 || width > 1000) return null;
  const labels: string[] = [];
  for (let i = 0; i < n; i++) {
    let hot = -1;
    for (let c = 0; c < width; c++) {
      const v = a.numbers![i * width + c]!;
      if (v === 1 && hot < 0) hot = c;
      else if (v !== 0) return null;
    }
    if (hot < 0) return null;
    labels.push(String(hot));
  }
  return labels;
}

interface Data {
  array: NumberArray;
  labels: string[] | null;
  split: string;
}

export function pairArrays(arrays: NumberArray[]): Data[] {
  const words = (name: string) => name.toLowerCase().replace(/\.npy$/, '').split(/[^a-z0-9]+|(?<=[a-z])(?=\d)/).filter(Boolean);
  const split = (a: NumberArray) => words(a.name).map(splitOf).find(Boolean) ?? words(a.name).map((w) => splitOf(w.replace(/^[xy]/, ''))).find(Boolean) ?? '';
  const isLabel = (a: NumberArray) => words(a.name).some((w) => /^(y|ys|label|labels|target|targets|class|classes|y(train|test|val|valid))$/.test(w));
  const data = arrays.filter((a) => a.numbers && a.shape.length >= 2 && !isLabel(a));
  const rest = arrays.filter((a) => !data.includes(a));
  if (!data.length) return rest.filter((a) => a.numbers && a.shape.length === 1 && !isLabel(a)).slice(0, 1).map((array) => ({ array, labels: null, split: '' }));
  const order = ['train', '', 'validation', 'test'];
  data.sort((a, b) => order.indexOf(split(a)) - order.indexOf(split(b)));
  return data.map((array) => {
    const fits = rest.filter((r) => r.shape[0] === array.shape[0] && labelsOf(r));
    const best = fits.find((r) => split(r) === split(array) && isLabel(r)) ?? fits.find((r) => split(r) === split(array)) ?? (split(array) ? undefined : fits[0]);
    return { array, labels: best ? labelsOf(best) : null, split: split(array) };
  });
}

/** How an array of this shape can be read, most likely first. */
export function readingsOf({ shape, type }: Pick<NumberArray, 'shape' | 'type'>): Reading[] {
  const [n, a, b, c] = shape as [number, number, number, number];
  const windows = { id: 'windows', label: 'One long recording, cut into windows' };
  if (shape.length === 1) return [windows];
  if (shape.length === 2) return [{ id: 'flat', label: `${n} signals of ${a} steps` }, { ...windows, label: `One recording of ${n} steps with ${a} channels, cut into windows` }].sort((x) => (a <= 12 && n > 50 * a && x.id === 'windows' ? -1 : 0));
  if (shape.length === 4) {
    const last = { id: 'pixels-last', label: `${n} images of ${b} × ${a} pixels, colours last` };
    const first = { id: 'pixels-first', label: `${n} images of ${c} × ${b} pixels, colours first` };
    const ok = [1, 3, 4].includes(c) ? [last] : [];
    if ([1, 3, 4].includes(a)) ok.push(first);
    return ok;
  }
  if (shape.length !== 3) return [];
  const image = { id: 'grey', label: `${n} grey images of ${b} × ${a} pixels` };
  const steps = { id: 'steps-first', label: `${n} signals of ${a} steps with ${b} channels` };
  const channels = { id: 'channels-first', label: `${n} signals of ${b} steps with ${a} channels` };
  const signals = b > 4 * a ? [channels, steps] : [steps, channels];
  return (type === 'uint8' || a === b) && a >= 8 && b >= 8 ? [image, ...signals] : [...signals, ...(a >= 8 && b >= 8 ? [image] : [])];
}

function arrayItems(data: Data[], reading: string, size: number): RawItem[] {
  const items: RawItem[] = [];
  for (const { array, labels, split } of data) {
    const v = array.numbers!;
    const [n, a = 1, b = 1, c = 1] = array.shape as [number, number?, number?, number?];
    const digits = String(Math.max(0, n - 1)).length;
    const name = (i: number) => `${data.length > 1 ? `${array.name.replace(/\.npy$/, '')} ` : ''}#${String(i).padStart(digits, '0')}`;
    const signal = (steps: number, channels: number, at: (t: number, k: number) => number): Content => ({ type: 'signal', rate: null, channels: Array.from({ length: channels }, (_, k) => Float32Array.from({ length: steps }, (_, t) => v[at(t, k)]!)) });
    if (reading === 'windows') {
      const channels = array.shape.length === 1 ? 1 : a;
      for (let s = 0, k = 0; s + size <= n; s += size, k++) {
        // A window takes the label of its steps only when they agree.
        const inside = labels?.slice(s, s + size);
        items.push({ name: `steps ${s} to ${s + size - 1}`, label: inside?.every((l) => l === inside[0]) ? inside[0]! : '', split, load: () => signal(size, channels, (t, c2) => (s + t) * channels + c2) });
      }
      continue;
    }
    const add = (load: (i: number) => Content) => {
      for (let i = 0; i < n; i++) items.push({ name: name(i), label: labels?.[i] ?? '', split, load: () => load(i) });
    };
    if (reading === 'flat') add((i) => signal(a, 1, (t) => i * a + t));
    else if (reading === 'steps-first') add((i) => signal(a, b, (t, k) => (i * a + t) * b + k));
    else if (reading === 'channels-first') add((i) => signal(b, a, (t, k) => (i * a + k) * b + t));
    else {
      // Values are taken as 0 to 255, 0 to 1, or stretched when they were already normalised.
      let [low, high] = [Infinity, -Infinity];
      for (let i = 0; i < v.length; i++) {
        if (v[i]! < low) low = v[i]!;
        if (v[i]! > high) high = v[i]!;
      }
      const whole = array.type === 'uint8' || (low >= 0 && high > 16 && high <= 255);
      const [from, scale] = whole ? [0, 1] : low >= 0 && high <= 1 ? [0, 255] : [Math.min(0, low), 255 / (high - Math.min(0, low) || 1)];
      const [height, width, colours] = reading === 'pixels-first' ? [b, c, a] : [a, b, reading === 'grey' ? 1 : c];
      add((i) => {
        const rgba = new Uint8ClampedArray(4 * width * height);
        const start = i * height * width * colours;
        for (let p = 0; p < width * height; p++) {
          const get = (k: number) => (v[reading === 'pixels-first' ? start + k * width * height + p : start + p * colours + k]! - from) * scale;
          for (let k = 0; k < 3; k++) rgba[4 * p + k] = get(colours === 1 ? 0 : k);
          rgba[4 * p + 3] = colours === 4 ? get(3) : 255;
        }
        return { type: 'pixels', rgba, width, height };
      });
    }
  }
  return items;
}

/** Works out what the chosen files are, without changing or decoding more than needed. */
export async function gather(files: Source[]): Promise<Gathered> {
  const entries = await listEntries(files);
  const of = (test: (type: string) => boolean) => entries.filter((e) => test(extension(e.path)));
  const images = of((t) => imageTypes.has(t));
  const tables = of((t) => t === 'csv' || t === 'tsv');
  const sounds = of((t) => t === 'wav');
  const singles = of((t) => t === 'npy');
  const bundles = of((t) => t === 'npz');
  const plain = of((t) => t === 'txt' || t === 'md');
  const left = (used: number) => (entries.length > used ? [`${entries.length - used} other ${entries.length - used === 1 ? 'file was' : 'files were'} left out.`] : []);
  if (entries.length === 1 && tableTypes.has(extension(entries[0]!.path))) return { plan: { kind: 'table', count: 1, notes: [], readings: [] }, channels: [], items: () => [], table: entries[0]! };

  const fromFiles = async (kind: MediaKind, chosen: Entry[], load: (e: Entry) => Promise<Content>, side: Entry[]): Promise<Gathered> => {
    const listed = await labelTable(side, chosen.map((e) => e.path));
    const { places, from, splits } = placeFiles(chosen.map((e) => e.path));
    const notes = [listed ? listed.used : from === 'folders' ? 'Labels come from the folder names.' : from === 'names' ? 'Labels come from the start of the file names.' : 'No labels were found. Put the files of each label in a folder with its name, or add a CSV file with names and labels.'];
    if (splits) notes.push('Folders such as train and test are used as splits.');
    const items = chosen.map((e, i): RawItem => ({ name: e.path, label: listed ? (listed.labels.get(i) ?? '') : places[i]!.label, split: places[i]!.split, load: () => load(e) }));
    return { plan: { kind, count: items.length, notes: [...notes, ...left(chosen.length + (listed ? side.length : 0))], readings: [] }, channels: [], items: () => items };
  };
  if (images.length) return fromFiles('images', images, async (e) => ({ type: 'file', blob: await e.read() }), tables);

  const arrays: NumberArray[] = [];
  for (const e of bundles) {
    for (const inner of await listEntries([{ path: 'arrays.zip', blob: await e.read() }])) arrays.push(parseNpy(inner.path, await (await inner.read()).arrayBuffer()));
  }
  // A few .npy files are whole datasets; many are one item each.
  if (singles.length <= 8) for (const e of singles) arrays.push(parseNpy(baseName(e.path), await (await e.read()).arrayBuffer()));
  if (arrays.length) {
    const pairs = pairArrays(arrays);
    if (!pairs.length) throw new AppError('unsupported', 'None of these arrays holds a dataset. The first dimension must count the items.');
    const readings = readingsOf(pairs[0]!.array);
    const same = pairs.filter((p) => p.array.shape.length === pairs[0]!.array.shape.length && p.array.shape.slice(1).join() === pairs[0]!.array.shape.slice(1).join());
    if (!readings.length) throw new AppError('unsupported', `The array "${pairs[0]!.array.name}" has the shape (${pairs[0]!.array.shape.join(', ')}), which is neither a set of images nor of signals.`);
    const kind = /pixels|grey/.test(readings[0]!.id) ? 'images' : 'signals';
    const labelled = same.some((p) => p.labels);
    const notes = [`Read ${same.map((p) => `${p.array.name.replace(/\.npy$/, '')} (${p.array.shape.join(', ')})`).join(' and ')}.`, labelled ? 'Labels come from the matching label array.' : 'No label array of the same length was found.'];
    if (pairs.length > same.length) notes.push('Arrays of a different shape were left out.');
    return { plan: { kind, count: same.reduce((s, p) => s + p.array.shape[0]!, 0), notes, readings }, channels: [], items: (reading, size) => arrayItems(same, reading, size) };
  }
  if (singles.length) {
    return fromFiles('signals', singles, async (e) => {
      const a = parseNpy(baseName(e.path), await (await e.read()).arrayBuffer());
      if (!a.numbers || a.shape.length > 2) throw new AppError('unsupported', 'Only one or two dimensions can be read as a signal.');
      return arrayItems([{ array: { ...a, shape: [1, a.shape[0]!, a.shape[1] ?? 1] }, labels: null, split: '' }], (a.shape[1] ?? 1) > 4 * a.shape[0]! ? 'channels-first' : 'steps-first', 0)[0]!.load();
    }, tables);
  }
  if (sounds.length) return fromFiles('signals', sounds, async (e) => ({ type: 'signal', ...parseWav(baseName(e.path), await (await e.read()).arrayBuffer()) }), tables);

  const samples = await Promise.all(plain.slice(0, 5).map(text));
  if (plain.length && plain.length >= tables.length && !samples.every(numeric)) return fromFiles('texts', plain, async (e) => ({ type: 'text', text: await text(e) }), tables);
  const signals = [...tables, ...(samples.every(numeric) ? plain : [])];
  if (signals.length > 1) return fromFiles('signals', signals, async (e) => ({ type: 'signal', rate: null, channels: signalFromText(baseName(e.path), await text(e)) }), []);
  throw new AppError('unsupported', 'No images, signals or texts were found. Supported are image files, WAV recordings, NumPy arrays (.npy, .npz), and folders or zip archives of text or CSV files.');
}

/** How the rows of an open table become items. */
export type TableUse =
  | { type: 'sequences'; id: string; values: string[]; order?: string; label?: string; split?: string }
  | { type: 'windows'; values: string[]; size: number; label?: string }
  | { type: 'rows'; values: string[]; label?: string; split?: string }
  | { type: 'texts'; text: string; label?: string; split?: string };

export function fromTable(data: Dataset, use: TableUse): Gathered {
  const cell = (name: string | undefined, row: number) => (name ? (cellText(findColumn(data, name), row) ?? '') : '');
  const splitText = (name: string | undefined, row: number) => splitOf(cell(name, row)) || cell(name, row);
  const rows = Array.from({ length: data.rowCount }, (_, i) => i);
  if (use.type === 'texts') {
    const items = rows.flatMap((i): RawItem[] => (cell(use.text, i) ? [{ name: `row ${data.rowIds[i]! + 1}`, label: cell(use.label, i), split: splitText(use.split, i), load: () => ({ type: 'text', text: cell(use.text, i) }) }] : []));
    return { plan: { kind: 'texts', count: items.length, notes: [], readings: [] }, channels: [], items: () => items };
  }
  if (!use.values.length) throw new AppError('invalid-input', 'Choose at least one column with numbers.');
  const columns = use.values.map((name) => {
    const c = findColumn(data, name);
    if (c.kind !== 'number') throw new AppError('invalid-input', `"${name}" does not hold numbers.`);
    return c;
  });
  const value = (c: number, row: number) => (columns[c]!.valid[row] ? columns[c]!.values[row]! : NaN);
  const signal = (chosen: ArrayLike<number>): Content => ({ type: 'signal', rate: null, channels: columns.map((_, c) => Float32Array.from(chosen, (row) => value(c, row))) });
  let items: RawItem[];
  let channels = use.values;
  const agreed = (chosen: number[], name: string | undefined) => (name && chosen.every((r) => cell(name, r) === cell(name, chosen[0]!)) ? cell(name, chosen[0]!) : '');
  if (use.type === 'rows') {
    channels = [];
    items = rows.map((i) => ({ name: `row ${data.rowIds[i]! + 1}`, label: cell(use.label, i), split: splitText(use.split, i), load: () => ({ type: 'signal', rate: null, channels: [Float32Array.from(columns, (_, c) => value(c, i))] }) }));
  } else if (use.type === 'windows') {
    items = [];
    if (!Number.isInteger(use.size) || use.size < 4) throw new AppError('invalid-input', 'A window needs at least 4 rows.');
    for (let s = 0; s + use.size <= data.rowCount; s += use.size) {
      const chosen = rows.slice(s, s + use.size);
      items.push({ name: `rows ${s + 1} to ${s + use.size}`, label: agreed(chosen, use.label), split: '', load: () => signal(chosen) });
    }
  } else {
    const order = use.order ? sortRows(findColumn(data, use.order)) : rows;
    const groups = new Map<string, number[]>();
    for (const row of order) {
      const id = cell(use.id, row);
      if (!id) continue;
      const group = groups.get(id);
      if (group) group.push(row);
      else groups.set(id, [row]);
    }
    items = [...groups].map(([name, chosen]) => {
      const split = agreed(chosen, use.split);
      return { name, label: agreed(chosen, use.label), split: splitOf(split) || split, load: () => signal(chosen) };
    });
  }
  return { plan: { kind: 'signals', count: items.length, notes: [], readings: [] }, channels, items: () => items };
}
