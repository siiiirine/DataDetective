import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { moments } from '@/stats/moments';

describe('moments', () => {
  it('matches a hand calculation', () => {
    const m = moments([2, 4, 4, 4, 5, 5, 7, 9]);
    expect(m).toMatchObject({ count: 8, mean: 5, min: 2, max: 9 });
    expect(m.variance).toBeCloseTo(32 / 7, 14);
  });

  it('stays exact when values are huge compared with their spread', () => {
    // The textbook sum-of-squares formula fails here.
    expect(moments([1e9 + 4, 1e9 + 7, 1e9 + 13, 1e9 + 16]).variance).toBe(30);
  });

  it('skips missing values and reports undefined results as NaN', () => {
    expect(moments([1, 999, 3], new Uint8Array([1, 0, 1]))).toMatchObject({ count: 2, mean: 2, variance: 2 });
    expect(moments([])).toMatchObject({ count: 0, mean: NaN });
    expect(moments([5])).toMatchObject({ count: 1, mean: 5, variance: NaN });
  });

  it('does not depend on row order', async () => {
    await fc.assert(
      fc.property(fc.array(fc.double({ min: -1e6, max: 1e6, noNaN: true }), { minLength: 2 }), (values) => {
        const a = moments(values);
        const b = moments([...values].reverse());
        expect(Math.abs(a.mean - b.mean)).toBeLessThanOrEqual(1e-8);
        expect(Math.abs(a.variance - b.variance)).toBeLessThanOrEqual(1e-9 * Math.max(1, a.variance));
      }),
    );
  });
});
