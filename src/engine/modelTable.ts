import { AppError } from '@/core/errors';
import type { ModelConfig, ModelTable, TableColumn } from '@/core/modelling';
import { seededRandom } from '@/core/random';
import { modelRows } from '@/core/modelling';
import { cellText, findColumn, replaceColumn, selectRows, type Column, type Dataset } from '@/data/column';
import type { Operation } from '@/operations/schema';
import { sampleRows } from './variables';

/**
 * Cleaning steps that learn from other rows would let test rows influence training. This undoes filling and capping
 * so that the model learns them again inside each training fold. Rescaling is left: models rescale, or are unaffected by it.
 */
export function undoFitted(stages: Dataset[], operations: Operation[]): { data: Dataset; learned: Map<string, Partial<Pick<TableColumn, 'fill' | 'cap'>>>; warnings: string[] } {
  let data = stages[operations.length]!;
  const learned = new Map<string, Partial<Pick<TableColumn, 'fill' | 'cap'>>>();
  const warnings: string[] = [];
  const position = new Map(Array.from(data.rowIds, (id, row) => [id, row]));

  operations.forEach((op, i) => {
    if (op.type !== 'fill-missing' && op.type !== 'cap-outliers') return;
    let name: string | null = op.column;
    let changed = false;
    // Columns calculated from this one carry the learned values with them.
    const derived = new Set<string>();
    for (const later of operations.slice(i + 1)) {
      if (later.type === 'add-column') {
        const sources = [later.from.column, ...(later.from.kind === 'combine' ? [later.from.with] : [])];
        if (sources.some((s) => s === name || derived.has(s))) derived.add(later.name);
        continue;
      }
      if (later.type === 'rename-column' && derived.delete(later.column)) derived.add(later.to);
      if (later.type === 'drop-columns') later.columns.forEach((c) => derived.delete(c));
      if (name === null) continue;
      if (later.type === 'rename-column' && later.column === name) name = later.to;
      else if (later.type === 'drop-columns' && later.columns.includes(name)) name = null;
      else if ('column' in later && later.column === name && later.type !== 'scale' && later.type !== 'fill-missing' && later.type !== 'cap-outliers') changed = true;
      else if ('column' in later && later.column === name && later.type === 'scale') changed = true;
      if (name === null && derived.size === 0) return;
    }
    if (op.type === 'fill-missing') {
      const source = findColumn(stages[i]!, op.column);
      const filled = new Set(Array.from(stages[i]!.rowIds).filter((_, row) => source.valid[row] === 0));
      for (const column of derived) {
        const found = data.columns.find((c) => c.name === column);
        if (found) data = replaceColumn(data, column, { ...found, valid: found.valid.map((v, row) => (filled.has(data.rowIds[row]!) ? 0 : v)) });
      }
      if (derived.size > 0) warnings.push(`${[...derived].map((d) => `"${d}"`).join(', ')} was calculated from filled gaps of "${op.column}". In modelling those rows count as missing and are filled inside each training fold.`);
    } else if (derived.size > 0) {
      warnings.push(`${[...derived].map((d) => `"${d}"`).join(', ')} was calculated from "${op.column}" after its extremes were limited using all rows. Scores may be slightly too good. Create the column before limiting extremes to avoid this.`);
    }
    if (name === null) return;
    const before = findColumn(stages[i]!, op.column);
    const after = findColumn(data, name);
    const valid = after.valid.slice();
    if (op.type === 'fill-missing') {
      stages[i]!.rowIds.forEach((id, row) => {
        const at = position.get(id);
        if (at !== undefined && before.valid[row] === 0) valid[at] = 0;
      });
      const fill = op.method === 'forward' || op.method === 'backward' ? null : op.method;
      learned.set(name, { ...learned.get(name), ...(fill ? { fill } : {}) });
      if (!fill) warnings.push(`Gaps in "${name}" were filled from neighbouring rows, which can carry answers across the split. Modelling fills them with the median or most common value instead.`);
      data = replaceColumn(data, name, { ...after, valid });
      return;
    }
    if (changed || after.kind !== 'number' || before.kind !== 'number') {
      warnings.push(`The limits for "${name}" were learned from all rows and cannot be relearned, because a later step changed the column. Scores may be slightly too good.`);
      return;
    }
    const values = after.values.slice();
    stages[i]!.rowIds.forEach((id, row) => {
      const at = position.get(id);
      if (at !== undefined && before.valid[row] === 1) values[at] = before.values[row]!;
    });
    learned.set(name, { ...learned.get(name), cap: op.multiplier });
    data = replaceColumn(data, name, { ...after, values });
  });
  return { data, learned, warnings };
}

const collator = new Intl.Collator('en', { numeric: true });

/** Codes follow the natural order of the labels, so that "1 low", "2 high" can be used as ordered. */
function coded(column: Column): { values: Float64Array; labels: string[] } {
  const texts = Array.from(column.valid, (_, row) => cellText(column, row));
  const labels = [...new Set(texts.filter((t) => t !== null))].sort(collator.compare);
  const code = new Map(labels.map((label, i) => [label, i]));
  return { values: Float64Array.from(texts, (t) => (t === null ? NaN : code.get(t)!)), labels };
}

const unreadableRows = (column: Column) => new Set(column.unreadable?.rows);

function numeric(column: Column, scale = 1): Float64Array {
  if (column.kind !== 'number' && column.kind !== 'date') throw new AppError('invalid-input', `"${column.name}" is not a number or a date.`);
  const bad = unreadableRows(column);
  return column.values.map((v, row) => (column.valid[row] === 1 && Number.isFinite(v) && !bad.has(row) ? v / scale : NaN));
}

export function toTableColumn(column: Column, learned: Partial<Pick<TableColumn, 'fill' | 'cap'>> = {}): TableColumn {
  const base = { name: column.name, labels: [], texts: null, fill: learned.fill ?? ('median' as const), cap: learned.cap ?? null };
  if (column.kind === 'number') return { ...base, kind: 'number', values: numeric(column) };
  if (column.kind === 'date') return { ...base, kind: 'date', values: numeric(column, 86_400_000) };
  if (column.kind === 'text') {
    // The model receives row numbers and looks the texts up, so that folds can be cut from one table of numbers.
    return { ...base, kind: 'text', values: Float64Array.from(column.valid.keys()), texts: Array.from(column.valid, (_, row) => cellText(column, row) ?? '') };
  }
  return { ...base, kind: 'category', ...coded(column) };
}

export type TableRequest = Pick<ModelConfig, 'features' | 'splitBy' | 'split' | 'seed'> & { target: string | null; task: ModelConfig['task'] | null };

export function modelTable(stages: Dataset[], operations: Operation[], request: TableRequest, only: ((data: Dataset) => Dataset) | null = null): ModelTable {
  const undone = undoFitted(stages, operations);
  const { learned } = undone;
  const warnings = [...undone.warnings];
  let data = only ? only(undone.data) : undone.data;
  const { target: targetName, task } = request;
  if (targetName && request.features.some((f) => f.name === targetName)) throw new AppError('invalid-input', 'The target cannot also be a feature.');
  const total = data.rowCount;
  const splitName = request.split === 'random' ? null : request.splitBy;
  if (request.split !== 'random' && !splitName) throw new AppError('invalid-input', 'Choose the column to split by.');

  // Rows without a known answer, or without a place in the split, can neither train nor test.
  const required = [targetName, splitName].filter((name) => name !== null).map((name) => findColumn(data, name));
  const bad = required.map(unreadableRows);
  const usable = Uint32Array.from(data.rowIds.keys()).filter((row) => required.every((c, i) => c.valid[row] === 1 && !bad[i]!.has(row) && !(c.kind === 'number' && !Number.isFinite(c.values[row]!))));
  if (usable.length < total) data = selectRows(data, usable);
  const excluded = total - usable.length;
  if (data.rowCount > modelRows) {
    warnings.push(`A random sample of ${modelRows.toLocaleString('en')} of ${data.rowCount.toLocaleString('en')} rows is used, to keep training quick (seed ${request.seed}).`);
    data = selectRows(data, sampleRows(data.rowCount, modelRows, seededRandom(request.seed)));
  }

  if (targetName && operations.some((op) => (op.type === 'filter-rows' && op.filters.some((f) => f.column === targetName)) || (op.type === 'drop-missing-rows' && op.columns.includes(targetName)))) {
    warnings.push(`Cleaning removed rows based on "${targetName}". The scores hold only for data selected the same way.`);
  }
  if (targetName && learned.has(targetName)) warnings.push(`Filled or capped values of "${targetName}" are not used: the model is trained and judged on the recorded values.`);

  let target: ModelTable['target'] = null;
  if (targetName) {
    const column = findColumn(data, targetName);
    if (task === 'regression') {
      if (column.kind !== 'number') throw new AppError('invalid-input', `Predicting a number needs a number column, and "${targetName}" is not one.`);
      target = { values: numeric(column), labels: [] };
    } else {
      target = coded(column);
      if (target.labels.length < 2) throw new AppError('invalid-input', `"${targetName}" has fewer than two different labels.`);
      if (target.labels.length > 20) throw new AppError('invalid-input', `"${targetName}" has ${target.labels.length} labels. The limit is 20. If it is a quantity, predict it as a number.`);
    }
  }
  const splitColumn = splitName ? findColumn(data, splitName) : null;
  if (request.split === 'time' && splitColumn && splitColumn.kind !== 'date' && splitColumn.kind !== 'number') throw new AppError('invalid-input', 'Splitting by time needs a date or number column.');
  return {
    columns: request.features.map((f) => toTableColumn(findColumn(data, f.name), learned.get(f.name))),
    target,
    splitBy: splitColumn ? (request.split === 'time' ? numeric(splitColumn) : coded(splitColumn).values) : null,
    rowIds: data.rowIds,
    excluded,
    warnings,
  };
}
