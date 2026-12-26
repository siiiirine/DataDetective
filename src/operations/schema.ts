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
  /** "loose" also reads "about 12", and takes the middle of ranges such as 5-10. */
  z.object({ type: z.literal('extract-number'), column, loose: z.boolean().optional(), comma: z.enum(['decimal', 'thousands']).optional() }),
  z.object({ type: z.literal('trim-whitespace'), columns }),
  z.object({ type: z.literal('merge-labels'), column, mapping: z.array(z.object({ from: z.string(), to: z.string() })).min(1) }),
  z.object({ type: z.literal('order-labels'), column, labels: z.array(z.string()).min(2).max(100) }),
  /** One yes/no column for each answer, for cells that hold several. */
  z.object({ type: z.literal('split-choices'), column, separator: z.string().min(1).max(5), options: z.array(z.string().min(1)).min(1).max(40) }),
  z.object({ type: z.literal('drop-labelled-rows'), column, labels: z.array(z.string()).min(1).max(100) }),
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
      /** Several questions as one score. "levels" is the shared order of their answers, or null when they are numbers between "low" and "high". */
      z.object({ kind: z.literal('score'), column, with: z.array(z.string()).min(1).max(100), method: z.enum(['mean', 'sum']), reversed: z.array(z.string()), levels: z.array(z.string()).nullable(), low: finite, high: finite }),
      z.object({ kind: z.literal('text-size'), column, unit: z.enum(['characters', 'words']) }),
    ]),
  }),
  z.object({ type: z.literal('rename-column'), column, to: z.string().trim().min(1) }),
]);
export type Operation = z.infer<typeof operationSchema>;
export type NewColumn = Extract<Operation, { type: 'add-column' }>['from'];
export type OperationType = Operation['type'];
export const historySchema = z.array(operationSchema).max(1000);
