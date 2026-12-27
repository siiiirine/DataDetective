import { useState } from 'react';
import { steps, type Series } from '@/core/series';
import { DataTable } from '@/ui/DataTable';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select } from '@/ui/form';
import { count, percent, short } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { callPython } from '@/workers/python';
import { figureName, moment } from '@/engine/seriesCharts';

type Stretch = [number, number];
interface Comparison {
  means: [number, number];
  counts: [number, number];
  difference: number;
  low: number;
  high: number;
}

export function Compare({ series, season }: { series: Series; season: number }) {
  const n = series.values.length;
  const [first, setFirst] = useState<Stretch>(() => {
    const size = season > 1 && 2 * season <= n ? season : Math.max(2, Math.min(12, Math.floor(n / 2)));
    return [n - 2 * size, n - size - 1];
  });
  const [second, setSecond] = useState<Stretch>([first[1] + 1, n - 1]);
  const query = useQuery(JSON.stringify([series.request, series.values.length, first, second]), (options) =>
    callPython<Comparison>('series', 'compare', [JSON.stringify(series.values), JSON.stringify(first), JSON.stringify(second)], 'Comparing', options),
  );
  const d = query.data;
  const lengths = [first, second].map(([a, b]) => b - a + 1);
  const uneven = season > 1 && lengths.some((l) => l % season !== 0);
  const overlap = first[1] >= second[0] && second[1] >= first[0];
  const clear = d && (d.low > 0 || d.high < 0);
  return (
    <section aria-label="Comparison" className="grid grid-cols-[minmax(0,1fr)] gap-5 rounded-lg border border-line bg-surface p-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <StretchField name="First stretch" series={series} value={first} onChange={setFirst} />
        <StretchField name="Second stretch" series={series} value={second} onChange={setSecond} />
      </div>
      {overlap && <p className="border-l-2 border-warn pl-3 text-sm">The stretches overlap, so the interval is not reliable.</p>}
      {uneven && <p className="max-w-3xl border-l-2 border-warn pl-3 text-sm leading-relaxed">At least one stretch does not cover whole seasons of {season} {steps[series.step].many}, so part of the difference may be the season.</p>}
      {query.error && <ErrorNotice error={query.error} onRetry={query.retry} />}
      {!d && !query.error && <ProgressNotice progress={query.progress ?? { label: 'Comparing', fraction: null }} />}
      {d && !query.error && (
        <div aria-busy={query.stale} className={query.stale ? 'opacity-60' : ''}>
          <p role="status" className="max-w-3xl border-l-2 border-data pl-3 leading-relaxed">
            {clear
              ? `${figureName(series)} is ${d.difference > 0 ? 'higher' : 'lower'} in the second stretch by ${short(Math.abs(d.difference))}${d.means[0] > 0 ? ` (${percent(Math.abs(d.difference) / d.means[0])})` : ''}. The 95% interval runs from ${short(d.low)} to ${short(d.high)}.`
              : `No clear difference. The second stretch differs by ${short(d.difference)}, with a 95% interval from ${short(d.low)} to ${short(d.high)}.`}
          </p>
          <div className="mt-4">
            <DataTable
              label="Both stretches"
              columns={['Stretch', 'Periods with a value', 'Average']}
              rows={[first, second].map((s, i) => [`${moment(series.starts[s[0]]!, series.step)} to ${moment(series.starts[s[1]]!, series.step)}`, count(d.counts[i]!), Number(d.means[i]!.toPrecision(5))])}
            />
          </div>
          <p className="mt-2 max-w-3xl text-xs leading-relaxed text-muted">
            The interval allows for neighbouring periods being alike (Newey-West) and for different spreads. If you chose the stretches after seeing the chart, the difference looks more certain than it is. It does not show what caused it.
          </p>
        </div>
      )}
    </section>
  );
}

function StretchField({ name, series, value, onChange }: { name: string; series: Series; value: Stretch; onChange: (s: Stretch) => void }) {
  const options = series.starts.map((s, i) => (
    <option key={s} value={i}>
      {moment(s, series.step)}
    </option>
  ));
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">{name}</legend>
      <div className="flex flex-wrap gap-3">
        <Field label="From">
          <Select value={value[0]} onChange={(e) => onChange([Number(e.target.value), Math.max(value[1], Number(e.target.value))])}>
            {options}
          </Select>
        </Field>
        <Field label="To">
          <Select value={value[1]} onChange={(e) => onChange([Math.min(value[0], Number(e.target.value)), Number(e.target.value)])}>
            {options}
          </Select>
        </Field>
      </div>
    </fieldset>
  );
}
