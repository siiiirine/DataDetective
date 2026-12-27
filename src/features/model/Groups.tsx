import { useMemo, useState } from 'react';
import { AppError } from '@/core/errors';
import type { ChartData } from '@/engine/chart';
import type { ColumnProfile } from '@/engine/profile';
import { usePart, useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { ChartView } from '@/ui/chart/ChartView';
import { DataTable } from '@/ui/DataTable';
import { download } from '@/ui/download';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select, TextInput } from '@/ui/form';
import { count, number, percent, plural, short } from '@/ui/format';
import { Panel } from '@/ui/Panel';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useTask } from '@/ui/useTask';
import { dataWorker } from '@/workers/clients';
import { callPython, packed } from '@/workers/python';

const methods = {
  kmeans: { group: 'Find groups', name: 'K-means', how: 'Finds round groups of similar size. Every row belongs to one.' },
  hierarchical: { group: 'Find groups', name: 'Hierarchical', how: 'Joins the most similar rows step by step. For up to 5,000 rows; larger data is sampled.' },
  dbscan: { group: 'Find groups', name: 'DBSCAN', how: 'Finds dense regions of any shape and leaves scattered rows out.' },
  forest: { group: 'Find odd rows', name: 'Isolation forest', how: 'Rows that are easy to separate from the rest score high.' },
  neighbours: { group: 'Find odd rows', name: 'Local outlier factor', how: 'Rows in a much emptier region than their neighbours score high.' },
  pca: { group: 'Draw a map', name: 'Principal components', how: 'The flat view that keeps the most variation. Distances can be read.' },
  tsne: { group: 'Draw a map', name: 't-SNE', how: 'Keeps neighbours together. Sizes of groups and distances between them mean nothing. Up to 3,000 rows; larger data is sampled.' },
} as const;
type Method = keyof typeof methods;
interface Outcome {
  rows: number[];
  features: string[];
  labels: number[] | null;
  points: [number, number, number, number][];
  explained: number[];
  loadings: [string, number][][];
  quality?: { silhouette: number | null; daviesBouldin: number | null };
  profile?: { group: number; rows: number; typical: [string, number, number][] }[];
  tried?: [number, number | null][];
  radius?: number;
  unusual?: { position: number; score: number; why: [string, number][] }[];
}

const letter = (g: number) => (g < 0 ? 'No group' : `Group ${g + 1}`);
/** Three colours stay distinguishable in a scatter chart; the rest are gathered. */
const drawnGroups = 3;

export function Groups({ profiles }: { profiles: ColumnProfile[] }) {
  const usable = profiles.filter((p) => p.kind !== 'text' && p.distinct > 1);
  const [features, setFeatures] = useState(() => usable.filter((p) => p.kind !== 'date' && !p.roles.some((r) => r.role === 'identifier')).map((p) => p.name));
  const [method, setMethod] = useState<Method>('kmeans');
  const [groupCount, setGroupCount] = useState(0);
  const [share, setShare] = useState(0.01);
  const [neighbours, setNeighbours] = useState(10);
  const [perplexity, setPerplexity] = useState(30);
  const [focus, setFocus] = useState(0);
  const { version } = useSession((s) => s.open!.overview);
  const part = usePart();
  const { state, run, cancel } = useTask(async (options) => {
    if (features.length === 0) throw new AppError('invalid-input', 'Choose at least one column.');
    const table = await dataWorker.call('modelTable', { request: { target: null, task: null, features: features.map((name) => ({ name, treatment: 'auto' })), split: 'random', splitBy: null, seed: 1 }, part }, options);
    const input = { method, count: groupCount, share, neighbours, radius: 0, perplexity, seed: 1 };
    const result = await callPython<Outcome>('model', 'groups', [packed(table), JSON.stringify(input)], 'Comparing rows', options);
    return { method, result, ids: table.rowIds, warnings: table.warnings, version };
  });
  const names = methods[method];

  return (
    <>
      <Panel title="Groups, odd rows and maps" description="Works without a target. Columns are filled, turned into numbers and rescaled first, so that each counts equally.">
        <div className="flex flex-wrap items-start gap-4">
          <Field label="Method">
            <Select value={method} onChange={(e) => setMethod(e.target.value as Method)}>
              {['Find groups', 'Find odd rows', 'Draw a map'].map((g) => (
                <optgroup key={g} label={g}>
                  {(Object.entries(methods) as [Method, (typeof methods)[Method]][])
                    .filter(([, m]) => m.group === g)
                    .map(([id, m]) => (
                      <option key={id} value={id}>
                        {m.name}
                      </option>
                    ))}
                </optgroup>
              ))}
            </Select>
          </Field>
          {(method === 'kmeans' || method === 'hierarchical') && (
            <Field label="Groups">
              <Select value={groupCount} onChange={(e) => setGroupCount(Number(e.target.value))}>
                <option value={0}>Try 2 to 8, keep the clearest</option>
                {[2, 3, 4, 5, 6, 7, 8, 10, 12].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </Select>
            </Field>
          )}
          {method === 'dbscan' && (
            <Field label="Neighbours that make a region dense">
              <TextInput type="number" min={2} max={200} className="w-24" value={neighbours} onChange={(e) => setNeighbours(Math.min(200, Math.max(2, Math.round(Number(e.target.value)) || 2)))} />
            </Field>
          )}
          {names.group === 'Find odd rows' && (
            <Field label="Rows to list">
              <Select value={share} onChange={(e) => setShare(Number(e.target.value))}>
                {[0.005, 0.01, 0.02, 0.05].map((s) => (
                  <option key={s} value={s}>
                    Oddest {percent(s)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {method === 'tsne' && (
            <Field label="Neighbours to keep together">
              <Select value={perplexity} onChange={(e) => setPerplexity(Number(e.target.value))}>
                {[5, 15, 30, 50].map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        <p className="mt-3 text-sm text-muted">{names.how}</p>
        <fieldset className="mt-4 text-sm">
          <legend className="text-muted">Columns</legend>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
            {usable.map((p) => (
              <label key={p.name} className="flex items-center gap-2">
                <input type="checkbox" checked={features.includes(p.name)} onChange={(e) => setFeatures(e.target.checked ? [...features, p.name] : features.filter((f) => f !== p.name))} />
                {p.name}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="mt-5">
          {state.status === 'running' ? (
            <Button variant="secondary" onClick={cancel}>
              Cancel
            </Button>
          ) : (
            <Button onClick={() => (setFocus(0), void run())}>{names.group}</Button>
          )}
        </div>
        {state.status === 'running' && (
          <div className="mt-4 max-w-md">
            <ProgressNotice progress={state.progress} />
          </div>
        )}
        {state.status === 'error' && (
          <div className="mt-4">
            <ErrorNotice error={state.error} onRetry={() => void run()} />
          </div>
        )}
      </Panel>
      {state.status === 'success' && state.value.version === version && <Result {...state.value} focus={focus} onFocus={setFocus} />}
    </>
  );
}

function Result({ method, result: r, ids, warnings, focus, onFocus }: { method: Method; result: Outcome; ids: Uint32Array; warnings: string[]; focus: number; onFocus: (g: number) => void }) {
  const info = methods[method];
  const odd = info.group === 'Find odd rows';
  const found = useMemo(() => r.profile?.filter((p) => p.group >= 0) ?? [], [r.profile]);
  const chart = useMemo((): ChartData => {
    const flat = method === 'tsne';
    const axis = (i: number) => (flat ? `Position ${i + 1}` : `Component ${i + 1} (${percent(r.explained[i] ?? 0)} of the variation)`);
    // With more than three groups, the one chosen is set against the rest.
    const name = (g: number) => (odd ? (g === 1 ? 'Odd' : 'Ordinary') : found.length <= drawnGroups ? letter(g) : g === focus ? letter(g) : 'All others');
    const series = new Map<string, [number, number][]>();
    if (r.labels) for (const n of odd ? ['Ordinary', 'Odd'] : found.length <= drawnGroups ? found.map((f) => letter(f.group)) : [letter(focus), 'All others']) series.set(n, []);
    for (const [x, y, g] of r.points) {
      const n = r.labels ? name(g) : 'Row';
      series.set(n, [...(series.get(n) ?? [])]);
      series.get(n)!.push([x, y]);
    }
    return {
      title: r.labels ? `${info.name} on a flat map` : info.name, xLabel: axis(0), yLabel: axis(1),
      shape: { kind: 'points', time: false, line: null, series: [...series].filter(([, p]) => p.length).map(([n, points]) => ({ name: n, points })) },
      notes: [flat ? 'Distances between groups on this map mean nothing.' : 'Groups that overlap here may still be apart in other directions.', ...(r.points.length < r.rows.length ? [`${count(r.points.length)} points are drawn.`] : [])],
      rowsUsed: r.rows.length, rowsTotal: ids.length,
      table: { columns: ['Row', axis(0), axis(1), ...(r.labels ? ['Group'] : [])], rows: r.points.slice(0, 200).map(([x, y, g, at]) => [String(ids[at]! + 1), x, y, ...(r.labels ? [odd ? (g === 1 ? 'Odd' : 'Ordinary') : letter(g)] : [])]) },
    };
  }, [r, method, info, odd, found, focus, ids]);

  return (
    <section aria-label="Result" className="grid grid-cols-[minmax(0,1fr)] gap-6 rounded-lg border border-line bg-surface p-5 text-sm">
      <div>
        <h2 className="text-lg font-semibold">{odd ? `The ${plural(r.unusual!.length, 'oddest row')}` : r.labels ? plural(found.length, 'group') : info.name}</h2>
        <p className="mt-1 max-w-3xl leading-relaxed text-muted">{odd ? 'These rows are listed because someone has to be last, not because they are wrong. Look at each before deciding.' : r.labels ? quality(r, method) : `The two axes hold ${percent((r.explained[0] ?? 0) + (r.explained[1] ?? 0))} of the variation in ${plural(r.features.length, 'feature')}.`}</p>
        {warnings.map((w) => (
          <p key={w} className="mt-2 border-l-2 border-warn pl-3">
            {w}
          </p>
        ))}
      </div>
      <ChartView chart={chart} height={420} />
      {found.length > drawnGroups && (
        <div className="flex">
          <Field label="Highlight">
            <Select value={focus} onChange={(e) => onFocus(Number(e.target.value))}>
              {found.map((f) => (
                <option key={f.group} value={f.group}>
                  {letter(f.group)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      )}
      {r.profile && (
        <DataTable
          label="What sets each group apart"
          columns={['Group', 'Rows', 'Furthest from the average of all rows']}
          rows={r.profile.map((g) => [letter(g.group), count(g.rows), g.typical.slice(0, 4).map(([n, z, v]) => (n.includes(' = ') ? `${n} (${percent(Math.max(0, v))})` : `${n} ${z > 0 ? 'high' : 'low'} (${short(v)})`)).join(', ')])}
        />
      )}
      {r.tried && (
        <details>
          <summary className="cursor-pointer font-medium">Other numbers of groups that were tried</summary>
          <div className="mt-2">
            <DataTable label="Silhouette by number of groups" columns={['Groups', 'Silhouette']} rows={r.tried.map(([k, s]) => [String(k), s])} />
          </div>
        </details>
      )}
      {r.unusual && (
        <DataTable label="Odd rows" columns={['Row', 'Score', 'Furthest from typical']} rows={r.unusual.map((u) => [String(ids[u.position]! + 1), u.score, u.why.map(([n, z]) => `${n} ${z > 0 ? '+' : '−'}${number(Number(Math.abs(z).toFixed(1)))} sd`).join(', ')])} />
      )}
      {!r.labels && method === 'pca' && (
        <div className="grid gap-4 md:grid-cols-2">
          {r.loadings.map((l, i) => (
            <DataTable key={i} label={`Component ${i + 1}`} columns={[`Component ${i + 1}`, 'Weight']} rows={l} />
          ))}
        </div>
      )}
      {r.labels && (
        <Button
          variant="secondary"
          className="justify-self-start"
          onClick={() => download('groups.csv', ['row,group', ...r.labels!.map((g, i) => `${ids[r.rows[i]!]! + 1},${odd ? (g === 1 ? 'odd' : 'ordinary') : letter(g)}`)].join('\r\n'), 'text/csv')}
        >
          Save the {odd ? 'rows' : 'groups'} as CSV
        </Button>
      )}
    </section>
  );
}

function quality(r: Outcome, method: Method): string {
  const s = r.quality?.silhouette;
  const loose = r.profile?.find((p) => p.group < 0)?.rows ?? 0;
  const rest = `${loose ? ` ${plural(loose, 'row')} belong to no group.` : ''} Any method will find groups, even where there are none.`;
  if (s == null) return `The separation cannot be measured with fewer than two groups.${rest}`;
  const words = s > 0.5 ? 'clearly apart' : s > 0.25 ? 'partly apart' : 'hardly apart, so they may not be real';
  return `The groups are ${words}: silhouette ${short(s)} (from −1 to 1, higher is better), Davies-Bouldin ${short(r.quality!.daviesBouldin ?? 0)} (lower is better).${method === 'dbscan' ? ` Radius ${short(r.radius!)}, chosen from the distances between neighbours.` : ''}${rest}`;
}
