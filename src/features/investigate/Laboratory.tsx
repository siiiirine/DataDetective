import { useCallback, useState } from 'react';
import type { Analysis } from '@/core/investigation';
import type { ColumnProfile } from '@/engine/profile';
import { usePart } from '@/session/session';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Panel } from '@/ui/Panel';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useTask } from '@/ui/useTask';
import { dataWorker } from '@/workers/clients';
import { AnalysisForm, firstAnalysis } from './AnalysisForm';
import { ResultView } from './ResultView';

/** Every test in the library, without recording anything. */
export function Laboratory({ profiles, onKeep }: { profiles: ColumnProfile[]; onKeep: (analysis: Analysis) => void }) {
  const [analysis, setAnalysis] = useState(() => firstAnalysis(profiles));
  const [ran, setRan] = useState<Analysis | null>(null);
  const part = usePart();
  const { state, run } = useTask(useCallback((options) => dataWorker.call('analyse', { analysis: analysis!, part }, options), [analysis, part]));
  if (!analysis) return <p className="rounded-lg border border-line bg-surface p-5 text-sm">No column can be tested. A test needs a number, category or yes/no column with more than one value.</p>;
  return (
    <>
      <Panel title="Statistics lab" description="Choose columns, and the methods that fit are listed with the safest first. Nothing here is recorded.">
        <AnalysisForm profiles={profiles} value={analysis} onChange={setAnalysis}>
          <Button onClick={() => (setRan(analysis), void run())}>Run the test</Button>
        </AnalysisForm>
      </Panel>
      {state.status === 'running' && <ProgressNotice progress={state.progress} />}
      {state.status === 'error' && <ErrorNotice error={state.error} />}
      {state.status === 'success' && (
        <section aria-label="Result" className="rounded-lg border border-line bg-surface p-5">
          <ResultView result={state.value} />
          <Button variant="secondary" className="mt-5" onClick={() => onKeep(ran!)}>
            Start an investigation from this
          </Button>
        </section>
      )}
    </>
  );
}
