import { useState } from 'react';
import type { Issue, QualityReport, Severity } from '@/engine/quality';
import type { Operation } from '@/operations/schema';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Select } from '@/ui/form';
import { count, percent, plural } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';
import { ChangedColumns } from './ChangedColumns';
import { HistoryPanel } from './HistoryPanel';
import { OperationEditor } from './OperationEditor';
import { operationChoices, startOperation } from './choices';

const severityLabels: Record<Severity, string> = { high: 'High', medium: 'Medium', low: 'Low', info: 'Note' };
const severityStyles: Record<Severity, string> = { high: 'text-bad', medium: 'text-warn', low: 'text-ink', info: 'text-muted' };

export function CleanStage() {
  const { version, columns } = useSession((s) => s.open!.overview);
  const quality = useQuery(version, (options) => dataWorker.call('quality', null, options));
  const [draft, setDraft] = useState<{ operation: Operation; key: number } | null>(null);
  const edit = (operation: Operation) => setDraft({ operation, key: Date.now() });

  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid min-w-0 gap-5">
        {draft ? (
          <OperationEditor key={draft.key} initial={draft.operation} onClose={() => setDraft(null)} />
        ) : (
          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-line bg-surface p-4">
            <label className="flex flex-wrap items-center gap-3 text-sm">
              Make a change
              <Select value="" onChange={(e) => edit(startOperation(e.target.value as Operation['type'], columns))}>
                <option value="" disabled>
                  Choose an operation
                </option>
                {operationChoices.map(({ group, items }) => (
                  <optgroup key={group} label={group}>
                    {items.map(({ type, label }) => (
                      <option key={type} value={type}>
                        {label}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </Select>
            </label>
            <span className="text-sm text-muted">You see the effect before anything is applied.</span>
          </div>
        )}
        {quality.error && <ErrorNotice error={quality.error} />}
        {!quality.data && !quality.error && <ProgressNotice progress={quality.progress ?? { label: 'Checking quality', fraction: null }} />}
        {quality.data && (
          <div className={`grid gap-5 ${quality.stale ? 'opacity-60' : ''}`} aria-busy={quality.stale}>
            <Scores report={quality.data} />
            <Issues issues={quality.data.issues} onFix={edit} />
            <ChangedColumns />
          </div>
        )}
      </div>
      <HistoryPanel />
    </div>
  );
}

function Scores({ report }: { report: QualityReport }) {
  return (
    <section aria-labelledby="scores" className="rounded-lg border border-line bg-surface p-5">
      <h2 id="scores" className="font-semibold">
        Data quality
      </h2>
      <dl className="mt-4 grid gap-x-8 gap-y-5 sm:grid-cols-2 xl:grid-cols-4">
        {report.scores.map((score) => (
          <div key={score.name}>
            <dt className="text-sm text-muted">{score.name}</dt>
            <dd>
              <span className="font-mono text-2xl tabular-nums">{percent(score.total - score.bad, score.total)}</span>
              <span aria-hidden className="mt-2 block h-1 rounded bg-raised">
                <span className="block h-full rounded bg-data" style={{ width: `${score.value * 100}%` }} />
              </span>
              <span className="mt-2 block text-xs leading-relaxed text-muted">
                {score.formula}: {count(score.total - score.bad)} of {count(score.total)}.
              </span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-xs text-muted">
        These describe the state of the file. They do not show that the data is accurate, representative or suitable for a
        particular question.
      </p>
    </section>
  );
}

function Issues({ issues, onFix }: { issues: Issue[]; onFix: (operation: Operation) => void }) {
  if (issues.length === 0) {
    return <p className="rounded-lg border border-line bg-surface p-5 text-sm">No problems found by these checks.</p>;
  }
  return (
    <section aria-labelledby="issues">
      <h2 id="issues" className="font-semibold">
        {plural(issues.length, 'thing')} to look at
      </h2>
      <ul className="mt-3 divide-y divide-line rounded-lg border border-line bg-surface">
        {issues.map((issue) => (
          <li key={issue.id}>
            <details className="group">
              <summary className="grid cursor-pointer grid-cols-[4.5rem_minmax(0,1fr)_auto] items-baseline gap-x-3 px-5 py-3 text-sm hover:bg-raised">
                <span className={`font-medium ${severityStyles[issue.severity]}`}>{severityLabels[issue.severity]}</span>
                <span className="min-w-0">
                  {issue.column && <span className="font-medium">{issue.column}: </span>}
                  {issue.title}
                </span>
                <span className="font-mono text-muted tabular-nums">
                  {count(issue.affected)} ({percent(issue.affected, issue.total)})
                </span>
              </summary>
              <div className="grid gap-3 px-5 pt-1 pb-5 text-sm sm:pl-[6.5rem]">
                <p className="max-w-2xl leading-relaxed text-muted">
                  {issue.explanation}
                  {issue.kind === 'heuristic' && ' This is a rule of thumb, so check it against what you know.'}
                </p>
                {issue.examples.length > 0 && (
                  <ul className="flex flex-wrap gap-2" aria-label="Examples">
                    {issue.examples.map((example) => (
                      <li key={example.row} className="max-w-full truncate rounded bg-raised px-2 py-1 whitespace-pre">
                        <span className="text-muted">Row {count(example.row)}</span> {example.value}
                      </li>
                    ))}
                  </ul>
                )}
                {issue.fixes.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {issue.fixes.map(({ label, operation }) => (
                      <Button
                        key={label}
                        variant="secondary"
                        onClick={() => {
                          onFix(operation);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      >
                        {label}…
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}
