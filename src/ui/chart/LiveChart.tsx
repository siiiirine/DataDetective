import type { ChartSpec } from '@/engine/chart';
import { usePart, useSession } from '@/session/session';
import { ChartView } from '@/ui/chart/ChartView';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

export function LiveChart({ spec, height, use = 'explore', onPick, compact = false }: { spec: ChartSpec; height?: number; onPick?: (name: string) => void; use?: 'explore' | 'confirm'; compact?: boolean }) {
  const { version } = useSession((s) => s.open!.overview);
  const part = usePart(use);
  const query = useQuery(JSON.stringify([version, spec, part]), (options) => dataWorker.call('chart', { spec, part }, options));
  if (query.error) return <ErrorNotice error={query.error} />;
  if (!query.data) return <ProgressNotice progress={{ label: 'Drawing the chart', fraction: null }} />;
  return (
    <div className={query.stale ? 'opacity-60' : ''} aria-busy={query.stale}>
      <ChartView chart={query.data} onPick={onPick} compact={compact} {...(height ? { height } : {})} />
    </div>
  );
}
