import { useState } from 'react';
import type { Analysis, Investigation } from '@/core/investigation';
import { suggestQuestions, type Question } from '@/engine/questions';
import { usePart, useSession } from '@/session/session';
import { limitsNow } from '@/session/settings';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select, TextInput } from '@/ui/form';
import { percent, plural } from '@/ui/format';
import { Panel } from '@/ui/Panel';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { ViewSwitch } from '@/ui/ViewSwitch';
import { dataWorker } from '@/workers/clients';
import { Case } from './Case';
import { Laboratory } from './Laboratory';
import { VerdictTag } from './VerdictTag';

const views = { cases: 'Investigations', lab: 'Statistics lab' };

export function InvestigateStage() {
  const { project, overview } = useSession((s) => s.open!);
  const update = useSession((s) => s.update);
  const [view, setView] = useState<keyof typeof views>('cases');
  const [openId, setOpenId] = useState<string | null>(null);
  const profiles = useQuery(overview.version, (options) => dataWorker.call('profile', null, options));
  const current = project.investigations.find((i) => i.id === openId);

  const start = async (question: string, hypothesis: string, analysis: Analysis | null) => {
    const item: Investigation = { id: crypto.randomUUID(), createdAt: Date.now(), question, hypothesis, verdict: 'open', start: analysis, entries: [] };
    await update((p) => ({ investigations: [...p.investigations, item] }));
    setOpenId(item.id);
    setView('cases');
    window.scrollTo({ top: 0 });
  };

  if (profiles.error) return <ErrorNotice error={profiles.error} />;
  if (!profiles.data || profiles.stale) return <ProgressNotice progress={{ label: 'Reading the columns', fraction: null }} />;
  if (current && view === 'cases') return <Case key={current.id} investigation={current} profiles={profiles.data} onClose={() => setOpenId(null)} />;
  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-5">
      <ViewSwitch views={views} view={view} onChange={setView} />
      {view === 'lab' ? (
        <Laboratory profiles={profiles.data} onKeep={(a) => void start(`How is ${a.outcome} related to ${a.others.join(', ') || 'a fixed value'}?`, '', a)} />
      ) : (
        <>
          <CaseList items={project.investigations} onOpen={setOpenId} />
          <HeldBack />
          <Suggestions onStart={(q) => void start(q.question, q.hypothesis, q.start)} />
          <OwnQuestion onStart={(question, hypothesis) => void start(question, hypothesis, null)} />
        </>
      )}
    </div>
  );
}

function CaseList({ items, onOpen }: { items: Investigation[]; onOpen: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="cases">
      <h2 id="cases" className="text-lg font-semibold">
        {plural(items.length, 'investigation')}
      </h2>
      <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface">
        {items.map((item) => (
          <li key={item.id}>
            <button type="button" onClick={() => onOpen(item.id)} className="flex w-full flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-5 py-3.5 text-left hover:bg-raised">
              <span className="font-medium">{item.question}</span>
              <span className="flex items-baseline gap-3 text-sm text-muted">
                {plural(item.entries.filter((e) => e.type === 'test').length, 'test')}
                <VerdictTag verdict={item.verdict} />
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HeldBack() {
  const { project } = useSession((s) => s.open!);
  const update = useSession((s) => s.update);
  const [share, setShare] = useState(0.3);
  const { holdout } = project;
  const used = project.investigations.flatMap((i) => i.entries).filter((e) => e.type === 'test' && e.finding.scope.part === 'confirm').length;
  if (holdout) {
    return (
      <Panel
        title={`${percent(holdout.share)} of the rows are held back`}
        description={`Explore and Investigate use only the other rows. The held-back rows are for testing a hypothesis once you have settled on it.${used ? ` They have been used for ${plural(used, 'test')} so far. Each extra test makes a chance result more likely.` : ''}`}
        actions={
          <Button variant="secondary" onClick={() => void update(() => ({ holdout: null }))}>
            Use all rows again
          </Button>
        }
      />
    );
  }
  return (
    <Panel
      title="Hold back rows for a fair test"
      description="Patterns found by looking at data cannot be confirmed on the same rows. Set some aside now, explore the others, and test your idea on the rows you have not looked at. This works best before you explore."
      actions={
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Share">
            <Select value={share} onChange={(e) => setShare(Number(e.target.value))}>
              {[0.2, 0.3, 0.4, 0.5].map((v) => (
                <option key={v} value={v}>
                  {percent(v)}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="secondary" onClick={() => void update(() => ({ holdout: { seed: Math.floor(Math.random() * 1e9), share, createdAt: Date.now() } }))}>
            Hold back rows
          </Button>
        </div>
      }
    />
  );
}

function Suggestions({ onStart }: { onStart: (question: Question) => void }) {
  const { version } = useSession((s) => s.open!.overview);
  const part = usePart();
  const query = useQuery(JSON.stringify([version, part]), async (options) => {
    const [profiles, exploration] = await Promise.all([dataWorker.call('profile', null, options), dataWorker.call('explore', { seed: 1, part, ...limitsNow() }, options)]);
    return suggestQuestions(exploration, profiles);
  });
  return (
    <section aria-labelledby="suggested">
      <h2 id="suggested" className="text-lg font-semibold">
        Questions this data raises
      </h2>
      <p className="mt-1 max-w-3xl text-sm text-muted">Written from what the exploration found and from the columns. They are starting points, not conclusions.</p>
      <div className="mt-4">
        {query.error ? (
          <ErrorNotice error={query.error} />
        ) : !query.data || query.stale ? (
          <ProgressNotice progress={query.progress ?? { label: 'Comparing columns', fraction: null }} />
        ) : query.data.length === 0 ? (
          <p className="rounded-lg border border-line bg-surface p-5 text-sm">Nothing stood out, so there is no question to suggest. You can still ask your own.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
            {query.data.map((q) => (
              <li key={q.question + q.why} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-3.5">
                <div className="min-w-0 flex-1 basis-72">
                  <h3 className="font-medium">{q.question}</h3>
                  <p className="mt-0.5 text-sm text-muted">{q.why}</p>
                </div>
                <Button variant="secondary" aria-label={`Investigate: ${q.question}`} onClick={() => onStart(q)}>
                  Investigate
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function OwnQuestion({ onStart }: { onStart: (question: string, hypothesis: string) => void }) {
  const [question, setQuestion] = useState('');
  const [hypothesis, setHypothesis] = useState('');
  return (
    <Panel title="Ask your own question">
      <form
        className="grid gap-4 md:grid-cols-[1fr_1fr_auto] md:items-end"
        onSubmit={(event) => {
          event.preventDefault();
          if (question.trim()) onStart(question.trim(), hypothesis.trim());
        }}
      >
        <Field label="Question">
          <TextInput required maxLength={500} value={question} placeholder="Do larger flats cost more?" onChange={(e) => setQuestion(e.target.value)} />
        </Field>
        <Field label="What you expect, and why">
          <TextInput maxLength={1000} value={hypothesis} onChange={(e) => setHypothesis(e.target.value)} />
        </Field>
        <Button type="submit">Start</Button>
      </form>
    </Panel>
  );
}
