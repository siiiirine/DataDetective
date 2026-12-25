import { describeScope, type Finding } from '@/core/finding';
import type { ChartSpec } from '@/engine/chart';
import { family } from '@/engine/explore';
import { methods } from '@/stats/methods';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { Facts } from '@/ui/Facts';
import { number, pValue, short } from '@/ui/format';
import { chartFor } from '@/engine/chartFor';
import { LiveChart } from '@/ui/chart/LiveChart';

export const claimLabels: Record<Finding['kind'], string> = {
  inference: 'Tested',
  measurement: 'Measured, not tested',
  heuristic: 'Rule of thumb',
  recommendation: 'Suggestion',
  hypothesis: 'Idea to check',
};

/** Everything needed to judge a finding: the chart, the figures, the method and its limits. */
export function FindingDetail({ finding: f, onChart }: { finding: Finding; onChart: (spec: ChartSpec) => void }) {
  const { columns } = useSession((s) => s.open!.overview);
  const spec = chartFor(f, columns);
  const info = f.method.id in methods ? methods[f.method.id as keyof typeof methods] : null;
  const interval = f.effect?.interval;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 text-sm">
      <LiveChart spec={spec} height={300} />
      <Facts items={f.evidence.map(({ label, value }) => ({ label, value: typeof value === 'number' ? number(value) : value }))} />
      <dl className="grid gap-x-8 gap-y-4 leading-relaxed md:grid-cols-2">
        <div>
          <dt className="font-medium">How it was found</dt>
          <dd className="mt-1 text-muted">
            {info ? `${info.name}. ${info.question}` : typeof f.method.parameters['how'] === 'string' ? f.method.parameters['how'] : 'Calculated from the column and compared with a fixed limit.'} {describeScope(f.scope)}.
          </dd>
        </div>
        {f.effect && (
          <div>
            <dt className="font-medium">Size of the effect</dt>
            <dd className="mt-1 text-muted">
              {f.effect.name}: <span className="font-mono">{short(f.effect.value)}</span>
              {interval && (
                <>
                  , 95% interval <span className="font-mono">{short(interval[0])}</span> to <span className="font-mono">{short(interval[1])}</span>
                </>
              )}
            </dd>
          </div>
        )}
        {f.test && (
          <div>
            <dt className="font-medium">Could it be chance?</dt>
            <dd className="mt-1 text-muted">
              Adjusted p-value <span className="font-mono">{pValue(f.test.pAdjusted ?? f.test.p)}</span>, before adjustment{' '}
              <span className="font-mono">{pValue(f.test.p)}</span>. {f.test.family === family && 'The adjustment accounts for every test in this exploration.'}
            </dd>
          </div>
        )}
        {f.assumptions.length > 0 && (
          <div>
            <dt className="font-medium">Only valid if</dt>
            <dd>
              <ul className="mt-1 grid list-disc gap-1 pl-4 text-muted">
                {f.assumptions.map((a) => (
                  <li key={a.statement}>{a.statement}</li>
                ))}
              </ul>
              <p className="mt-1 text-muted">These were not checked automatically.</p>
            </dd>
          </div>
        )}
        <div className="md:col-span-2">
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
      <Button variant="secondary" className="justify-self-start" onClick={() => onChart(spec)}>
        Adjust this chart
      </Button>
    </div>
  );
}
