import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Pack } from '@/media/pack';
import { Button } from '@/ui/Button';
import { Field, Select } from '@/ui/form';
import { count, number } from '@/ui/format';
import { Preview } from './Preview';

export interface Selection {
  items: number[];
  title: string;
}
const page = 72;

export function Gallery({ pack, out, labels, selection, onClear, onOpen }: { pack: Pack; out: Set<number>; labels: Record<string, string>; selection: Selection | null; onClear: () => void; onOpen: (item: number, among: number[]) => void }) {
  const { items, measures, health, kind } = pack.header;
  const [label, setLabel] = useState('');
  const [split, setSplit] = useState('');
  const [sort, setSort] = useState('');
  const [size, setSize] = useState(kind === 'images' ? 140 : 220);
  const [shown, setShown] = useState(page);
  const end = useRef<HTMLDivElement>(null);
  const labelOf = (i: number) => labels[String(i)] ?? items[i]!.label;

  const names = [...new Set([...health.labels.map((l) => l.label), ...Object.values(labels)])].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  let list = (selection?.items ?? items.map((_, i) => i)).filter((i) => (!label || labelOf(i) === label) && (!split || items[i]!.split === split));
  const [direction, name] = [sort[0], sort.slice(1)];
  const measure = measures.indexOf(name);
  if (measure >= 0) {
    // Items without a value come last in either direction.
    const value = (i: number) => items[i]!.values[measure] ?? null;
    list = list.toSorted((a, b) => (value(a) === null ? 1 : value(b) === null ? -1 : (direction === '+' ? 1 : -1) * (value(a)! - value(b)!)));
  }
  const more = shown < list.length;
  useEffect(() => {
    const mark = end.current;
    if (!mark || !more) return;
    const watcher = new IntersectionObserver((seen) => seen[0]!.isIntersecting && setShown((n) => n + page), { rootMargin: '600px' });
    watcher.observe(mark);
    return () => watcher.disconnect();
  }, [more, shown]);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-3">
        {names.length > 1 && (
          <Field label="Label">
            <Select value={label} onChange={(e) => setLabel(e.target.value)}>
              <option value="">All labels</option>
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </Select>
          </Field>
        )}
        {health.splits.length > 1 && (
          <Field label="Split">
            <Select value={split} onChange={(e) => setSplit(e.target.value)}>
              <option value="">All splits</option>
              {health.splits.map((s) => (
                <option key={s.split}>{s.split}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Order">
          <Select value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="">As in the dataset</option>
            {measures.flatMap((m) => [
              <option key={`+${m}`} value={`+${m}`}>
                {m}, lowest first
              </option>,
              <option key={`-${m}`} value={`-${m}`}>
                {m}, highest first
              </option>,
            ])}
          </Select>
        </Field>
        <Field label="Size">
          <input type="range" min={kind === 'images' ? 80 : 160} max={kind === 'images' ? 280 : 420} value={size} onChange={(e) => setSize(Number(e.target.value))} className="h-9 w-32" />
        </Field>
        <p role="status" className="ml-auto self-center text-sm text-muted">
          {count(list.length)} shown
        </p>
      </div>
      {selection && (
        <p className="arrive flex items-center gap-3 justify-self-start rounded-md bg-raised py-1.5 pr-1.5 pl-3.5 text-sm">
          {selection.title}
          <Button variant="secondary" className="min-h-7 px-2" onClick={onClear}>
            <X size={14} aria-hidden /> Show all
          </Button>
        </p>
      )}
      {list.length === 0 && <p className="py-10 text-center text-muted">Nothing matches these choices.</p>}
      <ul className="grid gap-3" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${size}px), 1fr))` }}>
        {list.slice(0, shown).map((i) => {
          const item = items[i]!;
          const corrected = labels[String(i)] !== undefined;
          return (
            <li key={i}>
              <button type="button" onClick={() => onOpen(i, list)} className="group grid w-full gap-1.5 text-left">
                <span
                  className={`block overflow-hidden rounded-md border border-line bg-surface transition duration-200 group-hover:-translate-y-0.5 group-hover:border-muted group-hover:shadow-lift ${kind === 'images' ? 'aspect-square' : 'h-32'} ${out.has(i) ? 'opacity-30 grayscale' : ''}`}
                >
                  <Preview pack={pack} item={i} />
                </span>
                <span className="block min-w-0 px-0.5 text-xs">
                  <span className="block truncate font-medium">
                    {labelOf(i) || 'No label'}
                    {corrected && ' (corrected)'}
                  </span>
                  <span className="block truncate text-muted">{out.has(i) ? 'Left out' : measure >= 0 ? `${name} ${item.values[measure] == null ? 'not defined' : number(item.values[measure])}` : item.name.split('/').at(-1)}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div ref={end}>
        {more && (
          <Button variant="secondary" onClick={() => setShown(shown + page)}>
            Show more
          </Button>
        )}
      </div>
    </div>
  );
}
