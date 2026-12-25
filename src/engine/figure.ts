import { AppError } from '@/core/errors';
import { cellText, findColumn, type Dataset } from '@/data/column';
import { matcher, type Filter } from '@/data/view';
import { quantile } from '@/stats/describe';

export const figureMeasures = { count: 'Number of rows', mean: 'Average', median: 'Median', sum: 'Total', min: 'Smallest', max: 'Largest' } as const;
export type FigureMeasure = keyof typeof figureMeasures;
export interface FigureRequest {
  measure: FigureMeasure;
  column: string | null;
  by: string | null;
  filters: Filter[];
}
export interface Figure {
  /** Null when no row has a value. */
  value: number | null;
  rows: number;
  matching: number;
  total: number;
  groups: { label: string; value: number; rows: number }[] | null;
  leftOut: number;
}
export const maxFigureGroups = 50;

export function summarise(values: number[], measure: FigureMeasure): number {
  if (measure === 'count') return values.length;
  if (measure === 'median') return quantile(Float64Array.from(values).sort(), 0.5);
  let result = measure === 'min' ? Infinity : measure === 'max' ? -Infinity : 0;
  for (const v of values) result = measure === 'min' ? Math.min(result, v) : measure === 'max' ? Math.max(result, v) : result + v;
  return measure === 'mean' ? result / values.length : result;
}

/** One figure, or one for each group, over the rows that pass every filter. */
export function computeFigure(data: Dataset, { measure, column, by, filters }: FigureRequest): Figure {
  const tests = filters.map((f) => matcher(data, f));
  const found = measure === 'count' ? null : findColumn(data, column ?? '');
  const source = found?.kind === 'number' ? found : null;
  if (measure !== 'count' && !source) throw new AppError('invalid-input', `"${column}" does not hold numbers, so it has no ${figureMeasures[measure].toLowerCase()}.`);
  const grouping = by === null ? null : findColumn(data, by);
  const all: number[] = [];
  const groups = new Map<string, number[]>();
  let [matching, leftOut] = [0, 0];
  for (let row = 0; row < data.rowCount; row++) {
    if (!tests.every((t) => t(row))) continue;
    matching++;
    if (source && (!source.valid[row] || !Number.isFinite(source.values[row]))) {
      leftOut++;
      continue;
    }
    const value = source ? source.values[row]! : 1;
    all.push(value);
    if (!grouping) continue;
    const label = grouping.valid[row] ? cellText(grouping, row)! : 'Missing';
    const list = groups.get(label);
    if (list) list.push(value);
    else if (groups.size < 1000) groups.set(label, [value]);
    else throw new AppError('invalid-input', `"${by}" has too many different values to use as groups.`);
  }
  return {
    value: all.length || measure === 'count' ? summarise(all, measure) : null,
    rows: all.length,
    matching,
    total: data.rowCount,
    leftOut,
    groups: grouping ? [...groups].map(([label, values]) => ({ label, value: summarise(values, measure), rows: values.length })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, 'en')) : null,
  };
}
