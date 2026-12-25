import { describe, expect, it } from 'vitest';
import { experimentSchema, modelConfigSchema, type Experiment, type ModelId } from '@/core/modelling';
import { categoryColumn, createDataset, numberColumn, type Dataset } from '@/data/column';
import { comparisonProblem, readRun } from '@/engine/modelReading';
import { modelTable, undoFitted } from '@/engine/modelTable';
import { applyOperation } from '@/operations/apply';
import type { Operation } from '@/operations/schema';

const base = createDataset([
  numberColumn('x', [1, null, 3, 4, 5, 6, 7, 8, 9, 500]),
  numberColumn('y', [1, 2, null, 4, 5, 6, 7, 8, 9, 10]),
  categoryColumn('size', ['10 big', '2 small', '2 small', '10 big', null, '2 small', '10 big', '2 small', '2 small', '10 big']),
]);
const stagesOf = (operations: Operation[]) => operations.reduce<Dataset[]>((s, op) => [...s, applyOperation(s.at(-1)!, op)], [base]);
const request = (change: object = {}) => ({ target: 'y', task: 'regression' as const, features: [{ name: 'x', treatment: 'auto' as const }, { name: 'size', treatment: 'auto' as const }], split: 'random' as const, splitBy: null, seed: 1, ...change });
const table = (operations: Operation[], change = {}) => modelTable(stagesOf(operations), operations, request(change));

describe('modelling table', () => {
  it('undoes filling and capping so that they are learned inside each fold', () => {
    const t = table([{ type: 'fill-missing', column: 'x', method: 'mean' }, { type: 'cap-outliers', column: 'x', multiplier: 1.5 }]);
    const x = t.columns[0]!;
    expect(Array.from(x.values)).toEqual([1, NaN, 4, 5, 6, 7, 8, 9, 500]); // the row without a target is left out
    expect(x).toMatchObject({ fill: 'mean', cap: 1.5 });
    expect(t.excluded).toBe(1);
    expect(t.warnings).toEqual([]);
  });
  it('follows renamed columns and removed rows', () => {
    const operations: Operation[] = [
      { type: 'fill-missing', column: 'x', method: 'median' },
      { type: 'rename-column', column: 'x', to: 'z' },
      { type: 'filter-rows', filters: [{ column: 'z', operator: 'less', value: '100' }] },
    ];
    const { data, learned } = undoFitted(stagesOf(operations), operations);
    expect(data.rowCount).toBe(9);
    expect(Array.from(data.columns[0]!.valid)).toEqual([1, 0, 1, 1, 1, 1, 1, 1, 1]);
    expect(learned.get('z')).toEqual({ fill: 'median' });
  });
  it('never trains on invented answers, and says what it cannot undo', () => {
    expect(table([{ type: 'fill-missing', column: 'y', method: 'mean' }]).excluded).toBe(1);
    expect(table([{ type: 'cap-outliers', column: 'x', multiplier: 1.5 }, { type: 'transform', column: 'x', method: 'sqrt' }]).warnings[0]).toMatch(/cannot be relearned/);
    expect(table([{ type: 'fill-missing', column: 'x', method: 'forward' }]).warnings[0]).toMatch(/neighbouring rows/);
    expect(table([{ type: 'filter-rows', filters: [{ column: 'y', operator: 'greater', value: '2' }] }]).warnings[0]).toMatch(/based on "y"/);
  });
  it('orders labels naturally and keeps gaps as gaps', () => {
    const size = table([]).columns[1]!;
    expect(size.labels).toEqual(['2 small', '10 big']);
    expect(Array.from(size.values)).toEqual([1, 0, 1, NaN, 0, 1, 0, 0, 1]);
  });
  it('explains impossible requests', () => {
    expect(() => table([], { target: 'x' })).toThrow(/cannot also be a feature/);
    expect(() => table([], { target: 'size', features: [{ name: 'x' }] })).toThrow(/needs a number/);
    expect(() => table([], { split: 'time' })).toThrow(/Choose the column/);
    expect(() => table([], { split: 'time', splitBy: 'size' })).toThrow(/date or number/);
  });
});

function run(scores: [ModelId, number, number][], change: object = {}, sd = 0.02): Experiment {
  const config = modelConfigSchema.parse({ task: 'classification', target: 't', features: [{ name: 'x' }], metric: 'rocAuc', models: [{ id: 'baseline', parameters: {} }], ...change });
  const metric = config.metric;
  return experimentSchema.parse({
    id: 'e', at: 0, name: 'e', datasetVersion: 'v', config, rows: { train: 80, test: 20, excluded: 0 }, warnings: [], test: null,
    results: scores.map(([model, validation, training]) => ({ model, validation: { [metric]: { mean: validation, sd } }, training: { [metric]: { mean: training, sd } }, fitMs: 1, features: 1, parameters: {} })),
  });
}
const words = (r: Experiment) => readRun(r).map((x) => x.text).join(' ');

describe('reading of scores', () => {
  it('says when nothing beats the baseline', () => {
    expect(words(run([['baseline', 0.5, 0.5], ['forest', 0.51, 1]]))).toMatch(/No model is clearly better/);
  });
  it('names the best model, a simpler rival and overfitting', () => {
    const text = words(run([['baseline', 0.5, 0.5], ['logistic', 0.79, 0.8], ['forest', 0.8, 1]]));
    expect(text).toMatch(/Random forest does best/);
    expect(text).toMatch(/Logistic regression is within one standard deviation/);
    expect(text).toMatch(/fits some noise/);
  });
  it('treats smaller errors as better, and doubts perfection', () => {
    expect(words(run([['baseline', 10, 10], ['ridge', 4, 3.9]], { task: 'regression', metric: 'rmse' }, 0.2))).toMatch(/Ridge regression does best.*60% less/);
    expect(words(run([['baseline', 0.5, 0.5], ['forest', 0.999, 1]]))).toMatch(/almost perfect/);
  });
  it('only ranks runs that used the same rows and question', () => {
    const a = run([['baseline', 0.5, 0.5]]);
    expect(comparisonProblem(a, run([['forest', 0.7, 0.7]]))).toBeNull();
    expect(comparisonProblem(a, run([['forest', 0.7, 0.7]], { seed: 2 }))).toMatch(/split differently/);
    expect(comparisonProblem(a, run([['forest', 0.7, 0.7]], { target: 'u' }))).toMatch(/different things/);
  });
});
