import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { challenges, progress } from '@/content/challenges';
import { examples } from '@/content/examples';
import { gallery } from '@/content/gallery';
import { importFile } from '@/data/parse';
import { analyse } from '@/engine/analyse';
import { takePart } from '@/engine/parts';
import { profileDataset } from '@/engine/profile';
import { inspectQuality } from '@/engine/quality';
import { applyOperation } from '@/operations/apply';
import type { Operation } from '@/operations/schema';
import { asStartingPoint, projectSchema } from '@/storage/projects';

const read = async (id: string) => {
  const bytes = readFileSync(`public/gallery/${id}.csv`);
  return (await importFile(`${id}.csv`, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), {}, async () => {})).dataset;
};
const project = (change: object = {}) =>
  projectSchema.parse({ id: 'p', name: 'p', createdAt: 0, updatedAt: 0, source: { fileName: 'f.csv', bytes: 1, sha256: 'a'.repeat(64) }, rows: 1, columns: 1, settings: {}, history: [], applied: 0, ...change });
async function check(id: string, answers: Record<string, string>, operations: Operation[] = []) {
  const challenge = challenges.find((c) => c.id === id)!;
  const data = operations.reduce(applyOperation, await read(challenge.dataset));
  const profiles = profileDataset(data);
  return progress(challenge, { project: project({ challenge: { id, answers, completedAt: null } }), rows: data.rowCount, profiles, quality: inspectQuality(data, profiles, Date.UTC(2026, 0, 1)) });
}
const answers: Record<string, Record<string, string>> = {
  'clean-orders': { fastest: 'Paris' },
  'faulty-meter': { missing: '7', faults: '2025-10-02, 2024-04-30 2024-09-17;2025-02-05 2025-07-09', season: 'Weekends' },
  'hidden-groups': { groups: '3', busy: '75', odd: '12' },
  tutoring: { hidden: 'prior level', size: '4.5' },
  marathon: { useless: 'shirt number', most: 'weekly km' },
  travel: { baseline: '30', weak: 'bus' },
  nile: { when: '1899', size: '-248' },
};

describe('challenges', () => {
  it.each(challenges.map((c) => [c.id, c] as const))('%s starts unsolved and accepts the right answers only', async (id, c) => {
    expect(gallery.some((d) => d.id === c.dataset)).toBe(true);
    const before = await check(id, {});
    expect(Object.values(before).filter(Boolean).length, 'objectives met before starting').toBeLessThanOrEqual(0);
    const after = await check(id, answers[id]!);
    const wrong = await check(id, Object.fromEntries(Object.keys(answers[id]!).map((k) => [k, '-1'])));
    for (const o of c.objectives) {
      if (o.type !== 'answer') continue;
      expect(after[o.id], o.text).toBe(true);
      expect(wrong[o.id], o.text).toBe(false);
      if (o.options) expect(o.options.filter(o.met), o.text).toHaveLength(1);
    }
  });

  it('the shop can be tidied with the operations on offer', async () => {
    const data = await read('shop-orders');
    const merge = inspectQuality(data, profileDataset(data), Date.UTC(2026, 0, 1)).issues.find((i) => i.check === 'inconsistent-labels')!.fixes[0]!.operation;
    const steps: Operation[] = [
      { type: 'drop-duplicates' }, merge, { type: 'clear-unreadable', column: 'price' }, { type: 'mark-missing', column: 'price', values: ['9999'] },
      { type: 'filter-rows', filters: [{ column: 'quantity', operator: 'greater', value: '0' }] },
    ];
    expect(Object.values(await check('clean-orders', answers['clean-orders']!, steps)).every(Boolean)).toBe(true);
    // Throwing away every incomplete order is not a solution.
    expect((await check('clean-orders', {}, [...steps, { type: 'drop-missing-rows', columns: ['delivery days', 'price'] }]))['kept']).toBe(false);
  });
});

describe('worked examples', () => {
  const run = async (id: string) => {
    const example = examples.find((e) => e.id === id)!;
    const data = await read(example.dataset);
    return example.questions.flatMap((q) =>
      q.steps.flatMap((s) => {
        if ('note' in s) return [];
        const part = example.holdout && { ...example.holdout, use: s.use };
        return [analyse(part ? takePart(data, part) : data, s.analysis, 'v', part)];
      }),
    );
  };
  const row = (r: Awaited<ReturnType<typeof run>>[number], start: string) => r.table.rows.find((x) => String(x[0]).startsWith(start)) as [string, number, number, number, number];

  it('tutoring: the notes state what the tests show', async () => {
    const [welch, who, open, held] = await run('tutoring');
    expect(row(welch!, 'false')[2] - row(welch!, 'true')[2]).toBeCloseTo(7.4, 0);
    expect(row(who!, 'low')[2]).toBeGreaterThan(0.7);
    expect(row(who!, 'high')[2]).toBeCloseTo(1 / 9, 1);
    expect(row(open!, 'tutoring')[1]).toBeGreaterThan(3);
    expect(held!.finding.scope.part).toBe('confirm');
    const [, value, low, high] = row(held!, 'tutoring');
    expect([Math.round(value), Math.floor(low), Math.ceil(high)]).toEqual([4, 2, 7]);
  });
  it('iris and doctor visits: the notes state what the tests show', async () => {
    const [all, within] = await run('iris');
    expect(all!.finding.effect!.value).toBeLessThan(0);
    expect(row(within!, 'sepal length')[1]).toBeCloseTo(1 / 3, 1);
    const [rank, model, health] = await run('doctor-visits');
    expect(Math.abs(rank!.finding.effect!.value)).toBeLessThan(0.15);
    expect(100 * row(model!, 'coinsurance')[1]).toBeCloseTo(-0.93, 1);
    expect(model!.finding.effect!.value).toBeCloseTo(0.05, 1);
    expect([row(health!, 'poor')[2] > 5.7, row(health!, 'excellent')[2] < 3]).toEqual([true, true]);
  });
  it('only calls an idea supported after a test on held-back rows', () => {
    for (const q of examples.flatMap((e) => e.questions)) if (q.verdict === 'supported') expect(q.steps.some((s) => 'use' in s && s.use === 'confirm')).toBe(true);
  });
});

it('a starting point for others holds no results, notes or conclusions', async () => {
  const data = await read('tutoring');
  const analysis = examples[0]!.questions[0]!.steps[0]!;
  if ('note' in analysis) throw new Error('unexpected');
  const { finding, interpretation } = analyse(data, analysis.analysis, 'v');
  const full = project({
    report: { author: 'Someone', conclusions: 'Secret' },
    investigations: [{ id: 'i', createdAt: 0, question: 'Q', hypothesis: 'H', verdict: 'inconclusive', start: null, entries: [{ id: 't', at: 1, type: 'test', analysis: analysis.analysis, finding, interpretation }, { id: 'n', at: 2, type: 'note', text: 'Secret' }] }],
  });
  const shared = asStartingPoint(full);
  expect(JSON.stringify(shared)).not.toMatch(/Secret|Someone|interpretation/);
  expect(shared.investigations[0]).toMatchObject({ question: 'Q', verdict: 'open', entries: [], start: analysis.analysis });
});
