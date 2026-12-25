import { useSession } from '@/session/session';
import { Facts } from '@/ui/Facts';
import { Field, TextArea } from '@/ui/form';
import { bytes, count, date } from '@/ui/format';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

const kinds = { number: 'number', category: 'category', date: 'date', text: 'text', boolean: 'yes/no' };

/** Where the data comes from, what is in it, and the fingerprint that identifies the exact file. */
export function AboutPanel() {
  const { project, overview, report } = useSession((s) => s.open!);
  const update = useSession((s) => s.update);
  const { data: profiles } = useQuery(overview.version, (options) => dataWorker.call('profile', null, options));
  const types = Object.entries(kinds).flatMap(([kind, label]) => ((n) => (n > 0 ? [`${n} ${label}`] : []))(overview.columns.filter((c) => c.kind === kind).length));
  const withRole = (role: string) => profiles?.filter((p) => p.roles.some((r) => r.role === role)).map((p) => p.name) ?? [];
  const spans = profiles?.flatMap((p) => (p.dates ? [`${p.name}: ${date(p.dates.min)} to ${date(p.dates.max)}`] : [])) ?? [];
  const row = (label: string, value: string) =>
    value && (
      <div>
        <dt className="text-muted">{label}</dt>
        <dd className="mt-0.5 break-words">{value}</dd>
      </div>
    );
  return (
    <details className="rounded-lg border border-line bg-surface">
      <summary className="cursor-pointer px-5 py-3 text-sm">
        <span className="font-medium">About this dataset</span>
        <span className="ml-3 text-muted">{types.join(', ')}</span>
      </summary>
      <div className="grid gap-5 border-t border-line p-5 text-sm">
        <Facts
          items={[
            { label: 'File size', value: bytes(project.source.bytes) },
            { label: 'Format', value: report.format.toUpperCase() },
            { label: 'In memory', value: bytes(overview.bytes) },
            { label: 'Cells', value: count(overview.rows * overview.columns.length) },
          ]}
        />
        <dl className="grid gap-x-8 gap-y-3 md:grid-cols-2">
          {row('File', project.source.fileName)}
          {row('Dates', spans.join('; '))}
          {row('Might be worth predicting', withRole('target').join(', '))}
          {row('Look like identifiers', withRole('identifier').join(', '))}
          <div className="md:col-span-2">
            <dt className="text-muted">Fingerprint of the file (SHA-256)</dt>
            <dd className="mt-0.5 font-mono text-xs break-all">{project.source.sha256}</dd>
            <dd className="mt-1 text-xs text-muted">Two files with the same fingerprint are identical. Settings and changes have their own: {overview.version}.</dd>
          </div>
        </dl>
        <Field label="Source and licence" hint="Shown in the report. Say where the data is from and whether you may share it.">
          <TextArea rows={2} maxLength={1000} defaultValue={project.origin} onBlur={(e) => void update(() => ({ origin: e.target.value }))} />
        </Field>
      </div>
    </details>
  );
}
