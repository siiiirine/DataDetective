import { X } from 'lucide-react';
import { useState } from 'react';
import { addsUp, chartNeeds, chartProblem, chartTypes, columnsShown, looksLikeCoordinates, measures, other, recommendCharts, summarises, type ChartSpec, type ChartType, type MeasureName } from '@/engine/chart';
import type { ColumnKind } from '@/core/project';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { completeFilters, FilterEditor } from '@/ui/FilterEditor';
import { Field, Select, TextInput } from '@/ui/form';
import { LiveChart } from '@/ui/chart/LiveChart';

const measureNames: Record<MeasureName, string> = { count: 'Number of rows', mean: 'Mean', median: 'Median', sum: 'Sum', missing: 'Share missing' };

/** Adjusts settings that the new combination of columns and chart type does not allow. */
function repair(spec: ChartSpec, columns: { name: string; kind: ColumnKind }[]): ChartSpec {
  const kindOf = (name: string) => columns.find((c) => c.name === name)!.kind;
  const y = spec.y === null ? null : kindOf(spec.y);
  const next = { ...spec };
  if (chartProblem(spec.type, kindOf(spec.x), y)) next.type = recommendCharts(kindOf(spec.x), y)[0]!.type;
  if (y === null) next.measure = 'count';
  else if (y !== 'number' && ['mean', 'median', 'sum'].includes(next.measure)) next.measure = 'count';
  else if (y === 'number' && spec.y !== null && next.measure === 'count' && next.type !== spec.type) next.measure = 'median';
  if (chartNeeds[next.type].color === 0) next.color = null;
  if (next.type !== 'histogram') next.bins = null;
  if (addsUp(next) && next.measure !== 'count') next.measure = y === 'number' ? 'sum' : 'count';
  if (next.type === 'bubble' && !next.size) next.size = columns.find((c) => c.kind === 'number' && c.name !== next.x && c.name !== next.y)?.name ?? next.y;
  return next;
}

export function ChartBuilder({ spec, onChange }: { spec: ChartSpec; onChange: (spec: ChartSpec) => void }) {
  const { columns } = useSession((s) => s.open!.overview);
  const kept = useSession((s) => s.open!.project.charts);
  const save = useSession((s) => s.update);
  const [filters, setFilters] = useState(spec.filters ?? []);
  const kindOf = (name: string) => columns.find((c) => c.name === name)!.kind;
  const [x, y] = [kindOf(spec.x), spec.y === null ? null : kindOf(spec.y)];
  const update = (change: Partial<ChartSpec>) => onChange(repair({ ...spec, ...change }, columns));
  const chooseY = (name: string | null) => {
    const measure = name === null ? 'count' : kindOf(name) === 'number' && spec.measure === 'count' ? 'median' : spec.measure;
    // A second column usually calls for a different chart, unless the current one already used one.
    const type = name !== null && spec.y === null ? recommendCharts(x, kindOf(name))[0]!.type : spec.type;
    update({ y: name, measure, type });
  };
  const map = spec.y !== null && looksLikeCoordinates(spec.x, spec.y);
  const suggestions = [...(map ? [{ type: 'map' as const, reason: 'These columns look like coordinates.' }] : []), ...recommendCharts(x, y)];
  const need = chartNeeds[spec.type];
  const groups = columns.filter((c) => c.kind === 'category' || c.kind === 'boolean');
  const summarised = summarises(spec.type);
  const numbers = columns.filter((c) => c.kind === 'number');
  const many = spec.type === 'pairs' || spec.type === 'parallel';
  const shown = many ? columnsShown(spec, columns) : [];
  const setFiltersAndDraw = (next: typeof filters) => {
    setFilters(next);
    const complete = completeFilters(next);
    if (JSON.stringify(complete) !== JSON.stringify(spec.filters ?? [])) update({ filters: complete });
  };
  const drop = (accept: (name: string) => void) => ({
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      const name = e.dataTransfer.getData('text/plain');
      if (columns.some((c) => c.name === name)) accept(name);
    },
  });
  const across = (name: string) => update({ x: name, y: spec.y === name ? spec.x : spec.y });

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[19rem_minmax(0,1fr)]">
      <section aria-label="Chart settings" className="grid gap-5 rounded-lg border border-line bg-surface p-4 text-sm">
        <div>
          <p className="text-muted">Columns. Drag one onto a setting, or use the lists.</p>
          <ul className="mt-2 flex max-h-28 flex-wrap gap-1.5 overflow-auto" aria-label="Columns to drag" tabIndex={0}>
            {columns.map((c) => (
              <li key={c.name} draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', c.name)} className="max-w-full cursor-grab truncate rounded border border-line bg-raised px-2 py-0.5 text-xs">
                {c.name}
              </li>
            ))}
          </ul>
        </div>
        <div className="grid gap-3">
          <div {...drop(across)}>
          <Field label="Across">
            <Select value={spec.x} onChange={(e) => across(e.target.value)}>
              {columns.map((c) => (
                <option key={c.name}>{c.name}</option>
              ))}
            </Select>
          </Field>
          </div>
          <div {...drop((name) => name !== spec.x && chooseY(name))}>
          <Field label="Second column">
            <Select value={spec.y ?? ''} onChange={(e) => chooseY(e.target.value || null)}>
              <option value="">None</option>
              {columns
                .filter((c) => c.name !== spec.x)
                .map((c) => (
                  <option key={c.name}>{c.name}</option>
                ))}
            </Select>
          </Field>
          </div>
          {summarised && spec.y !== null && (
            <Field label="Show">
              <Select value={spec.measure} onChange={(e) => update({ measure: e.target.value as MeasureName })}>
                {measures
                  .filter((m) => (y === 'number' || m === 'count' || m === 'missing') && (!addsUp(spec) || m === 'count' || m === 'sum'))
                  .map((m) => (
                    <option key={m} value={m}>
                      {measureNames[m]}
                    </option>
                  ))}
              </Select>
            </Field>
          )}
          {need.color > 0 && groups.length > 0 && (
            <div {...drop((name) => groups.some((g) => g.name === name) && update({ color: name }))}>
            <Field label="Colour by">
              <Select value={spec.color ?? ''} onChange={(e) => update({ color: e.target.value || null })}>
                <option value="">None</option>
                {groups
                  .filter((c) => c.name !== spec.x)
                  .map((c) => (
                    <option key={c.name}>{c.name}</option>
                  ))}
              </Select>
            </Field>
            </div>
          )}
          {spec.type === 'bar' && spec.color !== null && (
            <Field label="Arrange colours">
              <Select value={spec.layout ?? 'grouped'} onChange={(e) => update({ layout: e.target.value as 'grouped' })}>
                <option value="grouped">Side by side</option>
                <option value="stacked">Stacked</option>
                <option value="share">Stacked, as shares of 100%</option>
              </Select>
            </Field>
          )}
          {spec.type === 'bar' && (
            <Field label="Order of the bars">
              <Select value={spec.sort ?? 'value'} onChange={(e) => update({ sort: e.target.value as 'value' })}>
                <option value="value">Largest first</option>
                <option value="name">By name</option>
              </Select>
            </Field>
          )}
          {spec.type === 'bubble' && (
            <div {...drop((name) => numbers.some((n) => n.name === name) && update({ size: name }))}>
              <Field label="Size of the bubbles">
                <Select value={spec.size ?? ''} onChange={(e) => update({ size: e.target.value })}>
                  {numbers.map((c) => (
                    <option key={c.name}>{c.name}</option>
                  ))}
                </Select>
              </Field>
            </div>
          )}
          {many && (
            <fieldset>
              <legend className="text-muted">Columns shown, up to {spec.type === 'pairs' ? 4 : 8}</legend>
              <div className="mt-1.5 grid max-h-44 gap-1.5 overflow-auto">
                {numbers.map(({ name }) => (
                  <label key={name} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="accent-action"
                      checked={shown.includes(name)}
                      disabled={shown.includes(name) ? shown.length <= 2 : shown.length >= (spec.type === 'pairs' ? 4 : 8)}
                      onChange={(e) => update({ columns: e.target.checked ? [...shown, name] : shown.filter((s) => s !== name) })}
                    />
                    <span className="truncate">{name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {spec.type === 'histogram' && (
            <Field label="Number of bars" hint="Leave empty to choose from the data. Whole numbers may need fewer.">
              <TextInput
                type="number"
                min={2}
                max={100}
                value={spec.bins ?? ''}
                onChange={(e) => {
                  const n = e.target.valueAsNumber;
                  update({ bins: Number.isInteger(n) && n >= 2 && n <= 100 ? n : null });
                }}
              />
            </Field>
          )}
        </div>
        <fieldset>
          <legend className="text-muted">Chart type</legend>
          <div className="mt-1.5 grid gap-1">
            {/* Those that can be drawn come first. */}
            {chartTypes.toSorted((a, b) => Number(chartProblem(a, x, y) !== null) - Number(chartProblem(b, x, y) !== null)).map((type) => (
              <TypeChoice key={type} type={type} problem={chartProblem(type, x, y)} suggestion={suggestions.findIndex((s) => s.type === type)} reason={suggestions.find((s) => s.type === type)?.reason} selected={spec.type === type} onSelect={() => update({ type })} />
            ))}
          </div>
        </fieldset>
      </section>
      <div className="grid min-w-0 gap-5">
        <section aria-label="Chart" className="min-w-0 rounded-lg border border-line bg-surface p-5">
          <details className="mb-4 text-sm" open={filters.length > 0}>
            <summary className="cursor-pointer text-muted hover:text-ink">Only some rows</summary>
            <div className="mt-3">
              <FilterEditor columns={columns} filters={filters} onChange={setFiltersAndDraw} />
            </div>
          </details>
          <LiveChart
            spec={spec}
            height={440}
            onPick={(name) => {
              if (x !== 'date' && name !== other && !filters.some((f) => f.column === spec.x && f.value === name)) setFiltersAndDraw([...filters, { column: spec.x, operator: 'equals', value: name }]);
            }}
          />
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4 text-sm">
            <Button disabled={kept.length >= 24} onClick={() => void save((p) => ({ charts: [...p.charts, { id: crypto.randomUUID(), spec }] }))}>
              Keep this chart
            </Button>
            <span className="text-muted">Kept charts stay below for comparison and go into the report.</span>
          </div>
        </section>
        {kept.length > 0 && (
          <section aria-labelledby="kept">
            <h2 id="kept" className="font-semibold">
              Kept charts
            </h2>
            <ul className="mt-3 grid gap-5 xl:grid-cols-2">
              {kept.map(({ id, spec: k }) => (
                <li key={id} className="min-w-0 rounded-lg border border-line bg-surface p-5">
                  <LiveChart spec={k} height={300} />
                  <div className="mt-3 flex gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setFilters(k.filters ?? []);
                        onChange(k);
                        window.scrollTo({ top: 0 });
                      }}
                    >
                      Change a copy
                    </Button>
                    <button type="button" aria-label="Remove this chart" className="rounded p-2 text-muted hover:text-bad" onClick={() => void save((p) => ({ charts: p.charts.filter((c) => c.id !== id) }))}>
                      <X size={16} aria-hidden />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function TypeChoice({ type, problem, suggestion, reason, selected, onSelect }: { type: ChartType; problem: string | null; suggestion: number; reason: string | undefined; selected: boolean; onSelect: () => void }) {
  const { label, use } = chartNeeds[type];
  return (
    <label className={`grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-2.5 rounded-md px-2 py-1.5 ${problem ? '' : 'cursor-pointer hover:bg-raised'} ${selected ? 'bg-raised' : ''}`}>
      <input type="radio" name="chart-type" className="accent-action" checked={selected} disabled={problem !== null} onChange={onSelect} />
      <span>
        <span className={problem ? 'text-muted' : 'font-medium'}>{label}</span>
        {suggestion === 0 && <span className="ml-2 text-xs text-action">Best fit</span>}
        <span className="block text-xs text-muted">{problem ?? `${reason ?? use}${reason ? '' : '.'}`}</span>
      </span>
    </label>
  );
}
