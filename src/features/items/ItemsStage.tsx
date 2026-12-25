import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { readPack, type Pack } from '@/media/pack';
import { itemNames } from '@/session/stages';
import { useSession } from '@/session/session';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { useQuery } from '@/ui/useQuery';
import { ViewSwitch } from '@/ui/ViewSwitch';
import { Detail } from './Detail';
import { Gallery, type Selection } from './Gallery';
import { HealthView } from './Health';
import { MapView } from './Map';
import { Prepare } from './Prepare';

const views = { health: 'Health', gallery: 'Gallery', map: 'Map', prepare: 'Prepare' };

export function ItemsStage() {
  const { project, media } = useSession((s) => s.open!);
  const { data: pack, error } = useQuery(`${project.id} ${media?.size ?? 0}`, () => (media ? readPack(media) : Promise.resolve(null)));
  if (!project.media) {
    return (
      <p className="max-w-xl leading-relaxed">
        The rows of this project do not stand for images, signals or texts. To turn rows into signals or texts, open{' '}
        <Link to="/project/$id/data" params={{ id: project.id }} className="underline underline-offset-4">
          Data
        </Link>{' '}
        and choose “Read the rows as signals or texts”.
      </p>
    );
  }
  if (error) return <ErrorNotice error={error} />;
  if (!media) return <p className="max-w-xl leading-relaxed">This project came without previews, so the {itemNames[project.media.kind].toLowerCase()} cannot be shown. The measurements are all under Data, and every other stage works.</p>;
  if (!pack) return <div aria-hidden className="h-64 animate-pulse rounded-lg bg-raised" />;
  return <Items pack={pack} />;
}

function Items({ pack }: { pack: Pack }) {
  const [view, setView] = useState<keyof typeof views>('health');
  const [selection, setSelection] = useState<Selection | null>(null);
  const [open, setOpen] = useState<{ item: number; among: number[] } | null>(null);
  const prepared = useSession((s) => s.open!.project.prepared);
  const out = useMemo(() => new Set(prepared.out), [prepared.out]);
  const show = (items: number[], title: string) => {
    setSelection({ items, title });
    setView('gallery');
  };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <ViewSwitch views={views} view={view} onChange={setView} />
      <div key={view} className="arrive">
        {view === 'health' && <HealthView pack={pack} onShow={show} />}
        {view === 'gallery' && <Gallery key={selection?.title ?? ''} pack={pack} out={out} labels={prepared.labels} selection={selection} onClear={() => setSelection(null)} onOpen={(item, among) => setOpen({ item, among })} />}
        {view === 'map' && <MapView pack={pack} labels={prepared.labels} onOpen={(item) => setOpen({ item, among: [item] })} />}
        {view === 'prepare' && <Prepare pack={pack} onShow={show} />}
      </div>
      {open && <Detail pack={pack} item={open.item} among={open.among} onMove={(item) => setOpen({ ...open, item })} onClose={() => setOpen(null)} />}
    </div>
  );
}
