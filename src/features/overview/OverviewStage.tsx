import { Link } from '@tanstack/react-router';
import { ArrowRight, CircleAlert, CircleCheck, Info, Presentation, FileText, TriangleAlert } from 'lucide-react';
import type { Finding } from '@/core/finding';
import { chartFor } from '@/engine/chartFor';
import type { Exploration } from '@/engine/explore';
import type { ColumnProfile } from '@/engine/profile';
import type { Issue, QualityReport } from '@/engine/quality';
import { suggestQuestions } from '@/engine/questions';
import { usePart, useSession } from '@/session/session';
import { limitsNow } from '@/session/settings';
import { LiveChart } from '@/ui/chart/LiveChart';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { count, date, number, percent, plural } from '@/ui/format';
import { MiniBars } from '@/ui/MiniBars';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

const link = 'text-action underline underline-offset-4';
const kindNames = { number: ['number', 'numbers'], category: ['category', 'categories'], date: ['date', 'dates'], boolean: ['yes/no column', 'yes/no columns'], text: ['free text', 'free texts'] } as const;

/** What someone needs to know first, from calculations that every other stage can show in full. */
export function OverviewStage() {
  const { project, overview } = useSession((s) => s.open!);
  const part = usePart();
  const profile = useQuery(overview.version, (options) => dataWorker.call('profile', null, options));
  const quality = useQuery(overview.version, (options) => dataWorker.call('quality', null, options));
  const explored = useQuery(JSON.stringify([overview.version, part]), (options) => dataWorker.call('explore', { seed: 1, part, ...limitsNow() }, options));
  const id = project.id;
  const error = profile.error ?? quality.error;
  if (error) return <ErrorNotice error={error} />;
  if (!profile.data || !quality.data || profile.stale || quality.stale) return <ProgressNotice progress={{ label: 'Getting to know the data', fraction: null }} />;

  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-10">
      <div className="grid gap-x-12 gap-y-8 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Summary profiles={profile.data} rows={overview.rows} />
        <Attention quality={quality.data} id={id} />
      </div>
      {explored.error ? (
        <ErrorNotice error={explored.error} />
      ) : !explored.data || explored.stale ? (
        <ProgressNotice progress={explored.progress ?? { label: 'Comparing columns', fraction: null }} />
      ) : (
        <>
          <StandsOut result={explored.data} id={id} />
          <Questions result={explored.data} profiles={profile.data} id={id} />
        </>
      )}
      <Columns profiles={profile.data} id={id} />
      <section aria-labelledby="share" className="flex flex-wrap items-center justify-between gap-5 rounded-lg bg-action px-6 py-6 text-action-ink">
        <div className="max-w-xl">
          <h2 id="share" className="text-xl font-semibold">
            Ready to show someone?
          </h2>
          <p className="mt-1 text-sm leading-relaxed">Slides and a report are already filled in with the charts and figures of this project.</p>
        </div>
        <p className="flex flex-wrap gap-3 text-sm font-medium">
          <Link to="/project/$id/report" params={{ id }} search={{ view: 'slides' }} className="inline-flex min-h-10 items-center gap-2 rounded-md bg-action-ink px-4 text-action hover:opacity-85">
            <Presentation size={17} aria-hidden /> See the slides
          </Link>
          <Link to="/project/$id/report" params={{ id }} className="inline-flex min-h-10 items-center gap-2 rounded-md border border-action-ink/40 px-4 hover:border-action-ink">
            <FileText size={17} aria-hidden /> Read the report
          </Link>
        </p>
      </section>
    </div>
  );
}

function Summary({ profiles, rows }: { profiles: ColumnProfile[]; rows: number }) {
  const kinds = Object.entries(kindNames).flatMap(([kind, [one, many]]) => ((n) => (n ? [`${n} ${n === 1 ? one : many}`] : []))(profiles.filter((p) => p.kind === kind).length));
  const cells = rows * profiles.length;
  const missing = profiles.reduce((s, p) => s + p.missing, 0);
  const worst = profiles.reduce((a, b) => (b.missing > a.missing ? b : a));
  const dated = profiles.find((p) => p.dates);
  const target = profiles.find((p) => p.roles.some((r) => r.role === 'target'));
  const identifier = profiles.find((p) => p.roles.some((r) => r.role === 'identifier'));
  const joined = kinds.length > 1 ? `${kinds.slice(0, -1).join(', ')} and ${kinds.at(-1)}` : kinds[0];
  return (
    <section aria-labelledby="summary">
      <h2 id="summary" className="text-3xl leading-tight font-semibold tracking-tight sm:text-4xl">
        {plural(rows, 'row')} with {joined}.
      </h2>
      <p className="mt-4 max-w-2xl text-lg leading-relaxed text-muted">
        {missing === 0 ? 'No cell is empty.' : `${percent(missing, cells)} of the cells are empty, most of them in ${worst.name}.`}
        {dated?.dates && ` ${dated.name} runs from ${date(dated.dates.min)} to ${date(dated.dates.max)}.`}
        {identifier && ` ${identifier.name} looks like an identifier.`}
        {target && ` ${target.name} may be an outcome worth explaining or predicting.`}
      </p>
    </section>
  );
}

const icons = { high: <CircleAlert size={18} aria-hidden className="mt-0.5 shrink-0 text-bad" />, medium: <TriangleAlert size={18} aria-hidden className="mt-0.5 shrink-0 text-warn" />, low: <Info size={18} aria-hidden className="mt-0.5 shrink-0 text-data" />, info: <Info size={18} aria-hidden className="mt-0.5 shrink-0 text-data" /> };
const severities: Record<Issue['severity'], string> = { high: 'High', medium: 'Medium', low: 'Low', info: 'Note' };

function Attention({ quality, id }: { quality: QualityReport; id: string }) {
  const malformed = useSession((s) => s.open!.report.malformedCount);
  const shown = quality.issues.slice(0, 3);
  return (
    <section aria-labelledby="attention" className="self-start rounded-lg border border-line bg-surface p-5">
      <h2 id="attention" className="text-lg font-semibold">
        {quality.issues.length + malformed === 0 ? 'Nothing needs attention' : 'Check first'}
      </h2>
      {shown.length + malformed === 0 && (
        <p className="mt-2 flex gap-2.5 text-sm">
          <CircleCheck size={18} aria-hidden className="shrink-0 text-good" /> The quality checks found no problems.
        </p>
      )}
      <ul className="mt-3 grid gap-3 text-sm">
        {malformed > 0 && (
          <li className="flex gap-2.5">
            {icons.medium}
            <span>
              <span className="sr-only">Medium: </span>
              {plural(malformed, 'row')} of the file {malformed === 1 ? 'has' : 'have'} too few or too many cells.{' '}
              <Link to="/project/$id/data" params={{ id }} className={link}>
                See how {malformed === 1 ? 'it was' : 'they were'} read
              </Link>
            </span>
          </li>
        )}
        {shown.map((issue) => (
          <li key={issue.id} className="flex gap-2.5">
            {icons[issue.severity]}
            <span>
              <span className="sr-only">{severities[issue.severity]}: </span>
              {issue.column && <span className="font-medium">{issue.column}: </span>}
              {issue.title} <span className="text-muted">({count(issue.affected)} of {count(issue.total)})</span>
            </span>
          </li>
        ))}
      </ul>
      {quality.issues.length > 0 && (
        <Link to="/project/$id/clean" params={{ id }} className={`${link} mt-4 inline-block text-sm`}>
          {quality.issues.length > shown.length ? `See all ${quality.issues.length} and fix them` : 'Look at them and fix them'}
        </Link>
      )}
    </section>
  );
}

function strength(f: Finding): string | null {
  if (f.effect?.name === 'Epsilon squared') return `Accounts for about ${percent(Math.max(0, f.effect.value))} of the variation, by rank`;
  // Correlations have agreed names for their size. Other effects are not on the same scale.
  if (!f.effect || !/Spearman|Pearson/.test(f.effect.name)) return null;
  const size = Math.abs(f.effect.value);
  return size < 0.3 ? 'Weak' : size < 0.6 ? 'Moderate' : 'Strong';
}

function StandsOut({ result, id }: { result: Exploration; id: string }) {
  const { columns } = useSession((s) => s.open!.overview);
  const findings = result.discoveries.slice(0, 4).map((key) => result.findings.find((f) => f.id === key)!);
  return (
    <section aria-labelledby="stands-out">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="stands-out" className="text-2xl font-semibold">
          {findings.length ? 'What stands out' : 'Nothing stands out'}
        </h2>
        {result.discoveries.length > findings.length && (
          <Link to="/project/$id/explore" params={{ id }} className={`${link} text-sm`}>
            All {result.discoveries.length} discoveries
          </Link>
        )}
      </div>
      {findings.length === 0 && <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">These columns show no clear pattern by the methods used. That is a result too.</p>}
      <ul className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-5 xl:grid-cols-2">
        {findings.map((f) => (
          <li key={f.id} className="min-w-0 rounded-lg border border-line bg-surface p-5">
            <h3 className="font-display text-lg leading-snug font-semibold first-letter:uppercase">{f.title}</h3>
            <p className="mt-1 text-sm text-muted">
              {[strength(f), f.effect && `${f.effect.name} ${number(Number(f.effect.value.toPrecision(2)))}`, f.test ? 'tested, and unlikely to be chance alone' : 'not tested, a rule of thumb'].filter(Boolean).join(' · ')}
            </p>
            <div className="mt-4">
              <LiveChart spec={chartFor(f, columns)} height={260} compact />
            </div>
          </li>
        ))}
      </ul>
      {findings.length > 0 && <p className="mt-3 text-sm text-muted">A relationship between two columns does not show that one causes the other.</p>}
    </section>
  );
}

function Questions({ result, profiles, id }: { result: Exploration; profiles: ColumnProfile[]; id: string }) {
  const questions = suggestQuestions(result, profiles, 5);
  if (!questions.length) return null;
  return (
    <section aria-labelledby="questions">
      <h2 id="questions" className="text-2xl font-semibold">
        Questions worth asking next
      </h2>
      <ul className="mt-3 divide-y divide-line border-y border-line">
        {questions.map((q) => (
          <li key={q.question}>
            <Link to="/project/$id/investigate" params={{ id }} className="group flex items-center justify-between gap-4 py-3.5">
              <span className="min-w-0">
                <span className="block font-medium">{q.question}</span>
                <span className="text-sm text-muted">{q.why}</span>
              </span>
              <ArrowRight size={18} aria-hidden className="shrink-0 text-muted transition-transform duration-200 group-hover:translate-x-1 group-hover:text-ink" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const columnsShown = 12;
function Columns({ profiles, id }: { profiles: ColumnProfile[]; id: string }) {
  return (
    <section aria-labelledby="columns">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="columns" className="text-2xl font-semibold">
          The columns
        </h2>
        <Link to="/project/$id/data" params={{ id }} className={`${link} text-sm`}>
          {profiles.length > columnsShown ? `All ${profiles.length} in the table` : 'Open the table'}
        </Link>
      </div>
      <ul className="mt-4 grid grid-cols-2 gap-x-6 gap-y-6 md:grid-cols-3 xl:grid-cols-4">
        {profiles.slice(0, columnsShown).map((p) => {
          const counts = p.histogram?.counts ?? p.top?.slice(0, 12).map((t) => t.count) ?? [];
          return (
            <li key={p.name} className="min-w-0 border-t border-line pt-3">
              <h3 className="truncate text-sm font-medium" title={p.name}>
                {p.name}
              </h3>
              {counts.length > 0 && p.kind !== 'text' ? (
                <div className="mt-2">
                  <MiniBars counts={counts} height={40} label={`Shape of ${p.name}`} />
                </div>
              ) : (
                <p className="mt-2 h-10 truncate text-sm text-muted">{p.top?.[0]?.value ?? 'No values'}</p>
              )}
              <p className="mt-1.5 truncate text-xs text-muted">
                {p.numeric?.count ? `${number(p.numeric.min)} to ${number(p.numeric.max)}` : p.dates ? `${date(p.dates.min)} to ${date(p.dates.max)}` : p.kind === 'text' ? plural(p.distinct, 'different text') : p.top?.slice(0, 3).map((t) => t.value).join(', ')}
                {p.missing > 0 && ` · ${percent(p.missing, p.rows)} empty`}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
