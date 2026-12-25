import { useState } from 'react';
import type { ChartSpec } from '@/engine/chart';
import type { Exploration } from '@/engine/explore';
import { Field, Select } from '@/ui/form';
import { useTheme } from '@/ui/theme';
import { FindingDetail } from './FindingDetail';

export function Relationships({ result, onChart }: { result: Exploration; onChart: (spec: ChartSpec) => void }) {
  const pairs = result.findings.filter((f) => f.variables.length === 2 && !f.id.startsWith('structure:') && !f.id.includes('missing '));
  const names = [...new Set(pairs.flatMap((f) => f.variables))];
  const best = result.discoveries.map((id) => pairs.find((p) => p.id === id)).find((p) => p) ?? pairs[0];
  const [chosen, setChosen] = useState<[string, string] | null>(null);
  const [a, b] = chosen ?? (best?.variables as [string, string] | undefined) ?? ['', ''];
  if (!best) return <p className="rounded-lg border border-line bg-surface p-5 text-sm">There are no two columns that can be compared.</p>;
  const finding = pairs.find((f) => f.variables.includes(a) && f.variables.includes(b) && a !== b);
  const choose = (first: string, second: string) => setChosen([first, second]);

  return (
    <>
      <section aria-label="Pair of columns" className="rounded-lg border border-line bg-surface p-5">
        <div className="flex flex-wrap gap-4">
          <Field label="First column">
            <Select className="max-w-60" value={a} onChange={(e) => choose(e.target.value, b === e.target.value ? a : b)}>
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </Select>
          </Field>
          <Field label="Second column">
            <Select className="max-w-60" value={b} onChange={(e) => choose(a === e.target.value ? b : a, e.target.value)}>
              {names.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="mt-5">
          {finding ? (
            <>
              <h2 className="mb-4 text-lg font-semibold">{finding.title}</h2>
              <FindingDetail key={finding.id} finding={finding} onChart={onChart} />
            </>
          ) : (
            <p className="text-sm text-muted">These two were not compared. They may share too few rows, or both hold dates.</p>
          )}
        </div>
      </section>
      {result.matrix.columns.length >= 3 && <Matrix matrix={result.matrix} onChoose={choose} />}
    </>
  );
}

/** Blue for rising together, red for opposite, grey for none. The number is always printed as well. */
const poles = {
  light: { positive: [37, 125, 224], negative: [236, 70, 71], middle: [239, 239, 239] },
  dark: { positive: [27, 100, 190], negative: [184, 50, 60], middle: [44, 54, 77] },
};

function Matrix({ matrix: { columns, values }, onChoose }: { matrix: Exploration['matrix']; onChoose: (a: string, b: string) => void }) {
  const { theme } = useTheme();
  const colors = poles[theme];
  const fill = (r: number) => {
    const pole = r > 0 ? colors.positive : colors.negative;
    // Capped so that the printed number keeps enough contrast.
    const weight = Math.abs(r) * (theme === 'light' ? 0.55 : 0.9);
    return `rgb(${colors.middle.map((m, i) => Math.round(m + (pole[i]! - m) * weight)).join(' ')})`;
  };
  return (
    <section aria-labelledby="matrix" className="rounded-lg border border-line bg-surface p-5">
      <h2 id="matrix" className="font-semibold">
        Correlation of number columns
      </h2>
      <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
        Spearman correlation, from −1 (one rises as the other falls) to 1 (both rise together). Near 0 means no steady rise or fall, though a curve is still possible. Choose a cell to see
        the pair.
      </p>
      <div role="region" aria-label="Correlation table" tabIndex={0} className="mt-4 max-h-[36rem] overflow-auto">
        <table className="border-separate border-spacing-0.5 text-sm">
          <thead>
            <tr>
              <td />
              {columns.map((name) => (
                <th key={name} scope="col" className="max-w-20 min-w-14 truncate px-1 pb-1 font-normal text-muted" title={name}>
                  {name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {columns.map((row, i) => (
              <tr key={row}>
                <th scope="row" className="sticky left-0 max-w-40 truncate bg-surface pr-3 text-left font-normal text-muted" title={row}>
                  {row}
                </th>
                {columns.map((column, j) => {
                  const r = values[i]![j]!;
                  if (i === j || r === null) {
                    return (
                      <td key={column} className="text-center text-muted">
                        {i === j ? '' : 'n/a'}
                      </td>
                    );
                  }
                  return (
                    <td key={column} className="p-0">
                      <button
                        type="button"
                        aria-label={`${row} and ${column}: ${r.toFixed(2)}`}
                        onClick={() => {
                          onChoose(row, column);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                        className="h-9 w-full min-w-14 rounded-sm font-mono text-ink tabular-nums"
                        style={{ backgroundColor: fill(r) }}
                      >
                        {r.toFixed(2).replace('-', '−')}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
