import { z } from './zod';

export const modelIds = ['baseline', 'linear', 'ridge', 'lasso', 'logistic', 'tree', 'forest', 'boosting', 'knn', 'svm', 'bayes'] as const;
export type ModelId = (typeof modelIds)[number];
export type Task = 'classification' | 'regression';

interface Parameter {
  name: string;
  label: string;
  help: string;
  value: number;
  min: number;
  max: number;
  step: number;
}
const parameter = (name: string, label: string, help: string, value: number, min: number, max: number, step = 1): Parameter => ({ name, label, help, value, min, max, step });
const depth = parameter('max_depth', 'Greatest depth', 'Deeper trees can fit finer detail, and noise. 0 means no limit.', 0, 0, 50);
const leaf = parameter('min_samples_leaf', 'Fewest rows in a leaf', 'Larger values give smoother predictions.', 5, 1, 500);

export const models: Record<ModelId, { name: string; tasks: Task[]; how: string; parameters: Parameter[] }> = {
  baseline: { name: 'Baseline', tasks: ['classification', 'regression'], how: 'Always predicts the average, or the most common label. Every model has to beat it.', parameters: [] },
  linear: { name: 'Linear regression', tasks: ['regression'], how: 'Adds up a fixed amount for each feature.', parameters: [] },
  ridge: { name: 'Ridge regression', tasks: ['regression'], how: 'Linear regression that keeps the amounts small, which helps when features overlap.', parameters: [parameter('alpha', 'Penalty', 'Larger values shrink the amounts more.', 1, 0.001, 10_000, 0.001)] },
  lasso: { name: 'Lasso regression', tasks: ['regression'], how: 'Linear regression that drops features of little use.', parameters: [parameter('alpha', 'Penalty', 'As a share of the smallest value that removes every feature.', 0.01, 0.0001, 1, 0.0001)] },
  logistic: { name: 'Logistic regression', tasks: ['classification'], how: 'Adds up a fixed amount for each feature to get a probability.', parameters: [parameter('C', 'Freedom', 'Smaller values shrink the amounts more.', 1, 0.001, 1000, 0.001)] },
  tree: { name: 'Decision tree', tasks: ['classification', 'regression'], how: 'A series of yes/no questions. Easy to follow, but unstable.', parameters: [{ ...depth, value: 5 }, leaf] },
  forest: { name: 'Random forest', tasks: ['classification', 'regression'], how: 'Averages many different trees.', parameters: [parameter('n_estimators', 'Trees', 'More trees are steadier and slower.', 100, 10, 500, 10), depth, { ...leaf, value: 2 }] },
  boosting: { name: 'Gradient boosting', tasks: ['classification', 'regression'], how: 'Adds small trees one after another, each correcting the last (LightGBM).', parameters: [parameter('n_estimators', 'Trees', 'More trees fit finer detail.', 100, 10, 1000, 10), parameter('learning_rate', 'Step size', 'Smaller steps need more trees.', 0.1, 0.005, 1, 0.005), parameter('num_leaves', 'Leaves per tree', 'More leaves fit finer detail.', 31, 2, 255)] },
  knn: { name: 'Nearest neighbours', tasks: ['classification', 'regression'], how: 'Looks up the most similar known rows.', parameters: [parameter('n_neighbors', 'Neighbours', 'More neighbours give smoother predictions.', 10, 1, 200)] },
  svm: { name: 'Support vector machine', tasks: ['classification'], how: 'Finds the widest gap between labels, allowing curves. For up to 5,000 rows.', parameters: [parameter('C', 'Freedom', 'Larger values follow the training rows more closely.', 1, 0.01, 1000, 0.01)] },
  bayes: { name: 'Naive Bayes', tasks: ['classification'], how: 'Treats each feature as separate evidence. Very fast.', parameters: [] },
};
/** Above this many rows the model takes too long in a browser. */
export const svmRows = 5000;
export const modelRows = 50_000;

export const metrics = {
  accuracy: { name: 'Accuracy', task: 'classification', higher: true, help: 'Share of rows with the right label. Misleading when one label is rare.' },
  balanced: { name: 'Balanced accuracy', task: 'classification', higher: true, help: 'Average share found of each label, so that rare labels count as much.' },
  precision: { name: 'Precision', task: 'classification', higher: true, help: 'Of the rows given a label, the share that really have it.' },
  recall: { name: 'Recall', task: 'classification', higher: true, help: 'Of the rows that really have a label, the share that were found.' },
  f1: { name: 'F1', task: 'classification', higher: true, help: 'Combines precision and recall.' },
  rocAuc: { name: 'ROC AUC', task: 'classification', higher: true, help: 'Chance that a row with the label is ranked above one without it. 0.5 is guessing.' },
  prAuc: { name: 'PR AUC', task: 'classification', higher: true, help: 'Precision averaged over all levels of recall. Compare it with the share of the label.' },
  mae: { name: 'Mean absolute error', task: 'regression', higher: false, help: 'Typical size of an error, in the units of the target.' },
  mse: { name: 'Mean squared error', task: 'regression', higher: false, help: 'Average squared error. Large errors weigh heavily.' },
  rmse: { name: 'Root mean squared error', task: 'regression', higher: false, help: 'Like the average error, but large errors weigh more. In the units of the target.' },
  r2: { name: 'R²', task: 'regression', higher: true, help: 'Share of the variation explained. 0 is no better than the average, and it can be negative.' },
} as const;
export type Metric = keyof typeof metrics;
const metricIds = Object.keys(metrics) as [Metric, ...Metric[]];

export const treatments = ['auto', 'power', 'bins', 'ordered'] as const;
export const modelConfigSchema = z.object({
  task: z.enum(['classification', 'regression']),
  target: z.string().min(1),
  /** The label counted as a "yes" when there are two. */
  positive: z.string().nullable().default(null),
  features: z.array(z.object({ name: z.string().min(1), treatment: z.enum(treatments).default('auto') })).min(1).max(200),
  combine: z.enum(['none', 'products', 'squares']).default('none'),
  selection: z.object({ method: z.enum(['none', 'correlation', 'variance', 'information', 'elimination']), keep: z.number().int().min(1).max(500) }).default({ method: 'none', keep: 20 }),
  split: z.enum(['random', 'time', 'group']).default('random'),
  /** The date or number that gives the order, or the column whose rows must stay together. */
  splitBy: z.string().nullable().default(null),
  testShare: z.number().min(0.1).max(0.5).default(0.2),
  folds: z.number().int().min(2).max(10).default(5),
  seed: z.number().int().min(0).max(4_294_967_295).default(1),
  balance: z.boolean().default(false),
  /** Chooses the main setting of each model inside the training folds. */
  tune: z.boolean().default(false),
  metric: z.enum(metricIds),
  models: z.array(z.object({ id: z.enum(modelIds), parameters: z.record(z.string(), z.number()) })).min(1),
});
export type ModelConfig = z.infer<typeof modelConfigSchema>;

const score = z.object({ mean: z.number().nullable(), sd: z.number().nullable() });
const scores = z.partialRecord(z.enum(metricIds), score);
/** What is kept of a run: enough to compare it and to repeat it. */
export const experimentSchema = z.object({
  id: z.string().min(1),
  at: z.number(),
  name: z.string().min(1).max(200),
  datasetVersion: z.string(),
  config: modelConfigSchema,
  rows: z.object({ train: z.number(), test: z.number(), excluded: z.number() }),
  warnings: z.array(z.string()),
  results: z.array(z.object({ model: z.enum(modelIds), validation: scores, training: scores, fitMs: z.number(), features: z.number(), parameters: z.record(z.string(), z.number()), skipped: z.string().optional() })),
  /** Set once the reserved test rows have been used. */
  test: z.object({ model: z.enum(modelIds), at: z.number(), scores: z.partialRecord(z.enum(metricIds), z.object({ value: z.number().nullable(), low: z.number().nullable(), high: z.number().nullable() })) }).nullable(),
});
export type Experiment = z.infer<typeof experimentSchema>;
export type ModelResult = Experiment['results'][number];

/** The best model by the chosen metric in cross-validation, never by the test rows. */
export function bestModel(results: ModelResult[], metric: Metric): ModelResult | null {
  const usable = results.filter((r) => r.validation[metric]?.mean != null);
  const sign = metrics[metric].higher ? 1 : -1;
  return usable.reduce<ModelResult | null>((best, r) => (best && sign * best.validation[metric]!.mean! >= sign * r.validation[metric]!.mean! ? best : r), null);
}

export interface TableColumn {
  name: string;
  kind: 'number' | 'date' | 'category' | 'text';
  /** Numbers, dates in days, or codes into "labels". NaN is missing. */
  values: Float64Array;
  labels: string[];
  texts: string[] | null;
  fill: 'mean' | 'median' | 'mode';
  /** Multiplier of the outlier limits to learn inside each training fold. */
  cap: number | null;
}
export interface ModelTable {
  columns: TableColumn[];
  target: { values: Float64Array; labels: string[] } | null;
  /** Order in time, or group codes, for the split. */
  splitBy: Float64Array | null;
  rowIds: Uint32Array;
  excluded: number;
  warnings: string[];
}
