import { useState } from 'react';
import { metrics, modelConfigSchema, models, treatments, type Metric, type ModelConfig, type ModelId, type Task } from '@/core/modelling';
import type { Exploration } from '@/engine/explore';
import { useSettings } from '@/session/settings';
import { detectTask, doubtfulFeatures } from '@/engine/modelReading';
import type { ColumnProfile } from '@/engine/profile';
import { Button } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select, TextInput } from '@/ui/form';
import { percent } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useTask } from '@/ui/useTask';
import type { Ask } from './useRun';

export function initialConfig(target: string, task: Task, profiles: ColumnProfile[], exploration: Exploration | null): ModelConfig {
  const doubtful = doubtfulFeatures(target, profiles, exploration);
  const usable = profiles.filter((p) => p.name !== target);
  const good = usable.filter((p) => !doubtful.has(p.name));
  const quick: ModelId[] = task === 'classification' ? ['baseline', 'logistic', 'tree', 'forest', 'boosting'] : ['baseline', 'ridge', 'tree', 'forest', 'boosting'];
  return modelConfigSchema.parse({
    task,
    target,
    features: (good.length ? good : usable).map((p) => ({ name: p.name })),
    metric: task === 'classification' ? 'rocAuc' : 'rmse',
    models: quick.map((id) => ({ id, parameters: defaults(id) })),
  });
}
const defaults = (id: ModelId) => Object.fromEntries(models[id].parameters.map((p) => [p.name, p.value]));

export function possibleTargets(profiles: ColumnProfile[]): ColumnProfile[] {
  return profiles.filter((p) => p.distinct > 1 && (p.kind === 'number' || p.kind === 'boolean' || (p.kind === 'category' && p.distinct <= 20)) && !p.roles.some((r) => r.role === 'identifier'));
}

const treatmentLabels: Record<(typeof treatments)[number], string> = { auto: 'Standard', power: 'Even out the shape', bins: 'Five ranges', ordered: 'Ordered labels' };
const box = 'mt-3 flex flex-wrap items-start gap-4';

export function Setup({ config, onChange, profiles, exploration, ask }: { config: ModelConfig; onChange: (next: ModelConfig) => void; profiles: ColumnProfile[]; exploration: Exploration | null; ask: Ask }) {
  const advanced = useSettings((s) => s.mode === 'advanced');
  const change = (next: Partial<ModelConfig>) => onChange({ ...config, ...next });
  const targets = possibleTargets(profiles);
  const target = profiles.find((p) => p.name === config.target)!;
  const doubtful = doubtfulFeatures(config.target, profiles, exploration);
  const chosen = new Map(config.features.map((f) => [f.name, f.treatment]));
  const labels = target.kind === 'boolean' ? ['false', 'true'] : (target.top ?? []).map((t) => t.value);
  const orders = profiles.filter((p) => p.name !== config.target && (config.split === 'time' ? p.kind === 'date' || p.kind === 'number' : p.kind !== 'text' && p.distinct > 2));
  const setModel = (id: ModelId, on: boolean) => change({ models: on ? [...config.models, { id, parameters: defaults(id) }] : config.models.filter((m) => m.id !== id) });
  const preview = useTask<{ names: string[]; removed: number; rows: number[][]; ids: number[] }>((options) => ask('features', [], 'Preparing the features', options));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="flex flex-wrap items-start gap-4">
        <Field label="Predict">
          <Select
            className="max-w-60"
            value={config.target}
            onChange={(e) => {
              const next = profiles.find((p) => p.name === e.target.value)!;
              onChange(initialConfig(next.name, detectTask(next), profiles, exploration));
            }}
          >
            {targets.map((p) => (
              <option key={p.name}>{p.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="As">
          <Select value={config.task} onChange={(e) => onChange(initialConfig(config.target, e.target.value as Task, profiles, exploration))}>
            {target.kind === 'number' && <option value="regression">A number</option>}
            {target.distinct <= 20 && <option value="classification">A label</option>}
          </Select>
        </Field>
        {config.task === 'classification' && target.distinct === 2 && (
          <Field label="Label of interest">
            <Select className="max-w-52" value={config.positive ?? labels.toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true })).at(-1) ?? ''} onChange={(e) => change({ positive: e.target.value })}>
              {labels.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Judge models by" hint={metrics[config.metric].help}>
          <Select className="justify-self-start" value={config.metric} onChange={(e) => change({ metric: e.target.value as Metric })}>
            {Object.entries(metrics)
              .filter(([, m]) => m.task === config.task)
              .map(([id, m]) => (
                <option key={id} value={id}>
                  {m.name}
                </option>
              ))}
          </Select>
        </Field>
      </div>

      <fieldset>
        <legend className="text-sm text-muted">Using these columns</legend>
        <ul className="mt-2 grid gap-x-8 gap-y-1.5 sm:grid-cols-2">
          {profiles
            .filter((p) => p.name !== config.target)
            .map((p) => (
              <li key={p.name} className="text-sm">
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={chosen.has(p.name)}
                    disabled={chosen.has(p.name) && chosen.size === 1}
                    onChange={(e) => change({ features: e.target.checked ? [...config.features, { name: p.name, treatment: 'auto' }] : config.features.filter((f) => f.name !== p.name) })}
                  />
                  <span className="min-w-0">
                    {p.name}
                    {doubtful.has(p.name) && <span className="block text-xs text-warn">{doubtful.get(p.name)}</span>}
                  </span>
                </label>
              </li>
            ))}
        </ul>
      </fieldset>

      <details open={advanced} className="rounded-md border border-line px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium">Models and their settings</summary>
        <ul className="mt-3 grid gap-4">
          {(Object.entries(models) as [ModelId, (typeof models)[ModelId]][])
            .filter(([, m]) => m.tasks.includes(config.task))
            .map(([id, m]) => {
              const used = config.models.find((c) => c.id === id);
              return (
                <li key={id} className="text-sm">
                  <label className="flex items-start gap-2">
                    <input type="checkbox" className="mt-1" checked={!!used} disabled={id === 'baseline'} onChange={(e) => setModel(id, e.target.checked)} />
                    <span>
                      <span className="font-medium">{m.name}</span>
                      <span className="block text-muted">{m.how}</span>
                    </span>
                  </label>
                  {used && m.parameters.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-4 pl-6">
                      {m.parameters.map((p) => (
                        <Field key={p.name} label={p.label} hint={p.help}>
                          <TextInput
                            type="number"
                            className="w-28"
                            min={p.min}
                            max={p.max}
                            step={p.step}
                            aria-label={`${m.name}: ${p.label}`}
                            defaultValue={used.parameters[p.name]}
                            onBlur={(e) => {
                              const value = e.target.value === '' ? p.value : Math.min(p.max, Math.max(p.min, Number(e.target.value)));
                              e.target.value = String(value);
                              change({ models: config.models.map((c) => (c.id === id ? { ...c, parameters: { ...c.parameters, [p.name]: value } } : c)) });
                            }}
                          />
                        </Field>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
        </ul>
        <label className="mt-4 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={config.tune} onChange={(e) => change({ tune: e.target.checked })} />
          <span>
            Choose the main setting of each model automatically
            <span className="block text-muted">Tried inside each training fold, so the scores stay fair. Takes about ten times as long.</span>
          </span>
        </label>
        {config.task === 'classification' && (
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={config.balance} onChange={(e) => change({ balance: e.target.checked })} />
            <span>
              Give rare labels more weight
              <span className="block text-muted">Finds more of the rare label at the price of more false alarms. Not used by nearest neighbours and naive Bayes.</span>
            </span>
          </label>
        )}
      </details>

      <details open={advanced} className="rounded-md border border-line px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium">Feature preparation</summary>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
          Gaps are filled and marked, labels become yes/no columns, dates become month, weekday and season, and everything is rescaled. All of it is learned from training rows only.
        </p>
        <ul className={box}>
          {config.features.map((f) => {
            const p = profiles.find((c) => c.name === f.name)!;
            const options = p.kind === 'number' ? (['auto', 'power', 'bins'] as const) : p.kind === 'category' ? (['auto', 'ordered'] as const) : null;
            return options ? (
              <li key={f.name}>
                <Field label={f.name}>
                  <Select value={f.treatment} onChange={(e) => change({ features: config.features.map((o) => (o.name === f.name ? { ...o, treatment: e.target.value as typeof f.treatment } : o)) })}>
                    {options.map((t) => (
                      <option key={t} value={t}>
                        {treatmentLabels[t]}
                      </option>
                    ))}
                  </Select>
                </Field>
              </li>
            ) : null;
          })}
        </ul>
        <div className={box}>
          <Field label="Combine number columns">
            <Select value={config.combine} onChange={(e) => change({ combine: e.target.value as ModelConfig['combine'] })}>
              <option value="none">No</option>
              <option value="products">Multiply pairs</option>
              <option value="squares">Multiply pairs and square each</option>
            </Select>
          </Field>
          <Field label="Select features">
            <Select value={config.selection.method} onChange={(e) => change({ selection: { ...config.selection, method: e.target.value as ModelConfig['selection']['method'] } })}>
              <option value="none">Keep all</option>
              <option value="variance">Drop those that are nearly constant</option>
              <option value="correlation">Drop those that repeat another</option>
              <option value="information">Keep the most informative</option>
              <option value="elimination">Remove the weakest step by step</option>
            </Select>
          </Field>
          {(config.selection.method === 'information' || config.selection.method === 'elimination') && (
            <Field label="Features to keep">
              <TextInput type="number" min={1} max={500} className="w-24" value={config.selection.keep} onChange={(e) => change({ selection: { ...config.selection, keep: Math.min(500, Math.max(1, Math.round(Number(e.target.value)) || 1)) } })} />
            </Field>
          )}
        </div>
        <Button variant="secondary" className="mt-4" onClick={() => void preview.run()}>
          Preview the features
        </Button>
        <div className="mt-3">
          {preview.state.status === 'running' && <ProgressNotice progress={preview.state.progress} />}
          {preview.state.status === 'error' && <ErrorNotice error={preview.state.error} onRetry={() => void preview.run()} />}
          {preview.state.status === 'success' && (
            <>
              <p className="mb-2 text-sm">
                {preview.state.value.names.length} features{preview.state.value.removed > 0 && `, after removing ${preview.state.value.removed}`}. Rescaled so that 0 is the average of the training rows and 1 is one standard deviation.
              </p>
              <DataTable label="Prepared features" columns={['Row', ...preview.state.value.names]} rows={preview.state.value.rows.map((r, i) => [String((preview.state.status === 'success' ? preview.state.value.ids[i]! : 0) + 1), ...r])} />
            </>
          )}
        </div>
      </details>

      <details open={advanced} className="rounded-md border border-line px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium">How rows are split</summary>
        <div className={box}>
          <Field
            label="Split"
            hint={config.split === 'time' ? 'Learns from the past and is judged on what came after.' : config.split === 'group' ? 'Rows of one person or place never end up on both sides.' : 'Fits rows that are independent of each other.'}
          >
            <Select className="justify-self-start" value={config.split} onChange={(e) => change({ split: e.target.value as ModelConfig['split'], splitBy: null })}>
              <option value="random">At random</option>
              <option value="time">By time</option>
              <option value="group">By group</option>
            </Select>
          </Field>
          {config.split !== 'random' && (
            <Field label={config.split === 'time' ? 'Time column' : 'Group column'}>
              <Select className="max-w-52" value={config.splitBy ?? ''} onChange={(e) => change({ splitBy: e.target.value || null })}>
                <option value="">Choose a column</option>
                {orders.map((p) => (
                  <option key={p.name}>{p.name}</option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Kept for the final test">
            <Select value={config.testShare} onChange={(e) => change({ testShare: Number(e.target.value) })}>
              {[0.1, 0.2, 0.3, 0.4].map((v) => (
                <option key={v} value={v}>
                  {percent(v)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Folds">
            <Select value={config.folds} onChange={(e) => change({ folds: Number(e.target.value) })}>
              {[2, 3, 5, 10].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </Select>
          </Field>
          <SeedField value={config.seed} onChange={(seed) => change({ seed })} />
        </div>
      </details>
    </div>
  );
}

function SeedField({ value, onChange }: { value: number; onChange: (seed: number) => void }) {
  const [text, setText] = useState(String(value));
  return (
    <Field label="Seed" hint="The same seed repeats the same split.">
      <TextInput
        inputMode="numeric"
        className="w-28"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const seed = Math.min(4_294_967_295, Math.max(0, Math.round(Number(text)) || 0));
          setText(String(seed));
          onChange(seed);
        }}
      />
    </Field>
  );
}
