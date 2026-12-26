import Papa from 'papaparse';
import { AppError } from '@/core/errors';
import { parseNumber } from '../infer';
import { cleanNames, malformedLimit, RawBuilder, type MalformedRecord, type RawTable } from './raw';

export const delimiters = [',', ';', '\t', '|'] as const;
type Tick = (fraction: number) => Promise<void>;

interface ParserResult {
  data: string[][];
  errors: { type: string; code: string; row?: number }[];
  meta: { cursor: number };
}
function parsePiece(text: string, delimiter: string, ignoreLast: boolean): ParserResult {
  const parser = new Papa.Parser({ delimiter, newline: '\n' });
  return parser.parse(text, 0, ignoreLast) as ParserResult;
}

/** Picks the delimiter that splits the first lines into the most consistent number of fields. */
export function detectDelimiter(text: string): string {
  const sample = text.slice(0, 100_000);
  let best = { delimiter: ',', consistency: 0, width: 1 };
  for (const delimiter of delimiters) {
    const widths = parsePiece(sample, delimiter, sample.length < text.length)
      .data.slice(0, 100)
      .filter((row) => row.length > 1 || row[0] !== '')
      .map((row) => row.length);
    const counts = new Map<number, number>();
    for (const width of widths) counts.set(width, (counts.get(width) ?? 0) + 1);
    const [width, count] = [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0] ?? [1, 0];
    if (width < 2) continue;
    const consistency = count / widths.length;
    if (consistency > best.consistency || (consistency === best.consistency && width > best.width)) {
      best = { delimiter, consistency, width };
    }
  }
  return best.delimiter;
}

const filledCells = (row: readonly unknown[]) => row.filter((cell) => (typeof cell === 'string' ? cell.trim() !== '' : cell !== null && cell !== undefined)).length;
/**
 * How many rows stand above the table. Titles and notes fill one or two cells, while the header is as full as the rows under it.
 * Without a clear header further down, nothing is skipped.
 */
export function rowsAbove(rows: readonly (readonly unknown[])[]): number {
  const filled = rows.map(filledCells);
  const first = filled.findIndex((n) => n > 0);
  const usual = filled.filter((n) => n > 1).sort((a, b) => a - b);
  if (first < 0 || usual.length < 2) return 0;
  const full = Math.max(2, Math.ceil(0.6 * usual[Math.floor(usual.length / 2)]!));
  if (filled[first]! >= full) return 0;
  const at = filled.findIndex((n) => n >= full);
  const cells = rows[at]?.map((cell) => (typeof cell === 'string' ? cell : typeof cell === 'number' ? String(cell) : ''));
  return at > 0 && at <= 30 && cells && looksLikeHeader(cells) && filled.slice(at + 1).some((n) => n >= full) ? at : 0;
}
export const aboveNotice = (above: string[]) => (above.length ? [`${above.length} ${above.length === 1 ? 'row' : 'rows'} above the table ${above.length === 1 ? 'was' : 'were'} left out: ${above.slice(0, 3).map((t) => `“${t.slice(0, 80)}”`).join(', ')}${above.length > 3 ? ' and more' : ''}.`] : []);

/** A header is a first row of distinct, non-empty labels with no numbers in it. */
export function looksLikeHeader(first: readonly string[]): boolean {
  const cells = first.map((cell) => cell.trim());
  const named = cells.filter(Boolean);
  if (named.length === 0) return false;
  return named.every((cell) => parseNumber(cell) === null && !/^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/.test(cell));
}

export async function parseDelimited(
  input: string,
  options: { delimiter?: string | undefined; header?: boolean | undefined; skip?: number | undefined },
  tick: Tick = () => Promise.resolve(),
): Promise<RawTable & { delimiter: string; header: boolean; skip: number }> {
  const text = input.includes('\r') ? input.replace(/\r\n?/g, '\n') : input;
  if (!text.trim()) throw new AppError('invalid-input', 'The file is empty.');
  if (text.includes('\0')) throw new AppError('invalid-input', 'This looks like a binary file, not a text table.');
  const delimiter = options.delimiter ?? detectDelimiter(text);

  const builders: RawBuilder[] = [];
  const malformed: MalformedRecord[] = [];
  let malformedCount = 0;
  let header = options.header;
  let names: { names: string[]; notices: string[] } | null = null;
  let skip = options.skip ?? (header === false ? 0 : undefined);
  let seen = 0;
  const above: string[] = [];
  let rowCount = 0;
  let blankLines = 0;
  const report = (problem: string, cells: string[]) => {
    malformedCount++;
    if (malformed.length < malformedLimit) {
      malformed.push({ record: rowCount, problem, content: cells.join(delimiter).slice(0, 300) });
    }
  };

  const step = 1_000_000;
  let position = 0;
  let size = step;
  while (position < text.length) {
    const end = Math.min(position + size, text.length);
    const last = end === text.length;
    const { data, errors, meta } = parsePiece(text.slice(position, end), delimiter, !last);
    if (!last && meta.cursor === 0) {
      size *= 2; // one record is longer than the piece, probably a long quoted cell
      continue;
    }
    const broken = new Set(errors.filter((e) => e.type === 'Quotes').map((e) => e.row));
    skip ??= rowsAbove(data.slice(0, 200));
    for (let i = 0; i < data.length; i++) {
      const cells = data[i]!;
      if (seen++ < skip) {
        const text = cells.filter((c) => c.trim()).join(' ');
        if (text) above.push(text);
        continue;
      }
      if (!names) {
        if (cells.length === 1 && cells[0] === '') continue;
        header ??= looksLikeHeader(cells);
        names = cleanNames(header ? cells : cells.map(() => null));
        if (!header) names.notices = ['The first row looks like data, so columns were given numbers as names.'];
        for (let c = 0; c < cells.length; c++) builders.push(new RawBuilder());
        if (header) continue;
      }
      const width = builders.length;
      if (last && i === data.length - 1 && cells.length === 1 && cells[0] === '') continue; // final newline
      if (cells.length === 1 && cells[0] === '' && width > 1) {
        blankLines++;
        continue;
      }
      rowCount++;
      for (let c = 0; c < width; c++) builders[c]!.push(cells[c]);
      if (broken.has(i)) report('Quotation marks are not closed or are misplaced', cells);
      else if (cells.length < width) report(`Has ${cells.length} fields instead of ${width}; the rest are empty`, cells);
      else if (cells.length > width) report(`Has ${cells.length} fields instead of ${width}; the extra ones are not in the table`, cells);
    }
    if (last) break;
    position += meta.cursor;
    size = step;
    await tick(position / text.length);
  }
  if (!names) throw new AppError('invalid-input', 'The file has no rows.');
  const notices = [...aboveNotice(above), ...names.notices];
  if (blankLines) notices.push(`${blankLines} blank ${blankLines === 1 ? 'line was' : 'lines were'} skipped.`);
  return {
    columns: builders.map((builder, i) => builder.build(names.names[i]!)),
    rowCount,
    malformedCount,
    malformed,
    notices,
    delimiter,
    header: header ?? false,
    skip: skip ?? 0,
    above,
  };
}
