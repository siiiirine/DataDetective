import { useState } from 'react';
import { seriesMeasures, stepOrder, steps, type Series, type SeriesRequest, type Step } from '@/core/series';
import type { ColumnProfile } from '@/engine/profile';
import { usePart, useSession } from '@/session/session';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select, TextInput } from '@/ui/form';
import { Panel } from '@/ui/Panel';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { ViewSwitch } from '@/ui/ViewSwitch';
import { dataWorker } from '@/workers/clients';
import { callPython } from '@/workers/python';
import { Compare } from './Compare';
import { ForecastView } from './ForecastView';
import { Pattern, type Description } from './Pattern';

const views = { pattern: 'Pattern', forecast: 'Forecast', compare: 'Compare stretches' };

export function TimeStage() {
  const { overview } = useSession((s) => s.open!);
  const profiles = useQuery(overview.version, (options) => dataWorker.call('profile', null, options));
  if (!overview.columns.some((c) => c.kind === 'date')) {
    return (
      <Panel title="No date column" description="Following something over time needs a column with dates. If one of your columns holds dates but was read as something else, change its type under Clean." />
    );
  }
  if (profiles.error) return <ErrorNotice error={profiles.error} />;
  if (!profiles.data || profiles.stale) return <ProgressNotice progress={profiles.progress ?? { label: 'Reading the columns', fraction: null }} />;
  return <Follow key={overview.version} profiles={profiles.data} />;
}

function Follow({ profiles }: { profiles: ColumnProfile[] }) {
  const { version } = useSession((s) => s.open!.overview);
  const part = usePart();
  const dates = profiles.filter((p) => p.kind === 'date');
  const numbers = profiles.filter((p) => p.kind === 'number' && p.distinct > 1);
  const [request, setRequest] = useState<SeriesRequest>(() => {
    const value = numbers.find((p) => !p.roles.some((r) => r.role === 'identifier'))?.name ?? null;
    return { time: dates[0]!.name, value, measure: value === null ? 'count' : 'mean', step: null };
  });
  const [season, setSeason] = useState<number | null>(null);
  const [view, setView] = useState<keyof typeof views>('pattern');
  const change = (next: Partial<SeriesRequest>) => {
    setRequest({ ...request, ...next });
    setSeason(null);
  };
  const query = useQuery(JSON.stringify([version, part, request]), (options) => dataWorker.call('series', { request, part }, options));
  const series = query.loading ? null : query.data;
  const usable = query.error ? null : series;
  const description = useQuery<Description | null>(JSON.stringify([version, part, request, season, usable?.values.length ?? 0]), async (options) =>
    usable ? callPython<Description>('series', 'describe', [JSON.stringify(usable.values), season, JSON.stringify(steps[usable.step].seasons), null, 1], 'Taking the series apart', options) : null,
  );

  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-5">
      <Panel title="Follow a figure over time" description="Rows are gathered into periods of equal length. Periods without a value stay empty; they never count as zero.">
        <div className="flex flex-wrap items-start gap-4">
          <Field label="Dates">
            <Select className="max-w-52" value={request.time} onChange={(e) => change({ time: e.target.value, step: null })}>
              {dates.map((p) => (
                <option key={p.name}>{p.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Figure">
            <Select className="max-w-60" value={request.value ?? ''} onChange={(e) => change(e.target.value ? { value: e.target.value, measure: request.measure === 'count' ? 'mean' : request.measure } : { value: null, measure: 'count' })}>
              {numbers.map((p) => (
                <option key={p.name}>{p.name}</option>
              ))}
              <option value="">Number of rows</option>
            </Select>
          </Field>
          {request.value !== null && (
            <Field label="For each period">
              <Select value={request.measure} onChange={(e) => change({ measure: e.target.value as SeriesRequest['measure'] })}>
                {(['mean', 'median', 'sum'] as const).map((m) => (
                  <option key={m} value={m}>
                    {seriesMeasures[m]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Period">
            <Select value={request.step ?? ''} onChange={(e) => change({ step: (e.target.value || null) as Step | null })}>
              <option value="">Automatic{series && request.step === null ? ` (${steps[series.step].name.toLowerCase()})` : ''}</option>
              {stepOrder.map((s) => (
                <option key={s} value={s}>
                  {steps[s].name}
                </option>
              ))}
            </Select>
          </Field>
          {usable && <SeasonField key={`${JSON.stringify(request)}:${season}`} series={usable} season={season} detected={description.data?.season} onChange={setSeason} />}
        </div>
        {usable && usable.notes.length > 0 && (
          <ul className="mt-4 grid max-w-3xl gap-1.5 text-sm leading-relaxed">
            {usable.notes.map((n) => (
              <li key={n} className="border-l-2 border-line pl-3 text-muted">
                {n}
              </li>
            ))}
          </ul>
        )}
        {part && <p className="mt-3 max-w-3xl border-l-2 border-warn pl-3 text-sm">Some rows are held back for checking and left out here, so totals and counts are too low.</p>}
      </Panel>
      {query.error && <ErrorNotice error={query.error} onRetry={query.retry} />}
      {query.loading && <ProgressNotice progress={query.progress ?? { label: 'Gathering the periods', fraction: null }} />}
      {usable && (
        <>
          <ViewSwitch views={views} view={view} onChange={setView} />
          {description.error && <ErrorNotice error={description.error} onRetry={description.retry} />}
          {description.loading && <ProgressNotice progress={description.progress ?? { label: 'Taking the series apart', fraction: null }} />}
          {!description.loading && !description.error && description.data && (
            <>
              {view === 'pattern' && <Pattern series={usable} description={description.data} />}
              {view === 'forecast' && <ForecastView key={JSON.stringify([request, description.data.season])} series={usable} season={description.data.season} />}
              {view === 'compare' && <Compare key={JSON.stringify(request)} series={usable} season={description.data.season} />}
            </>
          )}
        </>
      )}
    </div>
  );
}

function SeasonField({ series, season, detected, onChange }: { series: Series; season: number | null; detected: number | undefined; onChange: (s: number | null) => void }) {
  const known = steps[series.step].seasons;
  const name = (m: number) => ({ hour: { 24: 'Day', 168: 'Week' }, day: { 7: 'Week', 365: 'Year' }, week: { 52: 'Year' }, month: { 12: 'Year' }, quarter: { 4: 'Year' }, year: {} } as Record<Step, Record<number, string>>)[series.step][m];
  const [own, setOwn] = useState(season !== null && season !== 1 && !known.some((k) => k === season));
  return (
    <Field label="Repeats every">
      <span className="flex gap-2">
        <Select
          value={own ? 'own' : (season ?? '')}
          onChange={(e) => {
            if (e.target.value === 'own') return setOwn(true);
            setOwn(false);
            onChange(e.target.value === '' ? null : Number(e.target.value));
          }}
        >
          <option value="">Automatic{season === null && detected ? ` (${detected === 1 ? 'no season' : (name(detected)?.toLowerCase() ?? detected)})` : ''}</option>
          <option value={1}>No season</option>
          {known.map((k) => (
            <option key={k} value={k}>
              {name(k)} ({k} {steps[series.step].many})
            </option>
          ))}
          <option value="own">Other length</option>
        </Select>
        {own && <TextInput type="number" min={2} max={1000} className="w-24" aria-label="Periods in a season" defaultValue={season ?? ''} onBlur={(e) => Number(e.target.value) >= 2 && onChange(Math.min(1000, Math.round(Number(e.target.value))))} />}
      </span>
    </Field>
  );
}
