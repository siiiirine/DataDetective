import { describeScope, type Finding } from '@/core/finding';
import type { AnalysisMethod } from '@/core/investigation';
import type { AnalysisResult } from '@/engine/analyse';
import type { ChartData } from '@/engine/chart';
import { chartForTest } from '@/engine/chartFor';
import { useSession } from '@/session/session';
import { methods } from '@/stats/methods';
import { ChartView } from '@/ui/chart/ChartView';
import { LiveChart } from '@/ui/chart/LiveChart';
import { DataTable } from '@/ui/DataTable';
import { Facts } from '@/ui/Facts';
import { number, pValue, short } from '@/ui/format';

const statusText = { met: 'Looks fine', doubtful: 'Doubtful', violated: 'Not met', 'not-checked': 'Not checked automatically' };

export function StatedResult({ finding: f, interpretation }: { finding: Finding; interpretation: string }) {
  const interval = f.effect?.interval;
  return (
    <>
      <p className="max-w-3xl leading-relaxed">{interpretation}</p>
      <p className="mt-2 text-sm text-muted">
        {methods[f.method.id as AnalysisMethod].name}:{' '}
        {f.test && (
          <>
            p-value <span className="font-mono">{pValue(f.test.p)}</span>
          </>
        )}
        {f.effect && (
          <>
            {f.test && ', '}
            {f.effect.name} <span className="font-mono">{short(f.effect.value)}</span>
            {interval && (
              <>
                {' '}
                (<span className="font-mono">{short(interval[0])}</span> to <span className="font-mono">{short(interval[1])}</span>)
              </>
            )}
          </>
        )}
        . {describeScope(f.scope)}.
      </p>
    </>
  );
}

export function ResultView({ result }: { result: AnalysisResult }) {
  const { finding: f, table, regression, pairs, chart } = result;
  const { columns } = useSession((s) => s.open!.overview);
  const info = methods[f.method.id as AnalysisMethod];
  const spec = chartForTest(f, columns);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 text-sm">
      <div className="text-base">
        <h3 className="mb-2 text-lg font-semibold">{f.title}</h3>
        <StatedResult finding={f} interpretation={result.interpretation} />
      </div>
      <Facts items={f.evidence.map(({ label, value }) => ({ label, value: typeof value === 'number' ? number(value) : value }))} />
      <DataTable label="Figures behind the result" columns={table.columns} rows={table.rows} />
      {pairs && (
        <div>
          <h4 className="font-medium">{pairs.title}</h4>
          <p className="mb-3 mt-1 max-w-3xl text-muted">{pairs.note}</p>
          <DataTable label={pairs.title} columns={pairs.columns} rows={pairs.rows} />
        </div>
      )}
      {regression ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <ChartView height={280} chart={points('Errors against predictions', 'Predicted value', 'Error', regression.fitted.map((x, i) => [x, regression.residuals[i]!]), 0, 'A good fit shows a shapeless band around zero. A curve or a funnel means the model misses something.')} />
          <ChartView height={280} chart={points('Shape of the errors', 'Expected from a normal distribution', 'Standardised error', regression.quantiles, 1, 'Points close to the dashed line mean the errors are roughly normal. Departures matter most for small samples.')} />
        </div>
      ) : chart ? (
        <ChartView height={300} chart={chart} />
      ) : (
        <LiveChart spec={spec} height={300} use={f.scope.part ?? 'explore'} />
      )}
      <dl className="grid gap-x-8 gap-y-4 leading-relaxed md:grid-cols-2">
        <div>
          <dt className="font-medium">Question</dt>
          <dd className="mt-1 text-muted">{info.question}</dd>
        </div>
        {f.test && <div>
          <dt className="font-medium">What was compared</dt>
          <dd className="mt-1 text-muted">
            Null hypothesis: {info.nullHypothesis} Alternative: {info.alternative}
          </dd>
        </div>}
        <div>
          <dt className="font-medium">Only valid if</dt>
          <dd>
            <ul className="mt-1 grid gap-2 text-muted">
              {f.assumptions.map((a) => (
                <li key={a.statement}>
                  <span className={a.status === 'doubtful' ? 'font-medium text-warn' : a.status === 'met' ? 'font-medium text-good' : 'font-medium text-ink'}>{statusText[a.status]}:</span> {a.statement}
                </li>
              ))}
            </ul>
          </dd>
        </div>
        <div>
          <dt className="font-medium">Keep in mind</dt>
          <dd>
            <ul className="mt-1 grid list-disc gap-1 pl-4 text-muted">
              {f.limitations.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          </dd>
        </div>
      </dl>
    </div>
  );
}

const mostPoints = 5000;
function points(title: string, xLabel: string, yLabel: string, all: [number, number][], slope: number, note: string): ChartData {
  const step = Math.ceil(all.length / mostPoints);
  const shown = step > 1 ? all.filter((_, i) => i % step === 0) : all;
  const xs = shown.map((p) => p[0]);
  const [from, to] = xs.reduce(([low, high], x) => [Math.min(low, x), Math.max(high, x)], [Infinity, -Infinity]);
  return {
    title,
    xLabel,
    yLabel,
    shape: { kind: 'points', time: false, series: [{ name: yLabel, points: shown }], line: { slope, intercept: 0, from, to } },
    notes: [note, ...(step > 1 ? [`One in every ${step} points is drawn.`] : [])],
    rowsUsed: all.length,
    rowsTotal: all.length,
    table: { columns: [xLabel, yLabel], rows: shown.slice(0, 200) },
  };
}
