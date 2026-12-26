import type { ColumnKind } from '@/core/project';
import { countMissing, type Column, type Dataset, type DictionaryColumn } from '@/data/column';
import { describeSorted, finiteValues, histogram, type Histogram, type NumericSummary } from '@/stats/describe';

export interface Role {
  role: 'identifier' | 'target';
  reason: string;
}

export interface ColumnProfile {
  name: string;
  kind: ColumnKind;
  rows: number;
  missing: number;
  unreadable: number;
  distinct: number;
  /** Guesses from names and uniqueness, never certainties. */
  roles: Role[];
  numeric?: NumericSummary;
  dates?: { min: number; max: number; medianGapDays: number; largestGapDays: number };
  histogram?: Histogram;
  /** Most frequent values first. */
  top?: { value: string; count: number }[];
  /** Labels from lowest to highest, when they have an order. */
  levels?: string[];
  text?: { shortest: number; longest: number; meanLength: number; vocabulary: number; words: { value: string; count: number }[] };
}

export function categoryCounts(column: DictionaryColumn): { value: string; count: number }[] {
  const counts = new Float64Array(column.dictionary.length);
  for (let i = 0; i < column.codes.length; i++) if (column.valid[i] === 1) counts[column.codes[i]!]!++;
  return column.dictionary
    .map((value, i) => ({ value, count: counts[i]! }))
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1));
}

function countDistinct(sorted: Float64Array): number {
  let distinct = sorted.length > 0 ? 1 : 0;
  for (let i = 1; i < sorted.length; i++) if (sorted[i] !== sorted[i - 1]) distinct++;
  return distinct;
}

export function profileColumn(column: Column): ColumnProfile {
  const rows = column.valid.length;
  const unreadable = column.unreadable?.rows.length ?? 0;
  const missing = countMissing(column);
  const present = rows - missing - unreadable;
  const base = { name: column.name, kind: column.kind, rows, missing, unreadable };

  if ('codes' in column) {
    const counts = categoryCounts(column);
    const profile: ColumnProfile = { ...base, distinct: counts.length, roles: [], top: counts.slice(0, 20) };
    if (column.levels && column.kind === 'category') profile.levels = column.levels;
    if (column.kind === 'text') profile.text = describeText(counts, present);
    profile.roles = findRoles(profile, present, false);
    return profile;
  }
  if (column.kind === 'boolean') {
    let yes = 0;
    for (let i = 0; i < rows; i++) if (column.valid[i] === 1) yes += column.values[i]!;
    const top = [
      { value: 'true', count: yes },
      { value: 'false', count: present - yes },
    ].filter((entry) => entry.count > 0);
    const profile: ColumnProfile = { ...base, distinct: top.length, roles: [], top: top.sort((a, b) => b.count - a.count) };
    profile.roles = findRoles(profile, present, false);
    return profile;
  }

  const sorted = finiteValues(column.values, column.valid).sort();
  const infinite = present - sorted.length;
  const distinct = countDistinct(sorted) + (infinite > 0 ? 1 : 0);
  if (column.kind === 'date') {
    const profile: ColumnProfile = { ...base, distinct, roles: [], histogram: histogram(sorted, Math.min(40, Math.max(1, distinct))) };
    if (sorted.length > 0) {
      const gaps = new Float64Array(Math.max(0, distinct - 1));
      let g = 0;
      for (let i = 1; i < sorted.length; i++) if (sorted[i] !== sorted[i - 1]) gaps[g++] = (sorted[i]! - sorted[i - 1]!) / 86_400_000;
      gaps.sort();
      profile.dates = {
        min: sorted[0]!,
        max: sorted[sorted.length - 1]!,
        medianGapDays: gaps[Math.floor(gaps.length / 2)] ?? 0,
        largestGapDays: gaps[gaps.length - 1] ?? 0,
      };
    }
    return profile;
  }
  const profile: ColumnProfile = {
    ...base,
    distinct,
    roles: [],
    numeric: describeSorted(sorted, infinite),
    histogram: histogram(sorted),
  };
  const sequential = sorted.length > 2 && distinct === rows && Number.isInteger(sorted[0]) && sorted.every((v, i) => i === 0 || v - sorted[i - 1]! === 1);
  profile.roles = findRoles(profile, present, sequential);
  return profile;
}

function describeText(counts: { value: string; count: number }[], present: number): NonNullable<ColumnProfile['text']> {
  let shortest = Infinity;
  let longest = 0;
  let total = 0;
  const words = new Map<string, number>();
  for (const { value, count } of counts) {
    shortest = Math.min(shortest, value.length);
    longest = Math.max(longest, value.length);
    total += value.length * count;
    for (const word of value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) words.set(word, (words.get(word) ?? 0) + count);
  }
  return {
    shortest: present ? shortest : 0,
    longest,
    meanLength: present ? total / present : 0,
    vocabulary: words.size,
    words: [...words].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1)).slice(0, 15),
  };
}

const identifierName = /(^|[_\s-])(id|uuid|guid|key|code|ref)$|^(id|uuid|index)([_\s-]|$)|[a-z](Id|ID)$/;
const targetName = /^(target|label|class|outcome|y|response|churn(ed)?|survived|default(ed)?|price|sale_?price|diagnosis|status|result)$/i;

function findRoles(profile: ColumnProfile, present: number, sequential: boolean): Role[] {
  const roles: Role[] = [];
  const unique = present > 10 && profile.distinct === present;
  if (sequential) roles.push({ role: 'identifier', reason: 'Whole numbers with no gaps and no repeats, one per row.' });
  else if (unique && profile.kind !== 'number') roles.push({ role: 'identifier', reason: 'Every value is different.' });
  else if (identifierName.test(profile.name) && profile.distinct > present / 2) {
    roles.push({ role: 'identifier', reason: 'The name suggests an identifier and most values are different.' });
  }
  if (roles.length === 0 && targetName.test(profile.name) && profile.distinct > 1) {
    roles.push({ role: 'target', reason: 'The name is often used for an outcome to predict.' });
  }
  return roles;
}

export const profileDataset = (dataset: Dataset): ColumnProfile[] => dataset.columns.map(profileColumn);

/** The most frequent labels: from lowest to highest when they have an order, and by frequency otherwise. */
export function inLevels({ top = [], levels }: ColumnProfile): { value: string; count: number }[] {
  const place = (value: string) => ((at) => (at < 0 ? 1e9 : at))(levels!.indexOf(value));
  return levels ? [...top].sort((a, b) => place(a.value) - place(b.value)) : top;
}
