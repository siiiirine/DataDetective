import { useState } from 'react';
import { useSession } from '@/session/session';
import { Field, Select } from '@/ui/form';
import { Panel } from '@/ui/Panel';
import { plural } from '@/ui/format';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';
import { ProfileSide } from './ProfileSide';

/** Shows what cleaning did to each column, next to the original. */
export function ChangedColumns() {
  const { version } = useSession((s) => s.open!.overview);
  const applied = useSession((s) => s.open!.project.applied);
  const query = useQuery(version, (options) => dataWorker.call('compare', null, options));
  const [chosen, setChosen] = useState('');
  if (applied === 0 || !query.data || query.stale) return null;
  const changes = query.data;
  if (changes.length === 0) return null;
  const shown = changes.find((c) => c.name === chosen) ?? changes[0]!;
  return (
    <Panel title="Original and cleaned" description={`${plural(changes.length, 'column')} differ from the file, including through removed rows.`}>
      <Field label="Changed column">
        <Select className="max-w-72" value={shown.name} onChange={(e) => setChosen(e.target.value)}>
          {changes.map((c) => (
            <option key={c.name}>{c.name}</option>
          ))}
        </Select>
      </Field>
      <div className="mt-5 grid gap-6 text-sm sm:grid-cols-2">
        {shown.before ? <ProfileSide title="Original" profile={shown.before} /> : <p className="text-muted">Not in the original file. It was created here.</p>}
        {shown.after ? <ProfileSide title="Cleaned" profile={shown.after} /> : <p className="text-muted">Removed. The original file still has it.</p>}
      </div>
    </Panel>
  );
}
