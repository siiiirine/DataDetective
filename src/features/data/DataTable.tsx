import { ArrowDown, ArrowUp } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import type { Filter, ViewRequest } from '@/data/view';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { completeFilters, FilterEditor } from '@/ui/FilterEditor';
import { TextInput } from '@/ui/form';
import { count, plural } from '@/ui/format';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

const pageSize = 100;
const columnLimit = 40;
const kindLabels = { number: 'number', date: 'date', category: 'category', text: 'text', boolean: 'yes/no' };

export function DataTable({ selected, onSelect }: { selected: string; onSelect: (name: string) => void }) {
  const { version, columns } = useSession((s) => s.open!.overview);
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<Filter[]>([]);
  const [sort, setSort] = useState<ViewRequest['sort']>(null);
  const [page, setPage] = useState(0);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set(columns.slice(columnLimit).map((c) => c.name)));

  // A column may disappear after a change; its filters and sorting go with it.
  const exists = (name: string) => columns.some((c) => c.name === name);
  const usable = completeFilters(filters.filter((f) => exists(f.column)));
  const view: ViewRequest = useDeferredValue({ search, filters: usable, sort: sort && exists(sort.column) ? sort : null });
  const shown = columns.filter((c) => !hidden.has(c.name));
  const names = shown.map((c) => c.name);
  const { data, error, loading } = useQuery(JSON.stringify([version, view, names, page]), (options) =>
    dataWorker.call('page', { view, columns: names, offset: page * pageSize, limit: pageSize }, options),
  );
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / pageSize));
  const narrowed = view.search.trim() !== '' || usable.length > 0;
  const reset = <T,>(set: (value: T) => void) => (value: T) => {
    set(value);
    setPage(0);
  };
  const sortBy = (column: string) =>
    reset(setSort)(sort?.column !== column ? { column, direction: 'ascending' } : sort.direction === 'ascending' ? { column, direction: 'descending' } : null);

  return (
    <section aria-label="Rows" className="min-w-0 rounded-lg border border-line bg-surface">
      <div className="grid gap-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <TextInput
            type="search"
            aria-label="Search all columns"
            placeholder="Search all columns"
            className="w-60"
            value={search}
            onChange={(e) => reset(setSearch)(e.target.value)}
          />
          <details className="menu relative">
            <summary className="cursor-pointer rounded px-2 py-1.5 text-sm text-muted hover:text-ink">
              Columns ({shown.length} of {columns.length})
            </summary>
            <div className="absolute z-20 mt-1 grid max-h-72 w-64 gap-1.5 overflow-auto rounded-lg border border-line bg-surface p-3 text-sm shadow-lg">
              {columns.map(({ name }) => (
                <label key={name} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className="accent-action"
                    checked={!hidden.has(name)}
                    onChange={() =>
                      setHidden((current) => {
                        const next = new Set(current);
                        if (!next.delete(name)) next.add(name);
                        return next;
                      })
                    }
                  />
                  <span className="truncate">{name}</span>
                </label>
              ))}
            </div>
          </details>
          <p role="status" className="ml-auto text-sm text-muted">
            {loading && !data ? 'Loading rows' : narrowed ? `${count(data?.total ?? 0)} matching rows` : plural(data?.total ?? 0, 'row')}
          </p>
        </div>
        <FilterEditor columns={columns} filters={filters.filter((f) => exists(f.column))} onChange={reset(setFilters)} />
      </div>
      {error ? (
        <div className="p-4">
          <ErrorNotice error={error} />
        </div>
      ) : (
        <div className="max-h-[34rem] overflow-auto border-t border-line" tabIndex={0} role="region" aria-label="Data table">
          <table className={`border-separate border-spacing-0 text-sm ${loading ? 'opacity-70' : ''}`}>
            <thead>
              <tr>
                <th scope="col" className="sticky top-0 left-0 z-10 border-r border-b border-line bg-raised px-3 py-2 text-right font-normal text-muted">
                  Row
                </th>
                {shown.map(({ name, kind }) => (
                  <th
                    key={name}
                    scope="col"
                    aria-sort={sort?.column === name ? sort.direction : 'none'}
                    className={`sticky top-0 border-b border-line px-3 py-1.5 text-left font-normal bg-raised ${name === selected ? 'shadow-[inset_0_2px_0_var(--action)]' : ''}`}
                  >
                    <span className="flex items-center gap-2">
                      <button type="button" className="text-left whitespace-nowrap" aria-pressed={name === selected} onClick={() => onSelect(name)}>
                        <span className="block font-medium">{name}</span>
                        <span className="block text-xs text-muted">{kindLabels[kind]}</span>
                      </button>
                      <button type="button" aria-label={`Sort by ${name}`} className="rounded p-1 text-muted hover:text-ink" onClick={() => sortBy(name)}>
                        {sort?.column === name && sort.direction === 'descending' ? (
                          <ArrowDown size={14} aria-hidden className="text-action" />
                        ) : (
                          <ArrowUp size={14} aria-hidden className={sort?.column === name ? 'text-action' : ''} />
                        )}
                      </button>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data?.rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row" className="sticky left-0 border-r border-b border-line bg-surface px-3 py-1.5 text-right font-mono font-normal text-muted">
                    {row.id}
                  </th>
                  {row.cells.map((cell, i) => (
                    <td
                      key={i}
                      className={`max-w-72 truncate border-b border-line px-3 py-1.5 whitespace-pre ${shown[i]?.kind === 'number' ? 'text-right font-mono tabular-nums' : ''}`}
                    >
                      {cell ??
                        (row.unreadable[i] !== undefined ? (
                          <span className="text-bad" title="Does not fit the column type">
                            {row.unreadable[i]}
                          </span>
                        ) : (
                          <span className="font-sans text-xs text-muted">missing</span>
                        ))}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {data?.total === 0 && <p className="p-6 text-sm text-muted">No rows match. Change or remove a filter.</p>}
        </div>
      )}
      <div className="flex items-center justify-end gap-3 p-3 text-sm">
        <span className="text-muted">
          Page {count(page + 1)} of {count(pages)}
        </span>
        <Button variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>
          Previous
        </Button>
        <Button variant="secondary" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
          Next
        </Button>
      </div>
    </section>
  );
}
