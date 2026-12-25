import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useId, useState } from 'react';
import type { Pack } from '@/media/pack';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { Dialog } from '@/ui/Dialog';
import { Field, TextInput } from '@/ui/form';
import { count, number } from '@/ui/format';
import { Preview } from './Preview';

/** One item with everything known about it, and the two decisions that can be made: leave it out, or correct its label. */
export function Detail({ pack, item: i, among, onMove, onClose }: { pack: Pack; item: number; among: number[]; onMove: (item: number) => void; onClose: () => void }) {
  const { items, measures, health, kind, channels } = pack.header;
  const { prepared } = useSession((s) => s.open!.project);
  const update = useSession((s) => s.update);
  const item = items[i]!;
  const at = among.indexOf(i);
  const label = prepared.labels[String(i)] ?? item.label;
  const left = prepared.out.includes(i);
  const doubt = health.doubts.find((d) => d.item === i);
  const unusual = health.unusual.find((u) => u.item === i);
  const copies = health.copies.find((c) => c.items.includes(i))?.items.filter((k) => k !== i) ?? [];
  const relabel = (text: string) =>
    void update((p) => {
      const labels = { ...p.prepared.labels };
      if (!text.trim() || text.trim() === item.label) delete labels[String(i)];
      else labels[String(i)] = text.trim().slice(0, 200);
      return { prepared: { ...p.prepared, labels } };
    });
  const leave = () => void update((p) => ({ prepared: { ...p.prepared, out: left ? p.prepared.out.filter((k) => k !== i) : [...p.prepared.out, i].sort((a, b) => a - b) } }));
  const shape = kind === 'images' ? `${item.shape[0]} × ${item.shape[1]} pixels` : kind === 'signals' ? `${count(item.shape[0])} steps, ${item.shape[1]} ${item.shape[1] === 1 ? 'channel' : 'channels'}` : `${count(item.shape[1])} words`;

  return (
    <Dialog title={item.name.split('/').at(-1)!} onClose={onClose} wide>
      <div
        className="grid gap-6 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]"
        onKeyDown={(event) => {
          if (event.target instanceof HTMLInputElement) return;
          if (event.key === 'ArrowRight' && at < among.length - 1) onMove(among[at + 1]!);
          if (event.key === 'ArrowLeft' && at > 0) onMove(among[at - 1]!);
        }}
      >
        <div className="min-w-0">
          <div key={i} className={`arrive grid place-items-center overflow-hidden rounded-md bg-canvas ${kind === 'images' ? 'min-h-72' : 'p-4'}`}>
            <Preview pack={pack} item={i} large alt={`${label || 'No label'}, ${shape}`} />
          </div>
          {kind === 'signals' && channels.length > 1 && <p className="mt-2 text-xs text-muted">Channels in colour order: {channels.slice(0, Math.min(8, item.shape[1])).join(', ')}.</p>}
          {among.length > 1 && (
            <div className="mt-4 flex items-center justify-between gap-3">
              <Button variant="secondary" disabled={at <= 0} onClick={() => onMove(among[at - 1]!)}>
                <ArrowLeft size={16} aria-hidden /> Previous
              </Button>
              <p className="text-sm text-muted">
                {count(at + 1)} of {count(among.length)}
              </p>
              <Button variant="secondary" disabled={at >= among.length - 1} onClick={() => onMove(among[at + 1]!)}>
                Next <ArrowRight size={16} aria-hidden />
              </Button>
            </div>
          )}
        </div>
        <div className="grid min-w-0 content-start gap-5 text-sm">
          {doubt && (
            <div className="rounded-md border-l-2 border-warn bg-raised px-3.5 py-2.5 leading-relaxed">
              <p>
                {doubt.agree} of the {doubt.of} most similar items are labelled “{doubt.suggested}”.
              </p>
              {label !== doubt.suggested && (
                <Button variant="secondary" className="mt-2" onClick={() => relabel(doubt.suggested)}>
                  Use “{doubt.suggested}”
                </Button>
              )}
            </div>
          )}
          {unusual && <p className="rounded-md border-l-2 border-warn bg-raised px-3.5 py-2.5">{unusual.reason}.</p>}
          <LabelForm key={`${i} ${label}`} label={label} names={health.labels.map((l) => l.label)} onSave={relabel} />
          {label !== item.label && (
            <p>
              Originally “{item.label || 'no label'}”.{' '}
              <button type="button" className="underline underline-offset-4" onClick={() => relabel('')}>
                Restore
              </button>
            </p>
          )}
          <Button variant="secondary" className="justify-self-start" aria-pressed={left} onClick={leave}>
            {left ? 'Use it again' : 'Leave out of training'}
          </Button>
          <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5">
            <dt className="text-muted">Path</dt>
            <dd className="break-all">{item.name}</dd>
            {item.split && (
              <>
                <dt className="text-muted">Split</dt>
                <dd>{item.split}</dd>
              </>
            )}
            <dt className="text-muted">Size</dt>
            <dd>{shape}</dd>
            {measures.map((name, m) => (
              <div key={name} className="contents">
                <dt className="text-muted">{name}</dt>
                <dd className="font-mono tabular-nums">{item.values[m] == null ? 'Not defined' : number(item.values[m])}</dd>
              </div>
            ))}
          </dl>
          {copies.length > 0 && (
            <div>
              <p className="font-medium">Copies</p>
              <ul className="mt-1 grid gap-1">
                {copies.slice(0, 8).map((k) => (
                  <li key={k}>
                    <button type="button" className="text-left break-all underline underline-offset-4" onClick={() => onMove(k)}>
                      {items[k]!.name}
                    </button>{' '}
                    <span className="text-muted">{items[k]!.split}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function LabelForm({ label, names, onSave }: { label: string; names: string[]; onSave: (label: string) => void }) {
  const [text, setText] = useState(label);
  const id = useId();
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(text);
      }}
    >
      <Field label="Label">
        <TextInput list={id} value={text} onChange={(e) => setText(e.target.value)} className="w-full" />
      </Field>
      <datalist id={id}>
        {names.map((n) => (
          <option key={n} value={n} />
        ))}
      </datalist>
      <Button type="submit" variant="secondary" disabled={text.trim() === label || !text.trim()}>
        Correct
      </Button>
    </form>
  );
}
