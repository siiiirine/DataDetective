import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react';
import { compareLimit, findings } from '@/media/judge';
import type { Pack } from '@/media/pack';
import type { Finding, Health } from '@/media/types';
import { Button } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { count, percent } from '@/ui/format';
import { Panel } from '@/ui/Panel';
import { Preview } from './Preview';

const looks: Record<Finding['level'], { Icon: typeof Info; name: string; colour: string }> = {
  high: { Icon: CircleAlert, name: 'Fix first', colour: 'text-bad' },
  medium: { Icon: TriangleAlert, name: 'Look at', colour: 'text-warn' },
  low: { Icon: Info, name: 'Know', colour: 'text-data' },
  good: { Icon: CircleCheck, name: 'Good', colour: 'text-good' },
};
const plural = { images: 'images', signals: 'signals', texts: 'texts' };

export function HealthView({ pack, onShow }: { pack: Pack; onShow: (items: number[], title: string) => void }) {
  const { header } = pack;
  const { health, items, kind } = header;
  const list = findings(header);
  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-5">
      <Panel title={`Checks of ${count(items.length)} ${plural[kind]}`} description={health.notices.join(' ')}>
        <ul className="divide-y divide-line">
          {list.map((f) => {
            const { Icon, name, colour } = looks[f.level];
            return (
              <li key={f.title} className="grid grid-cols-[minmax(0,1fr)] gap-x-6 gap-y-3 py-5 first:pt-1 last:pb-1 md:grid-cols-[minmax(0,1fr)_auto]">
                <div className="flex gap-3.5">
                  <Icon size={20} aria-hidden className={`mt-0.5 shrink-0 ${colour}`} />
                  <div className="min-w-0">
                    <h3 className="font-medium">
                      {f.title} <span className={`ml-1.5 text-xs font-normal ${colour}`}>{name}</span>
                    </h3>
                    <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{f.detail}</p>
                    {f.items.length > 0 && (
                      <Button variant="secondary" className="mt-3" onClick={() => onShow(f.items, f.title)}>
                        Show {f.items.length === 1 ? 'it' : `all ${count(f.items.length)}`}
                        <span className="sr-only">: {f.title}</span>
                      </Button>
                    )}
                  </div>
                </div>
                {f.items.length > 0 && kind !== 'texts' && (
                  <div aria-hidden className="flex flex-wrap gap-1.5 max-md:pl-9">
                    {f.items.slice(0, 4).map((i) => (
                      <div key={i} className={`overflow-hidden rounded-md border border-line ${kind === 'images' ? 'size-16' : 'h-16 w-24'}`}>
                        <Preview pack={pack} item={i} />
                      </div>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        {health.unreadable.length > 0 && (
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer">Files that could not be read</summary>
            <div className="mt-3">
              <DataTable label="Unreadable files" columns={['File', 'Reason']} rows={health.unreadable.slice(0, 200).map((u) => [u.name, u.reason])} />
            </div>
          </details>
        )}
      </Panel>
      {health.labels.length > 0 && <Labels pack={pack} />}
      {health.separation && <Separation separation={health.separation} />}
      <Panel title="How this was checked">
        <ul className="grid max-w-3xl list-disc gap-1.5 pl-4 text-sm leading-relaxed text-muted">
          <li>
            {kind === 'images'
              ? 'Copies: identical files, or images whose small grey versions differ by at most 3 of 256 levels on average. Cropped, mirrored or strongly recoloured copies are not found.'
              : kind === 'signals'
                ? 'Copies: signals with exactly the same numbers. Shifted or rescaled copies are not found.'
                : 'Copies: texts that are the same apart from capitals and spaces. Reworded texts are not found.'}
          </li>
          <li>
            Similarity: {kind === 'images' ? 'edge directions, light and dark areas, and colours in a coarse grid' : kind === 'signals' ? 'shape over time, strength of slow and fast changes, and level, for up to four channels' : 'the words each text contains'}. It is much simpler than what a trained network sees, so it misses subtle differences.
          </li>
          <li>Doubtful labels: at least 8 of the 10 most similar items share another label, and at most one shares its own.</li>
          {items.length > compareLimit && <li>Comparisons used a random sample of {count(compareLimit)} items. Copies were searched among all.</li>}
        </ul>
      </Panel>
    </div>
  );
}

function Labels({ pack }: { pack: Pack }) {
  const { health, items } = pack.header;
  const most = health.labels[0]!.count;
  const splits = health.splits.map((s) => s.split);
  const shades = ['bg-data', 'bg-data/60', 'bg-data/35'];
  const counts = new Map<string, number>();
  for (const m of items) counts.set(`${m.label}\n${m.split}`, (counts.get(`${m.label}\n${m.split}`) ?? 0) + 1);
  const shown = health.labels.slice(0, 40);
  return (
    <Panel title="Labels" description={health.labels.length > 40 ? `The 40 most common of ${count(health.labels.length)} labels.` : undefined}>
      {splits.length > 1 && (
        <ul className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {health.splits.map((s, i) => (
            <li key={s.split} className="flex items-center gap-2">
              <span aria-hidden className={`size-3 rounded-sm ${shades[i % 3]!}`} />
              {s.split} <span className="text-muted">{count(s.count)}</span>
            </li>
          ))}
        </ul>
      )}
      <table className="w-full text-sm">
        <thead className="sr-only">
          <tr>
            <th>Label</th>
            <th>Share of the most common label</th>
            <th>Items</th>
          </tr>
        </thead>
        <tbody>
          {shown.map(({ label, count: n }) => (
            <tr key={label}>
              <th scope="row" className="max-w-44 truncate py-1 pr-4 text-left font-normal">
                {label}
              </th>
              <td className="w-full py-1">
                <span className="grow flex h-4 gap-0.5" style={{ width: `${(100 * n) / most}%` }}>
                  {(splits.length > 1 ? splits : ['']).map((split, i) => {
                    const part = splits.length > 1 ? (counts.get(`${label}\n${split}`) ?? 0) : n;
                    return part > 0 && <span key={split} title={`${split || label}: ${count(part)}`} className={`h-full last:rounded-r ${shades[i % 3]!}`} style={{ flexGrow: part }} />;
                  })}
                </span>
              </td>
              <td className="py-1 pl-4 text-right font-mono whitespace-nowrap tabular-nums">
                {count(n)} <span className="text-muted">{percent(n, items.length)}</span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function Separation({ separation: s }: { separation: NonNullable<Health['separation']> }) {
  const totals = s.confusion.map((row) => row.reduce((a, b) => a + b, 0));
  return (
    <Panel
      title="How easily the labels are told apart"
      description={`${s.acrossSplits ? 'Each item outside training was given the label of its most similar training items.' : 'Each item was given the label of the items most similar to it, leaving itself out.'} That was right for ${percent(s.accuracy)} of ${count(s.rows)}. Always choosing the most common label would reach ${percent(s.baseline)}.`}
    >
      <p className="max-w-2xl text-sm leading-relaxed text-muted">
        Nothing was trained here. Use it as a first bar: a network that does not beat {percent(s.accuracy)} adds little for this data. A low value means that the simple comparison is not enough, not that the task is impossible.
      </p>
      {s.labels.length <= 20 && (
        <div role="region" aria-label="Which labels are mixed up" tabIndex={0} className="mt-5 overflow-x-auto">
          <table className="text-sm">
            <caption className="mb-2 text-left text-muted">Rows: the given label. Columns: the label of similar items.</caption>
            <thead>
              <tr>
                <td />
                {s.labels.map((l) => (
                  <th key={l} scope="col" className="max-w-24 truncate px-1.5 pb-1.5 font-normal text-muted">
                    {l}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {s.confusion.map((row, i) => (
                <tr key={s.labels[i]}>
                  <th scope="row" className="max-w-40 truncate pr-3 text-right font-normal text-muted">
                    {s.labels[i]}
                  </th>
                  {row.map((n, j) => {
                    const share = totals[i] ? n / totals[i] : 0;
                    return (
                      <td key={j} className="p-0.5">
                        <span className="grid h-9 min-w-12 place-items-center rounded-sm font-mono tabular-nums" style={{ background: `color-mix(in oklab, var(--data) ${Math.round(100 * share)}%, var(--raised))`, color: share > 0.55 ? 'var(--surface)' : 'var(--ink)' }}>
                          {n}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
