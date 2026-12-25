import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { byteSize, categoryColumn, createDataset, filterRows, numberColumn, sortRows } from '@/data/column';

describe('column store', () => {
  it('keeps zero, empty text and infinity distinct from missing', () => {
    expect([...numberColumn('a', [0, null, NaN, Infinity]).valid]).toEqual([1, 0, 0, 1]);
    const text = categoryColumn('b', ['', null, 'x']);
    expect([...text.valid]).toEqual([1, 0, 1]);
    expect(text.dictionary).toEqual(['', 'x']);
  });

  it('never matches missing rows in a filter, even though they are stored as zero', () => {
    expect([...filterRows(numberColumn('a', [0, null, 5]), (v) => v <= 0)]).toEqual([0]);
  });

  it('sorts missing values last in both directions', () => {
    const column = numberColumn('a', [3, null, 1, Infinity, -Infinity]);
    expect([...sortRows(column)]).toEqual([4, 2, 0, 3, 1]);
    expect([...sortRows(column, 'descending')]).toEqual([3, 0, 2, 4, 1]);
  });

  it('sorts categories by label, not by order of appearance', () => {
    expect([...sortRows(categoryColumn('a', ['item 10', 'item 2', null, 'item 1']))]).toEqual([3, 1, 0, 2]);
  });

  it('sorting is a stable permutation for any input, in either direction', async () => {
    const value = fc.option(fc.oneof(fc.integer({ min: -3, max: 3 }), fc.double({ noNaN: true })));
    await fc.assert(
      fc.property(fc.array(value), fc.boolean(), (input, descending) => {
        const order = [...sortRows(numberColumn('a', input), descending ? 'descending' : 'ascending')];
        expect([...order].sort((a, b) => a - b)).toEqual(input.map((_, i) => i));
        for (let i = 1; i < order.length; i++) {
          const [p, q] = [order[i - 1]!, order[i]!];
          const [x, y] = [input[p]!, input[q]!];
          if (y === null) continue;
          expect(x).not.toBeNull();
          expect((descending ? x > y : x < y) || (x === y && p < q)).toBe(true);
        }
      }),
    );
  });

  it('rejects uneven columns and duplicate names', () => {
    expect(() => createDataset([numberColumn('a', [1]), numberColumn('b', [1, 2])])).toThrow(/does not have 1 rows/);
    expect(() => createDataset([numberColumn('a', [1]), numberColumn('a', [2])])).toThrow(/Two columns/);
  });

  it('counts values and validity in the memory estimate', () => {
    expect(byteSize(createDataset([numberColumn('a', [1, 2, 3])]))).toBe(27);
  });
});
