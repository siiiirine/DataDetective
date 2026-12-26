import { findOrder } from '@/data/scales';
import type { ColumnProfile } from './profile';
import { unusable } from './variables';

const moments: [RegExp, number][] = [
  [/^(baseline|pre|pretest|before|initial|avant|قبل)$/, 0],
  [/^(mid|during|midterm|pendant|اثناء|أثناء)$/, 5000],
  [/^(post|posttest|after|final|apres|après|بعد)$/, 6000],
  [/^(followup|suivi|متابعة)$/, 7000],
];
const counted = /^(t|time|temps|week|wk|semaine|day|jour|month|mois|visit|visite|session|seance|séance|wave|round|year|annee|année)$/;

/** Splits "score_pre", "ScorePost", "Week 4" and "t1" into the thing measured and the moment. */
function read(name: string): { what: string; when: number } | null {
  const tokens = name.replace(/follow[\s_-]?up/gi, ' followup ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').replace(/(\p{L})(\d)/gu, '$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  for (const [i, token] of tokens.entries()) {
    const known = moments.find(([word]) => word.test(token));
    if (known) return { what: tokens.filter((_, j) => j !== i).join(' '), when: known[1] };
    if (counted.test(token) && /^\d+$/.test(tokens[i + 1] ?? '')) return { what: tokens.filter((_, j) => j !== i && j !== i + 1).join(' '), when: 1 + Number(tokens[i + 1]) };
  }
  return null;
}

const usable = (p: ColumnProfile) => !unusable(p) && (p.kind === 'number' || !!p.levels);

/** Columns that look like one quantity measured several times, in order of time. Judged by their names only. */
export function repeatedSets(profiles: ColumnProfile[]): string[][] {
  const sets = new Map<string, { name: string; when: number }[]>();
  for (const p of profiles.filter(usable)) {
    const found = read(p.name);
    if (!found) continue;
    const key = `${p.kind} ${found.what}`;
    sets.set(key, [...(sets.get(key) ?? []), { name: p.name, when: found.when }]);
  }
  return [...sets.values()].filter((set) => set.length > 1 && set.length <= 12 && new Set(set.map((s) => s.when)).size === set.length).map((set) => set.sort((a, b) => a.when - b.when).map((s) => s.name));
}

/** Questions answered on the same scale, which may belong to one score. */
export function questionSets(profiles: ColumnProfile[]): string[][] {
  const repeated = new Set(repeatedSets(profiles).flat());
  const sets: { labels: string[]; names: string[] }[] = [];
  for (const p of profiles) {
    if (!p.levels || unusable(p) || repeated.has(p.name)) continue;
    const home = sets.find((s) => sharedOrder([s.labels, p.levels!]) !== null);
    if (home) {
      home.labels = sharedOrder([home.labels, p.levels])!;
      home.names.push(p.name);
    } else sets.push({ labels: p.levels, names: [p.name] });
  }
  return sets.filter((s) => s.names.length >= 3).map((s) => s.names.slice(0, 40));
}

/**
 * One order for columns that use the same scale, so that an answer nobody gave in one of them does not shift its numbers.
 * Null when the scales are different.
 */
export function sharedOrder(orders: readonly string[][]): string[] | null {
  const labels = [...new Set(orders.flat())];
  const widest = orders.reduce((a, b) => (b.length > a.length ? b : a), []);
  const order = widest.length === labels.length ? widest : findOrder(labels);
  // Every column must keep its own order inside the shared one.
  return order && orders.every((own) => own.every((label, i) => i === 0 || order.indexOf(label) > order.indexOf(own[i - 1]!))) ? order : null;
}
