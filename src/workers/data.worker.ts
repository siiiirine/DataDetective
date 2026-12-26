import { AppError, toAppError } from '@/core/errors';
import type { Part } from '@/core/investigation';
import type { ImportSettings } from '@/core/project';
import { byteSize, cellText, findColumn, type Dataset } from '@/data/column';
import { combine, previewCombination, suggestKeys } from '@/data/combine';
import { toCsv } from '@/data/export';
import { importFile, type ImportReport } from '@/data/parse';
import { computeView } from '@/data/view';
import { alternatives, analyse } from '@/engine/analyse';
import { computeChart } from '@/engine/chart';
import { explore, type Exploration } from '@/engine/explore';
import { computeFigure } from '@/engine/figure';
import { modelTable } from '@/engine/modelTable';
import { takePart } from '@/engine/parts';
import { computePivot } from '@/engine/pivot';
import { categoryCounts, profileDataset, type ColumnProfile } from '@/engine/profile';
import { inspectQuality } from '@/engine/quality';
import { buildSeries } from '@/engine/series';
import { applyOperation, describeOperation, madeFrom } from '@/operations/apply';
import { compareColumns, previewOperation, totals } from '@/operations/preview';
import type { Operation } from '@/operations/schema';
import { benchmark } from './benchmark';
import type { DataContract, Overview } from './contracts';
import { serve, type Context } from './protocol';

interface OpenFile {
  fileName: string;
  buffer: ArrayBuffer;
  sha256: string;
}
interface State extends OpenFile {
  settings: ImportSettings;
  report: ImportReport;
  /** The original, then the result of each operation. Unchanged columns are shared, so this costs little memory. */
  stages: Dataset[];
  operations: Operation[];
  current: Dataset;
  version: string;
}

let state: State | null = null;
let viewCache: { key: string; rows: Uint32Array } | null = null;
let exploreCache: { key: string; result: Exploration } | null = null;
let profileCache: { version: string; profiles: ColumnProfile[] } | null = null;

function opened(): State {
  if (!state) throw new AppError('invalid-input', 'No dataset is open.');
  return state;
}

let second: Dataset | null = null;
function beside(): Dataset {
  if (!second) throw new AppError('invalid-input', 'Choose the second table again.');
  return second;
}

function profiles({ current, version }: State): ColumnProfile[] {
  if (profileCache?.version !== version) profileCache = { version, profiles: profileDataset(current) };
  return profileCache.profiles;
}

let partCache: { key: string; data: Dataset } | null = null;
function rowsFor({ current, version }: State, part: Part): Dataset {
  if (!part) return current;
  const key = JSON.stringify([version, part]);
  if (partCache?.key !== key) partCache = { key, data: takePart(current, part) };
  if (partCache.data.rowCount === 0) throw new AppError('invalid-input', 'No rows are left in this part of the data.');
  return partCache.data;
}

async function digest(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return Array.from(bytes.subarray(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const versionOf = (file: OpenFile, settings: ImportSettings, operations: Operation[]) =>
  digest(JSON.stringify([file.sha256, settings, operations]));

function overview({ current, version }: State): Overview {
  return {
    version,
    rows: current.rowCount,
    bytes: byteSize(current),
    columns: current.columns.map((c) => ({ name: c.name, kind: c.kind, ...(c.kind === 'category' && c.levels ? { levels: c.levels } : {}) })),
  };
}

/** Continues from the longest shared beginning, which makes undo and redo immediate. */
async function replay(stages: Dataset[], known: Operation[], wanted: Operation[], context: Context): Promise<Dataset[]> {
  let shared = 0;
  while (shared < known.length && shared < wanted.length && JSON.stringify(known[shared]) === JSON.stringify(wanted[shared])) shared++;
  const next = stages.slice(0, shared + 1);
  for (const [i, operation] of wanted.slice(shared).entries()) {
    context.report({ label: describeOperation(operation), fraction: i / (wanted.length - shared) });
    await context.checkpoint();
    try {
      next.push(applyOperation(next.at(-1)!, operation));
    } catch (error) {
      const { code, message } = toAppError(error);
      throw new AppError(code, wanted.length - shared > 1 ? `Step ${shared + i + 1} (${describeOperation(operation)}) failed. ${message}` : message);
    }
  }
  return next;
}

async function load(file: OpenFile, settings: ImportSettings, operations: Operation[], context: Context) {
  const { dataset, report } = await importFile(file.fileName, file.buffer, settings, async (label, fraction) => {
    context.report({ label, fraction });
    await context.checkpoint();
  });
  const stages = await replay([dataset], [], operations, context);
  const version = await versionOf(file, settings, operations);
  second = null;
  // Assigned last, so a failure above leaves the previous dataset open.
  const { fileName, buffer, sha256 } = file;
  state = { fileName, buffer, sha256, settings, report, stages, operations, current: stages.at(-1)!, version };
  return { overview: overview(state), report };
}

serve<DataContract>(self, {
  benchmark,
  open: ({ settings, operations, ...file }, context) => load(file, settings, operations, context),
  reimport: ({ settings, operations }, context) => load(opened(), settings, operations, context),

  page({ view, columns, offset, limit }) {
    const { current, version } = opened();
    const key = JSON.stringify([version, view]);
    if (viewCache?.key !== key) viewCache = { key, rows: computeView(current, view) };
    const shown = columns.map((name) => findColumn(current, name));
    const unreadable = shown.map((column) => new Map(Array.from(column.unreadable?.rows ?? [], (row, i) => [row, column.unreadable!.texts[i]!])));
    return {
      total: viewCache.rows.length,
      rows: Array.from(viewCache.rows.subarray(offset, offset + Math.min(limit, 500)), (row) => ({
        id: current.rowIds[row]! + 1,
        cells: shown.map((column) => cellText(column, row)),
        unreadable: Object.fromEntries(unreadable.flatMap((texts, i) => (texts.has(row) ? [[i, texts.get(row)!]] : []))),
      })),
    };
  },

  profile: () => profiles(opened()),

  async apply({ operations }, context) {
    const open = opened();
    const undoing = operations.length < open.operations.length && JSON.stringify(open.operations.slice(0, operations.length)) === JSON.stringify(operations);
    const stages = undoing ? open.stages : await replay(open.stages, open.operations, operations, context);
    const version = await versionOf(open, open.settings, operations);
    state = { ...open, stages, operations: undoing ? open.operations : operations, current: stages[operations.length]!, version };
    return overview(state);
  },

  preview: ({ operation }) => previewOperation(opened().current, operation),
  quality: () => inspectQuality(opened().current, profiles(opened()), Date.now()),
  totals: () => ({ original: totals(opened().stages[0]!), current: totals(opened().current) }),
  compare: () => compareColumns(opened().stages[0]!, opened().current, opened().operations.slice(0, opened().stages.indexOf(opened().current))),
  async explore({ seed, part, sampleSize, maxColumns }, context) {
    const open = opened();
    const key = JSON.stringify([open.version, seed, part, sampleSize, maxColumns]);
    if (exploreCache?.key !== key) {
      const data = rowsFor(open, part);
      const result = await explore(data, part ? profileDataset(data) : profiles(open), open.version, { seed, sampleSize, maxColumns, made: madeFrom(open.operations.slice(0, open.stages.indexOf(open.current))), ...(part ? { part: part.use } : {}) }, async (label, fraction) => {
        context.report({ label, fraction });
        await context.checkpoint();
      });
      exploreCache = { key, result };
      return result;
    }
    return exploreCache.result;
  },
  chart: ({ spec, part }) => computeChart(rowsFor(opened(), part), spec),
  analyse: ({ analysis, part }) => analyse(rowsFor(opened(), part), analysis, opened().version, part),
  alternatives: ({ outcome, factor, candidates, part }) => alternatives(rowsFor(opened(), part), outcome, factor, candidates),
  modelTable({ request, part }) {
    const { stages, operations } = opened();
    return modelTable(stages, operations, request, part && ((data) => takePart(data, part)));
  },
  figure: ({ request, part }) => computeFigure(rowsFor(opened(), part), request),
  pivot: ({ request, part }) => computePivot(rowsFor(opened(), part), request),
  async second({ fileName, buffer, settings, operations }, context) {
    const { dataset } = await importFile(fileName, buffer, settings, async (label, fraction) => {
      context.report({ label, fraction });
      await context.checkpoint();
    });
    const table = (await replay([dataset], [], operations, context)).at(-1)!;
    second = table;
    return { rows: table.rowCount, columns: table.columns.map(({ name, kind }) => ({ name, kind })), keys: suggestKeys(opened().current, table) };
  },
  previewCombination: ({ how, names }) => previewCombination(opened().current, beside(), how, names),
  combine: ({ how, names }) => combine(opened().current, beside(), how, names),
  original: () => opened().stages[0]!.columns.map(({ name, kind }) => ({ name, kind })),
  series: ({ request, part }) => buildSeries(rowsFor(opened(), part), request),
  labels({ column }) {
    const found = findColumn(opened().current, column);
    if (found.kind === 'boolean') return ['true', 'false'];
    return 'codes' in found ? categoryCounts(found).slice(0, 200).map((c) => c.value) : [];
  },
  exportCsv: ({ protect }) => toCsv(opened().current, protect),
});
