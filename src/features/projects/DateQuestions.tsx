import { useSession } from '@/session/session';

/** Dates such as 03/04/2025 are asked about, never guessed. */
export function DateQuestions() {
  const report = useSession((s) => s.open!.report);
  const questions = Object.entries(report.inferences).filter(([, inference]) => inference.question && !inference.chosen);
  if (!questions.length) return null;
  return (
    <div className="mt-6 grid gap-3">
      {questions.map(([name, { reason }]) => (
        <DateQuestion key={name} name={name} reason={reason} />
      ))}
    </div>
  );
}

function DateQuestion({ name, reason }: { name: string; reason: string }) {
  const { open, progress, changeSettings } = useSession();
  const choose = (type: { kind: 'date'; dateOrder: 'dmy' | 'mdy' } | { kind: 'text' }) =>
    void changeSettings({ types: { ...open!.project.settings.types, [name]: type } });
  const button = 'min-h-8 rounded border border-line bg-surface px-3 text-sm hover:border-muted disabled:opacity-60';
  return (
    <div role="group" aria-label={`Date order of ${name}`} className="rounded-md border-l-2 border-warn bg-raised px-4 py-3 text-sm">
      <p>
        <span className="font-medium">{name}</span>: {reason}
      </p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <button type="button" disabled={!!progress} className={button} onClick={() => choose({ kind: 'date', dateOrder: 'dmy' })}>
          Day first
        </button>
        <button type="button" disabled={!!progress} className={button} onClick={() => choose({ kind: 'date', dateOrder: 'mdy' })}>
          Month first
        </button>
        <button type="button" disabled={!!progress} className={button} onClick={() => choose({ kind: 'text' })}>
          Not a date
        </button>
      </div>
    </div>
  );
}
