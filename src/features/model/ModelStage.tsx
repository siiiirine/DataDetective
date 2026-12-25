import { useSearch } from '@tanstack/react-router';
import { useState } from 'react';
import type { ModelConfig } from '@/core/modelling';
import { usePart, useSession } from '@/session/session';
import { limitsNow } from '@/session/settings';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { ViewSwitch } from '@/ui/ViewSwitch';
import { dataWorker } from '@/workers/clients';
import { Groups } from './Groups';
import { Predict } from './Predict';
import { Runs } from './Runs';

const views = { predict: 'Predict', groups: 'Groups and odd rows', runs: 'Runs' };

export function ModelStage() {
  const { version } = useSession((s) => s.open!.overview);
  const [view, setView] = useState<keyof typeof views>('predict');
  const [reuse, setReuse] = useState<{ config: ModelConfig; at: number } | null>(null);
  const { target } = useSearch({ from: '/project/$id/model' });
  const part = usePart();
  const query = useQuery(JSON.stringify([version, part]), async (options) => {
    const [profiles, exploration] = await Promise.all([dataWorker.call('profile', null, options), dataWorker.call('explore', { seed: 1, part, ...limitsNow() }, options)]);
    return { profiles, exploration };
  });
  if (query.error) return <ErrorNotice error={query.error} />;
  if (!query.data || query.stale) return <ProgressNotice progress={query.progress ?? { label: 'Reading the columns', fraction: null }} />;
  const { profiles, exploration } = query.data;
  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-5">
      <ViewSwitch views={views} view={view} onChange={setView} />
      {/* Kept while hidden, so that switching views does not discard a trained model. */}
      <div hidden={view !== 'predict'} className={view === 'predict' ? 'grid grid-cols-[minmax(0,1fr)] gap-5' : ''}>
        <Predict key={`${version}:${reuse?.at ?? 0}`} profiles={profiles} exploration={exploration} start={reuse?.config ?? null} wanted={target ?? null} />
      </div>
      {view === 'groups' && <Groups key={version} profiles={profiles} />}
      {view === 'runs' && (
        <Runs
          onReuse={(config) => {
            setReuse({ config, at: Date.now() });
            setView('predict');
          }}
        />
      )}
    </div>
  );
}
