import { useState } from 'react';
import { bestModel, metrics, models, type Experiment, type Metric, type ModelId } from '@/core/modelling';
import { readRun } from '@/engine/modelReading';
import { ChartView } from '@/ui/chart/ChartView';
import { Field, Select } from '@/ui/form';
import { count, short } from '@/ui/format';
import { confusionChart, curveChart, pairsChart } from './charts';

export interface Detail {
  confusion?: number[][];
  roc?: [number, number][];
  pr?: [number, number][];
  share?: number;
  pairs?: [number, number][];
}
const tones = { good: 'border-good', warn: 'border-warn', plain: 'border-line' };
const show = (v: number | null | undefined) => (v == null ? 'n/a' : short(v));

export function Readings({ run }: { run: Pick<Experiment, 'results' | 'config'> }) {
  return (
    <ul className="grid max-w-3xl gap-2">
      {readRun(run).map((r) => (
        <li key={r.text} className={`border-l-2 pl-3 leading-relaxed ${tones[r.tone]}`}>
          {r.text}
        </li>
      ))}
    </ul>
  );
}

export function Comparison({ run, chosen, onChoose }: { run: Experiment; chosen: ModelId; onChoose: (id: ModelId) => void }) {
  const [extra, setExtra] = useState(false);
  const main = run.config.metric;
  const all = (Object.keys(metrics) as Metric[]).filter((m) => metrics[m].task === run.config.task);
  const shown = extra ? [main, ...all.filter((m) => m !== main)] : [main];
  const best = bestModel(run.results, main);
  const sign = metrics[main].higher ? -1 : 1;
  const sorted = [...run.results].sort((a, b) => sign * ((a.validation[main]?.mean ?? sign * Infinity) - (b.validation[main]?.mean ?? sign * Infinity)));
  return (
    <div>
      <div role="region" aria-label="Model comparison" tabIndex={0} className="overflow-x-auto rounded border border-line">
        <table className="w-full text-left text-sm">
          <thead className="bg-raised">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Model</th>
              {shown.map((m) => (
                <th key={m} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                  {metrics[m].name}
                </th>
              ))}
              <th scope="col" className="px-3 py-2 font-medium whitespace-nowrap">On its own training rows</th>
              <th scope="col" className="px-3 py-2 font-medium">Features</th>
              <th scope="col" className="px-3 py-2 font-medium">Training</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r) => (
              <tr key={r.model} className={`border-t border-line ${r.model === chosen ? 'bg-raised' : ''}`}>
                <th scope="row" className="px-3 py-1.5 font-normal whitespace-nowrap">
                  {r.skipped ? (
                    models[r.model].name
                  ) : (
                    <label className="flex items-center gap-2">
                      <input type="radio" name="model" checked={r.model === chosen} onChange={() => onChoose(r.model)} />
                      {models[r.model].name}
                      {r === best && <span className="text-xs text-good">Best</span>}
                    </label>
                  )}
                </th>
                {r.skipped ? (
                  <td colSpan={shown.length + 3} className="px-3 py-1.5 text-muted">
                    {r.skipped}
                  </td>
                ) : (
                  <>
                    {shown.map((m) => (
                      <td key={m} className="px-3 py-1.5 font-mono whitespace-nowrap tabular-nums">
                        {show(r.validation[m]?.mean)}
                        {r.validation[m]?.sd != null && <span className="text-muted"> ± {show(r.validation[m]?.sd)}</span>}
                      </td>
                    ))}
                    <td className="px-3 py-1.5 font-mono tabular-nums">{show(r.training[main]?.mean)}</td>
                    <td className="px-3 py-1.5 font-mono tabular-nums">{count(r.features)}</td>
                    <td className="px-3 py-1.5 font-mono whitespace-nowrap tabular-nums">{r.fitMs < 1000 ? `${Math.max(1, Math.round(r.fitMs))} ms` : `${(r.fitMs / 1000).toFixed(1)} s`}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
        <p className="max-w-3xl leading-relaxed">
          Average ± standard deviation over {run.config.folds} folds of {count(run.rows.train)} training rows, the same folds for every model. {metrics[main].help} The {count(run.rows.test)} test rows were not used.
        </p>
        <label className="flex items-center gap-2 text-sm text-ink">
          <input type="checkbox" checked={extra} onChange={(e) => setExtra(e.target.checked)} /> Show every measure
        </label>
      </div>
    </div>
  );
}

export function DetailCharts({ detail, labels, positive, target, where }: { detail: Detail; labels: string[]; positive: string; target: string; where: string }) {
  const [view, setView] = useState<'roc' | 'pr'>('roc');
  const rows = detail.confusion?.flat().reduce((s, n) => s + n, 0) ?? 0;
  if (detail.pairs) return <ChartView chart={pairsChart(detail.pairs, target, detail.pairs.length)} height={340} />;
  if (!detail.confusion) return null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
      <ChartView chart={confusionChart(detail.confusion, labels, `Right and wrong labels, ${where}`)} height={320} />
      {detail.roc && detail.pr && (
        <div>
          <ChartView chart={curveChart(view, view === 'roc' ? detail.roc : detail.pr, rows, detail.share ?? 0)} height={320} />
          <div className="mt-3 flex items-end gap-3">
            <Field label="Curve" hint={`For the label "${positive}".`}>
              <Select value={view} onChange={(e) => setView(e.target.value as typeof view)}>
                <option value="roc">ROC</option>
                <option value="pr">Precision and recall</option>
              </Select>
            </Field>
          </div>
        </div>
      )}
    </div>
  );
}
