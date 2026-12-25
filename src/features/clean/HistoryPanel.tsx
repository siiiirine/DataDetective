import { Redo2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { toAppError, type AppError } from '@/core/errors';
import { dependence, describeOperation } from '@/operations/apply';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { download } from '@/ui/download';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { count } from '@/ui/format';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

export function HistoryPanel() {
  const { project, overview } = useSession((s) => s.open!);
  const { goTo, progress } = useSession();
  const { history, applied } = project;
  const busy = progress !== null;
  return (
    <aside aria-label="Changes" className="grid gap-5 rounded-lg border border-line bg-surface p-4 text-sm lg:sticky lg:top-4">
      <div>
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Changes</h2>
          <span className="flex gap-1">
            <button
              type="button"
              aria-label="Undo"
              disabled={busy || applied === 0}
              onClick={() => void goTo(applied - 1)}
              className="rounded p-2 text-muted enabled:hover:text-ink disabled:opacity-40"
            >
              <Undo2 size={18} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Redo"
              disabled={busy || applied === history.length}
              onClick={() => void goTo(applied + 1)}
              className="rounded p-2 text-muted enabled:hover:text-ink disabled:opacity-40"
            >
              <Redo2 size={18} aria-hidden />
            </button>
          </span>
        </div>
        {history.length === 0 ? (
          <p className="mt-2 text-muted">None yet. The original file is never changed, so every step can be undone.</p>
        ) : (
          <ol className="mt-2 grid gap-0.5">
            {['The original file', ...history.map(describeOperation)].map((text, i) => (
              <li key={i}>
                <button
                  type="button"
                  disabled={busy}
                  aria-current={i === applied ? 'step' : undefined}
                  onClick={() => void goTo(i)}
                  className={`w-full rounded px-2 py-1.5 text-left hover:bg-raised ${i === applied ? 'bg-raised font-medium' : ''} ${i > applied ? 'text-muted line-through' : ''}`}
                >
                  {text}
                  {i > 0 && i <= applied && dependence[history[i - 1]!.type] === 'fitted' && (
                    <span className="block text-xs font-normal text-muted">Learned from the whole column</span>
                  )}
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>
      <Comparison version={overview.version} />
      <ExportData name={project.name} />
    </aside>
  );
}

function Comparison({ version }: { version: string }) {
  const { data } = useQuery(version, (options) => dataWorker.call('totals', null, options));
  if (!data) return null;
  const rows = (['rows', 'columns', 'missing', 'unreadable'] as const).map((key) => ({ key, before: data.original[key], after: data.current[key] }));
  const names = { rows: 'Rows', columns: 'Columns', missing: 'Missing cells', unreadable: 'Unreadable cells' };
  return (
    <table className="w-full">
      <caption className="mb-1.5 text-left font-medium">Original and current</caption>
      <thead className="text-muted">
        <tr>
          <td />
          <th className="py-1 text-right font-normal">Original</th>
          <th className="py-1 text-right font-normal">Current</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(({ key, before, after }) => (
          <tr key={key} className="border-t border-line">
            <th scope="row" className="py-1.5 text-left font-normal text-muted">
              {names[key]}
            </th>
            <td className="text-right font-mono tabular-nums">{count(before)}</td>
            <td className={`text-right font-mono tabular-nums ${before === after ? '' : 'text-data'}`}>{count(after)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ExportData({ name }: { name: string }) {
  const [protect, setProtect] = useState(true);
  const [error, setError] = useState<AppError | null>(null);
  const save = () =>
    dataWorker.call('exportCsv', { protect }).then(
      (csv) => {
        download(`${name}-cleaned.csv`, `\uFEFF${csv}`, 'text/csv');
        setError(null);
      },
      (problem: unknown) => setError(toAppError(problem)),
    );
  return (
    <div className="grid gap-2.5">
      <Button variant="secondary" onClick={() => void save()}>
        Export current data as CSV
      </Button>
      <label className="flex items-start gap-2 text-xs text-muted">
        <input type="checkbox" className="mt-0.5 accent-action" checked={protect} onChange={(e) => setProtect(e.target.checked)} />
        Put an apostrophe before text that a spreadsheet would run as a formula
      </label>
      {error && <ErrorNotice error={error} />}
    </div>
  );
}
