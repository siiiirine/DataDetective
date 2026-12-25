import { useState } from 'react';
import { figureMeasures, type FigureMeasure } from '@/engine/figure';
import { dateSteps, pivotText, shareOf, type Cell, type DateStep, type PivotRequest, type ShareOf } from '@/engine/pivot';
import { usePart, useSession } from '@/session/session';
import { CopyButton } from '@/ui/CopyButton';
import { Button } from '@/ui/Button';
import { download } from '@/ui/download';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select } from '@/ui/form';
import { number, percent, plural } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

/** A pivot table: one figure for every combination of groups. */
export function SummaryTable() {
  const { project, overview } = useSession((s) => s.open!);
  const { version, columns } = overview;
  const part = usePart();
  const groups = columns.filter((c) => c.kind !== 'text');
  const labels = groups.filter((c) => c.kind === 'category' || c.kind === 'boolean');
  const numbers = columns.filter((c) => c.kind === 'number');
  const [chosen, setRequest] = useState<PivotRequest>(() => ({
    rows: [(labels[0] ?? groups[0] ?? columns[0]!).name],
    column: labels[1]?.name ?? null,
    measure: numbers.length ? 'mean' : 'count',
    value: numbers.at(-1)?.name ?? null,
    dates: 'year',
    share: 'none',
  }));
  const [shade, setShade] = useState(true);
  // A cleaning step may have removed a column since it was chosen.
  const exists = (name: string | null) => name !== null && columns.some((c) => c.name === name);
  const kept = chosen.rows.filter(exists);
  const request: PivotRequest = { ...chosen, rows: kept.length ? kept : [columns[0]!.name], column: exists(chosen.column) ? chosen.column : null, value: exists(chosen.value) ? chosen.value : (numbers[0]?.name ?? null) };
  const change = (next: Partial<PivotRequest>) => {
    const merged = { ...request, ...next };
    setRequest({ ...merged, share: merged.measure === 'count' || merged.measure === 'sum' ? merged.share : 'none' });
  };
  const { data, error, stale } = useQuery(JSON.stringify([version, request, part]), (options) => dataWorker.call('pivot', { request, part }, options));

  const hasDates = [...request.rows, request.column].some((name) => columns.find((c) => c.name === name)?.kind === 'date');
  const wide = data?.columnName != null;
  const share = request.share !== 'none';
  // The same number of decimals everywhere, so that figures can be compared down a column.
  const drawn = data ? [...data.rows.flatMap((r) => [...r.cells, r.total]), ...data.totals, data.total].flatMap((c) => (c.value === null ? [] : [c.value])) : [];
  const largest = Math.max(0, ...drawn.map(Math.abs));
  const digits = drawn.every(Number.isInteger) || largest >= 10_000 ? 0 : largest >= 100 ? 1 : largest >= 1 ? 2 : 4;
  const figure = (v: number) => (largest > 0 && largest < 0.01 ? number(v) : v.toLocaleString('en', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  const show = (cell: Cell) => (cell.value === null ? '–' : share ? percent(cell.value) : figure(cell.value));
  const values = data?.rows.flatMap((r) => (wide ? r.cells : [r.total])).flatMap((c) => (c.value === null ? [] : [c.value])) ?? [];
  const [low, high] = [Math.min(...values), Math.max(...values)];
  // Kept light, so that the figures stay easy to read on it.
  const background = (cell: Cell) => (shade && cell.value !== null && high > low ? { backgroundColor: `color-mix(in srgb, var(--data) ${Math.round((30 * (cell.value - low)) / (high - low))}%, var(--surface))` } : {});
  const title = `${request.measure === 'count' ? 'Number of rows' : `${figureMeasures[request.measure]} of ${request.value}`} by ${[...request.rows, ...(wide ? [data.columnName] : [])].join(' and ')}`;
  const few = data?.rows.some((r) => (wide ? r.cells : [r.total]).some((c) => c.value !== null && c.rows > 0 && c.rows < 5)) && request.measure !== 'count' && request.measure !== 'sum';
  const cellClass = 'px-3 py-1.5 text-right font-mono whitespace-nowrap tabular-nums';

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <section aria-label="Table settings" className="flex flex-wrap items-start gap-3 rounded-lg border border-line bg-surface p-4">
        <Field label="Show">
          <Select value={request.measure} onChange={(e) => change({ measure: e.target.value as FigureMeasure })}>
            {Object.entries(figureMeasures)
              .filter(([key]) => key === 'count' || numbers.length > 0)
              .map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
          </Select>
        </Field>
        {request.measure !== 'count' && (
          <Field label="Of">
            <Select value={request.value ?? ''} onChange={(e) => change({ value: e.target.value })}>
              {numbers.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Down">
          <Select value={request.rows[0]} onChange={(e) => change({ rows: [e.target.value, ...request.rows.slice(1).filter((n) => n !== e.target.value)] })}>
            {groups.map((c) => (
              <option key={c.name}>{c.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Then by">
          <Select value={request.rows[1] ?? ''} onChange={(e) => change({ rows: [request.rows[0]!, ...(e.target.value ? [e.target.value] : [])] })}>
            <option value="">None</option>
            {groups
              .filter((c) => c.name !== request.rows[0])
              .map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
          </Select>
        </Field>
        <Field label="Across">
          <Select value={request.column ?? ''} onChange={(e) => change({ column: e.target.value || null })}>
            <option value="">None</option>
            {groups
              .filter((c) => !request.rows.includes(c.name))
              .map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
          </Select>
        </Field>
        {hasDates && (
          <Field label="Group dates by">
            <Select value={request.dates} onChange={(e) => change({ dates: e.target.value as DateStep })}>
              {Object.entries(dateSteps).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {(request.measure === 'count' || request.measure === 'sum') && (
          <Field label="As">
            <Select value={request.share} onChange={(e) => change({ share: e.target.value as ShareOf })}>
              {Object.entries(shareOf).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" checked={shade} onChange={(e) => setShade(e.target.checked)} /> Shade by size
        </label>
      </section>
      {error && <ErrorNotice error={error} />}
      {!data && !error && <ProgressNotice progress={{ label: 'Calculating the table', fraction: null }} />}
      {data && !error && (
        <div className={`grid grid-cols-[minmax(0,1fr)] gap-3 ${stale ? 'opacity-60' : ''}`} aria-busy={stale}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="pivot" className="text-lg font-semibold">
              {title}
            </h2>
            <div className="flex gap-2">
              <CopyButton text={() => pivotText(data, '\t')}>Copy for a spreadsheet</CopyButton>
              <Button variant="secondary" onClick={() => download(`${project.name} ${title}.csv`, `\uFEFF${pivotText(data, ',')}`, 'text/csv')}>
                Save as CSV
              </Button>
            </div>
          </div>
          <div role="region" aria-label={title} tabIndex={0} className="max-h-[70vh] overflow-auto rounded-lg border border-line bg-surface text-sm">
            <table className="min-w-full border-separate border-spacing-0">
              <thead>
                <tr>
                  {data.rowNames.map((name) => (
                    <th key={name} scope="col" className="sticky top-0 z-10 border-b border-line bg-raised px-3 py-2 text-left font-medium whitespace-nowrap">
                      {name}
                    </th>
                  ))}
                  {wide &&
                    data.columns.map((name) => (
                      <th key={name} scope="col" className="sticky top-0 z-10 border-b border-line bg-raised px-3 py-2 text-right font-medium whitespace-nowrap">
                        {name}
                      </th>
                    ))}
                  <th scope="col" className="sticky top-0 z-10 border-b border-line bg-raised px-3 py-2 text-right font-medium whitespace-nowrap">
                    {wide ? 'All' : 'Value'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((row) => (
                  <tr key={row.labels.join('\u0000')}>
                    {row.labels.map((label, i) => (
                      <th key={i} scope="row" className="max-w-64 truncate border-b border-line px-3 py-1.5 text-left font-normal">
                        {label}
                      </th>
                    ))}
                    {wide &&
                      row.cells.map((cell, i) => (
                        <td key={i} title={plural(cell.rows, 'row')} className={`${cellClass} border-b border-line`} style={background(cell)}>
                          {show(cell)}
                        </td>
                      ))}
                    <td title={plural(row.total.rows, 'row')} className={`${cellClass} border-b border-line font-medium`} style={wide ? {} : background(row.total)}>
                      {show(row.total)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={data.rowNames.length} className="sticky bottom-0 bg-raised px-3 py-2 text-left font-medium">
                    All
                  </th>
                  {wide &&
                    data.totals.map((cell, i) => (
                      <td key={i} className={`${cellClass} sticky bottom-0 bg-raised font-medium`}>
                        {show(cell)}
                      </td>
                    ))}
                  <td className={`${cellClass} sticky bottom-0 bg-raised font-medium`}>{show(data.total)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="max-w-3xl text-xs leading-relaxed text-muted">
            A dash means that no row has a value there. {request.measure === 'mean' || request.measure === 'median' ? '"All" is calculated from every row, so larger groups count for more.' : ''}{' '}
            {data.leftOut > 0 && `${plural(data.leftOut, 'row')} without a value of ${request.value} ${data.leftOut === 1 ? 'is' : 'are'} left out. `}
            {few && 'Some figures rest on fewer than 5 rows and may change a lot with one more. Point at a figure to see how many. '}
            Differences between groups may be chance. Test them under Investigate.
          </p>
        </div>
      )}
    </div>
  );
}
