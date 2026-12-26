import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { useDeferredValue, useEffect, useEffectEvent, useState } from 'react';
import { columnKinds, type TypeChoice } from '@/core/project';
import { describeOperation, splitAnswers } from '@/operations/apply';
import type { ReactNode } from 'react';
import type { Preview } from '@/operations/preview';
import { operationSchema, type NewColumn, type Operation } from '@/operations/schema';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { completeFilters, FilterEditor } from '@/ui/FilterEditor';
import { Field, Select, TextInput } from '@/ui/form';
import { count, number, percent, plural } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';
import { ProfileSide } from './ProfileSide';
import { joinsScore, scorable, scoreOf, sourceKinds, startOperation, startSource, suits, type ColumnInfo } from './choices';

/** Removes entries still being typed. Returns null while the operation is incomplete. */
function ready(op: Operation): Operation | null {
  let next = op;
  if (op.type === 'mark-missing') next = { ...op, values: op.values.map((v) => v.trim()).filter(Boolean) };
  if (op.type === 'drop-labelled-rows') next = { ...op, labels: op.labels.map((v) => v.trim()).filter(Boolean) };
  if (op.type === 'merge-labels') next = { ...op, mapping: op.mapping.filter((m) => m.from !== '' && m.to.trim() !== '' && m.from !== m.to) };
  if (op.type === 'filter-rows') next = { ...op, filters: completeFilters(op.filters) };
  if (op.type === 'fill-constant' && op.value.trim() === '') return null;
  if (op.type === 'rename-column' && op.to.trim() === op.column) return null;
  const parsed = operationSchema.safeParse(next);
  return parsed.success ? parsed.data : null;
}

export function OperationEditor({ initial, onClose }: { initial: Operation; onClose: () => void }) {
  const { version, columns } = useSession((s) => s.open!.overview);
  const { commit, progress } = useSession();
  const [draft, setDraft] = useState(initial);
  const operation = useDeferredValue(ready(draft));
  const preview = useQuery(JSON.stringify([version, operation]), (options) =>
    operation ? dataWorker.call('preview', { operation }, options) : Promise.resolve(null),
  );
  const nothing = preview.data && preview.data.columnsAffected.length === 0 && preview.data.rowsRemoved === 0;
  const blocked = !operation || preview.loading || preview.error !== null || !!nothing || progress !== null;

  return (
    <section aria-label="New change" className="rounded-lg border border-action/60 bg-surface p-5">
      <div className="flex items-start justify-between gap-4">
        <h2 className="font-semibold">{describeOperation(operation ?? draft)}</h2>
        <button type="button" aria-label="Close without applying" className="rounded p-1 text-muted hover:text-ink" onClick={onClose}>
          <X size={18} aria-hidden />
        </button>
      </div>
      <div className="mt-4 flex flex-wrap items-end gap-4">
        <Fields op={draft} columns={columns} onChange={setDraft} />
      </div>
      <div className="mt-5 border-t border-line pt-4" aria-live="polite">
        {!operation && <p className="text-sm text-muted">Complete the settings to see the effect.</p>}
        {preview.error && <ErrorNotice error={preview.error} />}
        {operation && preview.loading && !preview.data && <ProgressNotice progress={{ label: 'Calculating the effect', fraction: null }} />}
        {operation && !preview.error && preview.data && <PreviewView preview={preview.data} stale={preview.loading} />}
      </div>
      <div className="mt-5 flex gap-2">
        <Button
          disabled={blocked}
          onClick={() => {
            if (operation) void commit(operation).then((done) => done && onClose());
          }}
        >
          Apply
        </Button>
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </section>
  );
}

function Fields({ op, columns, onChange }: { op: Operation; columns: ColumnInfo[]; onChange: (op: Operation) => void }) {
  const usable = columns.filter((c) => suits(op.type, c.kind));
  if (usable.length === 0) return <p className="text-sm text-muted">No column has a type this applies to.</p>;
  const column = 'column' in op && (
    <Field label="Column">
      <Select
        className="max-w-60"
        value={op.column}
        onChange={(e) => {
          const chosen = columns.find((c) => c.name === e.target.value)!;
          if (chosen.name === op.column) return;
          const fresh = startOperation(op.type, [chosen]);
          // Settings that depend on the column start again; the others are kept.
          onChange(['fill-missing', 'merge-labels', 'rename-column', 'order-labels', 'split-choices'].includes(op.type) ? fresh : ({ ...op, column: chosen.name }));
        }}
      >
        {usable.map((c) => (
          <option key={c.name}>{c.name}</option>
        ))}
      </Select>
    </Field>
  );
  const kind = 'column' in op ? columns.find((c) => c.name === op.column)?.kind : undefined;

  switch (op.type) {
    case 'add-column':
      return <SourceFields op={op} columns={columns} onChange={onChange} />;
    case 'drop-duplicates':
      return <p className="text-sm text-muted">Rows count as repeated only if every column matches.</p>;
    case 'clear-unreadable':
      return column;
    case 'extract-number':
      return (
        <>
          {column}
          <Field label="Commas mark">
            <Select value={op.comma ?? 'thousands'} onChange={(e) => onChange({ ...op, comma: e.target.value as 'decimal' })}>
              <option value="thousands">Thousands, as in 1,200</option>
              <option value="decimal">Decimals, as in 2,5</option>
            </Select>
          </Field>
          <label className="flex items-center gap-2 py-2 text-sm">
            <input type="checkbox" className="accent-action" checked={op.loose ?? false} onChange={(e) => onChange({ ...op, loose: e.target.checked })} />
            Also read “about 12”, and 5-10 as its middle
          </label>
        </>
      );
    case 'order-labels':
      return <OrderFields key={op.column} op={op} column={column} onChange={onChange} />;
    case 'split-choices':
      return <ChoiceFields key={op.column} op={op} column={column} onChange={onChange} />;
    case 'drop-labelled-rows':
      return (
        <>
          {column}
          <Field label="Labels of the rows to remove, separated by semicolons">
            <TextInput value={op.labels.join(';')} className="w-72 max-w-full" onChange={(e) => onChange({ ...op, labels: e.target.value.split(';') })} />
          </Field>
        </>
      );
    case 'fill-missing':
      return (
        <>
          {column}
          <Field label="Fill with">
            <Select value={op.method} onChange={(e) => onChange({ ...op, method: e.target.value as typeof op.method })}>
              {(kind === 'number' || kind === 'date') && (
                <>
                  <option value="median">Median</option>
                  <option value="mean">Mean</option>
                </>
              )}
              <option value="mode">Most frequent value</option>
              <option value="forward">Value from the row above</option>
              <option value="backward">Value from the row below</option>
            </Select>
          </Field>
        </>
      );
    case 'fill-constant':
      return (
        <>
          {column}
          <Field label="Value">
            <TextInput value={op.value} onChange={(e) => onChange({ ...op, value: e.target.value })} />
          </Field>
        </>
      );
    case 'mark-missing':
      return (
        <>
          {column}
          <Field label="Values, separated by commas">
            <TextInput value={op.values.join(',')} onChange={(e) => onChange({ ...op, values: e.target.value.split(',') })} />
          </Field>
        </>
      );
    case 'merge-labels':
      return (
        <div className="grid gap-3">
          <div className="justify-self-start">{column}</div>
          <div className="grid max-h-72 gap-2 overflow-auto p-1">
            {op.mapping.map((entry, i) => {
              const update = (change: Partial<typeof entry>) => onChange({ ...op, mapping: op.mapping.map((m, j) => (j === i ? { ...m, ...change } : m)) });
              return (
                <div key={i} className="flex items-center gap-2 text-sm">
                  <TextInput aria-label={`Label ${i + 1}`} value={entry.from} onChange={(e) => update({ from: e.target.value })} className="w-44 whitespace-pre" />
                  <span className="text-muted">becomes</span>
                  <TextInput aria-label={`New label ${i + 1}`} value={entry.to} onChange={(e) => update({ to: e.target.value })} className="w-44" />
                  <button
                    type="button"
                    aria-label={`Leave label ${i + 1} unchanged`}
                    className="rounded p-1.5 text-muted hover:text-ink"
                    onClick={() => onChange({ ...op, mapping: op.mapping.filter((_, j) => j !== i) })}
                  >
                    <X size={16} aria-hidden />
                  </button>
                </div>
              );
            })}
          </div>
          <Button variant="secondary" className="justify-self-start" onClick={() => onChange({ ...op, mapping: [...op.mapping, { from: '', to: '' }] })}>
            Add a label
          </Button>
        </div>
      );
    case 'convert-type':
      return (
        <>
          {column}
          <Field label="New type">
            <Select value={op.to.kind} onChange={(e) => onChange({ ...op, to: { kind: e.target.value as TypeChoice['kind'] } })}>
              {columnKinds.map((k) => (
                <option key={k} value={k}>
                  {{ number: 'Number', date: 'Date', category: 'Category', text: 'Text', boolean: 'Yes/no' }[k]}
                </option>
              ))}
            </Select>
          </Field>
          {op.to.kind === 'date' && (
            <Field label="Dates such as 03/04/2025">
              <Select value={op.to.dateOrder ?? 'dmy'} onChange={(e) => onChange({ ...op, to: { kind: 'date', dateOrder: e.target.value as 'dmy' } })}>
                <option value="dmy">Day first</option>
                <option value="mdy">Month first</option>
              </Select>
            </Field>
          )}
        </>
      );
    case 'cap-outliers':
      return (
        <>
          {column}
          <Field label="Distance from the quartiles, in IQRs">
            <TextInput
              type="number"
              min={0.5}
              step={0.5}
              value={Number.isNaN(op.multiplier) ? '' : op.multiplier}
              onChange={(e) => onChange({ ...op, multiplier: e.target.valueAsNumber })}
            />
          </Field>
        </>
      );
    case 'scale':
      return (
        <>
          {column}
          <Field label="Method">
            <Select value={op.method} onChange={(e) => onChange({ ...op, method: e.target.value as typeof op.method })}>
              <option value="standard">Mean 0, standard deviation 1</option>
              <option value="min-max">Between 0 and 1</option>
              <option value="robust">Median and IQR, less affected by extremes</option>
            </Select>
          </Field>
        </>
      );
    case 'transform':
      return (
        <>
          {column}
          <Field label="Function">
            <Select value={op.method} onChange={(e) => onChange({ ...op, method: e.target.value as typeof op.method })}>
              <option value="log">Natural logarithm</option>
              <option value="log1p">Natural logarithm of value + 1</option>
              <option value="sqrt">Square root</option>
            </Select>
          </Field>
        </>
      );
    case 'rename-column':
      return (
        <>
          {column}
          <Field label="New name">
            <TextInput value={op.to} onChange={(e) => onChange({ ...op, to: e.target.value })} />
          </Field>
        </>
      );
    case 'filter-rows':
      return <FilterEditor columns={columns} filters={op.filters} onChange={(filters) => onChange({ ...op, filters })} />;
    case 'drop-missing-rows':
    case 'trim-whitespace':
    case 'drop-columns':
      return (
        <fieldset className="grid max-h-56 gap-x-6 gap-y-1.5 overflow-auto text-sm sm:grid-cols-2">
          <legend className="mb-1.5 text-muted">Columns</legend>
          {usable.map(({ name }) => (
            <label key={name} className="flex items-center gap-2">
              <input
                type="checkbox"
                className="accent-action"
                checked={op.columns.includes(name)}
                onChange={(e) => onChange({ ...op, columns: e.target.checked ? [...op.columns, name] : op.columns.filter((c) => c !== name) })}
              />
              <span className="truncate">{name}</span>
            </label>
          ))}
        </fieldset>
      );
  }
}

const labelsOf = (column: string) => (options: Parameters<typeof dataWorker.call>[2]) => dataWorker.call('labels', { column }, options);

/** The answers as a list from lowest to highest, moved with buttons so that it works by keyboard and touch. */
function OrderFields({ op, column, onChange }: { op: Extract<Operation, { type: 'order-labels' }>; column: ReactNode; onChange: (op: Operation) => void }) {
  const all = useQuery(op.column, labelsOf(op.column));
  const fill = useEffectEvent((labels: string[]) => {
    if (!op.labels.length && labels.length <= 100) onChange({ ...op, labels: [...labels].sort(new Intl.Collator('en', { numeric: true }).compare) });
  });
  useEffect(() => {
    if (all.data) fill(all.data);
  }, [all.data]);
  const move = (from: number, to: number) => {
    const labels = [...op.labels];
    labels.splice(to, 0, ...labels.splice(from, 1));
    onChange({ ...op, labels });
  };
  const left = (all.data ?? []).filter((label) => !op.labels.includes(label));
  const button = 'rounded p-1.5 text-muted hover:text-ink disabled:opacity-30';
  return (
    <div className="grid gap-3">
      <div className="justify-self-start">{column}</div>
      <p className="text-sm text-muted">Put the lowest answer first. Leave out answers that have no place in the order, such as “Not applicable”.</p>
      <ol className="grid max-h-80 gap-1 overflow-auto p-1 text-sm">
        {op.labels.map((label, i) => (
          <li key={label} className="flex items-center gap-1 rounded border border-line bg-canvas pl-3">
            <span className="w-6 shrink-0 font-mono text-muted">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <button type="button" className={button} disabled={i === 0} aria-label={`Move ${label} up`} onClick={() => move(i, i - 1)}>
              <ArrowUp size={16} aria-hidden />
            </button>
            <button type="button" className={button} disabled={i === op.labels.length - 1} aria-label={`Move ${label} down`} onClick={() => move(i, i + 1)}>
              <ArrowDown size={16} aria-hidden />
            </button>
            <button type="button" className={button} disabled={op.labels.length <= 2} aria-label={`Leave out ${label}`} onClick={() => onChange({ ...op, labels: op.labels.filter((l) => l !== label) })}>
              <X size={16} aria-hidden />
            </button>
          </li>
        ))}
      </ol>
      {op.labels.length > 0 && left.length > 0 && left.length <= 30 && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          Left out:
          {left.map((label) => (
            <Button key={label} variant="secondary" onClick={() => onChange({ ...op, labels: [...op.labels, label] })}>
              Add {label}
            </Button>
          ))}
        </p>
      )}
    </div>
  );
}

const separators: Record<string, string> = { ', ': 'Comma', ';': 'Semicolon', ' | ': 'Vertical bar', '/': 'Slash', '\n': 'New line' };
function ChoiceFields({ op, column, onChange }: { op: Extract<Operation, { type: 'split-choices' }>; column: ReactNode; onChange: (op: Operation) => void }) {
  const all = useQuery(op.column, labelsOf(op.column));
  const found = [...new Set((all.data ?? []).flatMap((label) => splitAnswers(label, op.separator)))];
  const fill = useEffectEvent(() => {
    if (!op.options.length && found.length <= 40) onChange({ ...op, options: found });
  });
  useEffect(() => {
    if (all.data) fill();
  }, [all.data, op.separator]);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-4">
        {column}
        <Field label="Answers are separated by">
          <Select value={op.separator} onChange={(e) => onChange({ ...op, separator: e.target.value, options: [] })}>
            {Object.entries({ ...separators, ...(separators[op.separator] ? {} : { [op.separator]: op.separator }) }).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {found.length > 40 && <p className="text-sm text-muted">This gives {found.length} different answers. The limit is 40, so choose the ones that matter.</p>}
      <fieldset className="grid max-h-56 gap-x-6 gap-y-1.5 overflow-auto text-sm sm:grid-cols-2">
        <legend className="mb-1.5 text-muted">Create a column for</legend>
        {found.slice(0, 200).map((option) => (
          <label key={option} className="flex items-center gap-2">
            <input type="checkbox" className="accent-action" checked={op.options.includes(option)} onChange={(e) => onChange({ ...op, options: e.target.checked ? [...op.options, option] : op.options.filter((o) => o !== option) })} />
            <span className="truncate">{option}</span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}

function SourceFields({ op, columns, onChange }: { op: Extract<Operation, { type: 'add-column' }>; columns: ColumnInfo[]; onChange: (op: Operation) => void }) {
  const { from } = op;
  const [cuts, setCuts] = useState('');
  const set = (next: NewColumn) => onChange({ ...op, from: next });
  const usable = from.kind === 'score' ? columns.filter(scorable) : columns.filter((c) => sourceKinds[from.kind].needs.includes(c.kind));
  const pick = (label: string, value: string, use: (name: string) => void) => (
    <Field label={label}>
      <Select className="max-w-52" value={value} onChange={(e) => use(e.target.value)}>
        {usable.map((c) => (
          <option key={c.name}>{c.name}</option>
        ))}
      </Select>
    </Field>
  );
  return (
    <>
      <Field label="Name of the new column">
        <TextInput value={op.name} maxLength={200} onChange={(e) => onChange({ ...op, name: e.target.value })} />
      </Field>
      <Field label="Made from">
        <Select value={from.kind} onChange={(e) => set(startSource(e.target.value as NewColumn['kind'], columns))}>
          {Object.entries(sourceKinds).map(([kind, { label, needs }]) => (
            <option key={kind} value={kind} disabled={!columns.some((c) => (kind === 'score' ? scorable(c) : needs.includes(c.kind)))}>
              {label}
            </option>
          ))}
        </Select>
      </Field>
      {pick(from.kind === 'score' ? 'First question' : 'Column', from.column, (name) => set(from.kind === 'score' ? scoreOf(name, from.with, columns, from) : { ...from, column: name }))}
      {from.kind === 'score' && <ScoreFields from={from} columns={columns} onChange={set} />}
      {from.kind === 'date-part' && (
        <Field label="Part">
          <Select value={from.part} onChange={(e) => set({ ...from, part: e.target.value as typeof from.part })}>
            <option value="year">Year</option>
            <option value="quarter">Quarter</option>
            <option value="month">Month</option>
            <option value="weekday">Day of the week</option>
            <option value="day">Day of the month</option>
            <option value="hour">Hour</option>
          </Select>
        </Field>
      )}
      {from.kind === 'combine' && (
        <>
          <Field label="Calculation">
            <Select value={from.by} onChange={(e) => set({ ...from, by: e.target.value as typeof from.by })}>
              <option value="plus">plus</option>
              <option value="minus">minus</option>
              <option value="times">times</option>
              <option value="divided">divided by</option>
            </Select>
          </Field>
          {pick('Other column', from.with, (name) => set({ ...from, with: name }))}
        </>
      )}
      {from.kind === 'ranges' && (
        <Field label="Limits, such as 18, 35, 65">
          <TextInput
            value={cuts}
            onChange={(e) => {
              setCuts(e.target.value);
              const numbers = e.target.value.split(/[,;\s]+/).filter(Boolean).map(Number);
              set({ ...from, cuts: numbers.every(Number.isFinite) ? numbers : [] });
            }}
          />
        </Field>
      )}
      {from.kind === 'text-size' && (
        <Field label="Count">
          <Select value={from.unit} onChange={(e) => set({ ...from, unit: e.target.value as typeof from.unit })}>
            <option value="words">Words</option>
            <option value="characters">Characters</option>
          </Select>
        </Field>
      )}
    </>
  );
}

function ScoreFields({ from, columns, onChange }: { from: Extract<NewColumn, { kind: 'score' }>; columns: ColumnInfo[]; onChange: (next: NewColumn) => void }) {
  const first = columns.find((c) => c.name === from.column);
  const partners = columns.filter((c) => c.name !== from.column && joinsScore(first, c));
  const chosen = [from.column, ...from.with];
  const box = (label: string, name: string, checked: boolean, change: (on: boolean) => void) => (
    <label key={name} className="flex items-center gap-2">
      <input type="checkbox" className="accent-action" checked={checked} onChange={(e) => change(e.target.checked)} />
      <span className="truncate">{label}</span>
    </label>
  );
  return (
    <>
      <Field label="Score">
        <Select value={from.method} onChange={(e) => onChange({ ...from, method: e.target.value as 'mean' })}>
          <option value="mean">Average of the answers</option>
          <option value="sum">Sum of the answers</option>
        </Select>
      </Field>
      <div className="grid w-full gap-4 text-sm sm:grid-cols-2">
        <fieldset className="grid max-h-56 content-start gap-1.5 overflow-auto">
          <legend className="mb-1.5 text-muted">Other questions of the score</legend>
          {partners.length === 0 && <p>No other column uses the same answers.</p>}
          {partners.map(({ name }) => box(name, name, from.with.includes(name), (on) => onChange(scoreOf(from.column, on ? [...from.with, name] : from.with.filter((n) => n !== name), columns, from))))}
        </fieldset>
        <fieldset className="grid max-h-56 content-start gap-1.5 overflow-auto">
          <legend className="mb-1.5 text-muted">Reverse questions worded the other way round</legend>
          {chosen.map((name) => box(`Reverse ${name}`, name, from.reversed.includes(name), (on) => onChange({ ...from, reversed: on ? [...from.reversed, name] : from.reversed.filter((n) => n !== name) })))}
        </fieldset>
      </div>
      {!from.levels && from.reversed.length > 0 && (
        <>
          <Field label="Lowest possible answer">
            <TextInput type="number" step="any" className="w-28" value={Number.isNaN(from.low) ? '' : from.low} onChange={(e) => onChange({ ...from, low: e.target.valueAsNumber })} />
          </Field>
          <Field label="Highest possible answer">
            <TextInput type="number" step="any" className="w-28" value={Number.isNaN(from.high) ? '' : from.high} onChange={(e) => onChange({ ...from, high: e.target.valueAsNumber })} />
          </Field>
        </>
      )}
      {from.levels && <p className="w-full text-sm text-muted">Answers count as {from.levels.map((label, i) => `${label} = ${i + 1}`).join(', ')}.</p>}
    </>
  );
}

const shown = (value: string | null) => (value === null ? <span className="text-muted">missing</span> : <span className="whitespace-pre">{value}</span>);

function PreviewView({ preview: p, stale }: { preview: Preview; stale: boolean }) {
  if (p.columnsAffected.length === 0 && p.rowsRemoved === 0) return <p className="text-sm">This would change nothing.</p>;
  const numeric = p.comparison?.before.numeric && p.comparison.after.numeric;
  return (
    <div className={`grid gap-4 text-sm ${stale ? 'opacity-60' : ''}`}>
      <p className="font-medium">
        {p.rowsRemoved > 0 && `${plural(p.rowsRemoved, 'row')} of ${count(p.rowsBefore)} (${percent(p.rowsRemoved, p.rowsBefore)}) would be removed. `}
        {p.cellsChanged > 0 && `${plural(p.cellsChanged, 'cell')} would change in ${plural(p.columnsAffected.length, 'column')}. `}
        {p.added && `The new ${p.addedNames.length > 1 ? `columns ${p.addedNames.slice(0, 3).join(', ')}${p.addedNames.length > 3 ? ` and ${p.addedNames.length - 3} more` : ''}` : `column ${p.added.name}`} would be added. The others stay as they are. `}
        {!p.added && p.cellsChanged === 0 && p.rowsRemoved === 0 && `${plural(p.columnsAffected.length, 'column')} would change.`}
      </p>
      {p.examples.length > 0 && (
        <table className="w-full max-w-2xl text-left">
          <caption className="sr-only">Examples of changed cells</caption>
          <thead className="text-muted">
            <tr>
              <th className="py-1 pr-4 font-normal">Row</th>
              <th className="py-1 pr-4 font-normal">Column</th>
              {!p.added && <th className="py-1 pr-4 font-normal">Before</th>}
              <th className="py-1 font-normal">{p.added ? 'Value' : 'After'}</th>
            </tr>
          </thead>
          <tbody>
            {p.examples.slice(0, 5).map((e) => (
              <tr key={`${e.row} ${e.column}`} className="border-t border-line">
                <td className="py-1 pr-4 font-mono">{count(e.row)}</td>
                <td className="max-w-40 truncate py-1 pr-4">{e.column}</td>
                {!p.added && <td className="max-w-52 truncate py-1 pr-4">{shown(e.before)}</td>}
                <td className="max-w-52 truncate py-1">{shown(e.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {p.removedRows.length > 0 && (
        <div>
          <p className="text-muted">Examples of rows that would go</p>
          <ul className="mt-1 grid gap-1">
            {p.removedRows.slice(0, 4).map((row) => (
              <li key={row.row} className="truncate">
                <span className="font-mono text-muted">{count(row.row)}</span> {row.cells.map((c) => c.value ?? 'missing').join(' · ')}
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.added && (
        <div className="max-w-sm">
          <ProfileSide title={p.addedNames.length > 1 ? p.added.name : 'New column'} profile={p.added} />
        </div>
      )}
      {p.comparison && p.cellsChanged > 0 && (
        <div className="grid gap-5 sm:grid-cols-2">
          <ProfileSide title="Before" profile={p.comparison.before} />
          <ProfileSide title="After" profile={p.comparison.after} />
        </div>
      )}
      {numeric && p.comparison!.before.numeric!.sd > 0 && p.cellsChanged > 0 && p.comparison!.before.missing > p.comparison!.after.missing && (
        <p className="text-muted">
          The standard deviation goes from {number(p.comparison!.before.numeric!.sd)} to {number(p.comparison!.after.numeric!.sd)}.
        </p>
      )}
      {p.cautions.length > 0 && (
        <ul className="grid list-disc gap-1 pl-5 text-muted">
          {p.cautions.map((caution) => (
            <li key={caution}>{caution}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
