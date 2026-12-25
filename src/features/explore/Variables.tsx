import { useState } from 'react';
import { defaultChart, type ChartSpec } from '@/engine/chart';
import type { ColumnProfile } from '@/engine/profile';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { date, number, percent, plural } from '@/ui/format';
import { HistogramStrip } from '@/ui/Histogram';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

const step = 24;

export function Variables({ onChart }: { onChart: (spec: ChartSpec) => void }) {
  const { version } = useSession((s) => s.open!.overview);
  const { data, error, stale } = useQuery(version, (options) => dataWorker.call('profile', null, options));
  const [limit, setLimit] = useState(step);
  if (error) return <ErrorNotice error={error} />;
  if (!data || stale) return <ProgressNotice progress={{ label: 'Summarising columns', fraction: null }} />;
  return (
    <section aria-label="Variables">
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {data.slice(0, limit).map((p) => (
          <li key={p.name} className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface p-4 text-sm">
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="truncate text-base font-semibold" title={p.name}>
                {p.name}
              </h2>
              <span className="shrink-0 text-muted">{p.kind === 'boolean' ? 'yes/no' : p.kind}</span>
            </div>
            <Distribution profile={p} />
            <p className="mt-auto text-muted">{summary(p)}</p>
            {p.kind !== 'text' && p.distinct > 0 && (
              <Button variant="secondary" className="self-start" aria-label={`Chart ${p.name}`} onClick={() => onChart(defaultChart([p]))}>
                Chart
              </Button>
            )}
          </li>
        ))}
      </ul>
      {limit < data.length && (
        <Button variant="secondary" className="mt-4" onClick={() => setLimit(limit + step)}>
          Show more of {plural(data.length, 'column')}
        </Button>
      )}
    </section>
  );
}

function Distribution({ profile: p }: { profile: ColumnProfile }) {
  if (p.histogram?.counts.length) return <HistogramStrip bins={p.histogram} dates={p.kind === 'date'} name={p.name} />;
  const present = p.rows - p.missing - p.unreadable;
  if (!p.top?.length) return <p className="text-muted">No values</p>;
  return (
    <ul className="grid gap-1.5">
      {p.top.slice(0, 4).map((t) => (
        <li key={t.value} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3">
          <span className="truncate">{t.value}</span>
          <span className="font-mono text-muted">{percent(t.count, present)}</span>
          <span aria-hidden className="col-span-2 h-1 rounded bg-raised">
            <span className="block h-full rounded bg-data" style={{ width: `${(100 * t.count) / present}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function summary(p: ColumnProfile): string {
  const parts = p.numeric?.count
    ? [`Median ${number(p.numeric.median)}, middle half ${number(p.numeric.q1)} to ${number(p.numeric.q3)}`]
    : p.dates
      ? [`From ${date(p.dates.min)} to ${date(p.dates.max)}`]
      : [plural(p.distinct, 'different value')];
  if (p.missing > 0) parts.push(`${percent(p.missing, p.rows)} missing`);
  if (p.unreadable > 0) parts.push(`${percent(p.unreadable, p.rows)} unreadable`);
  if (p.roles[0]) parts.push(p.roles[0].role === 'identifier' ? 'looks like an identifier' : 'may be an outcome');
  return `${parts.join(' · ')}.`;
}
