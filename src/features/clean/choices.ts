import type { ColumnKind } from '@/core/project';
import { sharedOrder } from '@/engine/sets';
import type { NewColumn, Operation, OperationType } from '@/operations/schema';

export const operationChoices: { group: string; items: { type: OperationType; label: string }[] }[] = [
  {
    group: 'Missing values',
    items: [
      { type: 'fill-missing', label: 'Fill missing values from the data' },
      { type: 'fill-constant', label: 'Fill missing values with a fixed value' },
      { type: 'drop-missing-rows', label: 'Remove rows with missing values' },
      { type: 'mark-missing', label: 'Treat a value as missing' },
      { type: 'clear-unreadable', label: 'Treat values that do not fit as missing' },
    ],
  },
  {
    group: 'Text and labels',
    items: [
      { type: 'trim-whitespace', label: 'Remove extra spaces' },
      { type: 'merge-labels', label: 'Merge or rename labels' },
      { type: 'extract-number', label: 'Read numbers written with units or words' },
      { type: 'order-labels', label: 'Put answers in order' },
      { type: 'split-choices', label: 'Split several answers in one cell' },
    ],
  },
  {
    group: 'Numbers',
    items: [
      { type: 'cap-outliers', label: 'Limit extreme values' },
      { type: 'transform', label: 'Take a logarithm or square root' },
      { type: 'scale', label: 'Rescale' },
    ],
  },
  {
    group: 'Rows and columns',
    items: [
      { type: 'filter-rows', label: 'Keep only matching rows' },
      { type: 'drop-labelled-rows', label: 'Remove total rows or notes' },
      { type: 'drop-duplicates', label: 'Remove repeated rows' },
      { type: 'drop-columns', label: 'Remove columns' },
      { type: 'add-column', label: 'Create a column from others' },
      { type: 'rename-column', label: 'Rename a column' },
      { type: 'convert-type', label: 'Change a column type' },
    ],
  },
];

export type ColumnInfo = { name: string; kind: ColumnKind; levels?: string[] };

export function suits(type: OperationType, kind: ColumnKind): boolean {
  if (['cap-outliers', 'transform', 'scale'].includes(type)) return kind === 'number';
  if (type === 'extract-number') return kind !== 'date' && kind !== 'boolean';
  if (['trim-whitespace', 'merge-labels', 'order-labels', 'split-choices'].includes(type)) return kind === 'category' || kind === 'text';
  return true;
}

export const sourceKinds: Record<NewColumn['kind'], { label: string; needs: ColumnKind[] }> = {
  'date-part': { label: 'Part of a date', needs: ['date'] },
  combine: { label: 'Calculation with two numbers', needs: ['number'] },
  score: { label: 'Score of several questions', needs: ['number', 'category'] },
  ranges: { label: 'Ranges of a number', needs: ['number'] },
  'text-size': { label: 'Length of a text', needs: ['text', 'category'] },
};
/** Whether a column can be part of a score: a number, or answers with an order. */
export const scorable = (c: ColumnInfo) => c.kind === 'number' || !!c.levels;
/** A score needs one scale: numbers, or answers in one shared order. The first question decides which others can join. */
export function scoreOf(column: string, others: string[], columns: ColumnInfo[], keep?: Partial<Extract<NewColumn, { kind: 'score' }>>): Extract<NewColumn, { kind: 'score' }> {
  const info = (name: string) => columns.find((c) => c.name === name);
  const partners = others.filter((name) => name !== column && joinsScore(info(column), info(name)));
  const orders = [column, ...partners].flatMap((name) => info(name)?.levels ?? []).length ? [column, ...partners].map((name) => info(name)!.levels!) : null;
  return { kind: 'score', method: 'mean', low: 1, high: 5, ...keep, column, with: partners, reversed: (keep?.reversed ?? []).filter((name) => name === column || partners.includes(name)), levels: orders && sharedOrder(orders) };
}
export const joinsScore = (first: ColumnInfo | undefined, other: ColumnInfo | undefined): boolean =>
  !!first && !!other && (first.levels ? !!other.levels && sharedOrder([first.levels, other.levels]) !== null : first.kind === 'number' && other.kind === 'number');

export function startSource(kind: NewColumn['kind'], columns: ColumnInfo[]): NewColumn {
  const usable = columns.filter((c) => sourceKinds[kind].needs.includes(c.kind)).map((c) => c.name);
  const column = usable[0] ?? '';
  switch (kind) {
    case 'score': {
      const first = columns.find((c) => c.levels) ?? columns.find(scorable);
      // Questions with the same answers usually belong together. Numbers may be anything, so none is chosen.
      return scoreOf(first?.name ?? '', first?.levels ? columns.filter(scorable).map((c) => c.name) : [], columns);
    }
    case 'date-part':
      return { kind, column, part: 'weekday' };
    case 'combine':
      return { kind, column, with: usable[1] ?? column, by: 'times' };
    case 'ranges':
      return { kind, column, cuts: [] };
    case 'text-size':
      return { kind, column, unit: 'words' };
  }
}

/** A sensible starting point that the user then adjusts. */
export function startOperation(type: OperationType, columns: ColumnInfo[]): Operation {
  const first = columns.find((c) => suits(type, c.kind)) ?? columns[0]!;
  const column = first.name;
  switch (type) {
    case 'fill-missing':
      return { type, column, method: first.kind === 'number' || first.kind === 'date' ? 'median' : 'mode' };
    case 'fill-constant':
      return { type, column, value: '' };
    case 'mark-missing':
      return { type, column, values: [''] };
    case 'merge-labels':
      return { type, column, mapping: [{ from: '', to: '' }] };
    case 'order-labels':
      return { type, column, labels: first.levels ?? [] };
    case 'split-choices':
      return { type, column, separator: ', ', options: [] };
    case 'drop-labelled-rows':
      return { type, column, labels: [''] };
    case 'convert-type':
      return { type, column, to: { kind: 'text' } };
    case 'cap-outliers':
      return { type, column, multiplier: 3 };
    case 'scale':
      return { type, column, method: 'standard' };
    case 'transform':
      return { type, column, method: 'log' };
    case 'filter-rows':
      return { type, filters: [{ column, operator: 'present', value: '' }] };
    case 'add-column':
      return { type, name: '', from: startSource(columns.some((c) => c.kind === 'date') ? 'date-part' : columns.some((c) => c.kind === 'number') ? 'combine' : 'text-size', columns) };
    case 'rename-column':
      return { type, column, to: column };
    case 'drop-duplicates':
      return { type };
    case 'drop-missing-rows':
    case 'trim-whitespace':
    case 'drop-columns':
      return { type, columns: [column] };
    case 'extract-number':
      return { type, column, loose: true };
    case 'clear-unreadable':
      return { type, column };
  }
}
