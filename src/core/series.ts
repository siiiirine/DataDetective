import { z } from '@/core/zod';

export const steps = {
  hour: { name: 'Hour', many: 'hours', ms: 3_600_000, seasons: [24, 168] },
  day: { name: 'Day', many: 'days', ms: 86_400_000, seasons: [7, 365] },
  week: { name: 'Week', many: 'weeks', ms: 604_800_000, seasons: [52] },
  month: { name: 'Month', many: 'months', ms: 2_629_800_000, seasons: [12] },
  quarter: { name: 'Quarter', many: 'quarters', ms: 7_889_400_000, seasons: [4] },
  year: { name: 'Year', many: 'years', ms: 31_557_600_000, seasons: [] },
} as const satisfies Record<string, { name: string; many: string; ms: number; seasons: readonly number[] }>;
export type Step = keyof typeof steps;
export const stepOrder = Object.keys(steps) as Step[];

export const seriesMeasures = { mean: 'Average', median: 'Median', sum: 'Total', count: 'Number of rows' } as const;

export const seriesRequestSchema = z.object({
  time: z.string(),
  /** Null counts rows. */
  value: z.string().nullable(),
  measure: z.enum(['mean', 'median', 'sum', 'count']),
  /** Null picks the shortest period that the dates fill well. */
  step: z.enum(['hour', 'day', 'week', 'month', 'quarter', 'year']).nullable().default(null),
});
export type SeriesRequest = z.infer<typeof seriesRequestSchema>;

export interface Series {
  request: SeriesRequest;
  step: Step;
  /** Start of each period, in milliseconds, without gaps. */
  starts: number[];
  /** Null where no value is known. */
  values: (number | null)[];
  rows: number;
  rowsTotal: number;
  missing: number;
  notes: string[];
}

export const forecastMethods = {
  naive: { name: 'Last value', how: 'Repeats the last value. The bar every other method has to clear.' },
  seasonal: { name: 'Last season', how: 'Repeats the values of the last full season.' },
  average: { name: 'Moving average', how: 'Repeats the average of the latest periods.' },
  smoothing: { name: 'Exponential smoothing', how: 'Follows the level and a fading trend, with more weight on recent periods.' },
  arima: { name: 'ARIMA', how: 'Learns how each period depends on the ones before it.' },
} as const;
export type ForecastMethod = keyof typeof forecastMethods;

const scoreSchema = z.object({
  method: z.enum(['naive', 'seasonal', 'average', 'smoothing', 'arima']),
  mae: z.number(),
  rmse: z.number(),
  /** Error relative to repeating the last value (or season) within the training periods. */
  mase: z.number().nullable(),
  /** Share of the real values that fell inside the interval. */
  coverage: z.number(),
  detail: z.string().max(300),
});
export type ForecastScore = z.infer<typeof scoreSchema>;

export const forecastSchema = z.object({
  id: z.string(),
  at: z.number(),
  datasetVersion: z.string(),
  request: seriesRequestSchema,
  step: z.enum(['hour', 'day', 'week', 'month', 'quarter', 'year']),
  season: z.number().int(),
  log: z.boolean(),
  level: z.number(),
  origins: z.number().int(),
  method: z.enum(['naive', 'seasonal', 'average', 'smoothing', 'arima']),
  scores: z.array(scoreSchema).max(10),
  points: z.array(z.object({ at: z.number(), value: z.number(), low: z.number(), high: z.number() })).max(1000),
});
export type Forecast = z.infer<typeof forecastSchema>;
