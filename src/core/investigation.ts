import { findingSchema } from './finding';
import { z } from './zod';

/** Rows set aside before exploring, so that ideas can later be tested on data that did not suggest them. */
export const holdoutSchema = z.object({ seed: z.number().int(), share: z.number().min(0.1).max(0.5), createdAt: z.number() });
export type Holdout = z.infer<typeof holdoutSchema>;
export type Part = { seed: number; share: number; use: 'explore' | 'confirm' } | null;

export const analysisMethods = [
  'one-sample-t', 'paired-t', 'welch-t', 'mann-whitney', 'wilcoxon', 'anova', 'welch-anova', 'kruskal-wallis',
  'chi-square', 'fisher-exact', 'one-proportion', 'two-proportions', 'pearson', 'spearman', 'kendall', 'normality', 'brown-forsythe', 'regression',
  'two-way-anova', 'ancova', 'repeated-anova', 'friedman', 'mixed-anova', 'mcnemar', 'reliability', 'logistic',
] as const;
export type AnalysisMethod = (typeof analysisMethods)[number];

export const analysisSchema = z.object({
  method: z.enum(analysisMethods),
  /** The column being explained or described. */
  outcome: z.string().min(1),
  /** Groups, a second measurement, or predictors, depending on the method. */
  others: z.array(z.string().min(1)).max(40).default([]),
  /** The column of which only the gaps are studied: whether a value is missing, not what it is. */
  gaps: z.string().nullable().default(null),
  reference: z.number().default(0),
  /** The label counted as a success in a proportion. */
  success: z.string().nullable().default(null),
  /** Adds the square of each number predictor, to describe a curve. */
  curved: z.boolean().default(false),
  /** For labels that took part by their position: the labels from lowest to highest. Filled in with the result. */
  orders: z.record(z.string(), z.array(z.string())).default({}),
  confidence: z.number().min(0.5).max(0.999).default(0.95),
});
export type Analysis = z.infer<typeof analysisSchema>;

export const verdicts = ['open', 'supported', 'not-supported', 'inconclusive'] as const;
export type Verdict = (typeof verdicts)[number];
export const verdictLabels: Record<Verdict, string> = {
  open: 'Open',
  supported: 'Supported by this data',
  'not-supported': 'Not supported',
  inconclusive: 'Inconclusive',
};

const event = { id: z.string().min(1), at: z.number() };
export const entrySchema = z.discriminatedUnion('type', [
  z.object({ ...event, type: z.literal('test'), analysis: analysisSchema, finding: findingSchema, interpretation: z.string().max(2000) }),
  z.object({ ...event, type: z.literal('note'), text: z.string().min(1).max(5000) }),
  z.object({ ...event, type: z.literal('hypothesis'), text: z.string().max(1000) }),
  z.object({ ...event, type: z.literal('verdict'), verdict: z.enum(verdicts), text: z.string().max(1000) }),
]);
export type Entry = z.infer<typeof entrySchema>;

export const investigationSchema = z.object({
  id: z.string().min(1),
  createdAt: z.number(),
  question: z.string().min(1).max(500),
  hypothesis: z.string().max(1000),
  verdict: z.enum(verdicts),
  /** Where to start; the person can change it. */
  start: analysisSchema.nullable(),
  entries: z.array(entrySchema).max(500),
});
export type Investigation = z.infer<typeof investigationSchema>;

/**
 * Why a verdict cannot be given yet, or null when it can.
 * Exploring and confirming on the same rows makes any pattern look real, so support needs held-back rows.
 */
export function verdictProblem(investigation: Investigation, verdict: Verdict): string | null {
  const tests = investigation.entries.filter((e) => e.type === 'test');
  if (verdict === 'open') return null;
  if (tests.length === 0) return 'Run at least one test first.';
  if (verdict === 'supported' && !tests.some((t) => t.finding.scope.part === 'confirm')) {
    return 'This needs a test on held-back rows. The rows that suggested an idea cannot also confirm it.';
  }
  return null;
}
