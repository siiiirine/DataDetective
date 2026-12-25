import { Check, Circle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { challenges, progress, type Objective } from '@/content/challenges';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { Select, TextInput } from '@/ui/form';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

export function ChallengePanel() {
  const { project, overview } = useSession((s) => s.open!);
  const update = useSession((s) => s.update);
  const state = project.challenge!;
  const challenge = challenges.find((c) => c.id === state.id);
  const query = useQuery(overview.version, async (options) => {
    const [profiles, quality] = await Promise.all([dataWorker.call('profile', null, options), dataWorker.call('quality', null, options)]);
    return { profiles, quality };
  });
  const met = challenge && query.data && !query.stale ? progress(challenge, { project, rows: overview.rows, ...query.data }) : null;
  const done = met ? Object.values(met).filter(Boolean).length : 0;
  const complete = !!challenge && done === challenge.objectives.length;
  useEffect(() => {
    if (complete && state.completedAt === null) void update((p) => ({ challenge: p.challenge && { ...p.challenge, completedAt: Date.now() } }));
  }, [complete, state.completedAt, update]);
  if (!challenge) return null;
  const answer = (id: string, text: string) => void update((p) => ({ challenge: p.challenge && { ...p.challenge, answers: { ...p.challenge.answers, [id]: text } } }));

  return (
    <details open className="mt-5 rounded-lg border border-line bg-surface px-5 py-4">
      <summary className="cursor-pointer font-semibold">
        {challenge.title}{' '}
        <span role="status" className="ml-2 text-sm font-normal text-muted">
          {complete ? 'Completed' : `${done} of ${challenge.objectives.length} done`}
        </span>
      </summary>
      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">{challenge.description}</p>
      <ol className="mt-3 divide-y divide-line">
        {challenge.objectives.map((o) => (
          <Row key={o.id} objective={o} met={met?.[o.id] ?? false} given={state.answers[o.id] ?? ''} onAnswer={(text) => answer(o.id, text)} />
        ))}
      </ol>
    </details>
  );
}

function Row({ objective: o, met, given, onAnswer }: { objective: Objective; met: boolean; given: string; onAnswer: (text: string) => void }) {
  const [hint, setHint] = useState(false);
  const [text, setText] = useState(given);
  return (
    <li className="flex gap-3 py-3 text-sm">
      {met ? <Check size={18} role="img" aria-label="Done" className="mt-0.5 shrink-0 text-good" /> : <Circle size={18} role="img" aria-label="Not done" className="mt-0.5 shrink-0 text-muted" />}
      <div className="grid min-w-0 flex-1 gap-2">
        <p>{o.text}</p>
        {met ? (
          <p className="max-w-3xl leading-relaxed text-muted">{o.explanation}</p>
        ) : (
          <>
            {o.type === 'answer' && (
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  onAnswer(text.trim());
                }}
              >
                {o.options ? (
                  <Select aria-label={`${o.label}: ${o.text}`} value={text} onChange={(e) => setText(e.target.value)}>
                    <option value="">{o.label}</option>
                    {o.options.map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </Select>
                ) : (
                  <TextInput aria-label={`${o.label}: ${o.text}`} placeholder={o.label} type={o.input === 'number' ? 'number' : 'text'} step="any" className={o.input === 'number' ? 'w-28' : 'w-full max-w-md'} value={text} onChange={(e) => setText(e.target.value)} />
                )}
                <Button type="submit" variant="secondary" aria-label={`Check: ${o.text}`} disabled={!text.trim()}>
                  Check
                </Button>
                {given && given === text.trim() && (
                  <span role="status" className="text-warn">
                    Not this one. Have another look.
                  </span>
                )}
              </form>
            )}
            {hint ? (
              <p className="max-w-3xl leading-relaxed text-muted">{o.hint}</p>
            ) : (
              <button type="button" aria-label={`Hint: ${o.text}`} className="justify-self-start text-action underline underline-offset-4" onClick={() => setHint(true)}>
                Hint
              </button>
            )}
          </>
        )}
      </div>
    </li>
  );
}
