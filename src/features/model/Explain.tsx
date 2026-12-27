import { useMemo, useState } from 'react';
import { type Metric, type ModelConfig, type ModelId } from '@/core/modelling';
import { Button } from '@/ui/Button';
import { ChartView } from '@/ui/chart/ChartView';
import { DataTable } from '@/ui/DataTable';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select } from '@/ui/form';
import { count, number, percent } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dependenceChart, importanceChart, type Dependence } from './charts';
import type { Ask } from './useRun';
import type { Input } from './WhatIf';

export interface Explanation {
  metric: Metric;
  importance: { feature: string; drop: number; sd: number }[];
  inside: { kind: 'tree' | 'weights'; items: [string, number][] } | null;
  dependence: Dependence[];
  errors: {
    overall: number;
    segments: { feature: string; value: string | [number, number] | null; rows: number; error: number }[];
    worst: { row: number; position: number; actual: number; predicted: number; size: number }[];
  };
}

export function Explain({ id, ask, model, parameters, config, labels, inputs, focus, trainRows, onInspect }: {
  id: string;
  ask: Ask;
  model: ModelId;
  parameters: Record<string, number>;
  config: ModelConfig;
  labels: string[];
  inputs: Input[];
  focus: number | null;
  trainRows: number;
  onInspect: (position: number) => void;
}) {
  const query = useQuery(JSON.stringify([id, model, focus]), (options) => ask<Explanation>('explain', [model, JSON.stringify(parameters), focus], 'Explaining the model', options));
  const [feature, setFeature] = useState<string | null>(null);
  const data = query.stale ? null : query.data;
  const importance = useMemo(() => data && importanceChart(data.importance, data.metric, trainRows), [data, trainRows]);
  const current = data?.dependence.find((d) => d.feature === feature) ?? data?.dependence[0];
  const outcome = labels.length ? `Probability of ${labels[focus ?? labels.length - 1]}` : `Predicted ${config.target}`;
  const curve = useMemo(() => {
    const column = inputs.find((i) => i.name === current?.feature);
    return current && column ? dependenceChart(current, column, outcome, Math.min(300, trainRows)) : null;
  }, [current, inputs, outcome, trainRows]);

  if (query.error) return <ErrorNotice error={query.error} onRetry={query.retry} />;
  if (!data) return <ProgressNotice progress={query.progress ?? { label: 'Explaining the model', fraction: null }} />;
  const { errors, inside } = data;
  const regression = config.task === 'regression';
  const size = (v: number) => (regression ? number(v) : percent(v));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-2">
        {importance && <ChartView chart={importance} height={340} />}
        {curve && (
          <div>
            <ChartView chart={curve} height={340} />
            <div className="mt-3 flex">
              <Field label="Column">
                <Select value={current?.feature} onChange={(e) => setFeature(e.target.value)}>
                  {data.dependence.map((d) => (
                    <option key={d.feature}>{d.feature}</option>
                  ))}
                </Select>
              </Field>
            </div>
          </div>
        )}
      </div>
      {inside && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">{inside.kind === 'tree' ? 'Importance inside the trees' : 'Weights inside the model'}</summary>
          <p className="my-2 max-w-3xl leading-relaxed text-muted">
            {inside.kind === 'tree'
              ? 'Share of the improvement made by splits on each feature, on training rows. It favours columns with many different values, so prefer the chart above.'
              : 'Change in the prediction for one standard deviation of each feature. For labels, the change is on the scale of log-odds. Weights of overlapping features are not reliable one by one.'}
          </p>
          <DataTable label="Inside the model" columns={['Feature', inside.kind === 'tree' ? 'Share' : 'Weight']} rows={inside.items} />
        </details>
      )}
      <section aria-labelledby="errors" className="text-sm">
        <h3 id="errors" className="text-base font-semibold">
          Where it goes wrong
        </h3>
        <p className="mt-1 max-w-3xl leading-relaxed text-muted">
          {regression ? `On average predictions are off by ${number(errors.overall)}.` : `${percent(errors.overall)} of the labels are wrong.`} Based on training rows, each predicted by a model that had not seen it.
        </p>
        {errors.segments.length > 0 && (
          <div className="mt-3">
            <DataTable
              label="Groups with more errors"
              columns={['Where errors are more common', 'Rows', regression ? 'Average error' : 'Wrong labels']}
              rows={errors.segments.map((s) => [`${s.feature}: ${s.value === null ? 'missing' : typeof s.value === 'string' ? s.value : range(s.value, inputs.find((i) => i.name === s.feature)?.kind)}`, count(s.rows), size(s.error)])}
            />
            <p className="mt-1 text-xs text-muted">Many groups were compared, so small differences may be chance.</p>
          </div>
        )}
        <h4 className="mt-5 font-medium">Largest errors</h4>
        <ul className="mt-2 divide-y divide-line rounded border border-line">
          {errors.worst.slice(0, 6).map((w) => (
            <li key={w.row} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
              <span>
                Row {count(w.row + 1)}: predicted <strong className="font-medium">{regression ? number(w.predicted) : labels[w.predicted]}</strong>, actually <strong className="font-medium">{regression ? number(w.actual) : labels[w.actual]}</strong>
              </span>
              <Button variant="secondary" onClick={() => onInspect(w.position)}>
                Look into row {count(w.row + 1)}
              </Button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const range = ([a, b]: [number, number], kind: string | undefined) => {
  const show = (v: number) => (kind === 'date' ? new Date(v * 86_400_000).toISOString().slice(0, 10) : number(v));
  return `${show(a)} to ${show(b)}`;
};
