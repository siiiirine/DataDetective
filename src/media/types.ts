import { z } from '@/core/zod';

/**
 * Media are images, signals (numbers in order) and texts. Each item is measured into one row of a table, which every
 * stage can then analyse. A pack keeps what the table cannot hold: previews, descriptions for comparison, and checks.
 */
export const mediaKinds = ['images', 'signals', 'texts'] as const;
export type MediaKind = (typeof mediaKinds)[number];

export const mediaSummarySchema = z.object({
  kind: z.enum(mediaKinds),
  items: z.number().int().nonnegative(),
  /** What the checks found, in plain sentences, for the report. */
  findings: z.array(z.string().max(600)).max(30).default([]),
});
export type MediaSummary = z.infer<typeof mediaSummarySchema>;

/** Decisions about items before training. The items and the table stay as they were. */
export const preparedSchema = z.object({
  /** Items left out. */
  out: z.array(z.number().int().nonnegative()).default([]),
  /** Corrected labels by item. */
  labels: z.record(z.string(), z.string().max(200)).default({}),
  /** Null keeps the splits the dataset came with. */
  split: z.object({ train: z.number().min(0.1).max(1), validation: z.number().min(0).max(0.9), seed: z.number().int().nonnegative() }).nullable().default(null),
});
export type Prepared = z.infer<typeof preparedSchema>;

const index = z.number().int().nonnegative();
const itemSchema = z.object({
  name: z.string(),
  label: z.string(),
  split: z.string(),
  /** Measurements shown with the item, in the order of "measures". */
  values: z.array(z.number().nullable()),
  /** Position of the preview in the pack. */
  at: index,
  size: index,
  /** Images: width and height. Signals: length and channels. Texts: characters and words. */
  shape: z.tuple([z.number(), z.number()]),
});
export type MediaItem = z.infer<typeof itemSchema>;

const doubtSchema = z.object({ item: index, suggested: z.string(), agree: index, of: index });
const separationSchema = z.object({
  rows: index,
  neighbours: index,
  accuracy: z.number(),
  baseline: z.number(),
  labels: z.array(z.string()),
  /** Rows are true labels, columns are predicted ones. */
  confusion: z.array(z.array(index)),
  /** True when items marked as test were judged from items marked as training. */
  acrossSplits: z.boolean(),
});
export const healthSchema = z.object({
  labels: z.array(z.object({ label: z.string(), count: index })),
  splits: z.array(z.object({ split: z.string(), count: index })),
  /** Groups of identical or nearly identical items. */
  copies: z.array(z.object({ items: z.array(index), exact: z.boolean() })),
  /** Groups that occur in more than one split. */
  leaks: z.array(index),
  /** Groups whose copies carry different labels. */
  conflicts: z.array(index),
  doubts: z.array(doubtSchema),
  separation: separationSchema.nullable(),
  unusual: z.array(z.object({ item: index, reason: z.string() })),
  unreadable: z.array(z.object({ name: z.string(), reason: z.string() })),
  notices: z.array(z.string()),
  /** Position on the map, for a sample of items. */
  map: z.array(z.tuple([index, z.number(), z.number()])),
});
export type Health = z.infer<typeof healthSchema>;

export const packHeaderSchema = z.object({
  version: z.literal(1),
  kind: z.enum(mediaKinds),
  measures: z.array(z.string()),
  channels: z.array(z.string()),
  /** Samples per second, when all signals share one. */
  rate: z.number().nullable(),
  items: z.array(itemSchema),
  /** Per item and channel: number of values, sum, sum of squares. Used for normalisation. */
  sums: z.array(z.array(z.number())),
  health: healthSchema,
});
export type PackHeader = z.infer<typeof packHeaderSchema>;

export interface Finding {
  level: 'high' | 'medium' | 'low' | 'good';
  title: string;
  detail: string;
  items: number[];
}

/** One item after measuring, before the dataset is judged as a whole. */
export interface Measured {
  name: string;
  label: string;
  split: string;
  shape: [number, number];
  values: (number | null)[];
  texts: string[];
  preview: Uint8Array<ArrayBuffer>;
  /** Numbers that describe the content, for comparing items. */
  descriptor: Float32Array;
  /** Equal for items with exactly the same content. */
  hash: string;
  /** Small greyscale copy, for finding near copies. Images only. */
  tiny: Uint8Array | null;
  sums: number[];
}
export interface Source {
  path: string;
  blob: Blob;
}
