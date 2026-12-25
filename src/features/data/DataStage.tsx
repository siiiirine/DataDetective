import { useState } from 'react';
import { useSession } from '@/session/session';
import { AboutPanel } from './AboutPanel';
import { ColumnPanel } from './ColumnPanel';
import { CombinePanel } from './CombinePanel';
import { FromTable } from './FromTable';
import { ImportPanel } from './ImportPanel';
import { DataTable } from './DataTable';

export function DataStage() {
  const { project, overview } = useSession((s) => s.open!);
  const [selected, setSelected] = useState<string | null>(null);
  const column = overview.columns.find((c) => c.name === selected) ?? overview.columns[0]!;

  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="grid gap-2">
        <AboutPanel key={overview.version} />
        <ImportPanel />
        <CombinePanel key={`combine ${project.id} ${overview.version}`} />
        <FromTable key={`${project.id} ${overview.version}`} />
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <DataTable selected={column.name} onSelect={setSelected} />
        <ColumnPanel name={column.name} />
      </div>
    </div>
  );
}
