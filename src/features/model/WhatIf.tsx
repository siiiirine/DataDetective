import { useMemo, useState } from 'react';
import type { ModelConfig, ModelId } from '@/core/modelling';
import { Button } from '@/ui/Button';
import { ChartView } from '@/ui/chart/ChartView';
import { DataTable } from '@/ui/DataTable';
import { download } from '@/ui/download';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select, TextInput } from '@/ui/form';
import { date, number, percent } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dependenceChart, type Dependence } from './charts';
import type { Ask } from './useRun';

export interface Input {
  name: string;
  kind: 'number' | 'date' | 'category' | 'text';
  typical: number | string | null;
  low: number | null;
  high: number | null;
  labels: string[];
}
export type Values = (number | string | null)[];
export interface Scenario {
  name: string;
  values: Values;
}
interface Prediction {
  prediction: number;
  probabilities: number[] | null;
  average: number;
  parts: { feature: string; value: number; error: number }[];
}

const dayMs = 86_400_000;
const shown = (input: Input, v: Values[number]) => (v === null ? 'Missing' : input.kind === 'category' ? (input.labels[v as number] ?? '') : input.kind === 'date' ? date((v as number) * dayMs) : typeof v === 'number' ? number(v) : v);

export function WhatIf({ id, ask, model, parameters, config, labels, inputs, focus, scenarios, onChange }: {
  id: string;
  ask: Ask;
  model: ModelId;
  parameters: Record<string, number>;
  config: ModelConfig;
  labels: string[];
  inputs: Input[];
  focus: number | null;
  scenarios: Scenario[];
  onChange: (next: Scenario[]) => void;
}) {
  const [selected, setSelected] = useState(0);
  const at = Math.min(selected, scenarios.length - 1);
  const current = scenarios[at]!;
  const p = JSON.stringify(parameters);
  const values = scenarios.map((s) => s.values);
  const result = useQuery(JSON.stringify([id, model, focus, values]), (options) => ask<Prediction[]>('predict', [model, p, focus, JSON.stringify(values)], 'Predicting', options));
  const sensitive = useQuery(JSON.stringify([id, model, focus, current.values]), (options) => ask<Dependence[]>('sensitivity', [model, p, focus, JSON.stringify(current.values)], 'Predicting', options));
  const [column, setColumn] = useState<string | null>(null);
  const label = labels[focus ?? labels.length - 1];
  const outcome = label === undefined ? `Predicted ${config.target}` : `Probability of ${label}`;
  const show = (v: number) => (label === undefined ? number(v) : percent(v));
  const set = (index: number, value: Values[number]) => onChange(scenarios.map((s, i) => (i === at ? { ...s, values: s.values.map((v, j) => (j === index ? value : v)) } : s)));
  const predictions = result.data?.length === scenarios.length ? result.data : null;
  const prediction = predictions?.[at];

  const spread = (d: Dependence) => Math.max(...d.average) - Math.min(...d.average);
  const lines = useMemo(() => [...(sensitive.data ?? [])].sort((a, b) => spread(b) - spread(a)), [sensitive.data]);
  const line = lines.find((l) => l.feature === column) ?? lines[0];
  const chart = useMemo(() => {
    const input = inputs.find((i) => i.name === line?.feature);
    return line && input ? dependenceChart(line, input, outcome, 0, `${outcome} if only ${line.feature} changed`, ['Everything else stays as entered. The chart shows what the model would predict, not what would happen in reality.']) : null;
  }, [line, inputs, outcome]);

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Scenario">
          <Select value={at} onChange={(e) => setSelected(Number(e.target.value))}>
            {scenarios.map((s, i) => (
              <option key={i} value={i}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        <Button
          variant="secondary"
          disabled={scenarios.length >= 6}
          onClick={() => {
            onChange([...scenarios, { name: `Scenario ${scenarios.length + 1}`, values: current.values }]);
            setSelected(scenarios.length);
          }}
        >
          Copy to a new scenario
        </Button>
        {scenarios.length > 1 && (
          <Button variant="secondary" onClick={() => onChange(scenarios.filter((_, i) => i !== at))}>
            Remove this one
          </Button>
        )}
      </div>
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        {inputs.map((input, i) => (
          <InputField key={`${at}:${input.name}`} input={input} value={current.values[i] ?? null} onChange={(v) => set(i, v)} />
        ))}
      </div>
      {result.error && <ErrorNotice error={result.error} onRetry={result.retry} />}
      {!predictions && !result.error && <ProgressNotice progress={result.progress ?? { label: 'Predicting', fraction: null }} />}
      {predictions && prediction && (
        <div aria-busy={result.stale} className={result.stale ? 'opacity-60' : ''}>
          <p>
            <span className="text-muted">{outcome}: </span>
            <strong role="status" className="text-xl font-semibold tabular-nums">
              {show(prediction.prediction)}
            </strong>
            <span className="text-muted"> compared with {show(prediction.average)} on average</span>
          </p>
          <h4 className="mt-5 text-sm font-medium">What moves this prediction away from the average</h4>
          <Parts parts={prediction.parts} inputs={inputs} values={current.values} show={(v) => (label === undefined ? number(v) : `${(100 * v).toFixed(1)} points`)} />
          <p className="mt-2 max-w-3xl text-xs leading-relaxed text-muted">
            Shapley values from 60 random orderings of the columns, starting from random training rows. They add up to the difference. They describe the model, not causes in the real world.
          </p>
        </div>
      )}
      {chart && (
        <div>
          <ChartView chart={chart} height={300} />
          <div className="mt-3 flex">
            <Field label="Vary">
              <Select value={line?.feature} onChange={(e) => setColumn(e.target.value)}>
                {lines.map((l) => (
                  <option key={l.feature}>{l.feature}</option>
                ))}
              </Select>
            </Field>
          </div>
        </div>
      )}
      {predictions && scenarios.length > 1 && (
        <div>
          <h4 className="mb-2 text-sm font-medium">Scenarios side by side</h4>
          <DataTable
            label="Scenario comparison"
            columns={['', ...scenarios.map((s) => s.name)]}
            rows={[[outcome, ...predictions.map((r) => show(r.prediction))], ...inputs.map((input, i) => [input.name, ...scenarios.map((s) => shown(input, s.values[i] ?? null))])]}
          />
        </div>
      )}
      {predictions && (
        <Button
          variant="secondary"
          className="justify-self-start"
          onClick={() => {
            const quote = (v: string) => `"${v.replaceAll('"', '""')}"`;
            const rows = [['scenario', ...inputs.map((i) => i.name), outcome], ...scenarios.map((s, k) => [s.name, ...inputs.map((input, i) => shown(input, s.values[i] ?? null)), String(predictions[k]!.prediction)])];
            download('scenarios.csv', rows.map((r) => r.map(quote).join(',')).join('\r\n'), 'text/csv');
          }}
        >
          Save scenarios as CSV
        </Button>
      )}
    </div>
  );
}

function InputField({ input, value, onChange }: { input: Input; value: Values[number]; onChange: (v: Values[number]) => void }) {
  const outside = typeof value === 'number' && input.kind !== 'category' && ((input.low !== null && value < input.low) || (input.high !== null && value > input.high));
  const limits = input.low === null || input.high === null || input.kind === 'category' ? '' : `${shown(input, input.low)} to ${shown(input, input.high)} in training`;
  const text = value === null ? '' : input.kind === 'date' ? date((value as number) * dayMs) : String(value);
  return (
    <Field label={input.name} hint={outside ? `Outside the training range (${limits}). The prediction is a guess.` : limits}>
      {input.kind === 'category' ? (
        <Select value={value === null ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}>
          <option value="">Missing</option>
          {input.labels.map((l, i) => (
            <option key={l} value={i}>
              {l}
            </option>
          ))}
        </Select>
      ) : (
        <TextInput
          key={text}
          type={input.kind === 'text' ? 'text' : input.kind === 'date' ? 'date' : 'number'}
          step="any"
          defaultValue={text}
          aria-invalid={outside}
          onBlur={(e) => {
            const v = e.target.value;
            const next = input.kind === 'text' ? v : v === '' ? null : input.kind === 'date' ? Date.parse(v) / dayMs : Number(v);
            if (next !== value) onChange(next);
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        />
      )}
    </Field>
  );
}

function Parts({ parts, inputs, values, show }: { parts: Prediction['parts']; inputs: Input[]; values: Values; show: (v: number) => string }) {
  const sorted = [...parts].sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, 10);
  const most = Math.max(...sorted.map((p) => Math.abs(p.value)), 1e-12);
  return (
    <ul className="mt-2 grid gap-1.5 text-sm">
      {sorted.map((part) => {
        const i = inputs.findIndex((input) => input.name === part.feature);
        const width = `${(50 * Math.abs(part.value)) / most}%`;
        return (
          <li key={part.feature} className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-x-4 sm:grid-cols-[14rem_minmax(0,1fr)_7rem]">
            <span className="truncate">
              {part.feature} <span className="text-muted">= {shown(inputs[i]!, values[i] ?? null)}</span>
            </span>
            <span aria-hidden className="relative h-4 max-sm:order-3 max-sm:col-span-2">
              <span className="absolute inset-y-0 left-1/2 border-l border-line" />
              <span className={`absolute inset-y-0.5 rounded-sm ${part.value >= 0 ? 'left-1/2 bg-data' : 'right-1/2 bg-warn'}`} style={{ width }} />
            </span>
            <span className="text-right font-mono tabular-nums">
              {part.value > 0 ? '+' : ''}
              {show(part.value)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
