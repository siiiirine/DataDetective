import { ArrowLeft } from 'lucide-react';
import { useCallback, useState } from 'react';
import { verdictLabels, verdictProblem, verdicts, type Analysis, type Entry, type Investigation, type Verdict } from '@/core/investigation';
import type { AnalysisResult } from '@/engine/analyse';
import type { ColumnProfile } from '@/engine/profile';
import { usePart, useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select, TextArea } from '@/ui/form';
import { count, plural } from '@/ui/format';
import { Panel } from '@/ui/Panel';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useTask } from '@/ui/useTask';
import { DataTable } from '@/ui/DataTable';
import { dataWorker } from '@/workers/clients';
import { AnalysisForm, firstAnalysis } from './AnalysisForm';
import { ResultView, StatedResult } from './ResultView';
import { VerdictTag } from './VerdictTag';

type Draft = Entry extends infer E ? (E extends unknown ? Omit<E, 'id' | 'at'> : never) : never;

export function Case({ investigation, profiles, onClose }: { investigation: Investigation; profiles: ColumnProfile[]; onClose: () => void }) {
  const update = useSession((s) => s.update);
  const { version } = useSession((s) => s.open!.overview);
  const held = useSession((s) => s.open!.project.holdout);
  const exists = (a: Analysis | null) => a && [a.outcome, ...a.others].every((name) => profiles.some((p) => p.name === name));
  const last = investigation.entries.findLast((e) => e.type === 'test')?.analysis ?? investigation.start;
  const [analysis, setAnalysis] = useState(() => (exists(last) ? last : firstAnalysis(profiles)));
  const [shown, setShown] = useState<AnalysisResult | null>(null);
  const [deleting, setDeleting] = useState(false);

  const record = (draft: Draft, change: Partial<Investigation> = {}) =>
    update((project) => ({
      investigations: project.investigations.map((i) => (i.id === investigation.id ? { ...i, ...change, entries: [...i.entries, { ...draft, id: crypto.randomUUID(), at: Date.now() }] } : i)),
    }));

  const explore = usePart('explore');
  const confirm = usePart('confirm');
  const [use, setUse] = useState<'explore' | 'confirm'>('explore');
  const { state, run } = useTask(
    useCallback(
      async (options) => {
        const result = await dataWorker.call('analyse', { analysis: analysis!, part: use === 'confirm' ? confirm : explore }, options);
        await record({ type: 'test', analysis: analysis!, finding: result.finding, interpretation: result.interpretation });
        setShown(result);
      },
      // "record" only closes over the id, which is fixed for this component.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [analysis, use, explore, confirm],
    ),
  );

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div>
        <button type="button" onClick={onClose} className="inline-flex items-center gap-1.5 text-sm text-muted hover:text-ink">
          <ArrowLeft size={16} aria-hidden /> All investigations
        </button>
        <div className="mt-3 flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-xl font-semibold">{investigation.question}</h2>
          <VerdictTag verdict={investigation.verdict} />
        </div>
        <Hypothesis key={investigation.hypothesis} text={investigation.hypothesis} onSave={(text) => void record({ type: 'hypothesis', text }, { hypothesis: text })} />
      </div>

      <Panel title="Test it" description="Each test you run is recorded below, whatever its result.">
        {analysis ? (
          <AnalysisForm profiles={profiles} value={analysis} onChange={setAnalysis}>
            {held && (
              <Field label="Rows">
                <Select value={use} onChange={(e) => setUse(e.target.value as typeof use)}>
                  <option value="explore">Rows open for exploring</option>
                  <option value="confirm">Held-back rows (final test)</option>
                </Select>
              </Field>
            )}
            <Button className="self-end" disabled={state.status === 'running'} onClick={() => void run()}>
              Run and record
            </Button>
          </AnalysisForm>
        ) : (
          <p className="text-sm">No column in this dataset can be tested.</p>
        )}
        {state.status === 'running' && (
          <div className="mt-4">
            <ProgressNotice progress={state.progress} />
          </div>
        )}
        {state.status === 'error' && (
          <div className="mt-4">
            <ErrorNotice error={state.error} />
          </div>
        )}
      </Panel>

      {shown && (
        <section aria-label="Result" className="rounded-lg border border-line bg-surface p-5">
          <ResultView result={shown} />
        </section>
      )}
      {analysis && analysis.others.length > 0 && !analysis.gaps && <OtherExplanations key={`${analysis.outcome}|${analysis.others[0]}|${version}`} analysis={analysis} profiles={profiles} onNote={(text) => void record({ type: 'note', text })} />}

      <Conclusion investigation={investigation} onSave={(verdict, text) => void record({ type: 'verdict', verdict, text }, { verdict })} />
      <Timeline investigation={investigation} version={version} onNote={(text) => void record({ type: 'note', text })} />

      <div className="flex flex-wrap items-center gap-3 text-sm">
        {deleting ? (
          <>
            Delete this investigation and its record?
            <Button variant="secondary" onClick={() => void update((p) => ({ investigations: p.investigations.filter((i) => i.id !== investigation.id) })).then(onClose)}>
              Delete
            </Button>
            <Button variant="secondary" onClick={() => setDeleting(false)}>
              Keep
            </Button>
          </>
        ) : (
          <button type="button" className="text-muted underline underline-offset-4 hover:text-bad" onClick={() => setDeleting(true)}>
            Delete this investigation
          </button>
        )}
      </div>
    </div>
  );
}

function Hypothesis({ text, onSave }: { text: string; onSave: (text: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  if (!editing) {
    return (
      <p className="mt-2 max-w-3xl leading-relaxed">
        <span className="text-muted">Hypothesis: </span>
        {text || 'none stated yet.'}{' '}
        <button type="button" className="text-sm text-action underline underline-offset-4" onClick={() => setEditing(true)}>
          {text ? 'Revise' : 'State one'}
        </button>
      </p>
    );
  }
  return (
    <form
      className="mt-3 grid max-w-3xl gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (draft.trim() !== text) onSave(draft.trim());
        setEditing(false);
      }}
    >
      <Field label="Hypothesis" hint="A statement that a test could show to be wrong. Changes are kept in the record.">
        <TextArea rows={2} maxLength={1000} value={draft} onChange={(e) => setDraft(e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button type="submit">Save</Button>
        <Button variant="secondary" onClick={() => setEditing(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function OtherExplanations({ analysis, profiles, onNote }: { analysis: Analysis; profiles: ColumnProfile[]; onNote: (text: string) => void }) {
  const part = usePart();
  const [outcome, factor] = [analysis.outcome, analysis.others[0]!];
  const candidates = profiles.filter((p) => ![outcome, factor].includes(p.name) && p.kind !== 'text' && p.distinct > 1 && !(p.kind === 'category' && p.distinct > 20) && !p.roles.some((r) => r.role === 'identifier')).map((p) => p.name);
  const { state, run } = useTask(useCallback((options) => dataWorker.call('alternatives', { outcome, factor, candidates, part }, options), [outcome, factor, candidates, part]));
  const found = state.status === 'success' ? state.value : [];
  const weaker = found.filter((a) => a.reversed || (a.before > 0.05 && a.after < a.before / 2));
  const summary = weaker.length
    ? `The link between ${outcome} and ${factor} ${weaker.some((a) => a.reversed) ? 'changes direction' : 'shrinks by more than half'} when ${weaker[0]!.column} is held constant. ${weaker[0]!.column} may explain it, or may be a step in between.`
    : `Holding each other column constant, one at a time, leaves most of the link between ${outcome} and ${factor}. Something that is not in the data could still explain it.`;
  return (
    <Panel
      title="Could something else explain it?"
      description={`Checks what is left of the link between ${outcome} and ${factor} when each other column is held constant.`}
      actions={
        <Button variant="secondary" disabled={candidates.length === 0 || state.status === 'running'} onClick={() => void run()}>
          Check other columns
        </Button>
      }
    >
      {candidates.length === 0 && <p className="text-sm">There is no other column to check.</p>}
      {state.status === 'running' && <ProgressNotice progress={{ label: 'Comparing models', fraction: null }} />}
      {state.status === 'error' && <ErrorNotice error={state.error} />}
      {state.status === 'success' &&
        (found.length === 0 ? (
          <p className="text-sm">None of the other columns can be held constant here.</p>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-3 text-sm">
            <p className="max-w-3xl leading-relaxed">{summary}</p>
            <DataTable
              label="Other explanations"
              columns={['Held constant', 'Link before', 'Link after', 'Direction', 'Rows']}
              rows={found.map((a) => [a.column, Number(a.before.toFixed(3)), Number(a.after.toFixed(3)), a.reversed ? 'Reversed' : 'Same', count(a.rows)])}
            />
            <p className="text-xs text-muted">Strength runs from 0 (none) to 1 (perfect), from linear models. Curves and combinations of columns are not covered.</p>
            <Button variant="secondary" className="justify-self-start" onClick={() => onNote(summary)}>
              Add to the record
            </Button>
          </div>
        ))}
    </Panel>
  );
}

function Conclusion({ investigation, onSave }: { investigation: Investigation; onSave: (verdict: Verdict, text: string) => void }) {
  const [verdict, setVerdict] = useState(investigation.verdict);
  const [text, setText] = useState('');
  const problem = verdictProblem(investigation, verdict);
  return (
    <Panel title="Your conclusion" description="You decide, on the evidence. No result proves a hypothesis: the strongest claim is that this data supports it.">
      <form
        className="grid max-w-3xl gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!problem) onSave(verdict, text.trim());
          setText('');
        }}
      >
        <Field label="Status">
          <Select className="justify-self-start" value={verdict} onChange={(e) => setVerdict(e.target.value as Verdict)}>
            {verdicts.map((v) => (
              <option key={v} value={v}>
                {verdictLabels[v]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Reason">
          <TextArea rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} />
        </Field>
        {problem && (
          <p role="status" className="text-sm text-warn">
            {problem}
          </p>
        )}
        <Button type="submit" className="justify-self-start" disabled={problem !== null}>
          Save the conclusion
        </Button>
      </form>
    </Panel>
  );
}

const time = (ms: number) => new Date(ms).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });

function Timeline({ investigation, version, onNote }: { investigation: Investigation; version: string; onNote: (text: string) => void }) {
  const [note, setNote] = useState('');
  const { entries } = investigation;
  return (
    <Panel title="Record" description={entries.length === 0 ? 'Tests, notes and decisions will appear here, newest first.' : `${plural(entries.length, 'entry', 'entries')}, newest first.`}>
      <form
        className="flex max-w-3xl flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (note.trim()) onNote(note.trim());
          setNote('');
        }}
      >
        <div className="min-w-60 flex-1">
          <Field label="Note">
            <TextArea rows={1} maxLength={5000} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </div>
        <Button type="submit" variant="secondary" disabled={!note.trim()}>
          Add note
        </Button>
      </form>
      {entries.length > 0 && (
        <ol className="mt-5 grid gap-5 border-l border-line pl-5">
          {entries.toReversed().map((entry) => (
            <li key={entry.id}>
              <p className="text-xs text-muted">
                {entry.type === 'test' ? 'Test' : entry.type === 'note' ? 'Note' : entry.type === 'hypothesis' ? 'Hypothesis revised' : 'Conclusion'} ·{' '}
                <time dateTime={new Date(entry.at).toISOString()}>{time(entry.at)}</time>
              </p>
              <div className="mt-1">
                {entry.type === 'test' ? (
                  <>
                    <h3 className="font-medium">{entry.finding.title}</h3>
                    <StatedResult finding={entry.finding} interpretation={entry.interpretation} />
                    {entry.finding.datasetVersion !== version && <p className="mt-1 text-sm text-warn">The data has changed since this test. Run it again before relying on it.</p>}
                  </>
                ) : entry.type === 'verdict' ? (
                  <>
                    <VerdictTag verdict={entry.verdict} />
                    {entry.text && <p className="mt-1 max-w-3xl leading-relaxed">{entry.text}</p>}
                  </>
                ) : (
                  <p className="max-w-3xl leading-relaxed whitespace-pre-line">{entry.text || 'Removed'}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
