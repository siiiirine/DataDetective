import { X } from 'lucide-react';
import type { ColumnKind } from '@/core/project';
import { operatorLabels, operatorsFor, type Filter } from '@/data/view';
import { Button } from './Button';
import { Select, TextInput } from './form';

export function FilterEditor({
  columns,
  filters,
  onChange,
}: {
  columns: { name: string; kind: ColumnKind }[];
  filters: Filter[];
  onChange: (filters: Filter[]) => void;
}) {
  const update = (index: number, change: Partial<Filter>) => onChange(filters.map((f, i) => (i === index ? { ...f, ...change } : f)));
  return (
    <div className="grid justify-items-start gap-2">
      {filters.map((filter, index) => {
        const kind = columns.find((c) => c.name === filter.column)?.kind ?? 'text';
        const needsValue = filter.operator !== 'missing' && filter.operator !== 'present';
        return (
          <div key={index} role="group" aria-label={`Filter ${index + 1}`} className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Column"
              className="max-w-48"
              value={filter.column}
              onChange={(e) => {
                const next = columns.find((c) => c.name === e.target.value)!;
                update(index, { column: next.name, operator: operatorsFor(next.kind)[0]!, value: '' });
              }}
            >
              {columns.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </Select>
            <Select
              aria-label="Condition"
              value={filter.operator}
              onChange={(e) => update(index, { operator: e.target.value as Filter['operator'] })}
            >
              {operatorsFor(kind).map((operator) => (
                <option key={operator} value={operator}>
                  {operatorLabels[operator]}
                </option>
              ))}
            </Select>
            {needsValue && (
              <TextInput
                aria-label="Value"
                className="w-40"
                value={filter.value}
                placeholder={kind === 'date' ? '2025-03-31' : kind === 'boolean' ? 'true or false' : kind === 'number' ? 'Number' : 'Text'}
                onChange={(e) => update(index, { value: e.target.value })}
              />
            )}
            <button
              type="button"
              aria-label={`Remove filter ${index + 1}`}
              className="rounded p-2 text-muted hover:text-ink"
              onClick={() => onChange(filters.filter((_, i) => i !== index))}
            >
              <X size={16} aria-hidden />
            </button>
          </div>
        );
      })}
      <Button
        variant="secondary"
        onClick={() => onChange([...filters, { column: columns[0]!.name, operator: operatorsFor(columns[0]!.kind)[0]!, value: '' }])}
      >
        Add filter
      </Button>
    </div>
  );
}

/** Filters still being typed are ignored until they have a value. */
export const completeFilters = (filters: Filter[]) =>
  filters.filter((f) => f.operator === 'missing' || f.operator === 'present' || f.value.trim() !== '');
