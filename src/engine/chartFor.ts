import type { Finding } from '@/core/finding';
import type { ColumnKind } from '@/core/project';
import { defaultChart, type ChartSpec } from './chart';

/** The chart that shows a finding's evidence. */
export function chartFor(finding: Finding, columns: { name: string; kind: ColumnKind }[]): ChartSpec {
  const used = finding.variables.map((name) => columns.find((c) => c.name === name)!);
  const gaps = used.find((c) => finding.id.split(' × ').includes(`missing ${c.name}`));
  const other = used.find((c) => c !== gaps);
  if (gaps && other) {
    const across = other.kind === 'number' || other.kind === 'date' ? 'line' : 'bar';
    return { type: across, x: other.name, y: gaps.name, color: null, measure: 'missing', bins: null };
  }
  return defaultChart(used);
}

/** The chart for a test someone chose to run, with the outcome on the vertical axis. */
export function chartForTest(finding: Finding, columns: { name: string; kind: ColumnKind }[]): ChartSpec {
  const gaps = finding.method.parameters['gaps'];
  const variables = finding.variables.slice(0, 2).reverse();
  return chartFor({ ...finding, variables, ...(typeof gaps === 'string' && variables.length === 2 ? { id: `missing ${gaps} × ` } : {}) }, columns);
}
