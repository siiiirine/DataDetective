import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { storageStatus, type StorageStatus } from '@/storage/status';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Facts } from '@/ui/Facts';
import { Panel } from '@/ui/Panel';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useTask } from '@/ui/useTask';
import { dataWorker, pythonWorker } from '@/workers/clients';
import type { CallOptions } from '@/workers/protocol';

const ms = (value: number) => (value < 1000 ? `${Math.round(value)} ms` : `${(value / 1000).toFixed(1)} s`);
const size = (bytes: number) =>
  bytes < 1e5 ? 'Under 0.1 MB' :
  bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB`;

function CheckPanel<T>({
  title,
  description,
  job,
  children,
}: {
  title: string;
  description: string;
  job: (options: Required<CallOptions>) => Promise<T>;
  children: (value: T) => ReactNode;
}) {
  const { state, run, cancel } = useTask(job);
  const running = state.status === 'running';
  return (
    <Panel
      title={title}
      description={description}
      actions={
        running ? (
          <Button variant="secondary" onClick={cancel}>
            Cancel
          </Button>
        ) : (
          <Button onClick={() => void run()}>{state.status === 'idle' ? 'Run check' : 'Run again'}</Button>
        )
      }
    >
      {running && <ProgressNotice progress={state.progress} />}
      {state.status === 'error' && <ErrorNotice error={state.error} />}
      {state.status === 'success' && <div role="status">{children(state.value)}</div>}
    </Panel>
  );
}

export function SystemCheck() {
  const [storage, setStorage] = useState<StorageStatus | null>(null);
  useEffect(() => {
    let live = true;
    void storageStatus().then((status) => live && setStorage(status));
    return () => void (live = false);
  }, []);

  const benchmark = useCallback(
    (options: Required<CallOptions>) => dataWorker.call('benchmark', { rows: 1_000_000, seed: 7 }, options),
    [],
  );
  const python = useCallback((options: Required<CallOptions>) => pythonWorker.call('check', { seed: 7 }, options), []);

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">System check</h1>
      <p className="mt-2 max-w-2xl leading-relaxed text-muted">
        These checks use generated numbers, not your data. Results describe this device and browser.
      </p>
      <div className="mt-8 grid gap-4">
        <CheckPanel
          title="Large dataset handling"
          description="Builds one million rows and 20 columns in memory, then summarises, filters and sorts them. Uses about 170 MB of memory."
          job={benchmark}
        >
          {(r) => (
            <Facts
              items={[
                { label: 'Rows × columns', value: `${r.rows.toLocaleString('en')} × ${r.columns}` },
                { label: 'Memory', value: size(r.bytes) },
                { label: 'Summarise 16 columns', value: ms(r.summariseMs) },
                { label: 'Filter', value: ms(r.filterMs) },
                { label: 'Sort', value: ms(r.sortMs) },
              ]}
            />
          )}
        </CheckPanel>
        <CheckPanel
          title="Machine learning engine"
          description="Loads Python and scikit-learn, then trains two small models with known behaviour. The first run downloads about 35 MB from this site."
          job={python}
        >
          {(r) => (
            <Facts
              items={[
                { label: 'scikit-learn', value: r.scikitLearn },
                { label: 'Python', value: r.python },
                { label: 'Error against exact answer', value: r.regressionError.toExponential(1) },
                { label: 'Cross-validated accuracy', value: `${(r.crossValidatedAccuracy * 100).toFixed(1)}%` },
                { label: 'Load', value: ms(r.loadMs) },
                { label: 'Train', value: ms(r.runMs) },
              ]}
            />
          )}
        </CheckPanel>
        <Panel title="Local storage" description="Projects will be saved in this browser, on this device.">
          {storage ? (
            <Facts
              items={[
                { label: 'In use', value: storage.usedBytes === null ? 'Not reported' : size(storage.usedBytes) },
                { label: 'Available', value: storage.quotaBytes === null ? 'Not reported' : size(storage.quotaBytes) },
                {
                  label: 'Protection',
                  value: storage.persistent ? 'Kept until deleted' : 'Browser may clear it',
                },
              ]}
            />
          ) : (
            <p className="text-sm text-muted">Checking storage</p>
          )}
        </Panel>
      </div>
    </>
  );
}
