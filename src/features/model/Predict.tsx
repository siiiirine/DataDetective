import { useMemo, useState } from 'react';
import { toAppError, type AppError } from '@/core/errors';
import { bestModel, metrics, models, type Experiment, type Metric, type ModelConfig, type ModelId, type ModelResult } from '@/core/modelling';
import type { Exploration } from '@/engine/explore';
import { detectTask } from '@/engine/modelReading';
import type { ColumnProfile } from '@/engine/profile';
import { usePart, useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select } from '@/ui/form';
import { count, plural, short } from '@/ui/format';
import { Panel } from '@/ui/Panel';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useTask } from '@/ui/useTask';
import { ViewSwitch } from '@/ui/ViewSwitch';
import { dataWorker } from '@/workers/clients';
import { Comparison, DetailCharts, Readings, type Detail } from './Results';
import { Explain } from './Explain';
import { initialConfig, possibleTargets, Setup } from './Setup';
import { askFor, runKey } from './useRun';
import { WhatIf, type Input, type Scenario, type Values } from './WhatIf';

/** A finished run with the parts that are not stored in the project. */
interface Live {
  key: string;
  experiment: Experiment;
  details: Partial<Record<ModelId, Detail>>;
  labels: string[];
  inputs: Input[];
}

export function Predict({ profiles, exploration, start, wanted }: { profiles: ColumnProfile[]; exploration: Exploration | null; start: ModelConfig | null; wanted: string | null }) {
  const { version } = useSession((s) => s.open!.overview);
  const part = usePart();
  const [config, setConfig] = useState<ModelConfig | null>(() => {
    if (start) return start;
    const targets = possibleTargets(profiles);
    const target = targets.find((p) => p.name === wanted) ?? targets.find((p) => p.roles.some((r) => r.role === 'target')) ?? targets[0];
    return target ? initialConfig(target.name, detectTask(target), profiles, exploration) : null;
  });
  if (!config) return <p className="rounded-lg border border-line bg-surface p-5 text-sm">No column can be predicted. A target needs to be a number, or have between 2 and 20 labels.</p>;
  if (profiles.length < 2) return <p className="rounded-lg border border-line bg-surface p-5 text-sm">Predicting needs at least two columns.</p>;
  return <Trainer key={version + JSON.stringify(part)} config={config} onChange={setConfig} profiles={profiles} exploration={exploration} />;
}

function Trainer({ config, onChange, profiles, exploration }: { config: ModelConfig; onChange: (c: ModelConfig) => void; profiles: ColumnProfile[]; exploration: Exploration | null }) {
  const { version } = useSession((s) => s.open!.overview);
  const update = useSession((s) => s.update);
  const part = usePart();
  const ask = useMemo(() => askFor(version, part, config), [version, part, config]);
  const [live, setLive] = useState<Live | null>(null);
  const [step, setStep] = useState<{ done: number; name: string } | null>(null);

  const { state, run, cancel } = useTask(async (options) => {
    const table = await dataWorker.call('modelTable', { request: config, part }, options);
    const results: ModelResult[] = [];
    const details: Live['details'] = {};
    const inputs = await ask<Input[]>('inputs', [], 'Preparing the data', options);
    const rows = await ask<{ train: number; test: number }>('sizes', [], 'Preparing the data', options);
    for (const [i, m] of config.models.entries()) {
      setStep({ done: i, name: models[m.id].name });
      const r = await ask<Omit<ModelResult, 'model'> & { detail?: Detail }>('evaluate', [m.id, JSON.stringify(m.parameters)], `Training ${models[m.id].name}`, options);
      const { detail, ...rest } = r;
      results.push(r.skipped ? { model: m.id, skipped: r.skipped, validation: {}, training: {}, fitMs: 0, features: 0, parameters: m.parameters } : { ...rest, model: m.id });
      if (detail) details[m.id] = detail;
    }
    const at = Date.now();
    const experiment: Experiment = {
      id: crypto.randomUUID(), at, name: `${config.target}, ${new Date(at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}`,
      datasetVersion: version, config, rows: { ...rows, excluded: table.excluded }, warnings: table.warnings, results, test: null,
    };
    await update((p) => ({ experiments: [...p.experiments, experiment].slice(-200) }));
    setLive({ key: runKey(version, part, config), experiment, details, labels: table.target?.labels ?? [], inputs });
  });
  const running = state.status === 'running';
  const changed = live !== null && live.key !== runKey(version, part, config);

  return (
    <>
      <Panel title="Set up a prediction" description="Compare models fairly, always against a baseline that ignores the columns. The rows for the final test are set aside first.">
        <fieldset disabled={running} className="contents">
          <Setup key={config.target} config={config} onChange={onChange} profiles={profiles} exploration={exploration} ask={ask} />
        </fieldset>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {running ? (
            <Button variant="secondary" onClick={cancel}>
              Cancel
            </Button>
          ) : (
            <Button disabled={config.split !== 'random' && !config.splitBy} onClick={() => void run()}>
              Train {plural(config.models.length, 'model')}
            </Button>
          )}
          {!running && <p className="text-sm text-muted">The first run downloads about 35 MB of Python tools and keeps them in this browser. Later visits start faster.</p>}
        </div>
        {running && (
          <div className="mt-4 max-w-md">
            <ProgressNotice progress={step && state.progress ? { label: state.progress.label, fraction: step.done / config.models.length } : state.progress} />
          </div>
        )}
        {state.status === 'error' && (
          <div className="mt-4">
            <ErrorNotice error={state.error} onRetry={() => void run()} />
          </div>
        )}
      </Panel>
      {live && !running && (
        <>
          {changed && <p className="rounded-md border-l-2 border-warn bg-raised px-4 py-3 text-sm">The settings changed after this result. Train again to update it.</p>}
          <Outcome key={live.experiment.id} live={live} />
        </>
      )}
    </>
  );
}

const views = { scores: 'Scores', explain: 'Explanation', whatif: 'What if' };

function Outcome({ live }: { live: Live }) {
  const { labels, inputs, details } = live;
  const update = useSession((s) => s.update);
  const run = useSession((s) => s.open!.project.experiments.find((e) => e.id === live.experiment.id)) ?? live.experiment;
  const { config, datasetVersion } = run;
  const part = usePart();
  const ask = useMemo(() => askFor(datasetVersion, part, config), [datasetVersion, part, config]);
  const [chosen, setChosen] = useState<ModelId>(() => bestModel(run.results, config.metric)?.model ?? 'baseline');
  const [view, setView] = useState<keyof typeof views>('scores');
  const [scenarios, setScenarios] = useState<Scenario[]>([{ name: 'Typical row', values: inputs.map((i) => i.typical) }]);
  const standard = config.positive !== null && labels.includes(config.positive) ? labels.indexOf(config.positive) : labels.length - 1;
  const [focus, setFocus] = useState(standard);
  const result = run.results.find((r) => r.model === chosen)!;
  const parameters = config.models.find((m) => m.id === chosen)!.parameters;
  const focusOrNull = labels.length ? focus : null;

  const [problem, setProblem] = useState<AppError | null>(null);

  const open = async (position: number) => {
    try {
      const values = await ask<Values>('row', [position], 'Reading the row', {});
      setScenarios([{ name: 'Chosen row', values }, { name: 'Typical row', values: inputs.map((i) => i.typical) }]);
      setView('whatif');
      setProblem(null);
    } catch (error) {
      setProblem(toAppError(error));
    }
  };

  return (
    <section aria-label="Results" className="rounded-lg border border-line bg-surface p-5">
      <h2 className="mb-3 text-lg font-semibold">How well {config.target} can be predicted</h2>
      <Readings run={run} />
      {run.rows.excluded > 0 && <p className="mt-3 text-sm text-muted">{plural(run.rows.excluded, 'row')} without a known answer were left out.</p>}
      {run.warnings.map((w) => (
        <p key={w} className="mt-3 max-w-3xl border-l-2 border-warn pl-3 text-sm leading-relaxed">
          {w}
        </p>
      ))}
      <div className="mt-5">
        <Comparison run={run} chosen={chosen} onChoose={setChosen} />
      </div>
      <div className="mt-6 flex flex-wrap items-end gap-4">
        <ViewSwitch views={views} view={view} onChange={setView} />
        {labels.length > 0 && view !== 'scores' && (
          <Field label="Label">
            <Select value={focus} onChange={(e) => setFocus(Number(e.target.value))}>
              {labels.map((l, i) => (
                <option key={l} value={i}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
        )}
      </div>
      <h3 className="mt-5 mb-4 font-semibold">{models[chosen].name}</h3>
      {problem && <ErrorNotice error={problem} />}
      {view === 'scores' && (
        <>
          {details[chosen] && <DetailCharts detail={details[chosen]} labels={labels} positive={labels[standard] ?? ''} target={config.target} where="in cross-validation" />}
          {config.tune && Object.keys(result.parameters).length > 0 && <p className="mt-3 text-sm text-muted">Settings chosen in the first fold: {Object.entries(result.parameters).map(([k, v]) => `${models[chosen].parameters.find((p) => p.name === k)?.label ?? k} ${v}`).join(', ')}.</p>}
          <FinalTest run={run} chosen={chosen} ask={(options) => ask<{ scores: NonNullable<Experiment['test']>['scores'] }>('test', [chosen, JSON.stringify(parameters)], 'Testing the model', options)} onDone={(scores) => void update((p) => ({ experiments: p.experiments.map((e) => (e.id === run.id ? { ...e, test: { model: chosen, at: Date.now(), scores } } : e)) }))} />
        </>
      )}
      {view === 'explain' && <Explain id={run.id} ask={ask} model={chosen} parameters={parameters} config={config} labels={labels} inputs={inputs} focus={focusOrNull} trainRows={run.rows.train} onInspect={(at) => void open(at)} />}
      {view === 'whatif' && <WhatIf id={run.id} ask={ask} model={chosen} parameters={parameters} config={config} labels={labels} inputs={inputs} focus={focusOrNull} scenarios={scenarios} onChange={setScenarios} />}
    </section>
  );
}

function FinalTest({ run, chosen, ask, onDone }: { run: Experiment; chosen: ModelId; ask: (options: Parameters<Parameters<typeof useTask>[0]>[0]) => Promise<{ scores: NonNullable<Experiment['test']>['scores'] }>; onDone: (scores: NonNullable<Experiment['test']>['scores']) => void }) {
  const { state, run: start } = useTask(async (options) => onDone((await ask(options)).scores));
  const { test } = run;
  return (
    <div className="mt-6 rounded-md border border-line p-4 text-sm">
      <h4 className="font-medium">Final test</h4>
      {test ? (
        <>
          <p className="mt-1 mb-3 max-w-3xl leading-relaxed text-muted">
            {models[test.model].name} on the {count(run.rows.test)} rows set aside at the start, with 95% bootstrap intervals. This is the honest estimate. Choosing another model after seeing it would make it too optimistic, so it is done once for each run.
          </p>
          <DataTable
            label="Final test scores"
            columns={['Measure', 'Score', '95% interval']}
            rows={(Object.entries(test.scores) as [Metric, { value: number | null; low: number | null; high: number | null }][]).map(([m, s]) => [metrics[m].name, s.value === null ? 'n/a' : short(s.value), s.low === null || s.high === null ? 'n/a' : `${short(s.low)} to ${short(s.high)}`])}
          />
        </>
      ) : (
        <>
          <p className="mt-1 max-w-3xl leading-relaxed text-muted">
            When you have settled on a model, judge it once on the {count(run.rows.test)} rows that were set aside. Doing this for several models and keeping the best would make the score too optimistic.
          </p>
          <Button variant="secondary" className="mt-3" disabled={state.status === 'running'} onClick={() => void start()}>
            Test {models[chosen].name}
          </Button>
          {state.status === 'running' && (
            <div className="mt-3">
              <ProgressNotice progress={state.progress} />
            </div>
          )}
          {state.status === 'error' && (
            <div className="mt-3">
              <ErrorNotice error={state.error} onRetry={() => void start()} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
