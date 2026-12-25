import { Link, useParams } from '@tanstack/react-router';
import { verdictLabels } from '@/core/investigation';
import { bestModel, metrics, models } from '@/core/modelling';
import { forecastMethods, steps } from '@/core/series';
import { describeOperation } from '@/operations/apply';
import { useSession } from '@/session/session';
import { Panel } from '@/ui/Panel';
import { short } from '@/ui/format';

interface Moment {
  key: string;
  at: number;
  what: string;
  detail: string;
  stage: 'data' | 'investigate' | 'model' | 'time';
  earlier: boolean;
}

/** Everything recorded in the project, in the order it happened. */
export function Timeline() {
  const { id } = useParams({ from: '/project/$id' });
  const { project, overview } = useSession((s) => s.open!);
  const old = (version: string) => version !== overview.version;
  const moments: Moment[] = [
    { key: 'made', at: project.createdAt, what: 'Project started', detail: project.source.fileName, stage: 'data' as const, earlier: false },
    ...(project.holdout ? [{ key: 'held', at: project.holdout.createdAt, what: 'Rows held back', detail: `${Math.round(100 * project.holdout.share)}% of the rows, for checking ideas later`, stage: 'investigate' as const, earlier: false }] : []),
    ...project.investigations.flatMap((i) =>
      i.entries.map((e) => ({
        key: e.id,
        at: e.at,
        stage: 'investigate' as const,
        what: { test: 'Test', note: 'Note', hypothesis: 'Hypothesis changed', verdict: e.type === 'verdict' ? `Verdict: ${verdictLabels[e.verdict]}` : '' }[e.type],
        detail: `${i.question} ${e.type === 'test' ? e.interpretation : e.text}`,
        earlier: e.type === 'test' && old(e.finding.datasetVersion),
      })),
    ),
    ...project.experiments.map((r) => {
      const best = bestModel(r.results, r.config.metric);
      return { key: r.id, at: r.at, stage: 'model' as const, what: `Models for ${r.config.target}`, detail: best ? `${models[best.model].name} did best: ${metrics[r.config.metric].name} ${short(best.validation[r.config.metric]!.mean!)}, seed ${r.config.seed}` : '', earlier: old(r.datasetVersion) };
    }),
    ...project.experiments.flatMap((r) => (r.test ? [{ key: `${r.id}:test`, at: r.test.at, stage: 'model' as const, what: 'Final test', detail: `${models[r.test.model].name} for ${r.config.target}`, earlier: old(r.datasetVersion) }] : [])),
    ...project.forecasts.map((f) => ({ key: f.id, at: f.at, stage: 'time' as const, what: 'Forecast', detail: `${f.points.length} ${steps[f.step].many} of ${f.request.value ?? 'the number of rows'}, ${forecastMethods[f.method].name}`, earlier: old(f.datasetVersion) })),
  ].sort((a, b) => Number(b.key === 'made') - Number(a.key === 'made') || a.at - b.at);
  const stage = 'text-action underline underline-offset-4';

  return (
    <>
      <Panel title="Changes to the data" description="Each step can be undone or repeated under Clean. Results made before a change are marked below.">
        {project.history.length === 0 ? (
          <p className="text-sm">The data is as it was in the file.</p>
        ) : (
          <ol className="grid gap-1.5 text-sm">
            {project.history.map((op, i) => (
              <li key={i} className={i < project.applied ? '' : 'text-muted line-through'}>
                {i + 1}. {describeOperation(op)}
              </li>
            ))}
          </ol>
        )}
        <p className="mt-3 text-sm">
          <Link to="/project/$id/clean" params={{ id }} className={stage}>
            Open Clean
          </Link>
        </p>
      </Panel>
      <Panel title="What happened when">
        <ol className="divide-y divide-line">
          {moments.map((m) => (
            <li key={m.key} className="grid gap-x-6 gap-y-1 py-3 text-sm sm:grid-cols-[11rem_minmax(0,1fr)_6rem]">
              <time className="text-muted" dateTime={new Date(m.at).toISOString()}>
                {new Date(m.at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })}
              </time>
              <div className="min-w-0">
                <p className="font-medium">{m.what}</p>
                <p className="max-w-3xl leading-relaxed text-muted">{m.detail}</p>
                {m.earlier && <p className="text-warn">Made with an earlier version of the data</p>}
              </div>
              <Link to={`/project/$id/${m.stage}`} params={{ id }} aria-label={`Open ${m.stage === 'data' ? 'Data' : m.stage === 'time' ? 'Time' : m.stage === 'model' ? 'Model' : 'Investigate'}: ${m.what}`} className={`${stage} justify-self-start`}>
                Open
              </Link>
            </li>
          ))}
        </ol>
      </Panel>
    </>
  );
}
