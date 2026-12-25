import { z } from '@/core/zod';

/** How strong a claim is. The interface must never present one kind as another. */
export const claimKinds = ['measurement', 'inference', 'heuristic', 'recommendation', 'hypothesis'] as const;
export type ClaimKind = (typeof claimKinds)[number];

const finite = z.number().refine(Number.isFinite, 'must be finite');

const scopeSchema = z
  .object({
    rowsUsed: z.number().int().nonnegative(),
    rowsTotal: z.number().int().nonnegative(),
    excludedMissing: z.number().int().nonnegative(),
    /** Present only when the result came from a random sample. */
    sampledWithSeed: z.number().int().optional(),
    /** Set when some rows were held back: whether this used the open part or the held-back part. */
    part: z.enum(['explore', 'confirm']).optional(),
  })
  .refine((s) => s.rowsUsed + s.excludedMissing <= s.rowsTotal, 'rows used and excluded exceed the total')
  .refine(
    (s) => s.sampledWithSeed !== undefined || s.rowsUsed + s.excludedMissing === s.rowsTotal,
    'unaccounted rows: a result from part of the data must be declared as a sample',
  );
export type Scope = z.infer<typeof scopeSchema>;

export const findingSchema = z
  .object({
    id: z.string().min(1),
    kind: z.enum(claimKinds),
    type: z.string().min(1),
    title: z.string().min(1),
    variables: z.array(z.string()),
    method: z.object({
      id: z.string().min(1),
      version: z.string().min(1),
      parameters: z.record(z.string(), z.unknown()),
    }),
    evidence: z.array(z.object({ label: z.string().min(1), value: z.union([finite, z.string()]) })).min(1),
    effect: z
      .object({ name: z.string(), value: finite, interval: z.tuple([finite, finite]).optional() })
      .optional(),
    test: z
      .object({
        statistic: finite,
        df: z.array(finite).optional(),
        p: z.number().min(0).max(1),
        pAdjusted: z.number().min(0).max(1).optional(),
        family: z.string().optional(),
      })
      .optional(),
    scope: scopeSchema,
    importance: z.number().min(0).max(1),
    assumptions: z.array(
      z.object({ statement: z.string(), status: z.enum(['met', 'doubtful', 'violated', 'not-checked']) }),
    ),
    limitations: z.array(z.string().min(1)).min(1),
    nextActions: z.array(z.object({ label: z.string(), actionId: z.string() })),
    datasetVersion: z.string().min(1),
  })
  .refine((f) => !f.test || f.effect, { message: 'a p-value must be accompanied by an effect size', path: ['effect'] })
  .refine((f) => f.kind !== 'inference' || f.test || f.effect?.interval, {
    message: 'an inference needs a test or an interval',
    path: ['kind'],
  });
export type Finding = z.infer<typeof findingSchema>;

export function describeScope(scope: Scope): string {
  const n = (value: number) => value.toLocaleString('en');
  const base =
    scope.sampledWithSeed === undefined
      ? scope.excludedMissing === 0
        ? `All ${n(scope.rowsTotal)} rows`
        : `${n(scope.rowsUsed)} of ${n(scope.rowsTotal)} rows`
      : `Random sample of ${n(scope.rowsUsed)} from ${n(scope.rowsTotal)} rows`;
  const full = scope.excludedMissing > 0 ? `${base}, ${n(scope.excludedMissing)} excluded as missing` : base;
  return scope.part ? `${full} (${scope.part === 'confirm' ? 'held-back rows only' : 'held-back rows left out'})` : full;
}
