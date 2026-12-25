import { metrics, type Metric } from '@/core/modelling';
import type { ChartData } from '@/engine/chart';
import { date } from '@/ui/format';

type Rows = ChartData['table']['rows'];
const chart = (title: string, xLabel: string, yLabel: string, shape: ChartData['shape'], rows: number, columns: string[], cells: Rows, notes: string[] = []): ChartData => ({
  title, xLabel, yLabel, shape, notes, rowsUsed: rows, rowsTotal: rows, table: { columns, rows: cells },
});

export function confusionChart(counts: number[][], labels: string[], title: string): ChartData {
  const total = counts.flat().reduce((s, n) => s + n, 0);
  return chart(title, 'Predicted', 'Actual', { kind: 'cells', x: labels, y: labels.toReversed(), counts: counts.toReversed() }, total, ['Actual \\ predicted', ...labels], counts.map((r, i) => [labels[i]!, ...r]), ['Right answers lie on the diagonal from top left to bottom right.']);
}

export function curveChart(kind: 'roc' | 'pr', points: [number, number][], rows: number, share: number): ChartData {
  const roc = kind === 'roc';
  const guess: [number, number][] = roc ? [[0, 0], [1, 1]] : [[0, share], [1, share]];
  const [x, y] = roc ? ['False alarms, as a share of other rows', 'Found, as a share of real cases'] : ['Found, as a share of real cases (recall)', 'Right, as a share of those flagged (precision)'];
  return chart(roc ? 'ROC curve' : 'Precision and recall', x, y, { kind: 'lines', time: false, area: false, series: [{ name: 'Model', points }, { name: 'Guessing', points: guess }] }, rows, [x, y], points);
}

export function pairsChart(pairs: [number, number][], target: string, rows: number): ChartData {
  const all = pairs.map((p) => p[0]);
  return {
    ...chart('Predicted against actual', `Actual ${target}`, `Predicted ${target}`, { kind: 'points', time: false, series: [{ name: 'Row', points: pairs }], line: { slope: 1, intercept: 0, from: Math.min(...all), to: Math.max(...all) } }, rows, ['Actual', 'Predicted'], pairs.slice(0, 200), ['Dashed line: a perfect prediction.']),
    rowsUsed: pairs.length,
  };
}

export function importanceChart(items: { feature: string; drop: number }[], metric: Metric, rows: number): ChartData {
  const sorted = [...items].sort((a, b) => b.drop - a.drop).slice(0, 15);
  return chart('What the model relies on', '', `Loss of ${metrics[metric].name}`, { kind: 'bars', labels: sorted.map((i) => i.feature), series: [{ name: 'Loss', values: sorted.map((i) => i.drop) }] }, rows, ['Feature', 'Loss when shuffled'], sorted.map((i) => [i.feature, i.drop]), [
    'How much worse the model gets when one column is shuffled, on rows left out of training. Columns that carry the same information share their importance.',
    'This is importance for prediction. It does not show what causes the target.',
  ]);
}

export interface Dependence {
  feature: string;
  values: number[];
  average: number[];
}
export function dependenceChart(d: Dependence, column: { kind: string; labels: string[] }, outcome: string, rows: number, title = `Average prediction by ${d.feature}`, notes = ['The column is set to each value in turn while the others stay as they are. Combinations that never occur can mislead.']): ChartData {
  const show = (v: number) => (column.kind === 'category' ? (column.labels[v] ?? '') : column.kind === 'date' ? date(v * 86_400_000) : v);
  const cells: Rows = d.values.map((v, i) => [show(v), d.average[i]!]);
  if (column.kind === 'category') return chart(title, d.feature, outcome, { kind: 'bars', labels: d.values.map((v) => String(show(v))), series: [{ name: outcome, values: d.average }] }, rows, [d.feature, outcome], cells, notes);
  const time = column.kind === 'date';
  return chart(title, d.feature, outcome, { kind: 'lines', time, area: false, series: [{ name: outcome, points: d.values.map((v, i) => [time ? v * 86_400_000 : v, d.average[i]!]) }] }, rows, [d.feature, outcome], cells, notes);
}
