import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import type { TableUse } from '@/media/gather';
import { useMediaImport } from '@/session/media';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select, TextInput } from '@/ui/form';
import { ProgressNotice } from '@/ui/ProgressNotice';

const uses = {
  sequences: { name: 'Several rows make one signal', help: 'For example one row per moment, with a column that says which recording it belongs to.' },
  windows: { name: 'One long recording, cut into windows', help: 'Rows are taken in their order in the file. Rows that do not fill a window are left out.' },
  rows: { name: 'Each row is one signal', help: 'The chosen columns are its steps, from left to right.' },
  texts: { name: 'Each row holds a text', help: 'Empty cells are left out.' },
};

/** Opens rows of the original file as signals or texts, in a new project. */
export function FromTable() {
  const { project, overview } = useSession((s) => s.open!);
  const { progress, error, fromProject, cancel } = useMediaImport();
  const navigate = useNavigate();
  const names = overview.columns.map((c) => c.name);
  const numbers = overview.columns.filter((c) => c.kind === 'number').map((c) => c.name);
  const guess = (test: RegExp, from = names) => from.find((n) => test.test(n)) ?? '';
  const [type, setType] = useState<keyof typeof uses>('sequences');
  const [id, setId] = useState(() => guess(/(^|[^a-z])(id|sequence|series|session|subject|recording|trial)([^a-z]|$)/i) || names[0]!);
  const [order, setOrder] = useState(() => guess(/^(time|timestamp|step|t|index|date|frame)$/i));
  const [label, setLabel] = useState(() => guess(/label|class|target|activity/i));
  const [split, setSplit] = useState(() => guess(/^(split|set|subset|fold)$/i));
  const [text, setText] = useState(() => overview.columns.find((c) => c.kind === 'text')?.name ?? names[0]!);
  const [size, setSize] = useState('128');
  const [left, setLeft] = useState<string[]>([]);
  if (project.media) return null;
  const roles = type === 'texts' ? [] : [type === 'sequences' ? id : '', type === 'sequences' ? order : '', label, type === 'windows' ? '' : split];
  const values = numbers.filter((n) => !roles.includes(n));
  const chosen = values.filter((n) => !left.includes(n));
  const extra = { ...(label && { label }), ...(split && type !== 'windows' && { split }) };
  const use: TableUse = type === 'sequences' ? { type, id, values: chosen, ...(order && { order }), ...extra } : type === 'windows' ? { type, values: chosen, size: Number(size), ...(label && { label }) } : type === 'rows' ? { type, values: chosen, ...extra } : { type, text, ...extra };
  const ready = type === 'texts' || (chosen.length > 0 && (type !== 'windows' || (/^\d+$/.test(size) && Number(size) >= 4)));
  const pick = (name: string, value: string, change: (v: string) => void, none: string | null = 'None') => (
    <Field label={name}>
      <Select value={value} onChange={(e) => change(e.target.value)}>
        {none !== null && <option value="">{none}</option>}
        {names.map((n) => (
          <option key={n}>{n}</option>
        ))}
      </Select>
    </Field>
  );
  return (
    <details className="rounded-lg border border-line bg-surface px-5 py-3 text-sm">
      <summary className="cursor-pointer font-medium">Read the rows as signals or texts</summary>
      <div className="grid gap-4 pt-4 pb-2">
        <p className="max-w-2xl leading-relaxed text-muted">Opens a new project where each signal or text is one item, with checks for copies, labels and lengths. It uses the original file, without your cleaning steps.</p>
        <div className="flex flex-wrap items-start gap-3">
          <Field label="What the rows are" hint={uses[type].help}>
            <Select value={type} onChange={(e) => setType(e.target.value as keyof typeof uses)}>
              {Object.entries(uses).map(([key, { name }]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          {type === 'sequences' && pick('Which signal a row belongs to', id, setId, null)}
          {type === 'sequences' && pick('Order within a signal', order, setOrder, 'As in the file')}
          {type === 'texts' && pick('Text', text, setText, null)}
          {type === 'windows' && (
            <Field label="Rows in each window">
              <TextInput inputMode="numeric" className="w-28" value={size} onChange={(e) => setSize(e.target.value)} />
            </Field>
          )}
          {pick('Label', label, setLabel)}
          {type !== 'windows' && pick('Split', split, setSplit)}
        </div>
        {type !== 'texts' && (
          <fieldset>
            <legend className="text-muted">{type === 'rows' ? 'Steps' : 'Channels'}</legend>
            <div className="mt-1.5 flex max-h-40 flex-wrap gap-x-4 gap-y-1.5 overflow-auto">
              {values.map((n) => (
                <label key={n} className="flex items-center gap-2">
                  <input type="checkbox" checked={!left.includes(n)} onChange={() => setLeft(left.includes(n) ? left.filter((k) => k !== n) : [...left, n])} />
                  {n}
                </label>
              ))}
              {values.length === 0 && <p>There is no column with numbers left.</p>}
            </div>
          </fieldset>
        )}
        {progress ? (
          <div className="max-w-md">
            <ProgressNotice progress={progress} />
            <Button variant="secondary" className="mt-3" onClick={cancel}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button className="justify-self-start" disabled={!ready} onClick={() => void fromProject(project.id, use).then((next) => (next ? navigate({ to: '/project/$id/items', params: { id: next } }) : undefined))}>
            Measure and open
          </Button>
        )}
        {error && <ErrorNotice error={error} />}
      </div>
    </details>
  );
}
