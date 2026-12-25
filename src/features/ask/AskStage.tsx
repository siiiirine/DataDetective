import { useState } from 'react';
import { accepts, askOperations, describePlan, planProblem, readQuestion, type AskOperation, type AskPlan, type Reading } from '@/engine/ask';
import { figureMeasures, type FigureMeasure } from '@/engine/figure';
import type { ColumnProfile } from '@/engine/profile';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { FilterEditor } from '@/ui/FilterEditor';
import { Field, Select, TextInput } from '@/ui/form';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';
import { Answer } from './Answer';

export function AskStage() {
  const { version } = useSession((s) => s.open!.overview);
  const profiles = useQuery(version, (options) => dataWorker.call('profile', null, options));
  if (profiles.error) return <ErrorNotice error={profiles.error} />;
  if (!profiles.data || profiles.stale) return <ProgressNotice progress={{ label: 'Reading the columns', fraction: null }} />;
  return <Ask key={version} profiles={profiles.data} />;
}

/** Questions that make sense for these columns. */
function examples(profiles: ColumnProfile[]): string[] {
  const plain = profiles.filter((p) => !p.roles.some((r) => r.role === 'identifier') && p.distinct > 1);
  const target = plain.find((p) => p.roles.some((r) => r.role === 'target'));
  const number = target?.kind === 'number' ? target : plain.find((p) => p.kind === 'number');
  const second = plain.find((p) => p.kind === 'number' && p !== number);
  const group = plain.find((p) => p.kind === 'category' && p.distinct <= 20);
  return [
    ...(number && group ? [`What is the average ${number.name} by ${group.name}?`] : []),
    ...(number ? [`What influences ${number.name}?`, `Show the distribution of ${number.name}`] : []),
    ...(number && second ? [`Does ${second.name} affect ${number.name}?`] : []),
    ...(number && plain.some((p) => p.kind === 'date') ? [`How has ${number.name} developed over time?`] : []),
    'Which columns have missing values?',
    'Find unusual values',
  ].slice(0, 6);
}

const start: AskPlan = { operation: 'figure', column: null, other: null, measure: 'count', filters: [] };

function Ask({ profiles }: { profiles: ColumnProfile[] }) {
  const [text, setText] = useState('');
  const [reading, setReading] = useState<(Reading & { question: string }) | null>(null);
  const [draft, setDraft] = useState<AskPlan>(start);
  const [plan, setPlan] = useState<AskPlan | null>(null);
  const ask = (question: string) => {
    const next = readQuestion(question, profiles);
    setText(question);
    setReading({ ...next, question });
    if (next.plan) setDraft(next.plan);
    setPlan(next.plan && !planProblem(next.plan, profiles) ? next.plan : null);
  };
  const problem = planProblem(draft, profiles);

  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-5">
      <section aria-label="Question" className="rounded-lg border border-line bg-surface p-5">
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) ask(text.trim());
          }}
        >
          <label className="grid min-w-0 flex-1 basis-72 gap-1">
            <span className="font-semibold">Ask a question about your data</span>
            <TextInput value={text} maxLength={300} placeholder={examples(profiles)[0]} onChange={(e) => setText(e.target.value)} />
          </label>
          <Button type="submit" disabled={!text.trim()}>
            Ask
          </Button>
        </form>
        <ul aria-label="Examples" className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
          {examples(profiles).map((q) => (
            <li key={q}>
              <button type="button" className="text-left text-action underline underline-offset-4" onClick={() => ask(q)}>
                {q}
              </button>
            </li>
          ))}
        </ul>
        <p className="mt-3 max-w-3xl text-xs leading-relaxed text-muted">Questions in English are matched to a fixed list of calculations by rules, not by a language model. Check below how yours was understood.</p>
      </section>

      <section aria-label="How it was understood" className="rounded-lg border border-line bg-surface p-5">
        <h2 className="font-semibold">{reading?.plan ? 'Understood as' : 'Or put a question together'}</h2>
        <div role="status">
          {reading && !reading.plan && <p className="mt-1 max-w-3xl border-l-2 border-warn pl-3 text-sm leading-relaxed">This question does not fit any calculation here. Name a column and what you want to know about it, or choose below.</p>}
          {reading?.plan && <p className="mt-1">{describePlan(draft)}</p>}
          {reading?.plan && reading.assumed.map((a) => <p key={a} className="mt-1 text-sm text-muted">{a}</p>)}
          {reading?.plan && reading.ignored.length > 0 && (
            <p className="mt-2 border-l-2 border-warn pl-3 text-sm">Not used: {reading.ignored.map((w) => `"${w}"`).join(', ')}. The answer does not take {reading.ignored.length === 1 ? 'this' : 'these'} into account.</p>
          )}
        </div>
        <Builder plan={draft} profiles={profiles} onChange={setDraft} />
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="secondary" disabled={problem !== null || JSON.stringify(draft) === JSON.stringify(plan)} onClick={() => setPlan(draft)}>
            Show the answer
          </Button>
          {problem && <p className="text-sm text-muted">{problem}</p>}
        </div>
      </section>

      {plan && <Answer key={JSON.stringify(plan)} plan={plan} profiles={profiles} question={reading?.question ?? describePlan(plan)} />}
    </div>
  );
}

function Builder({ plan, profiles, onChange }: { plan: AskPlan; profiles: ColumnProfile[]; onChange: (p: AskPlan) => void }) {
  const needs = askOperations[plan.operation];
  const change = (next: Partial<AskPlan>) => onChange({ ...plan, ...next });
  const pick = (side: 'column' | 'other', label: string, none: string) => {
    const need = needs[side];
    if (!need || (side === 'column' && plan.operation === 'figure' && plan.measure === 'count')) return null;
    return (
      <Field label={label}>
        <Select className="max-w-60" value={plan[side] ?? ''} onChange={(e) => change({ [side]: e.target.value || null })}>
          <option value="">{none}</option>
          {profiles
            .filter((p) => accepts(need, p.kind))
            .map((p) => (
              <option key={p.name}>{p.name}</option>
            ))}
        </Select>
      </Field>
    );
  };
  const empty = { figure: 'Choose', compare: 'Choose', distribution: 'Choose', relation: 'Choose', related: 'Choose', trend: 'Number of rows', unusual: 'Every column', missing: 'Every column', duplicates: '', quality: '', predict: 'Choose', model: '' }[plan.operation];
  return (
    <div className="mt-4 grid gap-4">
      <div className="flex flex-wrap items-start gap-4">
        <Field label="What to do">
          <Select
            value={plan.operation}
            onChange={(e) => {
              const operation = e.target.value as AskOperation;
              const next = askOperations[operation];
              const keep = (side: 'column' | 'other') => {
                const p = profiles.find((c) => c.name === plan[side]);
                return p && next[side] && accepts(next[side], p.kind) ? p.name : null;
              };
              change({ operation, column: keep('column'), other: keep('other'), filters: operation === 'figure' || operation === 'compare' ? plan.filters : [], measure: operation === 'compare' && plan.measure !== 'median' ? 'mean' : plan.measure });
            }}
          >
            {Object.entries(askOperations).map(([id, o]) => (
              <option key={id} value={id}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
        {plan.operation === 'figure' && (
          <Field label="Figure">
            <Select value={plan.measure} onChange={(e) => change({ measure: e.target.value as FigureMeasure, ...(e.target.value === 'count' ? { column: null } : {}) })}>
              {Object.entries(figureMeasures).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {pick('column', 'Column', empty)}
        {pick('other', { figure: 'For each', trend: 'Time' }[plan.operation as string] ?? (plan.operation === 'compare' ? 'Between groups of' : 'Second column'), plan.operation === 'figure' ? 'All rows together' : 'Choose')}
      </div>
      {(plan.operation === 'figure' || plan.operation === 'compare') && (
        <div className="grid gap-1 text-sm">
          <span className="text-muted">Only rows where</span>
          <FilterEditor columns={profiles} filters={plan.filters} onChange={(filters) => change({ filters })} />
        </div>
      )}
    </div>
  );
}
