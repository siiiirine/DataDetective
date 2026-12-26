import { z } from '@/core/zod';

export const columnKinds = ['number', 'date', 'category', 'text', 'boolean'] as const;
export const columnKindSchema = z.enum(columnKinds);
export type ColumnKind = z.infer<typeof columnKindSchema>;

export const dateOrders = ['ymd', 'dmy', 'mdy'] as const;
export const typeChoiceSchema = z.object({
  kind: columnKindSchema,
  /** Which number comes first in dates such as 03/04/2025. */
  dateOrder: z.enum(dateOrders).optional(),
  /** Whether a comma separates decimals (3,14) or thousands (3,140). */
  comma: z.enum(['decimal', 'thousands']).optional(),
  /** A sign to leave out of every number, such as € or %. */
  unit: z.string().min(1).max(5).optional(),
});
export type TypeChoice = z.infer<typeof typeChoiceSchema>;

export const defaultMissingTokens = ['NA', 'N/A', 'n/a', 'NaN', 'nan', 'null', 'NULL', 'None', '#N/A'];

/** Everything needed to read the original file the same way again. Unset values are detected. */
export const importSettingsSchema = z.object({
  encoding: z.string().max(40).optional(),
  delimiter: z.string().length(1).optional(),
  header: z.boolean().optional(),
  /** How many rows stand above the table, such as a title. */
  skip: z.number().int().min(0).max(1000).optional(),
  sheet: z.string().optional(),
  missingTokens: z.array(z.string().max(100)).max(100).optional(),
  types: z.record(z.string(), typeChoiceSchema).optional(),
});
export type ImportSettings = z.infer<typeof importSettingsSchema>;
