import { useState } from 'react';
import { defaultChart, type ChartSpec } from '@/engine/chart';
import type { Exploration } from '@/engine/explore';
import { usePart, useSession } from '@/session/session';
import { limitsNow } from '@/session/settings';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { ViewSwitch } from '@/ui/ViewSwitch';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';
import { ChartBuilder } from './ChartBuilder';
import { Discoveries } from './Discoveries';
import { Relationships } from './Relationships';
import { SummaryTable } from './SummaryTable';
import { Variables } from './Variables';

const views = { discoveries: 'Discoveries', variables: 'Variables', relationships: 'Relationships', chart: 'Chart builder', table: 'Summary table' };
type View = keyof typeof views;

export function ExploreStage() {
  const { version, columns } = useSession((s) => s.open!.overview);
  const [view, setView] = useState<View>('discoveries');
  const [seed, setSeed] = useState(1);
  const [chosen, setSpec] = useState<ChartSpec | null>(null);
  const part = usePart();
  const result = useQuery(JSON.stringify([version, seed, part]), (options) => dataWorker.call('explore', { seed, part, ...limitsNow() }, options));

  // A cleaning step may have removed or renamed a column since the chart was chosen.
  const exists = (name: string | null) => name === null || columns.some((c) => c.name === name);
  const spec = chosen && [chosen.x, chosen.y, chosen.color].every(exists) ? chosen : defaultChart(columns.slice(0, 1));
  const openChart = (next: ChartSpec) => {
    setSpec(next);
    setView('chart');
    window.scrollTo({ top: 0 });
  };

  const waiting = result.error ? (
    <ErrorNotice error={result.error} />
  ) : (
    <ProgressNotice progress={result.progress ?? { label: 'Comparing columns', fraction: null }} />
  );
  const withResult = (show: (data: Exploration) => React.ReactNode) => (result.data && !result.stale ? show(result.data) : waiting);

  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-5">
      <ViewSwitch views={views} view={view} onChange={setView} />
      {view === 'discoveries' && withResult((data) => <Discoveries result={data} onChart={openChart} onResample={() => setSeed((s) => s + 1)} />)}
      {view === 'variables' && <Variables onChart={openChart} />}
      {view === 'relationships' && withResult((data) => <Relationships result={data} onChart={openChart} />)}
      {view === 'table' && <SummaryTable />}
      {view === 'chart' && <ChartBuilder spec={spec} onChange={setSpec} />}
    </div>
  );
}
