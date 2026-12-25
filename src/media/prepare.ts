import { seededRandom } from '@/core/random';
import { isTraining, quantileOf } from './judge';
import type { PackHeader, Prepared } from './types';

export interface Plan {
  /** Items in use, in their original order. */
  used: number[];
  label: (item: number) => string;
  split: (item: number) => string;
}

/** Applies the decisions. New splits keep copies together and every label in proportion. */
export function plan({ items, health }: Pick<PackHeader, 'items' | 'health'>, prepared: Prepared): Plan {
  const out = new Set(prepared.out);
  const used = items.flatMap((_, i) => (out.has(i) ? [] : [i]));
  const label = (i: number) => prepared.labels[String(i)] ?? items[i]!.label;
  const wanted = prepared.split;
  if (!wanted) return { used, label, split: (i) => items[i]!.split };

  const groupOf = new Map(health.copies.flatMap((g, k) => g.items.map((i) => [i, k] as const)));
  const groups = new Map<string, number[]>();
  for (const i of used) {
    const key = groupOf.has(i) ? `copies ${groupOf.get(i)}` : `item ${i}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  const strata = new Map<string, number[][]>();
  for (const group of groups.values()) strata.set(label(group[0]!), [...(strata.get(label(group[0]!)) ?? []), group]);
  const random = seededRandom(wanted.seed);
  const chosen = new Map<number, string>();
  const shares = [['train', wanted.train], ['validation', wanted.validation], ['test', Math.max(0, 1 - wanted.train - wanted.validation)]] as const;
  for (const list of strata.values()) {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [list[i], list[j]] = [list[j]!, list[i]!];
    }
    const total = list.reduce((n, g) => n + g.length, 0);
    const got = { train: 0, validation: 0, test: 0 };
    // Each group goes where the most is still missing, so small labels reach every split when they can.
    for (const group of list.sort((a, b) => b.length - a.length)) {
      const [to] = shares.filter(([, share]) => share > 1e-9).map(([name, share]) => [name, share * total - got[name]] as const).sort((a, b) => b[1] - a[1])[0]!;
      got[to] += group.length;
      for (const i of group) chosen.set(i, to);
    }
  }
  return { used, label, split: (i) => chosen.get(i) ?? '' };
}

/** Mean and standard deviation of each channel, from training items only when there are splits. */
export function normalisation({ sums, items, channels }: Pick<PackHeader, 'sums' | 'items' | 'channels'>, { used, split }: Plan) {
  const training = used.filter((i) => isTraining(split(i)));
  const from = training.length ? training : used;
  const total = channels.map(() => [0, 0, 0] as [number, number, number]);
  for (const i of from) {
    // Large images must not count more than small ones: models see them at one size.
    const weight = items[i]!.shape[0] && channels.length === 3 && channels[0] === 'red' ? 1 / (sums[i]![0] || 1) : 1;
    for (let c = 0; c < channels.length; c++) for (let k = 0; k < 3; k++) total[c]![k]! += (sums[i]![3 * c + k] ?? 0) * weight;
  }
  return {
    trainingOnly: training.length > 0,
    items: from.length,
    channels: total.map(([n, s, q], c) => ({ name: channels[c]!, mean: n ? s / n : NaN, sd: n ? Math.sqrt(Math.max(0, q / n - (s / n) ** 2)) : NaN })),
  };
}

/** Weights that make every label count equally: items / (labels × items with the label), as in scikit-learn. */
export function classWeights({ used, label, split }: Plan) {
  const training = used.filter((i) => isTraining(split(i)));
  const counts = new Map<string, number>();
  for (const i of training.length ? training : used) if (label(i)) counts.set(label(i), (counts.get(label(i)) ?? 0) + 1);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return [...counts].sort((a, b) => a[0].localeCompare(b[0], 'en', { numeric: true })).map(([name, count]) => ({ name, count, weight: total / (counts.size * count) }));
}

/** What a common length or size would cost: how many items lose something, and how much would be filled. */
export function sizeChoices({ kind, items }: Pick<PackHeader, 'kind' | 'items'>, { used }: Plan) {
  const sizes = used.map((i) => (kind === 'images' ? Math.max(...items[i]!.shape) : kind === 'signals' ? items[i]!.shape[0] : items[i]!.shape[1]));
  const candidates = kind === 'images' ? [32, 64, 96, 128, 160, 224, 256, 384, 512].filter((s) => s >= quantileOf(sizes, 0) / 2 && s <= 2 * quantileOf(sizes, 1)) : [0.5, 0.75, 0.9, 0.95, 0.99, 1].map((q) => quantileOf(sizes, q));
  return [...new Set(candidates)].map((size) => {
    const kept = sizes.reduce((n, s) => n + Math.min(s, size), 0);
    return { size, larger: sizes.filter((s) => s > size).length / sizes.length, filled: 1 - kept / (size * sizes.length || 1) };
  });
}

/** One copy of each group stays: a training item if there is one. */
export function spareCopies({ items, health }: Pick<PackHeader, 'items' | 'health'>): number[] {
  return health.copies.flatMap((g) => {
    const keep = g.items.find((i) => isTraining(items[i]!.split)) ?? g.items[0]!;
    return g.items.filter((i) => i !== keep);
  });
}

const quote = (cell: string) => (/[",\r\n]|^\s|\s$/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);
export function manifest({ items }: Pick<PackHeader, 'items'>, { used, label, split }: Plan): string {
  return `file,label,split\r\n${used.map((i) => [items[i]!.name, label(i), split(i)].map(quote).join(',')).join('\r\n')}\r\n`;
}

const figure = (v: number) => (Number.isFinite(v) ? String(Number(v.toPrecision(5))) : 'float("nan")');
/** Constants for a training script. */
export function trainingCode(header: PackHeader, chosen: Plan): string {
  const { channels } = normalisation(header, chosen);
  const weights = classWeights(chosen);
  const list = (values: number[]) => `[${values.map(figure).join(', ')}]`;
  return [
    '# Calculated by DataDetective from the training items.',
    ...(channels.length ? [`mean = ${list(channels.map((c) => c.mean))}`, `std = ${list(channels.map((c) => c.sd || 1))}`] : []),
    ...(header.kind === 'images' ? ['# In torchvision: transforms.Normalize(mean, std), after ToTensor()'] : header.kind === 'signals' && channels.length ? ['# x = (x - mean) / std, for arrays with the channels last'] : []),
    ...(weights.length > 1 ? [`classes = ${JSON.stringify(weights.map((w) => w.name))}`, `class_weights = ${list(weights.map((w) => w.weight))}`, '# In PyTorch: nn.CrossEntropyLoss(weight=torch.tensor(class_weights))'] : []),
  ].join('\n');
}
