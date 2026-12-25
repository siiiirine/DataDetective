import { seededRandom } from '@/core/random';
import { nearest, tsne } from './neighbours';
import type { Finding, Health, Measured, MediaKind, PackHeader } from './types';

export const compareLimit = 4000;
export const mapLimit = 1200;
export const isTraining = (split: string) => /^(train|training)$/i.test(split);

/** The same items every time, spread evenly over the dataset. */
export function pick(n: number, limit: number, seed = 1): number[] {
  const all = Array.from({ length: n }, (_, i) => i);
  if (n <= limit) return all;
  const random = seededRandom(seed);
  for (let i = 0; i < limit; i++) {
    const j = i + Math.floor(random() * (n - i));
    [all[i], all[j]] = [all[j]!, all[i]!];
  }
  return all.slice(0, limit).sort((a, b) => a - b);
}

const tally = (values: string[]) => {
  const counts = new Map<string, number>();
  for (const v of values) if (v !== '') counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts];
};

/** Near copies survive resizing and recompression: their small greyscale versions differ by very little everywhere. */
export function sameTiny(a: Uint8Array, b: Uint8Array): boolean {
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > 20) return false;
    sum += d;
  }
  return sum <= 3 * a.length;
}

export function findCopies(items: Pick<Measured, 'hash' | 'tiny'>[]): Health['copies'] {
  const parent = items.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  const first = new Map<string, number>();
  items.forEach(({ hash }, i) => {
    const seen = first.get(hash);
    if (seen === undefined) first.set(hash, i);
    else parent[root(i)] = root(seen);
  });
  // Items are ordered by average brightness: near copies differ by at most 3 there, so only neighbours need comparing.
  const plain = (t: Uint8Array) => Math.max(...t) - Math.min(...t) < 12;
  const order = [...first.values()].flatMap((i) => {
    const tiny = items[i]!.tiny;
    // Blank images resemble each other without being copies.
    return tiny && !plain(tiny) ? [{ i, tiny, level: tiny.reduce((a, b) => a + b, 0) / tiny.length }] : [];
  });
  order.sort((a, b) => a.level - b.level);
  for (let a = 0; a < order.length; a++) {
    for (let b = a + 1; b < order.length && order[b]!.level - order[a]!.level <= 3; b++) {
      if (sameTiny(order[a]!.tiny, order[b]!.tiny)) parent[root(order[b]!.i)] = root(order[a]!.i);
    }
  }
  const groups = new Map<number, number[]>();
  items.forEach((_, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), i]));
  return [...groups.values()].filter((g) => g.length > 1).map((g) => ({ items: g, exact: g.every((i) => items[i]!.hash === items[g[0]!]!.hash) }));
}

function vote(neighbours: { index: number }[], label: (index: number) => string) {
  const [best, second] = tally(neighbours.map((n) => label(n.index))).sort((a, b) => b[1] - a[1]);
  return best ? { label: best[0], agree: best[1], tie: best[1] === second?.[1] } : null;
}

export async function judge(kind: MediaKind, items: Measured[], measures: string[], pause: (label: string, fraction: number | null) => Promise<void>): Promise<Omit<Health, 'unreadable' | 'notices'>> {
  await pause('Looking for copies', null);
  const copies = findCopies(items);
  const distinct = (g: number[], take: (m: Measured) => string) => new Set(g.map((i) => take(items[i]!)).filter(Boolean)).size;
  const groupOf = new Map(copies.flatMap((g, k) => g.items.map((i) => [i, k] as const)));

  // One copy per group: a copy next to itself would confirm any label.
  const single = items.flatMap((_, i) => (copies[groupOf.get(i) ?? -1]?.items[0] ?? i) === i ? [i] : []);
  const sample = pick(single.length, compareLimit).map((i) => single[i]!);
  const k = Math.min(10, Math.floor(sample.length / 6));
  const labels = tally(items.map((m) => m.label)).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  const doubts: Health['doubts'] = [];
  const unusual: Health['unusual'] = [];
  let separation: Health['separation'] = null;
  if (k >= 3) {
    const vectors = sample.map((i) => items[i]!.descriptor);
    const near = await nearest(vectors, k, (f) => pause('Comparing items', f));

    // Local outlier factor: how much emptier it is around an item than around its neighbours.
    const reach = near.map((list) => Math.sqrt(list.at(-1)!.distance));
    const density = near.map((list) => 1 / Math.max(1e-9, list.reduce((s, n) => s + Math.max(reach[n.index]!, Math.sqrt(n.distance)), 0) / k));
    near.forEach((list, i) => {
      const factor = list.reduce((s, n) => s + density[n.index]!, 0) / k / density[i]!;
      if (factor > 1.8 && sample.length >= 50) unusual.push({ item: sample[i]!, reason: 'Unlike all others' });
    });

    if (labels.length > 1 && labels.length <= 100) {
      const label = (i: number) => items[sample[i]!]!.label;
      const names = labels.map(([name]) => name).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      const [training, rest] = [sample.flatMap((s, i) => (isTraining(items[s]!.split) ? [i] : [])), sample.flatMap((s, i) => (items[s]!.split && !isTraining(items[s]!.split) ? [i] : []))];
      const acrossSplits = training.length >= 20 && rest.length >= 10;
      const judged = acrossSplits ? rest : sample.map((_, i) => i);
      const lists = acrossSplits
        ? (await nearest(rest.map((i) => vectors[i]!), k, (f) => pause('Comparing the splits', f), training.map((i) => vectors[i]!), () => false)).map((l) => l.map((n) => ({ index: training[n.index]! })))
        : near;
      const confusion = names.map(() => names.map(() => 0));
      let right = 0;
      let rows = 0;
      judged.forEach((i, at) => {
        const truth = label(i);
        const guess = vote(lists[at]!, label);
        if (!truth || !guess) return;
        rows++;
        if (guess.label === truth) right++;
        confusion[names.indexOf(truth)]![names.indexOf(guess.label)]!++;
      });
      const biggest = Math.max(...tally(judged.map(label)).map(([, n]) => n));
      if (rows) separation = { rows, neighbours: k, accuracy: right / rows, baseline: biggest / rows, labels: names, confusion, acrossSplits };
      // Neighbours only cast doubt on a label when they are usually right.
      if (separation && separation.accuracy >= 0.6 && k >= 5) {
        near.forEach((list, i) => {
          const guess = vote(list, label);
          const own = list.filter((n) => label(n.index) === label(i)).length;
          if (label(i) && guess && guess.label !== label(i) && guess.agree >= 0.8 * k && own <= 0.1 * k) doubts.push({ item: sample[i]!, suggested: guess.label, agree: guess.agree, of: k });
        });
        doubts.sort((a, b) => b.agree - a.agree);
      }
    }
  }

  const at = (name: string) => measures.indexOf(name);
  const typical = median(items.map((m) => (kind === 'images' ? m.shape[0] * m.shape[1] : m.shape[0])));
  items.forEach((m, i) => {
    const size = kind === 'images' ? m.shape[0] * m.shape[1] : m.shape[0];
    const reasons: string[] = [];
    if (kind === 'images' && m.values[at('contrast')]! < 0.01) reasons.push('Blank: one colour everywhere');
    if (kind === 'signals' && (m.values[at('spread')] ?? 0) === 0) reasons.push(m.values[at('spread')] === null ? 'No values' : 'Never changes');
    if (kind === 'signals' && (m.values[at('missing share')] ?? 0) > 0) reasons.push('Has missing values');
    if (kind === 'texts' && m.shape[1] === 0) reasons.push('No words');
    if (size > 0 && typical > 0 && (size < typical / 8 || size > typical * 8)) reasons.push(size < typical ? 'Much smaller than usual' : 'Much larger than usual');
    if (reasons.length) unusual.unshift({ item: i, reason: reasons.join('. ') });
  });
  const seen = new Set<number>();
  const mapped = pick(items.length, mapLimit, 2);
  const places = await tsne(mapped.map((i) => items[i]!.descriptor), (f) => pause('Arranging the map', f));
  return {
    labels: labels.map(([label, count]) => ({ label, count })),
    splits: tally(items.map((m) => m.split)).map(([split, count]) => ({ split, count })),
    copies,
    leaks: copies.flatMap((g, i) => (distinct(g.items, (m) => m.split) > 1 ? [i] : [])),
    conflicts: copies.flatMap((g, i) => (distinct(g.items, (m) => m.label) > 1 ? [i] : [])),
    doubts,
    separation,
    unusual: unusual.filter(({ item }) => !seen.has(item) && seen.add(item)),
    map: places.map(([x, y], i) => [mapped[i]!, Number(x.toFixed(3)), Number(y.toFixed(3))]),
  };
}

export const median = (values: number[]) => quantileOf(values, 0.5);
export function quantileOf(values: number[], q: number): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]! : NaN;
}

const nouns = { images: ['image', 'images'], signals: ['signal', 'signals'], texts: ['text', 'texts'] } as const;
export const noun = (kind: MediaKind, n: number) => `${n.toLocaleString('en')} ${nouns[kind][n === 1 ? 0 : 1]}`;
const share = (v: number) => `${(100 * v).toFixed(v < 0.1 ? 1 : 0)}%`;

/** What the checks mean for training, worst first. */
export function findings({ kind, items, health: h }: Pick<PackHeader, 'kind' | 'items' | 'health'>): Finding[] {
  const out: Finding[] = [];
  const many = nouns[kind][1];
  const inside = (groups: number[]) => groups.flatMap((g) => h.copies[g]!.items);
  if (h.leaks.length) {
    out.push({
      level: 'high',
      title: 'The same content is in more than one split',
      detail: `${noun(kind, inside(h.leaks).length)} in ${h.leaks.length === 1 ? 'one group' : `${h.leaks.length} groups`} of copies cross the splits. A model can remember them, so its test result would look better than it is. Keep all copies in one split.`,
      items: inside(h.leaks),
    });
  }
  if (h.conflicts.length) out.push({ level: 'high', title: 'Copies carry different labels', detail: `${h.conflicts.length === 1 ? 'One group' : `${h.conflicts.length} groups`} of copies disagree about the label, so at least one label in each is wrong or the content fits several labels.`, items: inside(h.conflicts) });
  if (h.unreadable.length) out.push({ level: 'high', title: 'Some files could not be read', detail: `${h.unreadable.length === 1 ? 'One file is' : `${h.unreadable.length} files are`} damaged or in a form this browser cannot open. A training script may stop there. The table leaves out what could not be read.`, items: [] });
  if (h.doubts.length) {
    out.push({
      level: 'medium',
      title: 'Some labels look doubtful',
      detail: `${noun(kind, h.doubts.length)} ${h.doubts.length === 1 ? 'resembles' : 'resemble'} items of another label much more than ${h.doubts.length === 1 ? 'its' : 'their'} own. That can be a wrong label or an unusual but correct one, so look at each before changing it.`,
      items: h.doubts.map((d) => d.item),
    });
  }
  const others = h.copies.flatMap((_, i) => (h.leaks.includes(i) || h.conflicts.includes(i) ? [] : [i]));
  if (others.length) out.push({ level: 'medium', title: 'Some content is repeated', detail: `${noun(kind, inside(others).length)} belong to ${others.length === 1 ? 'one group' : `${others.length} groups`} of copies within one split. Repeats count more than once during training.`, items: inside(others) });
  const [most, least] = [h.labels[0], h.labels.at(-1)];
  if (most && least && h.labels.length > 1) {
    const ratio = most.count / least.count;
    if (ratio >= 1.5) {
      out.push({
        level: ratio >= 10 ? 'high' : ratio >= 3 ? 'medium' : 'low',
        title: 'The labels are not equally common',
        detail: `"${most.label}" occurs ${ratio.toFixed(1)} times as often as "${least.label}" (${most.count.toLocaleString('en')} against ${least.count.toLocaleString('en')}). Always answering "${most.label}" would be right for ${share(most.count / items.length)}, so judge a model by balanced accuracy or F1.`,
        items: [],
      });
    }
  }
  const unlabelled = items.flatMap((m, i) => (m.label === '' ? [i] : []));
  if (h.labels.length && unlabelled.length) out.push({ level: 'medium', title: 'Some items have no label', detail: `${noun(kind, unlabelled.length)} cannot be used for supervised training as they are.`, items: unlabelled });
  if (h.splits.length > 1) {
    const training = new Set(items.filter((m) => isTraining(m.split)).map((m) => m.label));
    const unseen = [...new Set(items.filter((m) => m.split && !isTraining(m.split)).map((m) => m.label))].filter((l) => l && !training.has(l));
    if (training.size && unseen.length) out.push({ level: 'high', title: 'Some labels are missing from the training items', detail: `The model would never see ${unseen.slice(0, 5).map((l) => `"${l}"`).join(', ')}${unseen.length > 5 ? ' and others' : ''} during training.`, items: items.flatMap((m, i) => (unseen.includes(m.label) ? [i] : [])) });
  }
  if (h.unusual.length) out.push({ level: 'low', title: 'Some items are unusual', detail: `${noun(kind, h.unusual.length)} ${h.unusual.length === 1 ? 'differs' : 'differ'} strongly from the rest, for example in size or content. Unusual is not the same as wrong.`, items: h.unusual.map((u) => u.item) });
  const shapes = new Set(items.map((m) => m.shape.join('×'))).size;
  if (shapes > 1 && kind !== 'texts') out.push({ level: 'low', title: `The ${many} differ in ${kind === 'images' ? 'size' : 'length'}`, detail: `There are ${shapes.toLocaleString('en')} different ${kind === 'images' ? 'sizes' : 'lengths'}. Most models need one, so decide how to ${kind === 'images' ? 'resize and crop' : 'cut and pad'}. The Prepare view shows what each choice would lose.`, items: [] });
  if (!out.some((f) => f.level === 'high' || f.level === 'medium')) out.push({ level: 'good', title: 'No serious problem found', detail: `The checks for copies, leaks, labels and damaged files raised nothing that needs action before training.`, items: [] });
  const rank = { high: 0, medium: 1, low: 2, good: 3 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
