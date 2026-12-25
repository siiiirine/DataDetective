import { describe, expect, it } from 'vitest';
import { categoryColumn, createDataset, numberColumn, type DateColumn } from '@/data/column';
import { chartProblem, chartSpecSchema, chartTypes, computeChart, defaultChart, recommendCharts, type ChartSpec } from '@/engine/chart';

const spec = (s: Partial<ChartSpec> & Pick<ChartSpec, 'type' | 'x'>) => chartSpecSchema.parse(s);
const dates = (name: string, days: string[]): DateColumn => ({ kind: 'date', name, values: Float64Array.from(days, (d) => Date.parse(d)), valid: new Uint8Array(days.length).fill(1) });

const data = createDataset([
  categoryColumn('city', ['Oslo', 'Rome', 'Oslo', null, 'Rome', 'Oslo']),
  numberColumn('sales', [1, 10, 2, 5, null, 9]),
  dates('day', ['2024-01-01', '2024-01-01', '2024-01-02', '2024-01-04', '2024-01-04', '2024-01-04']),
  categoryColumn('kind', ['a', 'b', 'a', 'a', 'b', 'b']),
]);

describe('chart data', () => {
  it('counts rows per group and says what is left out', () => {
    const chart = computeChart(data, spec({ type: 'bar', x: 'city' }));
    expect(chart.table.rows).toEqual([['Oslo', 3], ['Rome', 2]]);
    expect(chart.notes[0]).toMatch(/^1 rows/);
  });

  it.each([
    ['mean', [['Rome', 10], ['Oslo', 4]]],
    ['median', [['Rome', 10], ['Oslo', 2]]],
    ['sum', [['Oslo', 12], ['Rome', 10]]],
    ['missing', [['Rome', 50], ['Oslo', 0]]],
  ] as const)('summarises by %s', (measure, rows) => {
    expect(computeChart(data, spec({ type: 'bar', x: 'city', y: 'sales', measure })).table.rows).toEqual(rows);
  });

  it('separates an empty period from a period with zero rows', () => {
    const counts = computeChart(data, spec({ type: 'line', x: 'day' }));
    expect(counts.table.rows).toEqual([['2024-01-01', 2], ['2024-01-02', 1], ['2024-01-03', 0], ['2024-01-04', 3]]);
    const means = computeChart(data, spec({ type: 'line', x: 'day', y: 'sales', measure: 'mean' }));
    expect(means.table.rows[2]).toEqual(['2024-01-03', null]);
    expect(means.notes.join()).toMatch(/does not mean zero/);
  });

  it('groups long periods by month and starts weeks on Monday', () => {
    const long = createDataset([dates('d', ['2023-01-31', '2023-03-01', '2025-02-10'])]);
    const months = computeChart(long, spec({ type: 'line', x: 'd' })).table.rows;
    expect(months.length).toBe(26);
    expect(months[0]).toEqual(['2023-01-01', 1]);
    const year = createDataset([dates('d', ['2024-01-03', '2024-10-01'])]);
    expect(computeChart(year, spec({ type: 'line', x: 'd' })).table.rows[0]![0]).toBe('2024-01-01');
  });

  it('joins small groups instead of inventing colours', () => {
    const many = createDataset([
      categoryColumn('g', Array.from({ length: 100 }, (_, i) => `g${i % 10}`)),
      numberColumn('x', Array.from({ length: 100 }, (_, i) => i)),
      numberColumn('y', Array.from({ length: 100 }, (_, i) => 2 * i + 1)),
    ]);
    const chart = computeChart(many, spec({ type: 'scatter', x: 'x', y: 'y', color: 'g' }));
    expect(chart.shape.kind === 'points' && chart.shape.series.map((s) => [s.name, s.points.length])).toEqual([['g0', 10], ['g1', 10], ['All other groups', 80]]);
    const plain = computeChart(many, spec({ type: 'scatter', x: 'x', y: 'y' }));
    expect(plain.shape.kind === 'points' && plain.shape.line?.slope).toBeCloseTo(2, 10);
  });

  it('computes box limits by the usual rule', () => {
    const one = createDataset([categoryColumn('g', Array<string>(6).fill('a')), numberColumn('v', [1, 2, 3, 4, 5, 20])]);
    const chart = computeChart(one, spec({ type: 'box', x: 'g', y: 'v' }));
    expect(chart.shape.kind === 'boxes' && chart.shape.groups[0]).toMatchObject({ low: 1, q1: 2.25, median: 3.5, q3: 4.75, high: 5, outliers: [20] });
    expect(chart.warning).toBeUndefined();
  });

  it('names extreme values that would press the boxes flat, instead of drawing them', () => {
    const one = createDataset([categoryColumn('g', Array<string>(7).fill('a')), numberColumn('v', [1, 2, 3, 4, 5, 20, 9999])]);
    const chart = computeChart(one, spec({ type: 'box', x: 'g', y: 'v' }));
    expect(chart.shape.kind === 'boxes' && chart.shape.groups[0]!.outliers).not.toContain(9999);
    expect(chart.warning).toMatch(/one extreme value of 9,999/);
    expect(chart.notes).toContain(chart.warning);
    expect(chart.table.rows[0]).toContain(9999);
  });

  it('counts every row exactly once in a heatmap and a histogram', () => {
    const values = Array.from({ length: 500 }, (_, i) => Math.sin(i) * 10);
    const set = createDataset([numberColumn('a', values), numberColumn('b', values.map((v) => v * v))]);
    const map = computeChart(set, spec({ type: 'heatmap', x: 'a', y: 'b' }));
    expect(map.shape.kind === 'cells' && map.shape.counts.flat().reduce((a, b) => a + b)).toBe(500);
    const bins = computeChart(set, spec({ type: 'histogram', x: 'a', bins: 7 }));
    expect(bins.shape.kind === 'bins' && [bins.shape.counts.length, bins.shape.counts.reduce((a, b) => a + b)]).toEqual([7, 500]);
  });

  it('explains charts that do not fit the columns', () => {
    expect(() => computeChart(data, spec({ type: 'scatter', x: 'city', y: 'sales' }))).toThrow(/number or date/);
    expect(() => computeChart(data, spec({ type: 'bar', x: 'city', measure: 'mean' }))).toThrow(/Choose the column/);
    expect(() => computeChart(data, spec({ type: 'bar', x: 'city', y: 'kind', measure: 'mean' }))).toThrow(/no mean/);
  });

  it('recommends only charts that can be drawn, for every pair of kinds', () => {
    const names = { number: 'sales', category: 'city', date: 'day' };
    for (const x of ['number', 'category', 'date'] as const) {
      for (const y of [null, 'number', 'category', 'date'] as const) {
        const options = recommendCharts(x, y);
        options.forEach(({ type }) => expect(chartProblem(type, x, y)).toBeNull());
        const chosen = defaultChart([{ name: names[x], kind: x }, ...(y && y !== x ? [{ name: names[y], kind: y }] : [])]);
        expect(computeChart(data, chosen).table.rows.length).toBeGreaterThan(0);
      }
    }
    expect(chartTypes.length).toBe(15);
  });
});
