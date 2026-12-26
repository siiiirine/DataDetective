import { cellText, countMissing, type Column, type Dataset } from '@/data/column';
import { profileColumn, type ColumnProfile } from '@/engine/profile';
import { applyOperation, dependence } from './apply';
import type { Operation } from './schema';

export interface Preview {
  rowsBefore: number;
  rowsRemoved: number;
  /** Rows with at least one changed cell. */
  rowsChanged: number;
  cellsChanged: number;
  columnsAffected: string[];
  examples: { row: number; column: string; before: string | null; after: string | null }[];
  removedRows: { row: number; cells: { column: string; value: string | null }[] }[];
  /** The first affected column, before and after. Absent when it was removed. */
  comparison: { before: ColumnProfile; after: ColumnProfile } | null;
  /** The first new column, and the names of all of them. */
  added: ColumnProfile | null;
  addedNames: string[];
  cautions: string[];
}

const exampleLimit = 8;

/** Finds what changed by comparing the two datasets, so the figures never depend on what an operation claims. */
export function compareDatasets(before: Dataset, after: Dataset): Omit<Preview, 'cautions'> {
  const kept = new Uint32Array(after.rowCount); // position in "before" of each row in "after"
  const removedRows: Preview['removedRows'] = [];
  for (let i = 0, j = 0; i < before.rowCount; i++) {
    if (j < after.rowCount && before.rowIds[i] === after.rowIds[j]) kept[j++] = i;
    else if (removedRows.length < exampleLimit) {
      removedRows.push({ row: before.rowIds[i]! + 1, cells: before.columns.slice(0, 6).map((c) => ({ column: c.name, value: shownText(c, i) })) });
    }
  }
  const rowsRemoved = before.rowCount - after.rowCount;
  const sameColumns = before.columns.length === after.columns.length;
  const changedRows = new Uint8Array(after.rowCount);
  const examples: Preview['examples'] = [];
  const columnsAffected: string[] = [];
  let cellsChanged = 0;
  let comparison: Preview['comparison'] = null;

  before.columns.forEach((old, index) => {
    const next = after.columns.find((c) => c.name === old.name) ?? (sameColumns ? after.columns[index] : undefined);
    if (!next) {
      columnsAffected.push(old.name);
      return;
    }
    const renamed = next.name !== old.name;
    let changes = 0;
    if (cells(old) !== cells(next) || old.valid !== next.valid) {
      const oldTexts = unreadableTexts(old);
      const nextTexts = unreadableTexts(next);
      for (let j = 0; j < after.rowCount; j++) {
        const i = kept[j]!;
        if (sameCell(old, i, next, j) && oldTexts.get(i) === nextTexts.get(j)) continue;
        changes++;
        changedRows[j] = 1;
        if (examples.length < exampleLimit) {
          examples.push({
            row: after.rowIds[j]! + 1,
            column: next.name,
            before: cellText(old, i) ?? oldTexts.get(i) ?? null,
            after: cellText(next, j) ?? nextTexts.get(j) ?? null,
          });
        }
      }
    }
    if (changes > 0 || renamed || old.kind !== next.kind || ordered(old) !== ordered(next)) {
      columnsAffected.push(old.name);
      comparison ??= { before: profileColumn(old), after: profileColumn(next) };
    }
    cellsChanged += changes;
  });
  const fresh = sameColumns ? [] : after.columns.filter((c) => !before.columns.some((b) => b.name === c.name));
  const extra = fresh[0];
  if (extra) {
    columnsAffected.push(...fresh.map((c) => c.name));
    // One row across several new columns, or several rows of a single one.
    if (fresh.length > 1) for (const c of fresh.slice(0, 5)) examples.push({ row: after.rowIds[0]! + 1, column: c.name, before: null, after: cellText(c, 0) });
    else for (let j = 0; j < after.rowCount && examples.length < 5; j++) examples.push({ row: after.rowIds[j]! + 1, column: extra.name, before: null, after: cellText(extra, j) });
  }
  return {
    added: extra ? profileColumn(extra) : null,
    addedNames: fresh.map((c) => c.name),
    rowsBefore: before.rowCount,
    rowsRemoved,
    rowsChanged: changedRows.reduce((sum, v) => sum + v, 0),
    cellsChanged,
    columnsAffected,
    examples,
    removedRows,
    comparison,
  };
}

const ordered = (column: Column) => ('codes' in column ? (column.levels?.join('\n') ?? '') : '');
const cells = (column: Column) => ('codes' in column ? column.codes : column.values);
const unreadableTexts = (column: Column) => new Map(Array.from(column.unreadable?.rows ?? [], (row, i) => [row, column.unreadable!.texts[i]!]));
const shownText = (column: Column, row: number) => cellText(column, row) ?? unreadableTexts(column).get(row) ?? null;

function sameCell(a: Column, i: number, b: Column, j: number): boolean {
  if (a.valid[i] !== b.valid[j]) return false;
  if (a.valid[i] !== 1) return true;
  if ('values' in a && 'values' in b && a.kind === b.kind) return a.values[i] === b.values[j];
  return cellText(a, i) === cellText(b, j);
}

export function previewOperation(data: Dataset, op: Operation): Preview {
  const after = applyOperation(data, op);
  const result = compareDatasets(data, after);
  return { ...result, cautions: cautions(data, op, result) };
}

function cautions(data: Dataset, op: Operation, result: Omit<Preview, 'cautions'>): string[] {
  const notes: string[] = [];
  const share = (n: number) => `${((100 * n) / data.rowCount).toFixed(1)}%`;
  if (op.type === 'fill-missing' || op.type === 'fill-constant') {
    notes.push(`${share(result.cellsChanged)} of the values in ${op.column} would be filled in rather than observed.`);
    if (op.type === 'fill-missing' && (op.method === 'forward' || op.method === 'backward')) {
      notes.push('This only makes sense if the rows are in a meaningful order, such as time.');
    } else notes.push('Filling with one value reduces the spread and weakens relationships with other columns.');
  }
  if (op.type === 'drop-missing-rows' && result.rowsRemoved > 0) {
    notes.push(`${share(result.rowsRemoved)} of the rows would go. If values are missing for a reason, the remaining rows are not representative.`);
  }
  if (op.type === 'cap-outliers') notes.push('Extreme values are often genuine. Limit them only if you know they are errors or distort your analysis.');
  if (op.type === 'add-column' && result.added && result.added.missing > 0) notes.push(`${share(result.added.missing)} of the new values are missing, because the source is missing${op.from.kind === 'combine' && op.from.by === 'divided' ? ' or the divisor is zero' : ''}.`);
  if (op.type === 'extract-number' && op.loose) notes.push('A range such as 5-10 becomes its middle, 7.5. That is an estimate, not what the person wrote.');
  if (op.type === 'split-choices') notes.push('The original column stays. A row without an answer stays empty in the new columns.');
  if (op.type === 'drop-labelled-rows') notes.push('Rows that sum up other rows would be counted twice in every average and test. Check that these are not ordinary rows.');
  if (op.type === 'add-column' && op.from.kind === 'score') notes.push("Check first that the questions fit together: Cronbach's alpha under Investigate shows it.");
  if (op.type === 'filter-rows') notes.push('Rows with a missing value in a compared column do not match and are removed.');
  if (op.type === 'convert-type') {
    const lost = result.comparison?.after.unreadable ?? 0;
    if (lost > 0) notes.push(`${lost} ${lost === 1 ? 'value does' : 'values do'} not fit the new type. The text is kept and listed.`);
  }
  if (dependence[op.type] === 'fitted') {
    notes.push('This learns from the whole column. In modelling it will be redone on training rows only, to avoid leakage.');
  }
  return notes;
}

export interface ColumnChange {
  name: string;
  before: ColumnProfile | null;
  after: ColumnProfile | null;
}
/** Follows each original column through renaming and removal, so that both ends can be shown side by side. */
export function compareColumns(original: Dataset, current: Dataset, operations: Operation[]): ColumnChange[] {
  const changes: ColumnChange[] = [];
  const known = new Set<string>();
  for (const column of original.columns) {
    let name: string | null = column.name;
    for (const op of operations) {
      if (op.type === 'rename-column' && op.column === name) name = op.to;
      else if (op.type === 'drop-columns' && name !== null && op.columns.includes(name)) name = null;
      if (name === null) break;
    }
    const now = name === null ? undefined : current.columns.find((c) => c.name === name);
    if (now) known.add(now.name);
    if (now && cells(now) === cells(column) && now.valid === column.valid && now.name === column.name && now.unreadable === column.unreadable) continue;
    changes.push({ name: now && now.name !== column.name ? `${column.name}, now ${now.name}` : column.name, before: profileColumn(column), after: now ? profileColumn(now) : null });
  }
  for (const column of current.columns) if (!known.has(column.name)) changes.push({ name: column.name, before: null, after: profileColumn(column) });
  return changes;
}

export interface Totals {
  rows: number;
  columns: number;
  cells: number;
  missing: number;
  unreadable: number;
}
export function totals(data: Dataset): Totals {
  return {
    rows: data.rowCount,
    columns: data.columns.length,
    cells: data.rowCount * data.columns.length,
    missing: data.columns.reduce((sum, c) => sum + countMissing(c), 0),
    unreadable: data.columns.reduce((sum, c) => sum + (c.unreadable?.rows.length ?? 0), 0),
  };
}
