import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { seededRandom } from '@/core/random';
import { categoryColumn, cellText, createDataset, findColumn, numberColumn, type DateColumn } from '@/data/column';
import { importFile } from '@/data/parse';
import { chartSpecSchema, computeChart, looksLikeCoordinates, type ChartSpec } from '@/engine/chart';
import { undoFitted } from '@/engine/modelTable';
import { findStructure, localOutlierFactor } from '@/engine/structure';
import { toVariable, type Measure } from '@/engine/variables';
import { applyOperation, describeOperation } from '@/operations/apply';
import { compareColumns, previewOperation } from '@/operations/preview';
import { operationSchema, type NewColumn, type Operation } from '@/operations/schema';

const spec = (s: Partial<ChartSpec> & Pick<ChartSpec, 'type' | 'x'>) => chartSpecSchema.parse(s);
const dates = (name: string, days: string[]): DateColumn => ({ kind: 'date', name, values: Float64Array.from(days, (d) => Date.parse(d)), valid: new Uint8Array(days.length).fill(1) });
const read = async (id: string) => {
  const b = readFileSync(`public/gallery/${id}.csv`);
  return (await importFile(`${id}.csv`, b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), {}, async () => {})).dataset;
};

describe('more charts', () => {
  const data = createDataset([
    categoryColumn('city', ['Oslo', 'Rome', 'Oslo', 'Rome', 'Oslo', 'Bari']),
    categoryColumn('kind', ['a', 'b', 'a', 'a', 'b', 'b']),
    numberColumn('sales', [1, 10, 2, 5, 4, 8]),
    numberColumn('cost', [3, 0, 7, 1, 2, 5]),
    numberColumn('loss', [-1, 2, 3, -4, 5, 6]),
    dates('day', ['2024-01-01', '2024-01-01', '2024-01-02', '2024-01-03', '2024-01-03', '2024-01-03']),
  ]);
  const rows = (s: Parameters<typeof spec>[0]) => computeChart(data, spec(s)).table.rows;

  it('stacks bars as counts and as shares of 100', () => {
    expect(rows({ type: 'bar', x: 'city', color: 'kind', layout: 'stacked' })).toContainEqual(['Oslo', 2, 1]);
    const shares = rows({ type: 'bar', x: 'city', color: 'kind', layout: 'share', measure: 'sum', y: 'sales' });
    for (const [, ...parts] of shares) expect((parts as number[]).reduce((a, b) => a + b, 0)).toBeCloseTo(100, 2);
    expect(shares.find((r) => r[0] === 'Oslo')!.slice(1)).toEqual([42.857, 57.143]);
  });
  it('sorts by name on request', () => expect(rows({ type: 'bar', x: 'city', sort: 'name' }).map((r) => r[0])).toEqual(['Bari', 'Oslo', 'Rome']));
  it('shows parts of a whole only for figures that add up', () => {
    expect(rows({ type: 'pie', x: 'city', y: 'sales', measure: 'sum' })).toEqual([['Rome', 15, 50], ['Bari', 8, 26.667], ['Oslo', 7, 23.333]]);
    expect(rows({ type: 'treemap', x: 'city' })[0]).toEqual(['Oslo', 3, 50]);
    expect(() => rows({ type: 'pie', x: 'city', y: 'sales', measure: 'mean' })).toThrow('only add up');
    expect(() => rows({ type: 'treemap', x: 'city', y: 'loss', measure: 'sum' })).toThrow('negative');
    expect(() => rows({ type: 'bar', x: 'city', color: 'kind', layout: 'stacked', y: 'loss', measure: 'sum' })).toThrow('negative');
  });
  it('stacks areas so that the parts add up to the total of each day', () => {
    const area = rows({ type: 'area', x: 'day', color: 'kind', y: 'sales', measure: 'sum' });
    expect(area.map(([day, ...parts]) => [day, (parts as number[]).reduce((a, b) => a + b, 0)])).toEqual([['2024-01-01', 11], ['2024-01-02', 2], ['2024-01-03', 17]]);
  });
  it('filters rows and says so', () => {
    const chart = computeChart(data, spec({ type: 'bar', x: 'city', filters: [{ column: 'sales', operator: 'greater', value: '3' }] }));
    expect(chart).toMatchObject({ rowsUsed: 4, rowsTotal: 6 });
    expect(chart.notes[0]).toBe('Only rows where sales is more than 3: 4 of 6.');
    expect(() => rows({ type: 'bar', x: 'city', filters: [{ column: 'sales', operator: 'greater', value: '99' }] })).toThrow('No row matches');
  });
  it('draws bubbles, pairs and parallel lines from complete rows', () => {
    expect(rows({ type: 'bubble', x: 'sales', y: 'cost', size: 'sales' })).toHaveLength(6);
    expect(() => rows({ type: 'bubble', x: 'sales', y: 'cost', size: 'loss' })).toThrow('negative');
    expect(() => rows({ type: 'bubble', x: 'sales', y: 'cost' })).toThrow('Choose the number column');
    const gaps = createDataset([numberColumn('a', [1, 2, null, 4]), numberColumn('b', [1, null, 3, 5]), numberColumn('c', [9, 8, 7, 6])]);
    for (const type of ['pairs', 'parallel'] as const) {
      const chart = computeChart(gaps, spec({ type, x: 'a' }));
      expect(chart.shape).toMatchObject({ columns: ['a', 'b', 'c'], series: [{ rows: [[1, 1, 9], [4, 5, 6]] }] });
      expect(chart.rowsUsed).toBe(2);
    }
  });
  it('places points only by valid coordinates', () => {
    const places = createDataset([numberColumn('longitude', [2.35, 10.75]), numberColumn('latitude', [48.86, 59.91]), numberColumn('metres', [500, 91])]);
    expect(looksLikeCoordinates('longitude', 'latitude')).toBe(true);
    expect(looksLikeCoordinates('sales', 'cost')).toBe(false);
    expect(computeChart(places, spec({ type: 'map', x: 'longitude', y: 'latitude' })).shape).toMatchObject({ geo: true });
    expect(() => computeChart(places, spec({ type: 'map', x: 'longitude', y: 'metres' }))).toThrow('not coordinates');
  });
});

describe('new columns', () => {
  const data = createDataset([
    dates('day', ['2024-02-29', '2025-12-31T23:30:00Z']),
    numberColumn('a', [10, null]),
    numberColumn('b', [0, 4]),
    numberColumn('age', [18, 17.9]),
    categoryColumn('note', ['two words', null]),
  ]);
  const made = (from: NewColumn) => {
    const column = findColumn(applyOperation(data, { type: 'add-column', name: 'new', from }), 'new');
    return [cellText(column, 0), cellText(column, 1)];
  };
  it.each([
    [{ kind: 'date-part', column: 'day', part: 'weekday' }, ['Thursday', 'Wednesday']],
    [{ kind: 'date-part', column: 'day', part: 'month' }, ['February', 'December']],
    [{ kind: 'date-part', column: 'day', part: 'quarter' }, ['1', '4']],
    [{ kind: 'date-part', column: 'day', part: 'hour' }, ['0', '23']],
    [{ kind: 'combine', column: 'a', with: 'b', by: 'plus' }, ['10', null]],
    [{ kind: 'combine', column: 'a', with: 'b', by: 'divided' }, [null, null]],
    [{ kind: 'ranges', column: 'age', cuts: [65, 18] }, ['18 to below 65', 'below 18']],
    [{ kind: 'text-size', column: 'note', unit: 'words' }, ['2', null]],
    [{ kind: 'text-size', column: 'note', unit: 'characters' }, ['9', null]],
  ] as [NewColumn, (string | null)[]][])('%j', (from, wanted) => expect(made(from)).toEqual(wanted));

  it('refuses a name that is taken, shows the result first, and leaves the others alone', () => {
    const op = operationSchema.parse({ type: 'add-column', name: 'a', from: { kind: 'combine', column: 'a', with: 'b', by: 'times' } });
    expect(() => applyOperation(data, op)).toThrow('already');
    const preview = previewOperation(data, { ...op, name: 'total' } as Operation);
    expect(preview).toMatchObject({ columnsAffected: ['total'], cellsChanged: 0, rowsRemoved: 0 });
    expect(preview.added!.missing).toBe(1);
    expect(describeOperation(op)).toBe('Create a from a × b');
  });

  it('compares each column with its original, through renaming, removal and creation', () => {
    const operations: Operation[] = [
      { type: 'fill-constant', column: 'a', value: '5' },
      { type: 'rename-column', column: 'a', to: 'amount' },
      { type: 'drop-columns', columns: ['b'] },
      { type: 'add-column', name: 'words', from: { kind: 'text-size', column: 'note', unit: 'words' } },
    ];
    const changes = compareColumns(data, operations.reduce(applyOperation, data), operations);
    expect(changes.map((c) => [c.name, c.before?.missing ?? null, c.after?.missing ?? null])).toEqual([['a, now amount', 1, 0], ['b', 0, null], ['words', null, 1]]);
  });

  it('does not let a new column carry filled values into training', () => {
    const start = createDataset([numberColumn('x', [1, null, 3, 100]), numberColumn('y', [2, 2, 2, 2])]);
    const operations: Operation[] = [
      { type: 'fill-missing', column: 'x', method: 'mean' },
      { type: 'add-column', name: 'xy', from: { kind: 'combine', column: 'x', with: 'y', by: 'times' } },
      { type: 'add-column', name: 'more', from: { kind: 'combine', column: 'xy', with: 'y', by: 'plus' } },
      { type: 'rename-column', column: 'more', to: 'last' },
      { type: 'drop-columns', columns: ['x'] },
    ];
    const stages = operations.reduce((all, op) => [...all, applyOperation(all.at(-1)!, op)], [start]);
    expect(cellText(findColumn(stages.at(-1)!, 'xy'), 1)).not.toBeNull();
    const { data: safe, warnings } = undoFitted(stages, operations);
    for (const name of ['xy', 'last']) expect([...findColumn(safe, name).valid], name).toEqual([1, 0, 1, 1]);
    expect(warnings.join()).toMatch(/"xy", "last" was calculated from filled gaps/);
  });
});

describe('groups and odd rows', () => {
  const look = (columns: Record<string, number[]>, seed = 1) => {
    const names = Object.keys(columns);
    return findStructure(names.map((n) => toVariable(numberColumn(n, columns[n]!)) as Measure), columns[names[0]!]!.length, seed, 'v', {});
  };
  const normal = (random: () => number) => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());

  it('finds the three hidden groups and the odd requests', async () => {
    const data = await read('server-traffic');
    const found = findStructure(data.columns.map((c) => toVariable(c) as Measure), data.rowCount, 1, 'v', {});
    expect(found.map((f) => f.title)[0]).toBe('The rows form 3 separate groups');
    const odd = found.find((f) => f.type === 'odd-rows')!;
    expect(odd.variables).toContain('latency ms'); // slow together with a large answer, or with an idle processor
    const n = odd.evidence[0]!.value as number;
    expect(n).toBe(12);
  });

  it('calculates the local outlier factor as defined', () => {
    // Three neighbours at 0, 1 and 2, and a row at 10, with one neighbour each: worked out by hand.
    const at = [0, 1, 2, 10];
    const near = Float32Array.from(at.flatMap((a) => at.map((b) => Math.abs(a - b))));
    expect([...localOutlierFactor(near, 4, 1)].map((v) => Number(v.toFixed(6)))).toEqual([1, 1, 1, 8]);
  });

  it('separates iris into the two groups that have a gap between them', async () => {
    const data = await read('iris');
    const found = findStructure(data.columns.slice(0, 4).map((c) => toVariable(c) as Measure), 150, 1, 'v', {});
    expect(found[0]!.title).toBe('The rows form 2 separate groups');
    expect(found[0]!.evidence.map((e) => e.value)).toEqual(expect.arrayContaining(['100 rows', '50 rows', 0.58])); // 0.58 is the published silhouette
  });

  it('does not invent groups in single clouds, however stretched or skewed', () => {
    const invented = { groups: 0, odd: 0 };
    for (let seed = 1; seed <= 24; seed++) {
      const random = seededRandom(seed);
      const base = Array.from({ length: 500 }, () => normal(random));
      const make = [
        () => ({ a: base, b: base.map((v) => v + 0.3 * normal(random)) }), // strongly related
        () => ({ a: base.map(Math.exp), b: base.map(() => Math.exp(normal(random))) }), // long tails
        () => ({ a: base.map(() => random()), b: base.map(() => random()), c: base.map(() => random()) }), // even
        () => ({ a: base, b: base.map((v) => v * v + 0.2 * normal(random)) }), // curved
      ][seed % 4]!;
      for (const f of look(make(), seed)) invented[f.type === 'groups' ? 'groups' : 'odd']++;
    }
    expect(invented.groups).toBeLessThanOrEqual(1);
    expect(invented.odd).toBeLessThanOrEqual(2);
  });
});
