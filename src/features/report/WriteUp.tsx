import { Link } from '@tanstack/react-router';
import { dataDictionary, dictionaryCsv, writeUp } from '@/engine/writeup';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { CopyButton } from '@/ui/CopyButton';
import { download } from '@/ui/download';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { TextInput } from '@/ui/form';
import { count } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';
import { version as appVersion } from '../../../package.json';

/** Sentences and a data dictionary for a thesis or paper. */
export function WriteUp() {
  const { project, overview } = useSession((s) => s.open!);
  const update = useSession((s) => s.update);
  const { data, error, stale } = useQuery(overview.version, async (options) => {
    const [totals, profiles] = await Promise.all([dataWorker.call('totals', null, options), dataWorker.call('profile', null, options)]);
    return { totals, profiles };
  });
  if (error) return <ErrorNotice error={error} />;
  if (!data || stale) return <ProgressNotice progress={{ label: 'Collecting the results', fraction: null }} />;
  const passages = writeUp({ project, totals: data.totals, version: overview.version, appVersion });
  const rows = dataDictionary(data.profiles, project.descriptions);
  const tested = passages.length > 3;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-10">
      <section aria-labelledby="sentences">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-2xl">
            <h2 id="sentences" className="text-2xl font-semibold">
              Sentences for your text
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">Statistics follow the style of the APA. Treat these as notes: say in your own words what the results mean for your question, and follow the rules of your course or journal.</p>
          </div>
          <CopyButton text={passages.map((p) => `${p.title}\n${p.text}`).join('\n\n')}>Copy everything</CopyButton>
        </div>
        <ul className="mt-5 divide-y divide-line border-y border-line">
          {passages.map((p) => (
            <li key={p.id} className="grid grid-cols-[minmax(0,1fr)] gap-x-8 gap-y-2 py-5 lg:grid-cols-[14rem_minmax(0,1fr)_auto] lg:items-start">
              <h3 className="font-medium">{p.title}</h3>
              <div className="max-w-2xl leading-relaxed wrap-anywhere">
                <p>{p.text}</p>
                {p.outdated && <p className="mt-2 text-sm text-warn">The data has changed since this test. Run it again under Investigate before you use it.</p>}
              </div>
              <CopyButton text={p.text}>
                Copy<span className="sr-only">: {p.title}</span>
              </CopyButton>
            </li>
          ))}
        </ul>
        {!tested && (
          <p className="mt-4 text-sm">
            Results appear here once you record a test under{' '}
            <Link to="/project/$id/investigate" params={{ id: project.id }} className="text-action underline underline-offset-4">
              Investigate
            </Link>
            .
          </p>
        )}
      </section>
      <section aria-labelledby="dictionary">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="max-w-2xl">
            <h2 id="dictionary" className="text-2xl font-semibold">
              Data dictionary
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted">Says what every column means. Add descriptions and units once, and they are kept with the project and shown in the report.</p>
          </div>
          <Button variant="secondary" onClick={() => download(`${project.name} data dictionary.csv`, `\uFEFF${dictionaryCsv(rows)}`, 'text/csv')}>
            Save as CSV
          </Button>
        </div>
        <div role="region" aria-label="Columns and their meaning" tabIndex={0} className="mt-5 overflow-auto rounded-lg border border-line bg-surface text-sm">
          <table className="w-full min-w-3xl text-left">
            <thead className="bg-raised">
              <tr>
                {['Column', 'Type', 'What it means, with its unit', 'Values', 'Empty'].map((h) => (
                  <th key={h} scope="col" className="px-4 py-2 font-medium last:text-right">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} className="border-t border-line align-middle">
                  <th scope="row" className="px-4 py-2 font-medium">
                    {r.name}
                  </th>
                  <td className="px-4 py-2 text-muted">{r.type}</td>
                  <td className="px-4 py-2">
                    <TextInput
                      aria-label={`What ${r.name} means`}
                      maxLength={500}
                      defaultValue={r.description}
                      className="w-full min-w-56"
                      onBlur={(e) => {
                        const text = e.target.value.trim();
                        if (text !== r.description) void update((p) => ({ descriptions: Object.fromEntries([...Object.entries(p.descriptions).filter(([name]) => name !== r.name), ...(text ? [[r.name, text]] : [])]) as Record<string, string> }));
                      }}
                    />
                  </td>
                  <td className="max-w-80 px-4 py-2 text-muted">{r.values}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{count(r.missing)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
