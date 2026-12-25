import type { ColumnKind } from '@/core/project';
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
      { type: 'extract-number', label: 'Read numbers written with units' },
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
      { type: 'drop-duplicates', label: 'Remove repeated rows' },
      { type: 'drop-columns', label: 'Remove columns' },
      { type: 'add-column', label: 'Create a column from others' },
      { type: 'rename-column', label: 'Rename a column' },
      { type: 'convert-type', label: 'Change a column type' },
    ],
  },
];

export type ColumnInfo = { name: string; kind: ColumnKind };

export function suits(type: OperationType, kind: ColumnKind): boolean {
  if (['cap-outliers', 'transform', 'scale'].includes(type)) return kind === 'number';
  if (['trim-whitespace', 'merge-labels', 'extract-number'].includes(type)) return kind === 'category' || kind === 'text';
  return true;
}

export const sourceKinds: Record<NewColumn['kind'], { label: string; needs: ColumnKind[] }> = {
  'date-part': { label: 'Part of a date', needs: ['date'] },
  combine: { label: 'Calculation with two numbers', needs: ['number'] },
  ranges: { label: 'Ranges of a number', needs: ['number'] },
  'text-size': { label: 'Length of a text', needs: ['text', 'category'] },
};
export function startSource(kind: NewColumn['kind'], columns: ColumnInfo[]): NewColumn {
  const usable = columns.filter((c) => sourceKinds[kind].needs.includes(c.kind)).map((c) => c.name);
  const column = usable[0] ?? '';
  switch (kind) {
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
    case 'clear-unreadable':
    case 'extract-number':
      return { type, column };
  }
}
