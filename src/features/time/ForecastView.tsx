import { useMemo, useState } from 'react';
import { forecastMethods, steps, type Forecast, type ForecastMethod, type ForecastScore, type Series } from '@/core/series';
import { following } from '@/engine/series';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { ChartView } from '@/ui/chart/ChartView';
import { DataTable } from '@/ui/DataTable';
import { download } from '@/ui/download';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select, TextInput } from '@/ui/form';
import { percent, plural, short } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useTask } from '@/ui/useTask';
import { callPython } from '@/workers/python';
import { forecastChart, moment } from '@/engine/seriesCharts';

interface Result {
  scores: ForecastScore[];
  paths: Partial<Record<ForecastMethod, Record<'value' | 'low' | 'high', number[]>>>;
  origins: number[];
  tested: number;
}

export function ForecastView({ series, season }: { series: Series; season: number }) {
  const { version } = useSession((s) => s.open!.overview);
  const unit = steps[series.step];
  const [horizon, setHorizon] = useState(() => Math.max(1, Math.min(season > 1 && season <= 60 ? season : 12, Math.floor(series.values.length / 5))));
  const [level, setLevel] = useState(0.8);
  const [log, setLog] = useState(false);
  const positive = series.values.every((v) => v === null || v > 0);
  const { state, run, cancel } = useTask(async (options) => ({
    ...(await callPython<Result>('series', 'forecast', [JSON.stringify(series.values), season, horizon, level, log], 'Testing the methods on past periods', options)),
    horizon,
    level,
    log,
  }));
  return (
    <section aria-label="Forecast" className="grid grid-cols-[minmax(0,1fr)] gap-6 rounded-lg border border-line bg-surface p-5">
      <div className="flex flex-wrap items-start gap-4">
        <Field label={`${unit.name}s ahead`}>
          <TextInput type="number" min={1} max={500} className="w-24" value={horizon} onChange={(e) => setHorizon(Math.min(500, Math.max(1, Math.round(Number(e.target.value)) || 1)))} />
        </Field>
        <Field label="Interval">
          <Select value={level} onChange={(e) => setLevel(Number(e.target.value))}>
            {[0.5, 0.8, 0.9, 0.95].map((l) => (
              <option key={l} value={l}>
                {percent(l)}
              </option>
            ))}
          </Select>
        </Field>
        {positive && (
          <label className="flex max-w-xs items-start gap-2 pt-6 text-sm">
            <input type="checkbox" className="mt-1" checked={log} onChange={(e) => setLog(e.target.checked)} />
            <span>
              Changes are proportional
              <span className="block text-xs text-muted">For figures whose ups and downs grow with their size.</span>
            </span>
          </label>
        )}
      </div>
      {state.status === 'running' ? (
        <div className="grid max-w-md gap-3">
          <Button variant="secondary" className="justify-self-start" onClick={cancel}>
            Cancel
          </Button>
          <ProgressNotice progress={state.progress} />
        </div>
      ) : (
        <Button className="justify-self-start" onClick={() => void run()}>
          Compare methods and forecast
        </Button>
      )}
      {state.status === 'error' && <ErrorNotice error={state.error} onRetry={() => void run()} />}
      {state.status === 'success' && <Outcome key={JSON.stringify([state.value.horizon, state.value.level, state.value.log])} series={series} season={season} result={state.value} version={version} />}
    </section>
  );
}

function Outcome({ series, season, result, version }: { series: Series; season: number; result: Result & { horizon: number; level: number; log: boolean }; version: string }) {
  const update = useSession((s) => s.update);
  const { scores, paths, origins, tested, horizon, level, log } = result;
  const unit = steps[series.step];
  const sorted = [...scores].sort((a, b) => a.mae - b.mae);
  const best = sorted[0]!;
  const [method, setMethod] = useState<ForecastMethod>(best.method);
  const [saved, setSaved] = useState<string | null>(null);
  const simple = scores.filter((s) => s.method === 'naive' || s.method === 'seasonal').sort((a, b) => a.mae - b.mae)[0];
  const points = useMemo(() => {
    const path = paths[method]!;
    return following(series, horizon).map((at, i) => ({ at, value: path.value[i]!, low: path.low[i]!, high: path.high[i]! }));
  }, [paths, method, series, horizon]);
  const chart = useMemo(() => forecastChart(series, { points, method, level }), [series, points, method, level]);
  const chosen = scores.find((s) => s.method === method)!;
  const gain = simple ? 1 - best.mae / simple.mae : 0;
  const key = `${method}`;

  const save = async () => {
    const forecast: Forecast = { id: crypto.randomUUID(), at: Date.now(), datasetVersion: version, request: series.request, step: series.step, season, log, level, origins: origins.length, method, scores, points };
    await update((p) => ({ forecasts: [...p.forecasts, forecast].slice(-100) }));
    setSaved(key);
  };

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <ul className="grid max-w-3xl gap-2 leading-relaxed">
        <li className={`border-l-2 pl-3 ${gain > 0.05 ? 'border-good' : 'border-warn'}`}>
          {simple && gain > 0.05
            ? `${forecastMethods[best.method].name} did best on past periods. Its average error, ${short(best.mae)}, is ${percent(gain)} smaller than that of the simplest method.`
            : `No method clearly beats simply repeating earlier values. The average error is ${short(best.mae)}.`}
        </li>
        {origins.length < 3 && <li className="border-l-2 border-warn pl-3">Only {plural(origins.length, 'test')} on past periods {origins.length === 1 ? 'was' : 'were'} possible, so the ranking is uncertain. Fewer periods ahead allow more tests.</li>}
      </ul>
      <div>
        <DataTable
          label="Forecast methods"
          columns={['Method', 'Average error', 'Root mean squared error', 'Relative error', `Inside the ${percent(level)} interval`, 'Setting']}
          rows={sorted.map((s) => [forecastMethods[s.method].name, Number(s.mae.toPrecision(3)), Number(s.rmse.toPrecision(3)), s.mase === null ? null : Number(s.mase.toPrecision(3)), percent(s.coverage), s.detail])}
          empty="n/a"
        />
        <p className="mt-2 max-w-3xl text-xs leading-relaxed text-muted">
          Each method forecast {plural(horizon, unit.name.toLowerCase(), unit.many)} ahead from {plural(origins.length, 'moment')} in the past, using only what was known then, and was compared with {plural(tested, 'real value')}. Relative error: 1 means as far off as repeating the last {season > 1 ? 'season' : 'value'} was in earlier periods; below 1 is better. The share inside the interval is measured before any widening. The best of several methods looks slightly better than it is.
        </p>
      </div>
      <ChartView chart={chart} height={400} />
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Method">
          <Select value={method} onChange={(e) => setMethod(e.target.value as ForecastMethod)}>
            {sorted.map((s) => (
              <option key={s.method} value={s.method}>
                {forecastMethods[s.method].name}
              </option>
            ))}
          </Select>
        </Field>
        <Button disabled={saved === key} onClick={() => void save()}>
          {saved === key ? 'Added to the report' : 'Add to the report'}
        </Button>
        <Button variant="secondary" onClick={() => download('forecast.csv', ['period,forecast,low,high', ...points.map((p) => [moment(p.at, series.step), p.value, p.low, p.high].join(','))].join('\r\n'), 'text/csv')}>
          Save as CSV
        </Button>
      </div>
      <p className="max-w-3xl text-sm leading-relaxed text-muted">
        {forecastMethods[method].how} {chosen.detail && `${chosen.detail}.`} A forecast continues past patterns. It cannot foresee events that never happened before, and the interval does not allow for them.
      </p>
    </div>
  );
}
