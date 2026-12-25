import { z } from '@/core/zod';
import { AppError } from '@/core/errors';
import { cellText, findColumn, sortRows, type Column, type Dataset } from './column';
import { parseDate, parseNumber } from './infer';

export const filterOperators = ['equals', 'not-equals', 'contains', 'less', 'greater', 'missing', 'present'] as const;
export const filterSchema = z.object({ column: z.string(), operator: z.enum(filterOperators), value: z.string().default('') });
export type Filter = z.infer<typeof filterSchema>;

export const operatorLabels: Record<Filter['operator'], string> = {
  equals: 'is',
  'not-equals': 'is not',
  contains: 'contains',
  less: 'is less than',
  greater: 'is more than',
  missing: 'is missing',
  present: 'is not missing',
};

export const describeFilters = (filters: Filter[]) =>
  filters.map((f) => `${f.column} ${operatorLabels[f.operator]}${f.operator === 'missing' || f.operator === 'present' ? '' : ` ${f.value}`}`).join(' and ');

export function operatorsFor(kind: Column['kind']): Filter['operator'][] {
  if (kind === 'number' || kind === 'date') return ['equals', 'not-equals', 'less', 'greater', 'missing', 'present'];
  if (kind === 'boolean') return ['equals', 'missing', 'present'];
  return ['equals', 'not-equals', 'contains', 'missing', 'present'];
}

export interface ViewRequest {
  search: string;
  filters: Filter[];
  sort: { column: string; direction: 'ascending' | 'descending' } | null;
}

/** Comparisons never match a missing cell, not even "is not". */
export function matcher(dataset: Dataset, filter: Filter): (row: number) => boolean {
  const column = findColumn(dataset, filter.column);
  const { valid } = column;
  if (filter.operator === 'missing') return (row) => valid[row] !== 1;
  if (filter.operator === 'present') return (row) => valid[row] === 1;
  if (!operatorsFor(column.kind).includes(filter.operator)) {
    throw new AppError('invalid-input', `"${operatorLabels[filter.operator]}" does not apply to "${column.name}".`);
  }
  if ('codes' in column) {
    const wanted = filter.value.toLowerCase();
    const hits = column.dictionary.map((text) =>
      filter.operator === 'contains' ? text.toLowerCase().includes(wanted) : (text === filter.value) === (filter.operator === 'equals'),
    );
    return (row) => valid[row] === 1 && hits[column.codes[row]!]!;
  }
  const target =
    column.kind === 'number'
      ? parseNumber(filter.value)
      : column.kind === 'date'
        ? (parseDate(filter.value)?.ms ?? null)
        : filter.value === 'true' ? 1 : filter.value === 'false' ? 0 : null;
  if (target === null) {
    const expected = { number: 'a number', date: 'a date such as 2025-03-31', boolean: 'true or false' }[column.kind];
    throw new AppError('invalid-input', `Enter ${expected} to filter "${column.name}".`);
  }
  const { values } = column;
  switch (filter.operator) {
    case 'equals':
      return (row) => valid[row] === 1 && values[row] === target;
    case 'not-equals':
      return (row) => valid[row] === 1 && values[row] !== target;
    case 'less':
      return (row) => valid[row] === 1 && values[row]! < target;
    default:
      return (row) => valid[row] === 1 && values[row]! > target;
  }
}

/** Row positions to show, after search, filters and sorting. */
export function computeView(dataset: Dataset, { search, filters, sort }: ViewRequest): Uint32Array {
  const tests = filters.map((filter) => matcher(dataset, filter));
  const wanted = search.trim().toLowerCase();
  if (wanted) {
    const columns = dataset.columns.map((column) => {
      if (!('codes' in column)) return (row: number) => cellText(column, row)?.toLowerCase().includes(wanted) ?? false;
      const hits = column.dictionary.map((text) => text.toLowerCase().includes(wanted));
      return (row: number) => column.valid[row] === 1 && hits[column.codes[row]!]!;
    });
    tests.push((row) => columns.some((test) => test(row)));
  }
  const order = sort ? sortRows(findColumn(dataset, sort.column), sort.direction) : null;
  const rows = new Uint32Array(dataset.rowCount);
  let count = 0;
  for (let i = 0; i < dataset.rowCount; i++) {
    const row = order ? order[i]! : i;
    if (tests.every((test) => test(row))) rows[count++] = row;
  }
  return rows.slice(0, count);
}
