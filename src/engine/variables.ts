import type { Column } from '@/data/column';
import type { ColumnProfile } from './profile';

interface Base {
  /** The column this comes from. */
  column: string;
  /** 1 where the value can be used. */
  ok: Uint8Array;
}
export interface Measure extends Base {
  group: 'number' | 'date';
  values: Float64Array;
  /** Set when the values are positions in an order of labels, starting at 1. */
  levels?: string[];
}
export interface Grouping extends Base {
  group: 'category';
  codes: ArrayLike<number>;
  labels: string[];
  /** True when the groups are "present" and "missing" rather than the column's own values. */
  missingness: boolean;
  /** The labels from lowest to highest, when they have an order. */
  levels?: string[];
}
export type Variable = Measure | Grouping;

export function toVariable(column: Column): Variable {
  if ('codes' in column) return { column: column.name, group: 'category', codes: column.codes, labels: column.dictionary, ok: column.valid, missingness: false, ...(column.levels ? { levels: column.levels } : {}) };
  if (column.kind === 'boolean') return { column: column.name, group: 'category', codes: column.values, labels: ['false', 'true'], ok: column.valid, missingness: false };
  const ok = column.valid.map((valid, i) => (valid === 1 && Number.isFinite(column.values[i]) ? 1 : 0));
  return { column: column.name, group: column.kind, values: column.values, ok };
}

/** Labels with an order as numbers 1, 2, 3 and so on. Labels outside the order have no position. */
export function toScores(column: Column, levels = 'codes' in column ? column.levels : undefined): Measure | null {
  if (!('codes' in column) || !levels) return null;
  const place = column.dictionary.map((label) => levels.indexOf(label) + 1);
  const values = Float64Array.from(column.codes, (code) => place[code] ?? 0);
  return { column: column.name, group: 'number', values, ok: column.valid.map((v, i) => (v === 1 && values[i]! > 0 ? 1 : 0)), levels };
}

export function missingness(column: Column): Grouping {
  const ok = new Uint8Array(column.valid.length).fill(1);
  column.unreadable?.rows.forEach((row) => (ok[row] = 0));
  return { column: column.name, group: 'category', codes: column.valid.map((v) => 1 - v), labels: ['present', 'missing'], ok, missingness: true };
}

export const maxGroups = 20;

/** Why a column is left out of automatic comparisons, or null when it can be used. */
export function unusable(profile: ColumnProfile): string | null {
  const present = profile.rows - profile.missing - profile.unreadable;
  if (present === 0) return 'It has no values.';
  if (profile.distinct < 2) return 'It has only one value.';
  if (profile.roles.some((r) => r.role === 'identifier')) return 'It looks like an identifier.';
  if (profile.kind === 'text') return 'It holds free text.';
  if (profile.kind === 'category' && profile.distinct > maxGroups) return `It has ${profile.distinct} different labels. The limit is ${maxGroups}.`;
  return null;
}

/** Rows where both variables can be used. */
export function completeRows(a: Variable, b: Variable): Uint32Array {
  const rows = new Uint32Array(a.ok.length);
  let count = 0;
  for (let i = 0; i < rows.length; i++) if (a.ok[i] === 1 && b.ok[i] === 1) rows[count++] = i;
  return rows.subarray(0, count);
}

export const pick = (values: Float64Array, rows: Uint32Array) => Float64Array.from(rows, (row) => values[row]!);

/** Positions of the labels: in their own order when they have one, and as stored otherwise. */
export function inOrder({ labels, levels }: Grouping): number[] {
  const place = (i: number) => ((at) => (at < 0 ? labels.length : at))(levels!.indexOf(labels[i]!));
  const all = labels.map((_, i) => i);
  return levels ? all.sort((a, b) => place(a) - place(b) || a - b) : all;
}

/** Splits the values of a measure by group, leaving out groups with no rows. */
export function splitBy(measure: Measure, grouping: Grouping, rows: Uint32Array): { label: string; values: Float64Array }[] {
  const lists = grouping.labels.map((): number[] => []);
  for (const row of rows) lists[grouping.codes[row]!]!.push(measure.values[row]!);
  return inOrder(grouping).flatMap((i) => (lists[i]!.length ? [{ label: grouping.labels[i]!, values: Float64Array.from(lists[i]!) }] : []));
}

export function crossTable(a: Grouping, b: Grouping, rows: Uint32Array): { a: string[]; b: string[]; counts: number[][] } {
  const full = a.labels.map(() => new Array<number>(b.labels.length).fill(0));
  for (const row of rows) full[a.codes[row]!]![b.codes[row]!]!++;
  const usedA = inOrder(a).flatMap((i) => (full[i]!.some((n) => n > 0) ? [i] : []));
  const usedB = inOrder(b).flatMap((j) => (full.some((r) => r[j]! > 0) ? [j] : []));
  return { a: usedA.map((i) => a.labels[i]!), b: usedB.map((j) => b.labels[j]!), counts: usedA.map((i) => usedB.map((j) => full[i]![j]!)) };
}

/** A repeatable random choice of rows, in their original order. */
export function sampleRows(total: number, size: number, random: () => number): Uint32Array {
  const rows = new Uint32Array(size);
  // Selection sampling: each row is taken with probability (still needed) / (still available).
  for (let row = 0, taken = 0; taken < size; row++) if (random() * (total - row) < size - taken) rows[taken++] = row;
  return rows;
}

