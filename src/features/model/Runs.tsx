import { useState } from 'react';
import { bestModel, metrics, models, type Experiment, type ModelConfig } from '@/core/modelling';
import { comparisonProblem } from '@/engine/modelReading';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { plural, short } from '@/ui/format';
import { Readings } from './Results';

const differences = (a: Experiment, b: Experiment): (string | null)[][] => {
  const rows: [string, (e: Experiment) => string][] = [
    ['Target', (e) => e.config.target],
    ['Columns used', (e) => e.config.features.map((f) => (f.treatment === 'auto' ? f.name : `${f.name} (${f.treatment})`)).join(', ')],
    ['Combined columns', (e) => e.config.combine],
    ['Feature selection', (e) => (e.config.selection.method === 'none' ? 'none' : `${e.config.selection.method}, keep ${e.config.selection.keep}`)],
    ['Split', (e) => `${e.config.split}${e.config.splitBy ? ` by ${e.config.splitBy}` : ''}, ${e.config.folds} folds, ${Math.round(100 * e.config.testShare)}% test, seed ${e.config.seed}`],
    ['Automatic settings', (e) => (e.config.tune ? 'yes' : 'no')],
    ['Rare labels weighted', (e) => (e.config.balance ? 'yes' : 'no')],
    ['Models', (e) => e.config.models.map((m) => `${models[m.id].name}${Object.keys(m.parameters).length ? ` (${Object.entries(m.parameters).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}`).join('; ')],
    ['Version of the data', (e) => e.datasetVersion.slice(0, 8)],
  ];
  return rows.map(([name, read]) => [name, read(a), read(b), read(a) === read(b) ? '' : 'Different']);
};

export function Runs({ onReuse }: { onReuse: (config: ModelConfig) => void }) {
  const { project, overview } = useSession((s) => s.open!);
  const update = useSession((s) => s.update);
  const [picked, setPicked] = useState<string[]>([]);
  const runs = project.experiments.toReversed();
  if (runs.length === 0) return <p className="rounded-lg border border-line bg-surface p-5 text-sm">No runs yet. Every training run is kept here with its settings, so that it can be repeated and compared.</p>;
  const pair = picked.map((id) => runs.find((r) => r.id === id)).filter((r) => r !== undefined);
  const names = new Set(overview.columns.map((c) => c.name));
  return (
    <>
      <p className="text-sm text-muted">Tick two runs to compare them.</p>
      <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
        {runs.map((r) => {
          const best = bestModel(r.results, r.config.metric);
          const gone = [r.config.target, ...r.config.features.map((f) => f.name)].find((n) => !names.has(n));
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4 text-sm">
              <input type="checkbox" aria-label={`Compare ${r.name}`} checked={picked.includes(r.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, r.id].slice(-2) : picked.filter((p) => p !== r.id))} />
              <div className="min-w-0 flex-1 basis-64">
                <p className="font-medium">{r.name}</p>
                <p className="text-muted">
                  {best ? `${models[best.model].name}: ${metrics[r.config.metric].name} ${short(best.validation[r.config.metric]!.mean!)}` : 'Not scored'} · {plural(r.results.length, 'model')}
                  {r.test && ' · tested'}
                  {r.datasetVersion !== overview.version && ' · earlier version of the data'}
                </p>
                {gone && <p className="text-warn">The column {gone} no longer exists.</p>}
              </div>
              <Button variant="secondary" disabled={!!gone} aria-label={`Use these settings: ${r.name}`} onClick={() => onReuse(r.config)}>
                Use these settings
              </Button>
              <button type="button" className="text-muted underline underline-offset-4 hover:text-bad" aria-label={`Delete ${r.name}`} onClick={() => void update((p) => ({ experiments: p.experiments.filter((e) => e.id !== r.id) }))}>
                Delete
              </button>
            </li>
          );
        })}
      </ul>
      {pair.length === 2 && <Pair a={pair[0]!} b={pair[1]!} />}
    </>
  );
}

function Pair({ a, b }: { a: Experiment; b: Experiment }) {
  const problem = comparisonProblem(a, b);
  const metric = a.config.metric;
  const ids = [...new Set([...a.results, ...b.results].map((r) => r.model))];
  const value = (e: Experiment, id: string) => e.results.find((r) => r.model === id)?.validation[metric]?.mean ?? null;
  return (
    <section aria-label="Comparison of two runs" className="grid grid-cols-[minmax(0,1fr)] gap-4 rounded-lg border border-line bg-surface p-5 text-sm">
      <h2 className="text-lg font-semibold">Two runs side by side</h2>
      {problem ? (
        <p className="border-l-2 border-warn pl-3">{problem} Their scores cannot be ranked against each other.</p>
      ) : (
        <DataTable label="Scores of both runs" columns={[metrics[metric].name, a.name, b.name]} rows={ids.map((id) => [models[id].name, value(a, id), value(b, id)])} empty="Not used" />
      )}
      <DataTable label="Settings of both runs" columns={['Setting', a.name, b.name, '']} rows={differences(a, b)} />
      <div className="grid gap-5 md:grid-cols-2">
        {[a, b].map((e) => (
          <div key={e.id}>
            <h3 className="mb-2 font-medium">{e.name}</h3>
            <Readings run={e} />
          </div>
        ))}
      </div>
    </section>
  );
}
