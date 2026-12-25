import { describe, expect, it } from 'vitest';
import { toAppError } from '@/core/errors';
import { describeScope, findingSchema, type Finding } from '@/core/finding';
import { seededRandom } from '@/core/random';

const finding: Finding = {
  id: 'f1',
  kind: 'inference',
  type: 'group-difference',
  title: 'Scores differ between groups',
  variables: ['score', 'group'],
  method: { id: 'welch-t', version: '1', parameters: {} },
  evidence: [{ label: 'Mean difference', value: 2.5 }],
  effect: { name: 'Hedges g', value: 0.4, interval: [0.1, 0.7] },
  test: { statistic: 2.6, df: [97.3], p: 0.01 },
  scope: { rowsUsed: 95, rowsTotal: 100, excludedMissing: 5 },
  importance: 0.6,
  assumptions: [{ statement: 'Rows are independent', status: 'not-checked' }],
  limitations: ['An association does not show cause.'],
  nextActions: [],
  datasetVersion: 'v1',
};
const accepts = (change: Partial<Record<keyof Finding, unknown>>) =>
  findingSchema.safeParse({ ...finding, ...change }).success;

describe('finding contract', () => {
  it('accepts a complete finding', () => expect(accepts({})).toBe(true));
  it('rejects a p-value without an effect size', () => expect(accepts({ effect: undefined })).toBe(false));
  it('rejects a result with no stated limitations', () => expect(accepts({ limitations: [] })).toBe(false));
  it('rejects an inference with no uncertainty', () =>
    expect(accepts({ test: undefined, effect: { name: 'd', value: 1 } })).toBe(false));
  it('rejects a partial result that is not declared as a sample', () => {
    const partial = { rowsUsed: 50, rowsTotal: 100, excludedMissing: 0 };
    expect(accepts({ scope: partial })).toBe(false);
    expect(accepts({ scope: { ...partial, sampledWithSeed: 1 } })).toBe(true);
  });
  it('rejects non-finite numbers', () => expect(accepts({ evidence: [{ label: 'x', value: Infinity }] })).toBe(false));

  it('describes which rows were used', () => {
    expect(describeScope({ rowsUsed: 1200, rowsTotal: 1200, excludedMissing: 0 })).toBe('All 1,200 rows');
    expect(describeScope(finding.scope)).toBe('95 of 100 rows, 5 excluded as missing');
    expect(describeScope({ rowsUsed: 50, rowsTotal: 100, excludedMissing: 0, sampledWithSeed: 1 })).toBe(
      'Random sample of 50 from 100 rows',
    );
  });
});

describe('errors and randomness', () => {
  it('classifies failures', () => {
    expect(toAppError(new RangeError('Array buffer allocation failed')).code).toBe('resource-limit');
    expect(toAppError(new RangeError('Invalid array length')).code).toBe('resource-limit');
    expect(toAppError(new DOMException('', 'AbortError')).code).toBe('cancelled');
    expect(toAppError('odd').message).toBe('odd');
  });

  it('repeats the same sequence for the same seed', () => {
    const draw = (seed: number) => Array.from({ length: 5 }, seededRandom(seed));
    expect(draw(1)).toEqual(draw(1));
    expect(draw(1)).not.toEqual(draw(2));
  });
});
