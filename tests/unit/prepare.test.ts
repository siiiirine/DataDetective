import { describe, expect, it } from 'vitest';
import { classWeights, manifest, normalisation, plan, sizeChoices, spareCopies, trainingCode } from '@/media/prepare';
import type { PackHeader, Prepared } from '@/media/types';

const item = (label: string, split: string, shape: [number, number] = [10, 1]) => ({ name: `${label},${split}`, label, split, values: [], at: 0, size: 0, shape });
const header = (items: PackHeader['items'], copies: number[][] = []): PackHeader => ({
  version: 1, kind: 'signals', measures: [], channels: ['x'], rate: null, items, sums: items.map((_, i) => [2, 2 * i, 2 * i * i]),
  health: { labels: [], splits: [], copies: copies.map((c) => ({ items: c, exact: true })), leaks: [], conflicts: [], doubts: [], separation: null, unusual: [], unreadable: [], notices: [], map: [] },
});
const none: Prepared = { out: [], labels: {}, split: null };

describe('preparing for training', () => {
  it('normalises by training items only', () => {
    const h = header([item('a', 'train'), item('b', 'train'), item('a', 'test')]);
    // Items hold the constants 0, 1 and 2: the test item must not count.
    expect(normalisation(h, plan(h, none))).toMatchObject({ trainingOnly: true, items: 2, channels: [{ mean: 0.5, sd: 0.5 }] });
    const changed = header(h.items);
    changed.sums[2] = [2, 1e9, 1e18];
    expect(normalisation(changed, plan(changed, none))).toEqual(normalisation(h, plan(h, none)));
  });

  it('weighs labels as scikit-learn does', () => {
    const h = header([...Array.from({ length: 6 }, () => item('a', '')), item('b', ''), item('b', '')]);
    expect(classWeights(plan(h, none)).map((w) => w.weight)).toEqual([8 / 12, 8 / 4]);
  });

  it('keeps copies together and labels in proportion when it splits', () => {
    const items = Array.from({ length: 300 }, (_, i) => item(i % 3 === 0 ? 'rare' : 'common', ''));
    const copies = Array.from({ length: 30 }, (_, k) => [k, k + 30, k + 60]);
    const h = header(items, copies);
    const p = plan(h, { ...none, split: { train: 0.8, validation: 0.1, seed: 4 } });
    for (const group of copies) expect(new Set(group.map(p.split)).size).toBe(1);
    const share = (split: string, label: string) => p.used.filter((i) => p.split(i) === split && p.label(i) === label).length / p.used.filter((i) => p.label(i) === label).length;
    for (const label of ['rare', 'common']) {
      expect(share('train', label)).toBeCloseTo(0.8, 1);
      expect(share('test', label)).toBeCloseTo(0.1, 1);
    }
    expect(plan(h, { ...none, split: { train: 0.8, validation: 0.1, seed: 4 } }).used.map(p.split)).toEqual(p.used.map(p.split));
    // Without a validation share nothing may land there, despite rounding.
    const two = plan(h, { ...none, split: { train: 0.8, validation: 0.2, seed: 1 } });
    expect(new Set(two.used.map(two.split))).toEqual(new Set(['train', 'validation']));
  });

  it('applies decisions to the list of files', () => {
    const h = header([item('a', 'train'), item('b', 'train'), item('a', 'test')], [[0, 2]]);
    expect(spareCopies(h)).toEqual([2]);
    const p = plan(h, { ...none, out: [2], labels: { 1: 'say "a"' } });
    expect(manifest(h, p)).toBe('file,label,split\r\n"a,train",a,train\r\n"b,train","say ""a""",train\r\n');
    expect(trainingCode(h, p)).toContain('mean = [0.5]');
  });

  it('shows what a common length costs', () => {
    const h = header([item('a', '', [10, 1]), item('a', '', [20, 1]), item('a', '', [40, 1])]);
    const all = sizeChoices(h, plan(h, none));
    expect(all.at(-1)).toMatchObject({ size: 40, larger: 0, filled: 1 - 70 / 120 });
    expect(all[0]).toMatchObject({ size: 20, larger: 1 / 3 });
  });
});
