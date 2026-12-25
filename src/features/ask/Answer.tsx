import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useMemo, type ReactNode } from 'react';
import { analysisSchema, type Analysis } from '@/core/investigation';
import { bestModel, metrics, models } from '@/core/modelling';
import { recommendMethods } from '@/engine/analyse';
import { describePlan, type AskPlan } from '@/engine/ask';
import { defaultChart, type ChartData } from '@/engine/chart';
import { figureMeasures, maxFigureGroups, type Figure } from '@/engine/figure';
import { readRun } from '@/engine/modelReading';
import type { ColumnProfile } from '@/engine/profile';
import { statistics } from '@/engine/report';
import { pointsOf, timeChart } from '@/engine/seriesCharts';
import { completeFilters } from '@/ui/FilterEditor';
import { usePart, useSession } from '@/session/session';
import { limitsNow } from '@/session/settings';
import { methods, type MethodId } from '@/stats/methods';
import { Button } from '@/ui/Button';
import { ChartView } from '@/ui/chart/ChartView';
import { LiveChart } from '@/ui/chart/LiveChart';
import { DataTable } from '@/ui/DataTable';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Facts } from '@/ui/Facts';
import { count, date, number, percent, plural, short } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery, type Query } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

interface Props {
  plan: AskPlan;
  profiles: ColumnProfile[];
  question: string;
}
const link = 'text-action underline underline-offset-4';

export function Answer(props: Props) {
  const part = usePart();
  return (
    <section aria-label="Answer" className="grid grid-cols-[minmax(0,1fr)] gap-5 rounded-lg border border-line bg-surface p-5">
      <h2 className="text-lg font-semibold">{describePlan(props.plan)}</h2>
      <Body {...props} />
      {part && <p className="border-l-2 border-line pl-3 text-sm text-muted">Rows held back for checking are not part of this answer.</p>}
    </section>
  );
}

function Body(props: Props) {
  switch (props.plan.operation) {
    case 'figure':
      return <FigureAnswer {...props} />;
    case 'compare':
      return (
        <>
          <FigureAnswer {...props} plan={{ ...props.plan, operation: 'figure' }} />
          {props.plan.filters.length > 0 ? <p className="text-sm text-muted">Whether the difference could be chance is only tested when all rows are used.</p> : <TestAnswer {...props} />}
        </>
      );
    case 'relation':
      return <TestAnswer {...props} />;
    case 'distribution':
      return <Spread {...props} />;
    case 'related':
      return <Related {...props} />;
    case 'trend':
      return <Trend {...props} />;
    case 'missing':
      return <Missing {...props} />;
    case 'unusual':
    case 'duplicates':
    case 'quality':
      return <Issues {...props} />;
    case 'predict':
      return <Predict {...props} />;
    case 'model':
      return <LastModel />;
  }
}

function Loaded<T>({ query, children }: { query: Query<T>; children: (data: T) => ReactNode }) {
  if (query.error) return <ErrorNotice error={query.error} />;
  return query.data !== null && !query.stale ? children(query.data) : <ProgressNotice progress={query.progress ?? { label: 'Calculating', fraction: null }} />;
}

function FigureAnswer({ plan }: Props) {
  const { version } = useSession((s) => s.open!.overview);
  const part = usePart();
  const request = { measure: plan.measure, column: plan.column, by: plan.other, filters: completeFilters(plan.filters) };
  const query = useQuery(JSON.stringify([version, part, request]), (options) => dataWorker.call('figure', { request, part }, options));
  return <Loaded query={query}>{(f) => <FigureResult figure={f} plan={plan} />}</Loaded>;
}

function FigureResult({ figure: f, plan }: { figure: Figure; plan: AskPlan }) {
  const name = `${figureMeasures[plan.measure]}${plan.column ? ` of ${plan.column}` : ''}`;
  const groups = f.groups?.slice(0, maxFigureGroups);
  const chart = useMemo((): ChartData | null => {
    if (!groups || groups.length < 2) return null;
    const drawn = groups.slice(0, 20);
    return {
      title: `${name} for each ${plan.other}`, xLabel: plan.other!, yLabel: name, rowsUsed: f.rows, rowsTotal: f.total,
      shape: { kind: 'bars', labels: drawn.map((g) => g.label), series: [{ name, values: drawn.map((g) => g.value) }] },
      notes: groups.length > drawn.length ? [`The ${drawn.length} largest of ${f.groups!.length} groups are drawn.`] : [],
      table: { columns: [plan.other!, name, 'Rows'], rows: groups.map((g) => [g.label, g.value, g.rows]) },
    };
  }, [groups, f, name, plan.other]);
  const small = groups?.filter((g) => g.rows < 10).length ?? 0;
  return (
    <>
      <div role="status">
        {f.value === null ? (
          <p>No row fits these conditions, so there is nothing to calculate.</p>
        ) : (
          <p>
            {groups && <span className="text-muted">All groups together: </span>}
            <strong className="text-2xl font-semibold tabular-nums">{number(f.value)}</strong>
            {plan.measure === 'count' && f.matching < f.total && <span className="text-muted"> of {count(f.total)} rows, or {percent(f.value, f.total)}</span>}
          </p>
        )}
        <p className="mt-1 text-sm text-muted">
          {plan.measure === 'count' ? '' : `From ${plural(f.rows, 'row')} with a value. `}
          {f.leftOut > 0 && `${plural(f.leftOut, 'row')} without a value ${f.leftOut === 1 ? 'was' : 'were'} left out. `}
          {plan.measure !== 'count' && f.matching < f.total && `${count(f.matching)} of ${count(f.total)} rows fit the conditions.`}
        </p>
      </div>
      {chart && <ChartView chart={chart} height={340} />}
      {groups && f.rows > 0 && (
        <div>
          <DataTable label="Figures by group" columns={[plan.other!, name, 'Rows']} rows={groups.map((g) => [g.label, g.value, count(g.rows)])} />
          {small > 0 && plan.measure !== 'count' && <p className="mt-2 text-sm text-muted">{plural(small, 'group')} with fewer than 10 rows: {small === 1 ? 'its figure depends' : 'their figures depend'} on a few values.</p>}
        </div>
      )}
    </>
  );
}

function TestAnswer({ plan, profiles, question }: Props) {
  const { version, columns } = useSession((s) => s.open!.overview);
  const update = useSession((s) => s.update);
  const navigate = useNavigate();
  const { id } = useParams({ from: '/project/$id' });
  const part = usePart();
  const a = profiles.find((p) => p.name === plan.column)!;
  const b = profiles.find((p) => p.name === plan.other)!;
  const dates = a.kind === 'date' || b.kind === 'date';
  // The method expects the number first when a number meets groups.
  const [outcome, other] = b.kind === 'number' && a.kind !== 'number' ? [b, a] : [a, b];
  const best = dates ? undefined : recommendMethods(outcome.kind, other.kind, other.distinct)[0];
  const analysis: Analysis | null = best ? analysisSchema.parse({ method: best.method, outcome: outcome.name, others: [other.name] }) : null;
  const query = useQuery(JSON.stringify([version, part, analysis]), async (options) => (analysis ? dataWorker.call('analyse', { analysis, part }, options) : 'none'));
  const keep = async () => {
    const item = { id: crypto.randomUUID(), createdAt: Date.now(), question, hypothesis: '', verdict: 'open' as const, start: analysis, entries: [] };
    await update((p) => ({ investigations: [...p.investigations, item] }));
    await navigate({ to: '/project/$id/investigate', params: { id } });
  };
  return (
    <>
      <Loaded query={query}>
        {(r) =>
          r === 'none' ? (
            <p>No test compares {dates ? 'dates' : 'these'} directly. The chart shows how they go together.</p>
          ) : (
            <div>
              <p className="max-w-3xl leading-relaxed">{r.interpretation}</p>
              <p className="mt-2 text-sm text-muted">
                {methods[r.finding.method.id as MethodId].name}. {best!.reason} {statistics(r.finding)}
              </p>
              {r.finding.assumptions.some((x) => x.status === 'doubtful' || x.status === 'violated') && <p className="mt-2 border-l-2 border-warn pl-3 text-sm">Not every assumption of this test looks safe. See the details under Investigate.</p>}
            </div>
          )
        }
      </Loaded>
      <LiveChart spec={defaultChart(columns.filter((c) => c.name === a.name || c.name === b.name))} height={340} />
      <div>
        <Button variant="secondary" onClick={() => void keep()}>
          Investigate further
        </Button>
      </div>
    </>
  );
}

function Spread({ plan, profiles }: Props) {
  const { columns } = useSession((s) => s.open!.overview);
  const p = profiles.find((c) => c.name === plan.column)!;
  const s = p.numeric;
  return (
    <>
      <p role="status" className="max-w-3xl leading-relaxed">
        {s
          ? `Half of the values lie between ${number(s.q1)} and ${number(s.q3)}, with ${number(s.median)} in the middle. ${s.mean > s.median + 0.2 * (s.q3 - s.q1) ? 'A tail of high values pulls the average above the middle.' : s.mean < s.median - 0.2 * (s.q3 - s.q1) ? 'A tail of low values pulls the average below the middle.' : 'The average is close to the middle.'}`
          : p.dates
            ? `The dates run from ${date(p.dates.min)} to ${date(p.dates.max)}.`
            : `There are ${plural(p.distinct, 'different value')}. The most common is "${p.top?.[0]?.value ?? ''}", in ${percent(p.top?.[0]?.count ?? 0, p.rows)} of the rows.`}
      </p>
      <Facts
        items={[
          { label: 'Rows with a value', value: count(p.rows - p.missing - p.unreadable) },
          { label: 'Missing', value: percent(p.missing, p.rows) },
          { label: 'Different values', value: count(p.distinct) },
          ...(s ? [{ label: 'Smallest', value: number(s.min) }, { label: 'Average', value: number(s.mean) }, { label: 'Largest', value: number(s.max) }] : []),
        ]}
      />
      <LiveChart spec={defaultChart(columns.filter((c) => c.name === p.name))} height={340} />
    </>
  );
}

function Related({ plan }: Props) {
  const { version } = useSession((s) => s.open!.overview);
  const part = usePart();
  const query = useQuery(JSON.stringify([version, part]), (options) => dataWorker.call('explore', { seed: 1, part, ...limitsNow() }, options));
  return (
    <Loaded query={query}>
      {(e) => {
        const about = e.discoveries.map((id) => e.findings.find((f) => f.id === id)!).filter((f) => f.variables.includes(plan.column!) && f.variables.length > 1);
        const skipped = e.skipped.find((s) => s.column === plan.column);
        if (skipped) return <p>{plan.column} was not compared. {skipped.reason}</p>;
        return (
          <>
            <p role="status">{about.length ? `${plural(about.length, 'relationship')} stood out, strongest first.` : `Nothing stood out. No other column has a clear relationship with ${plan.column}.`}</p>
            {about.length > 0 && (
              <ol className="divide-y divide-line rounded border border-line">
                {about.slice(0, 10).map((f) => (
                  <li key={f.id} className="px-4 py-3">
                    <p className="font-medium">{f.title}</p>
                    <p className="mt-0.5 text-sm text-muted">{statistics(f)}</p>
                  </li>
                ))}
              </ol>
            )}
            <p className="max-w-3xl text-sm leading-relaxed text-muted">Each column was compared with {plan.column} on its own, and p-values are corrected for {count(e.tests)} tests. Going together does not show that one causes the other.</p>
          </>
        );
      }}
    </Loaded>
  );
}

function Trend({ plan }: Props) {
  const { version } = useSession((s) => s.open!.overview);
  const { id } = useParams({ from: '/project/$id' });
  const part = usePart();
  const request = { time: plan.other!, value: plan.column, measure: plan.column ? ('mean' as const) : ('count' as const), step: null };
  const query = useQuery(JSON.stringify([version, part, request]), (options) => dataWorker.call('series', { request, part }, options));
  return (
    <Loaded query={query}>
      {(s) => (
        <>
          <ChartView chart={timeChart(s, `${plan.column ? `Average of ${plan.column}` : 'Number of rows'} over time`, { series: [{ name: plan.column ?? 'Rows', points: pointsOf(s) }] }, s.notes)} height={340} />
          <p className="text-sm">
            <Link to="/project/$id/time" params={{ id }} className={link}>
              Open Time
            </Link>{' '}
            for trend, season, lasting changes and forecasts.
          </p>
        </>
      )}
    </Loaded>
  );
}

function Missing({ plan, profiles }: Props) {
  const { id } = useParams({ from: '/project/$id' });
  const chosen = profiles.filter((p) => !plan.column || p.name === plan.column).sort((a, b) => b.missing - a.missing);
  const some = chosen.filter((p) => p.missing > 0);
  return (
    <>
      <p role="status">
        {some.length === 0 ? `No value is missing${plan.column ? ` in ${plan.column}` : ''}.` : plan.column ? `${percent(some[0]!.missing, some[0]!.rows)} of the values are missing.` : `${plural(some.length, 'column')} of ${profiles.length} ${some.length === 1 ? 'has' : 'have'} missing values. The most are in ${some[0]!.name} (${percent(some[0]!.missing, some[0]!.rows)}).`}
      </p>
      {some.length > 0 && <DataTable label="Missing values" columns={['Column', 'Missing', 'Share', 'Unreadable']} rows={some.map((p) => [p.name, count(p.missing), percent(p.missing, p.rows), count(p.unreadable)])} />}
      {some.length > 0 && (
        <p className="text-sm">
          <Link to="/project/$id/clean" params={{ id }} className={link}>
            Open Clean
          </Link>{' '}
          to decide what to do about them.
        </p>
      )}
    </>
  );
}

const unusualChecks = ['extreme-values', 'suspicious-range', 'rare-categories', 'unusual-dates', 'infinite', 'placeholder'];

function Issues({ plan }: Props) {
  const { version } = useSession((s) => s.open!.overview);
  const { id } = useParams({ from: '/project/$id' });
  const query = useQuery(version, (options) => dataWorker.call('quality', null, options));
  return (
    <Loaded query={query}>
      {({ issues }) => {
        const shown = issues.filter((i) => (plan.operation === 'quality' ? true : plan.operation === 'duplicates' ? i.check === 'duplicate-rows' : unusualChecks.includes(i.check) && (!plan.column || i.column === plan.column)));
        return (
          <>
            <p role="status">{shown.length ? `${plural(shown.length, 'check')} found something.` : plan.operation === 'duplicates' ? 'No row repeats an earlier one.' : 'The checks found nothing.'}</p>
            {shown.length > 0 && (
              <ul className="divide-y divide-line rounded border border-line">
                {shown.map((i) => (
                  <li key={i.id} className="px-4 py-3">
                    <p className="font-medium">
                      {i.title}
                      {i.column && ` in ${i.column}`}: {count(i.affected)} of {count(i.total)}
                    </p>
                    <p className="mt-0.5 max-w-3xl text-sm leading-relaxed text-muted">
                      {i.explanation} {i.examples.length > 0 && `For example: ${i.examples.slice(0, 3).map((x) => `${x.value} (row ${count(x.row + 1)})`).join(', ')}.`}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-sm">
              {plan.operation === 'unusual' ? (
                <>
                  Unusual is not the same as wrong. To find rows whose combination of values is unusual,{' '}
                  <Link to="/project/$id/model" params={{ id }} className={link}>
                    open Model
                  </Link>{' '}
                  and choose Groups and odd rows.
                </>
              ) : (
                shown.length > 0 && (
                  <Link to="/project/$id/clean" params={{ id }} className={link}>
                    Decide what to do in Clean
                  </Link>
                )
              )}
            </p>
          </>
        );
      }}
    </Loaded>
  );
}

function Predict({ plan }: Props) {
  const { id } = useParams({ from: '/project/$id' });
  return (
    <p className="max-w-3xl leading-relaxed">
      Several models can be compared with a baseline that ignores the other columns.{' '}
      <Link to="/project/$id/model" params={{ id }} search={{ target: plan.column! }} className={link}>
        Set up a prediction of {plan.column}
      </Link>
    </p>
  );
}

function LastModel() {
  const { id } = useParams({ from: '/project/$id' });
  const { project, overview } = useSession((s) => s.open!);
  const run = project.experiments.at(-1);
  if (!run) {
    return (
      <p>
        No model has been trained in this project yet.{' '}
        <Link to="/project/$id/model" params={{ id }} className={link}>
          Open Model
        </Link>
      </p>
    );
  }
  const { metric } = run.config;
  const best = bestModel(run.results, metric);
  const reasons = [
    ...(run.rows.train < 200 ? [`Only ${count(run.rows.train)} rows were available for learning.`] : []),
    ...(run.config.features.length < 3 ? [`Only ${plural(run.config.features.length, 'column')} ${run.config.features.length === 1 ? 'was' : 'were'} used.`] : []),
    ...(run.rows.excluded > 0.1 * (run.rows.excluded + run.rows.train + run.rows.test) ? [`${count(run.rows.excluded)} rows had no known answer and were left out.`] : []),
    ...run.warnings,
  ];
  return (
    <>
      <p role="status" className="text-sm text-muted">
        {run.name}
        {run.datasetVersion !== overview.version && ', with an earlier version of the data'}
      </p>
      <ul className="grid max-w-3xl gap-2 leading-relaxed">
        {readRun(run).map((r) => (
          <li key={r.text} className={`border-l-2 pl-3 ${{ good: 'border-good', warn: 'border-warn', plain: 'border-line' }[r.tone]}`}>
            {r.text}
          </li>
        ))}
      </ul>
      {reasons.length > 0 && (
        <div>
          <h3 className="font-medium">What may hold it back</h3>
          <ul className="mt-1 list-disc pl-5 text-sm leading-relaxed">
            {reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}
      <DataTable label="Scores" columns={['Model', metrics[metric].name, 'On its own training rows']} rows={run.results.map((r) => [`${models[r.model].name}${r === best ? ' (best)' : ''}`, r.validation[metric]?.mean == null ? null : short(r.validation[metric].mean), r.training[metric]?.mean == null ? null : short(r.training[metric].mean)])} empty="n/a" />
      <p className="text-sm">
        <Link to="/project/$id/model" params={{ id }} className={link}>
          Open Model
        </Link>{' '}
        to see which columns it relied on and where its largest errors are.
      </p>
    </>
  );
}
