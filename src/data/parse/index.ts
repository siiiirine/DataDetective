import { AppError } from '@/core/errors';
import { defaultMissingTokens, type ImportSettings } from '@/core/project';
import { createDataset, type Dataset } from '../column';
import { inferColumn, type Inference } from '../infer';
import { parseJson, tableFromGrid, tableFromObjects } from './cells';
import { parseDelimited } from './delimited';
import { decodeText } from './encoding';
import type { MalformedRecord, RawTable } from './raw';

export type FileFormat = 'csv' | 'xlsx' | 'json' | 'parquet' | 'sav';

export interface ImportReport {
  format: FileFormat;
  /** The settings actually used, whether detected or chosen. */
  encoding?: string;
  delimiter?: string;
  header?: boolean;
  /** Rows above the table that were left out, counting blank ones. */
  skip?: number;
  above?: string[];
  descriptions?: Record<string, string>;
  sheet?: string;
  sheets?: string[];
  malformedCount: number;
  malformed: MalformedRecord[];
  notices: string[];
  inferences: Record<string, Inference>;
}

export const maximumFileBytes = 500_000_000;
type Tick = (label: string, fraction: number | null) => Promise<void>;

export function detectFormat(fileName: string, bytes: Uint8Array): FileFormat {
  const starts = (...expected: number[]) => expected.every((byte, i) => bytes[i] === byte);
  const kind = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase() ?? '';
  const refuse = (message: string): never => {
    throw new AppError('unsupported', message);
  };
  if (starts(0x50, 0x41, 0x52, 0x31)) return 'parquet';
  if (starts(0x24, 0x46, 0x4c, 0x32) || starts(0x24, 0x46, 0x4c, 0x33)) return 'sav';
  if (kind === 'dta') refuse('Stata files cannot be read directly. In Stata, choose File, Export, "Text data (delimited)", and open the .csv file here.');
  if (kind === 'sas7bdat' || kind === 'xpt') refuse('SAS files cannot be read directly. Export the table from SAS as .csv or .xlsx and open that.');
  if (kind === 'por') refuse('Portable SPSS files cannot be read directly. In SPSS, choose File, Save As, and save it as .sav.');
  if (kind === 'rds' || kind === 'rdata') refuse('R files cannot be read directly. In R, run write.csv(your_table, "data.csv", row.names = FALSE) and open the new file.');
  if (starts(0x25, 0x50, 0x44, 0x46)) refuse('This is a PDF. A table can only be read from a spreadsheet or text file: copy it into a spreadsheet and save that, or paste the copied cells on the first page.');
  if (starts(0x50, 0x4b, 0x03, 0x04)) {
    if (/\.(xlsx|xlsm)$/i.test(fileName)) return 'xlsx';
    if (/^(docx|pptx|odt|odp|pages)$/.test(kind)) refuse('This is a document, not a table. Copy the table out of it and paste the cells on the first page.');
    if (/^(ods|numbers)$/.test(kind)) refuse('This kind of spreadsheet cannot be read. Save it as .xlsx or .csv and open that.');
    return refuse('This is a zip archive. Extract it and open the file inside.');
  }
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) {
    throw new AppError('unsupported', 'Old Excel files (.xls) are not supported. Save the workbook as .xlsx and open that.');
  }
  if (/\.(json|jsonl|ndjson)$/i.test(fileName)) return 'json';
  if (/\.(xlsx|xlsm|parquet)$/i.test(fileName)) {
    throw new AppError('invalid-input', 'The file content does not match its extension. It may be damaged.');
  }
  return 'csv';
}

export async function importFile(
  fileName: string,
  buffer: ArrayBuffer,
  settings: ImportSettings,
  tick: Tick = () => Promise.resolve(),
): Promise<{ dataset: Dataset; report: ImportReport }> {
  if (buffer.byteLength === 0) throw new AppError('invalid-input', 'The file is empty.');
  if (buffer.byteLength > maximumFileBytes) {
    throw new AppError('resource-limit', `Files above ${maximumFileBytes / 1e6} MB cannot be opened in a browser tab.`);
  }
  const bytes = new Uint8Array(buffer);
  const format = detectFormat(fileName, bytes);
  await tick('Reading the file', null);

  let table: RawTable;
  const used: Partial<ImportReport> = {};
  if (format === 'csv' || format === 'json') {
    const { text, encoding, uncertain, replaced } = decodeText(bytes, settings.encoding);
    used.encoding = encoding;
    if (format === 'json') table = parseJson(text);
    else {
      const parsed = await parseDelimited(text, settings, (fraction) => tick('Reading rows', fraction));
      table = parsed;
      used.delimiter = parsed.delimiter;
      used.header = parsed.header;
      used.skip = parsed.skip;
    }
    if (uncertain) table.notices.unshift(`The text encoding was guessed as ${encoding}. Check accented letters.`);
    if (replaced) table.notices.unshift(`${replaced} characters could not be read with the ${encoding} encoding.`);
  } else if (format === 'xlsx') {
    const { default: readWorkbook } = await import('read-excel-file/universal-single-thread');
    const sheets = await readWorkbook(buffer, { trim: false }).catch((error: unknown) => {
      throw new AppError('invalid-input', `The workbook could not be read: ${error instanceof Error ? error.message : String(error)}`);
    });
    const sheet = settings.sheet === undefined ? (sheets.find((s) => s.data.length > 0) ?? sheets[0]) : sheets.find((s) => s.sheet === settings.sheet);
    if (!sheet) throw new AppError('invalid-input', `There is no sheet named "${settings.sheet ?? ''}".`);
    const parsed = tableFromGrid(sheet.data, settings.header, settings.skip);
    table = parsed;
    Object.assign(used, { header: parsed.header, skip: parsed.skip, sheet: sheet.sheet, sheets: sheets.map((s) => s.sheet) });
    table.notices.push('Formulas are read as their last saved result. A formula saved without one appears as missing.');
  } else if (format === 'sav') {
    const { readSav } = await import('./sav');
    table = await readSav(buffer, (fraction) => tick('Reading rows', fraction));
  } else {
    const [{ parquetReadObjects }, { compressors }] = await Promise.all([import('hyparquet'), import('hyparquet-compressors')]);
    const rows = await parquetReadObjects({ file: buffer, compressors }).catch((error: unknown) => {
      throw new AppError('invalid-input', `The Parquet file could not be read: ${error instanceof Error ? error.message : String(error)}`);
    });
    if (rows.length === 0) throw new AppError('invalid-input', 'The file has no rows.');
    table = tableFromObjects(rows);
  }
  if (table.rowCount === 0) throw new AppError('invalid-input', 'The file has column names but no rows.');

  const inferences: Record<string, Inference> = Object.create(null) as Record<string, Inference>;
  const columns = [];
  for (const [i, raw] of table.columns.entries()) {
    await tick('Identifying column types', i / table.columns.length);
    const choice = settings.types && Object.hasOwn(settings.types, raw.name) ? settings.types[raw.name] : undefined;
    const { column, inference } = inferColumn(raw, settings.missingTokens ?? defaultMissingTokens, choice);
    columns.push(column);
    inferences[raw.name] = inference;
  }
  const { malformed, malformedCount, notices, above, descriptions } = table;
  Object.assign(used, above?.length ? { above } : {}, descriptions ? { descriptions } : {});
  return { dataset: createDataset(columns), report: { format, ...used, malformed, malformedCount, notices, inferences: { ...inferences } } };
}
