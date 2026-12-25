import { useNavigate } from '@tanstack/react-router';
import { Plus, X } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { toAppError, type AppError } from '@/core/errors';
import type { Combination, Combined } from '@/data/combine';
import { useSession } from '@/session/session';
import { listProjects, loadProject, type Project } from '@/storage/projects';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select } from '@/ui/form';
import { count, plural } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';
import type { DataContract } from '@/workers/contracts';

type Second = DataContract['second']['output'] & { name: string };

/** Joins or appends a second table. The result is a new project, so both originals stay as they are. */
export function CombinePanel() {
  const { project } = useSession((s) => s.open!);
  const input = useRef<HTMLInputElement>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [second, setSecond] = useState<Second | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<AppError | null>(null);
  if (project.media) return null;

  const read = async (name: string, load: () => Promise<Omit<DataContract['second']['input'], never>>) => {
    setReading(true);
    setError(null);
    try {
      setSecond({ ...(await dataWorker.call('second', await load())), name });
    } catch (problem) {
      setError(toAppError(problem));
    } finally {
      setReading(false);
    }
  };
  const others = projects.filter((p) => p.id !== project.id && !p.media);
  return (
    <details className="rounded-lg border border-line bg-surface px-5 py-3 text-sm" onToggle={(e) => e.currentTarget.open && void listProjects().then(setProjects, () => undefined)}>
      <summary className="cursor-pointer font-medium">Add another table</summary>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 pt-4 pb-2">
        <p className="max-w-2xl leading-relaxed text-muted">Look up columns in a second table, or put its rows below these. You see what happens before a new project is made. This one stays as it is.</p>
        <div className="flex flex-wrap items-end gap-3">
          <Button variant="secondary" disabled={reading} onClick={() => input.current?.click()}>
            {second ? 'Choose another file' : 'Choose a file'}
          </Button>
          <input
            ref={input}
            type="file"
            aria-label="Second table"
            tabIndex={-1}
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void read(file.name.replace(/\.[^.]+$/, ''), async () => ({ fileName: file.name, buffer: await file.arrayBuffer(), settings: {}, operations: [] }));
            }}
          />
          {others.length > 0 && (
            <Field label="Or a project in this browser">
              <Select
                value=""
                disabled={reading}
                onChange={(e) => {
                  const chosen = others.find((p) => p.id === e.target.value);
                  if (chosen) void read(chosen.name, async () => ({ fileName: chosen.source.fileName, buffer: (await loadProject(chosen.id)).file, settings: chosen.settings, operations: chosen.history.slice(0, chosen.applied) }));
                }}
              >
                <option value="">Choose a project</option>
                {others.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        {reading && <ProgressNotice progress={{ label: 'Reading the second table', fraction: null }} />}
        {error && <ErrorNotice error={error} />}
        {second && !reading && <Settings key={`${second.name} ${second.rows}`} second={second} />}
      </div>
    </details>
  );
}

const keeps = { left: 'All rows of this table', both: 'Only rows found in both', all: 'All rows of both tables' };

function Settings({ second }: { second: Second }) {
  const { project, overview } = useSession((s) => s.open!);
  const { createFromFile, progress } = useSession();
  const navigate = useNavigate();
  const names: [string, string] = [project.name, second.name];
  // Tables with mostly the same columns belong below each other. Others are more likely to describe the same things.
  const shared = second.columns.filter((c) => overview.columns.some((o) => o.name === c.name)).length;
  const [type, setType] = useState<Combination['type']>(shared >= Math.max(2, 0.8 * Math.min(second.columns.length, overview.columns.length)) ? 'append' : 'join');
  const [keys, setKeys] = useState(second.keys.length ? second.keys : [{ left: overview.columns[0]!.name, right: second.columns[0]!.name }]);
  const [keep, setKeep] = useState<keyof typeof keeps>('left');
  const [loose, setLoose] = useState(false);
  const how: Combination = type === 'join' ? { type, keys, keep, loose } : { type, mark: true };
  const preview = useQuery(JSON.stringify([overview.version, second.name, second.rows, how]), (options) => dataWorker.call('previewCombination', { how, names }, options));
  const [error, setError] = useState<AppError | null>(null);
  const setKey = (i: number, next: Partial<(typeof keys)[number]>) => setKeys(keys.map((k, j) => (j === i ? { ...k, ...next } : k)));

  const create = useCallback(async () => {
    setError(null);
    try {
      const { csv, settings } = await dataWorker.call('combine', { how, names });
      const name = `${names[0]} + ${names[1]}`.slice(0, 190);
      const text = type === 'join' ? `joined by ${keys.map((k) => (k.left === k.right ? k.left : `${k.left} = ${k.right}`)).join(', ')}` : 'placed below each other';
      const id = await createFromFile(new File([csv], `${name.replace(/[\\/:*?"<>|]/g, ' ')}.csv`), { name, settings, origin: `Made from "${names[0]}" and "${names[1]}", ${text}.${project.origin ? ` ${project.origin}` : ''}`.slice(0, 1000) });
      if (id) await navigate({ to: '/project/$id/overview', params: { id } });
    } catch (problem) {
      setError(toAppError(problem));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the choices are read when the button is pressed
  }, [how, createFromFile, navigate]);

  return (
    <div className="arrive grid grid-cols-[minmax(0,1fr)] gap-5 border-t border-line pt-4">
      <p>
        <span className="font-medium">{second.name}</span>{' '}
        <span className="text-muted">
          has {plural(second.rows, 'row')} and {plural(second.columns.length, 'column')}.
        </span>
      </p>
      <fieldset>
        <legend className="text-muted">What to do with it</legend>
        <div className="mt-2 grid gap-2">
          <label className="flex items-center gap-2">
            <input type="radio" name="combine" checked={type === 'join'} onChange={() => setType('join')} /> Look up its columns for matching rows
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="combine" checked={type === 'append'} onChange={() => setType('append')} /> Put its rows below these
          </label>
        </div>
      </fieldset>
      {type === 'join' && (
        <div className="grid justify-items-start gap-3">
          {keys.map((key, i) => (
            <div key={i} className="flex flex-wrap items-end gap-3">
              <Field label={i ? 'And' : 'Match this column'}>
                <Select value={key.left} onChange={(e) => setKey(i, { left: e.target.value })}>
                  {overview.columns.map((c) => (
                    <option key={c.name}>{c.name}</option>
                  ))}
                </Select>
              </Field>
              <Field label={`With, in ${second.name}`}>
                <Select value={key.right} onChange={(e) => setKey(i, { right: e.target.value })}>
                  {second.columns.map((c) => (
                    <option key={c.name}>{c.name}</option>
                  ))}
                </Select>
              </Field>
              {keys.length > 1 && (
                <button type="button" aria-label={`Remove pair ${i + 1}`} className="mb-1 rounded p-1.5 text-muted hover:bg-raised hover:text-ink" onClick={() => setKeys(keys.filter((_, j) => j !== i))}>
                  <X size={16} aria-hidden />
                </button>
              )}
            </div>
          ))}
          <button type="button" className="inline-flex items-center gap-1.5 text-muted hover:text-ink" onClick={() => setKeys([...keys, { left: overview.columns[0]!.name, right: second.columns[0]!.name }])}>
            <Plus size={16} aria-hidden /> Match by another pair as well
          </button>
          <Field label="Keep">
            <Select value={keep} onChange={(e) => setKeep(e.target.value as keyof typeof keeps)}>
              {Object.entries(keeps).map(([value, name]) => (
                <option key={value} value={value}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={loose} onChange={(e) => setLoose(e.target.checked)} /> Ignore capitals and extra spaces when matching
          </label>
        </div>
      )}
      {preview.error && <ErrorNotice error={preview.error} />}
      {preview.data && !preview.error && <Outcome result={preview.data} type={type} total={{ first: overview.rows, second: second.rows }} stale={preview.stale} />}
      {!preview.data && !preview.error && <ProgressNotice progress={{ label: 'Matching the rows', fraction: null }} />}
      <Button className="justify-self-start" disabled={!!progress || !preview.data || preview.data.rows === 0 || preview.loading || !!preview.error} onClick={() => void create()}>
        Make the new project
      </Button>
      {error && <ErrorNotice error={error} />}
    </div>
  );
}

function Outcome({ result, type, total, stale }: { result: Combined; type: Combination['type']; total: { first: number; second: number }; stale: boolean }) {
  const matched = (part: number, all: number) => `${count(part)} of ${count(all)}`;
  return (
    <div className={`grid grid-cols-[minmax(0,1fr)] gap-4 ${stale ? 'opacity-60' : ''}`} aria-busy={stale}>
      <dl className="flex flex-wrap gap-x-10 gap-y-3">
        {[
          ['Result', `${plural(result.rows, 'row')} × ${plural(result.columns.length, 'column')}`],
          ...(type === 'join' ? [['Rows here with a partner', matched(result.matched.first, total.first)], ['Rows there with a partner', matched(result.matched.second, total.second)]] : []),
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted">{label}</dt>
            <dd className="mt-0.5 font-display text-xl font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {result.cautions.length > 0 && (
        <ul className="grid max-w-3xl gap-1.5 border-l-2 border-warn pl-4 leading-relaxed">
          {result.cautions.map((c) => (
            <li key={c}>{c}</li>
          ))}
        </ul>
      )}
      {type === 'join' && (result.unmatched.first.length > 0 || result.unmatched.second.length > 0) && (
        <p className="max-w-3xl leading-relaxed text-muted">
          {result.unmatched.first.length > 0 && <>Without a partner here: {result.unmatched.first.join(' · ')}. </>}
          {result.unmatched.second.length > 0 && <>Without a partner there: {result.unmatched.second.join(' · ')}.</>}
        </p>
      )}
      {result.sample.length > 0 && (
        <div role="region" aria-label="First rows of the result" tabIndex={0} className="overflow-auto rounded border border-line">
          <table className="min-w-full text-left">
            <thead className="bg-raised">
              <tr>
                {result.columns.map((c) => (
                  <th key={c.name} scope="col" className="px-3 py-1.5 font-medium whitespace-nowrap">
                    {c.name}
                    <span className="block text-xs font-normal text-muted">{{ both: 'both', first: 'this table', second: 'second table' }[c.from]}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.sample.map((row, i) => (
                <tr key={i} className="border-t border-line">
                  {row.map((cell, j) => (
                    <td key={j} className="max-w-60 truncate px-3 py-1.5">
                      {cell ?? <span className="text-muted">empty</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
