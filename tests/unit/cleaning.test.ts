import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ImportSettings } from '@/core/project';
import { cellText, findColumn, type Dataset } from '@/data/column';
import { toCsv } from '@/data/export';
import { importFile } from '@/data/parse';
import { inspectQuality, labelKey } from '@/engine/quality';
import { profileDataset } from '@/engine/profile';
import { applyOperation, dependence, describeOperation, unitNumber } from '@/operations/apply';
import { previewOperation } from '@/operations/preview';
import { historySchema, operationSchema, type Operation } from '@/operations/schema';

const table = async (text: string, settings: ImportSettings = {}) =>
  (await importFile('t.csv', new TextEncoder().encode(text).buffer, { delimiter: ',', header: true, ...settings })).dataset;
const cells = (data: Dataset, name: string) => Array.from({ length: data.rowCount }, (_, i) => cellText(findColumn(data, name), i));
const report = (data: Dataset) => inspectQuality(data, profileDataset(data), Date.UTC(2025, 11, 25));
const snapshot = (data: Dataset) => JSON.stringify([data.columns.map((c) => [c.name, c.kind, cells(data, c.name), c.unreadable?.texts]), [...data.rowIds]]);

describe('operations', () => {
  const run = async (text: string, op: Operation, column: string, settings?: ImportSettings) => cells(applyOperation(await table(text, settings), op), column);

  it('fills missing numbers by each method', async () => {
    const text = 'x,k\n1,a\n,b\n3,c\n,d\n3,e\n9,f\n';
    const fill = (method: 'mean' | 'median' | 'mode' | 'forward' | 'backward') => run(text, { type: 'fill-missing', column: 'x', method }, 'x');
    expect(await fill('mean')).toEqual(['1', '4', '3', '4', '3', '9']);
    expect(await fill('median')).toEqual(['1', '3', '3', '3', '3', '9']);
    expect(await fill('mode')).toEqual(['1', '3', '3', '3', '3', '9']);
    expect(await fill('forward')).toEqual(['1', '1', '3', '3', '3', '9']);
    expect(await fill('backward')).toEqual(['1', '3', '3', '3', '3', '9']);
  });

  it('leaves leading gaps when there is nothing above to copy', async () => {
    expect(await run('x,k\n,a\n2,b\n,c\n', { type: 'fill-missing', column: 'x', method: 'forward' }, 'x')).toEqual([null, '2', '2']);
  });

  it('never fills over unreadable text', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => `${i},k${i}`).join('\n');
    const data = await table(`x,k\n${rows}\noops,a\n,b\n`);
    const filled = applyOperation(data, { type: 'fill-constant', column: 'x', value: '7' });
    expect(cells(filled, 'x').slice(-2)).toEqual([null, '7']);
    expect(findColumn(filled, 'x').unreadable!.texts).toEqual(['oops']);
    const cleared = applyOperation(filled, { type: 'clear-unreadable', column: 'x' });
    expect(findColumn(cleared, 'x').unreadable).toBeUndefined();
  });

  it('removes repeated rows but keeps the first, and tells missing from empty text', async () => {
    const data = applyOperation(await table('a,b\n1,x\n1,x\n1,\n1,\n2,x\n'), { type: 'drop-duplicates' });
    expect([...data.rowIds]).toEqual([0, 2, 4]);
  });

  it('cleans labels', async () => {
    const text = 'c,n\n North ,1\nnorth,2\nSouth,3\nNew  York,4\n';
    expect(await run(text, { type: 'trim-whitespace', columns: ['c'] }, 'c')).toEqual(['North', 'north', 'South', 'New York']);
    const merged = applyOperation(await table(text), { type: 'merge-labels', column: 'c', mapping: [{ from: ' North ', to: 'north' }] });
    expect(cells(merged, 'c')[0]).toBe('north');
  });

  it('rescales, transforms and caps', async () => {
    const text = 'x,k\n1,a\n2,b\n3,c\n4,d\n5,e\n100,f\n';
    const op = async (o: Operation) => (await run(text, o, 'x')).map(Number);
    const standard = await op({ type: 'scale', column: 'x', method: 'standard' });
    expect(standard.reduce((a, b) => a + b)).toBeCloseTo(0, 12);
    expect((await op({ type: 'scale', column: 'x', method: 'min-max' }))[5]).toBe(1);
    expect((await op({ type: 'transform', column: 'x', method: 'log' }))[1]).toBeCloseTo(Math.LN2, 15);
    // Quartiles 2.25 and 4.75, so the upper fence is 4.75 + 1.5 × 2.5.
    expect(await op({ type: 'cap-outliers', column: 'x', multiplier: 1.5 })).toEqual([1, 2, 3, 4, 5, 8.5]);
  });

  it('converts types and keeps what does not fit', async () => {
    const data = applyOperation(await table('x,k\n1,a\nabc,b\n3,c\n'), { type: 'convert-type', column: 'x', to: { kind: 'number' } });
    expect(cells(data, 'x')).toEqual(['1', null, '3']);
    const back = applyOperation(data, { type: 'convert-type', column: 'x', to: { kind: 'text' } });
    expect(cells(back, 'x')).toEqual(['1', 'abc', '3']);
  });

  it('reads numbers with units', async () => {
    expect(await run('w,k\n5 kg,a\n"1,200 kg",b\n', { type: 'extract-number', column: 'w' }, 'w')).toEqual(['5', '1200']);
    expect(unitNumber('€-3.50')).toEqual({ number: '-3.50', unit: '€' });
    expect([unitNumber('A12'), unitNumber('10-20'), unitNumber('12'), unitNumber('kg')]).toEqual([null, null, null, null]);
  });

  it.each<[string, Operation, RegExp]>([
    ['logarithm of zero', { type: 'transform', column: 'x', method: 'log' }, /1 value is not allowed/],
    ['mean of text', { type: 'fill-missing', column: 'k', method: 'mean' }, /no mean/],
    ['a number that is not one', { type: 'fill-constant', column: 'x', value: 'abc' }, /not a number/],
    ['removing every row', { type: 'filter-rows', filters: [{ column: 'x', operator: 'greater', value: '99' }] }, /every row/],
    ['removing every column', { type: 'drop-columns', columns: ['x', 'k'] }, /every column/],
    ['an unknown column', { type: 'fill-missing', column: 'zz', method: 'mean' }, /no column named/],
    ['a name already in use', { type: 'rename-column', column: 'x', to: 'k' }, /Two columns/],
  ])('refuses %s', async (_, op, message) => {
    const data = await table('x,k\n0,a\n2,b\n,c\n');
    expect(() => applyOperation(data, op)).toThrow(message);
  });

  it('never modifies its input, and replays to an identical dataset', async () => {
    const start = await table('x,c,d\n1, a ,2024-01-01\n,b,2024-01-02\n5,A,\n5,A,\n9,b,2024-01-05\n');
    const step: fc.Arbitrary<Operation> = fc.constantFrom<Operation>(
      { type: 'fill-missing', column: 'x', method: 'mean' },
      { type: 'fill-missing', column: 'd', method: 'forward' },
      { type: 'drop-missing-rows', columns: ['x', 'd'] },
      { type: 'trim-whitespace', columns: ['c'] },
      { type: 'merge-labels', column: 'c', mapping: [{ from: 'A', to: 'a' }] },
      { type: 'drop-duplicates' },
      { type: 'mark-missing', column: 'x', values: ['5'] },
      { type: 'transform', column: 'x', method: 'sqrt' },
      { type: 'filter-rows', filters: [{ column: 'c', operator: 'not-equals', value: 'b' }] },
      { type: 'convert-type', column: 'x', to: { kind: 'text' } },
    );
    const play = (steps: Operation[]) =>
      steps.reduce((data, op) => {
        const before = snapshot(data);
        let next = data;
        try {
          next = applyOperation(data, op);
        } catch {
          // Some orders are invalid, such as the root of a text column; those steps are skipped.
        }
        expect(snapshot(data)).toBe(before);
        return next;
      }, start);
    await fc.assert(
      fc.property(fc.array(step, { maxLength: 8 }), (steps) => {
        const saved = historySchema.parse(JSON.parse(JSON.stringify(steps)));
        expect(snapshot(play(saved))).toBe(snapshot(play(steps)));
      }),
    );
  });

  it('describes and classifies every kind of operation', () => {
    const types = operationSchema.options.map((option) => option.shape.type.value);
    expect(Object.keys(dependence).sort()).toEqual([...types].sort());
    expect(describeOperation({ type: 'drop-columns', columns: ['a', 'b', 'c', 'd', 'e'] })).toBe('Remove columns a, b, c and 2 more');
  });

  it('refuses unknown or malformed operations in saved files', () => {
    expect(operationSchema.safeParse({ type: 'run-code', code: 'x' }).success).toBe(false);
    expect(operationSchema.safeParse({ type: 'cap-outliers', column: 'x', multiplier: -1 }).success).toBe(false);
  });
});

describe('previews', () => {
  it('counts exactly what changes', async () => {
    const data = await table('x,k\n1,a\n,b\n3,a\n');
    const filled = previewOperation(data, { type: 'fill-missing', column: 'x', method: 'mean' });
    expect(filled).toMatchObject({ rowsChanged: 1, cellsChanged: 1, rowsRemoved: 0, columnsAffected: ['x'] });
    expect(filled.examples).toEqual([{ row: 2, column: 'x', before: null, after: '2' }]);
    expect(filled.cautions.join()).toMatch(/33\.3%.*leakage/s);
    const dropped = previewOperation(data, { type: 'drop-missing-rows', columns: ['x'] });
    expect(dropped).toMatchObject({ rowsRemoved: 1, rowsChanged: 0, columnsAffected: [] });
    expect(dropped.removedRows[0]!.row).toBe(2);
    expect(previewOperation(data, { type: 'rename-column', column: 'x', to: 'z' })).toMatchObject({ cellsChanged: 0, columnsAffected: ['x'] });
    expect(previewOperation(data, { type: 'trim-whitespace', columns: ['k'] })).toMatchObject({ cellsChanged: 0, columnsAffected: [] });
  });

  it('keeps original row numbers after rows are removed', async () => {
    const data = applyOperation(await table('x,k\n1,a\n,b\n3,c\n'), { type: 'drop-missing-rows', columns: ['x'] });
    expect(previewOperation(data, { type: 'fill-constant', column: 'x', value: '0' }).cellsChanged).toBe(0);
    expect(previewOperation(data, { type: 'mark-missing', column: 'x', values: ['3'] }).examples[0]!.row).toBe(3);
  });
});

describe('quality checks', () => {
  const messy = async () => {
    const rows = Array.from({ length: 200 }, (_, i) =>
      [
        i + 1,
        i % 50 === 0 ? -999 : 20 + (i % 40),
        ['Paris', 'Lyon', 'paris', ' Lyon', 'PARIS '][i % 5],
        i === 7 ? '2023-02-30' : `2023-03-${String((i % 28) + 1).padStart(2, '0')}`,
        'same',
        i % 10 === 0 ? '' : i % 7,
        `${i % 9} kg`,
        i === 5 ? 'inf' : i % 13,
        20 + (i % 40),
      ].join(','),
    );
    return table(['row_id,age,city,day,fixed,gap,mass,ratio,years', ...rows, rows[3]].join('\n'));
  };

  it('finds each planted problem, with counts and examples', async () => {
    const found = new Map(report(await messy()).issues.map((i) => [i.id, i]));
    expect(found.get('duplicate-rows:')).toMatchObject({ affected: 1, examples: [{ row: 201, value: 'same as row 4' }] });
    expect(found.get('placeholder:age')).toMatchObject({ affected: 4, severity: 'high', kind: 'heuristic' });
    expect(found.get('suspicious-range:age')!.affected).toBe(4);
    expect(found.get('inconsistent-labels:city')!.fixes[0]!.operation).toMatchObject({ type: 'merge-labels' });
    expect(found.get('whitespace:city')!.affected).toBe(81);
    expect(found.get('impossible-dates:day')!.examples).toEqual([{ row: 8, value: '2023-02-30' }]);
    expect(found.get('constant:fixed')).toBeDefined();
    expect(found.get('missing:gap')!.affected).toBe(20);
    expect(found.get('numbers-with-units:mass')).toBeDefined();
    expect(found.get('infinite:ratio')!.affected).toBe(1);
  });

  it('every suggested fix runs and resolves its own issue', async () => {
    const data = await messy();
    for (const issue of report(data).issues) {
      for (const { operation } of issue.fixes) {
        const after = report(applyOperation(data, operationSchema.parse(operation)));
        expect(after.issues.map((i) => i.id), `${issue.id} after ${operation.type}`).not.toContain(issue.id);
      }
    }
  });

  it('reports nothing serious and full scores for clean data', async () => {
    const data = await table(['a,b', ...Array.from({ length: 60 }, (_, i) => `${(i * 7) % 60}.5,${['x', 'y'][i % 2]}`)].join('\n'));
    const { issues, scores } = report(data);
    expect(issues).toEqual([]);
    expect(scores.map((s) => s.value)).toEqual([1, 1, 1, 1]);
  });

  it('computes scores from their stated formula', async () => {
    const { scores } = report(await table('a,b\n1,x\n,y\n3,x\n3,x\n'));
    expect(scores.map((s) => [s.bad, s.total])).toEqual([[1, 8], [1, 4], [0, 7], [0, 4]]);
  });

  it('matches spellings carefully', () => {
    expect(labelKey(' Saint-Étienne ')).toBe(labelKey('saint etienne'));
    expect(labelKey('C')).not.toBe(labelKey('C++'));
    expect(labelKey('1.5')).not.toBe(labelKey('15'));
  });
});

describe('export', () => {
  it('writes a file that reads back the same', async () => {
    const data = await table('a,b\n1,"x, ""y"""\n,"two\nlines"\n3, spaced \n');
    const again = await table(toCsv(data, false));
    expect(cells(again, 'b')).toEqual(cells(data, 'b'));
    expect(cells(again, 'a')).toEqual(cells(data, 'a'));
  });
  it('protects spreadsheets from formulas without touching numbers', async () => {
    const csv = toCsv(await table('a,b\n-5,=1+1\n3,@x\n'), true);
    expect(csv).toBe("a,b\r\n-5,'=1+1\r\n3,'@x\r\n");
  });
});
