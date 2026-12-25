import { z } from '@/core/zod';
import { typeChoiceSchema } from '@/core/project';
import { filterSchema } from '@/data/view';

const column = z.string();
const columns = z.array(z.string()).min(1);
const finite = z.number().refine(Number.isFinite, 'must be finite');

/** Every permitted cleaning operation. Project files hold these records, never code. */
export const operationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('drop-missing-rows'), columns }),
  z.object({ type: z.literal('fill-missing'), column, method: z.enum(['mean', 'median', 'mode', 'forward', 'backward']) }),
  z.object({ type: z.literal('fill-constant'), column, value: z.string() }),
  z.object({ type: z.literal('mark-missing'), column, values: z.array(z.string()).min(1) }),
  z.object({ type: z.literal('clear-unreadable'), column }),
  z.object({ type: z.literal('extract-number'), column }),
  z.object({ type: z.literal('trim-whitespace'), columns }),
  z.object({ type: z.literal('merge-labels'), column, mapping: z.array(z.object({ from: z.string(), to: z.string() })).min(1) }),
  z.object({ type: z.literal('drop-duplicates') }),
  z.object({ type: z.literal('convert-type'), column, to: typeChoiceSchema }),
  z.object({ type: z.literal('cap-outliers'), column, multiplier: finite.pipe(z.number().positive()) }),
  z.object({ type: z.literal('scale'), column, method: z.enum(['standard', 'min-max', 'robust']) }),
  z.object({ type: z.literal('transform'), column, method: z.enum(['log', 'log1p', 'sqrt']) }),
  z.object({ type: z.literal('drop-columns'), columns }),
  z.object({ type: z.literal('filter-rows'), filters: z.array(filterSchema).min(1) }),
  z.object({
    type: z.literal('add-column'),
    name: z.string().trim().min(1).max(200),
    from: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('date-part'), column, part: z.enum(['year', 'quarter', 'month', 'weekday', 'day', 'hour']) }),
      z.object({ kind: z.literal('combine'), column, with: column, by: z.enum(['plus', 'minus', 'times', 'divided']) }),
      z.object({ kind: z.literal('ranges'), column, cuts: z.array(finite).min(1).max(30) }),
      z.object({ kind: z.literal('text-size'), column, unit: z.enum(['characters', 'words']) }),
    ]),
  }),
  z.object({ type: z.literal('rename-column'), column, to: z.string().trim().min(1) }),
]);
export type Operation = z.infer<typeof operationSchema>;
export type NewColumn = Extract<Operation, { type: 'add-column' }>['from'];
export type OperationType = Operation['type'];
export const historySchema = z.array(operationSchema).max(1000);
