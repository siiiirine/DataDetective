import { useState } from 'react';
import type { ChartSpec } from '@/engine/chart';
import { falseDiscoveryRate, weakest, type Exploration } from '@/engine/explore';
import { Button } from '@/ui/Button';
import { count, percent, plural, short } from '@/ui/format';
import { claimLabels, FindingDetail } from './FindingDetail';

const shownAtFirst = 12;

export function Discoveries({ result, onChart, onResample }: { result: Exploration; onChart: (spec: ChartSpec) => void; onResample: () => void }) {
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const findings = result.discoveries.map((id) => result.findings.find((f) => f.id === id)!);
  const visible = all ? findings : findings.slice(0, shownAtFirst);
  return (
    <>
      <section aria-labelledby="discoveries">
        <h2 id="discoveries" className="text-lg font-semibold">
          {findings.length === 0 ? 'Nothing stands out' : plural(findings.length, 'discovery', 'discoveries')}
        </h2>
        <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
          {result.tests > 0
            ? `${plural(result.tests, 'test')} compared the columns with each other, and ${count(result.passed)} passed after correcting for the number of tests. On average, at most ${percent(falseDiscoveryRate)} of those that pass are expected to be chance.`
            : 'No statistical test applied to these columns.'}{' '}
          {findings.length === 0 && 'That is a result too: these columns show no clear pattern by these methods, but others may exist.'}
        </p>
        {result.sample && (
          <p className="mt-2 flex flex-wrap items-center gap-3 text-sm">
            Based on a random sample of {count(result.sample.rows)} of {plural(result.sample.total, 'row')}.
            <Button variant="secondary" onClick={onResample}>
              Try another sample
            </Button>
          </p>
        )}
        {findings.length > 0 && (
          <ol className="mt-4 divide-y divide-line rounded-lg border border-line bg-surface">
            {visible.map((f, i) => (
              <li key={f.id}>
                <h3>
                  <button
                    type="button"
                    aria-expanded={open === f.id}
                    onClick={() => setOpen(open === f.id ? null : f.id)}
                    className="grid w-full grid-cols-[1.75rem_minmax(0,1fr)] items-baseline gap-x-3 px-5 py-3.5 text-left hover:bg-raised sm:grid-cols-[1.75rem_minmax(0,1fr)_auto]"
                  >
                    <span className="font-mono text-sm text-muted">{i + 1}</span>
                    <span className="font-medium">{f.title}</span>
                    <span className="text-sm text-muted max-sm:col-start-2">
                      {claimLabels[f.kind]}
                      {f.effect && (
                        <>
                          {' · '}
                          {f.effect.name} <span className="font-mono">{short(f.effect.value)}</span>
                        </>
                      )}
                    </span>
                  </button>
                </h3>
                {open === f.id && (
                  <div className="px-5 pt-2 pb-6 sm:pl-[3.75rem]">
                    <FindingDetail finding={f} onChart={onChart} />
                  </div>
                )}
              </li>
            ))}
          </ol>
        )}
        {!all && findings.length > shownAtFirst && (
          <Button variant="secondary" className="mt-3" onClick={() => setAll(true)}>
            Show all {findings.length}
          </Button>
        )}
      </section>
      <details className="rounded-lg border border-line bg-surface p-5 text-sm">
        <summary className="cursor-pointer font-medium">How discoveries are chosen, and what was left out</summary>
        <div className="mt-3 grid max-w-3xl gap-3 leading-relaxed text-muted">
          <p>
            A tested relationship is listed if its adjusted p-value is below {falseDiscoveryRate} and its strength is at least {weakest} on a scale from 0 to 1. The order
            multiplies strength, precision (more rows count for more) and completeness (missing values count against). Columns that already appeared move
            down, so one column does not fill the list. The p-value never decides the order.
          </p>
          <p>Pairs of numbers are tested for a steady rise or fall and for a curve in each direction, so one pair can count for up to three tests. Each pair is compared on its own. A link between two columns may come from a third one.</p>
          {result.skipped.length > 0 && (
            <div>
              <p>{plural(result.skipped.length, 'column')} not compared:</p>
              <ul className="mt-1 grid list-disc gap-1 pl-5">
                {result.skipped.map((s) => (
                  <li key={s.column}>
                    <span className="text-ink">{s.column}</span>: {s.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </details>
    </>
  );
}
