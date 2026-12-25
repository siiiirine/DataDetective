import { describe, expect, it } from 'vitest';
import { findingSchema } from '@/core/finding';
import { seededRandom } from '@/core/random';
import { categoryColumn, createDataset, numberColumn, type Column, type DateColumn } from '@/data/column';
import { explore, exploreDefaults } from '@/engine/explore';
import { profileDataset } from '@/engine/profile';

const gaussian = (random: () => number) => () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const run = async (columns: Column[], options = {}) => {
  const data = createDataset(columns);
  const result = await explore(data, profileDataset(data), 'v1', { ...exploreDefaults, ...options }, async () => {});
  const byId = new Map(result.findings.map((f) => [f.id, f]));
  return { ...result, found: result.discoveries.map((id) => byId.get(id)!) };
};
const make = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

function noise(seed: number, n = 300): Column[] {
  const random = seededRandom(seed);
  const z = gaussian(random);
  return [
    ...make(6, (c) => numberColumn(`n${c}`, make(n, z))),
    ...make(3, (c) => categoryColumn(`c${c}`, make(n, () => 'abcd'[Math.floor(random() * 4)]!))),
    numberColumn('gappy', make(n, () => (random() < 0.2 ? null : z()))),
  ];
}

describe('exploration', () => {
  it('rarely reports anything in pure noise', async () => {
    let falseAlarms = 0;
    let tests = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const result = await run(noise(seed));
      tests += result.tests;
      if (result.discoveries.length > 0) falseAlarms++;
    }
    expect(tests).toBeGreaterThan(5000);
    // At a 5% limit about 3 of 60 are expected; 8 or more would happen by luck less than once in 100 runs.
    expect(falseAlarms).toBeLessThan(8);
  });

  it('finds planted patterns, words them correctly and ranks them above noise', async () => {
    const random = seededRandom(11);
    const z = gaussian(random);
    const n = 600;
    const x = make(n, z);
    const region = make(n, (i) => ['north', 'south', 'west'][i % 3]!);
    const { found, tests, passed } = await run([
      numberColumn('ads', x),
      numberColumn('sales', x.map((v) => 3 * v + z())),
      numberColumn('stress', x.map((v) => v * v + 0.5 * z())),
      categoryColumn('region', region),
      numberColumn('rent', region.map((r) => (r === 'west' ? 2 : 0) + z())),
      categoryColumn('plan', region.map((r) => (random() < (r === 'north' ? 0.8 : 0.2) ? 'gold' : 'basic'))),
      numberColumn('income', region.map((r) => (random() < (r === 'south' ? 0.5 : 0.05) ? null : z()))),
      numberColumn('noise', make(n, z)),
    ]);
    const titles = found.map((f) => f.title);
    expect(titles).toContain('sales tends to rise with ads');
    expect(titles).toContain('stress follows a curve across ads');
    expect(titles).toContain('rent differs between groups of region');
    expect(titles).toContain('region and plan are linked');
    expect(titles).toContain('Gaps in income depend on region');
    expect(found.every((f) => !f.variables.includes('noise'))).toBe(true);
    expect(titles[0]).toBe('sales tends to rise with ads');
    expect(passed).toBeLessThan(tests);
  });

  it('produces complete, valid findings for every comparison', async () => {
    const { findings } = await run(noise(3));
    for (const finding of findings) expect(findingSchema.safeParse(finding).error).toBeUndefined();
    expect(findings.length).toBeGreaterThan(40);
  });

  it('warns about copies and about columns that give the outcome away', async () => {
    const random = seededRandom(5);
    const z = gaussian(random);
    const base = make(300, z);
    const churn = base.map((v) => (v > 0 ? 'yes' : 'no'));
    const { found } = await run([
      numberColumn('celsius', base),
      numberColumn('fahrenheit', base.map((v) => 32 + 1.8 * v)),
      categoryColumn('churn', churn),
      numberColumn('refund', churn.map((c) => (c === 'yes' ? 100 : 0) + z())),
    ]);
    expect(found.find((f) => f.type === 'redundant')?.title).toBe('celsius and fahrenheit carry almost the same information');
    const leak = found.find((f) => f.title === 'refund almost determines churn')!;
    expect(leak).toMatchObject({ kind: 'heuristic', type: 'leakage' });
    expect(findingSchema.safeParse(leak).success).toBe(true);
  });

  it('describes change over time without a p-value', async () => {
    const z = gaussian(seededRandom(8));
    const day: DateColumn = { kind: 'date', name: 'day', values: Float64Array.from(make(200, (i) => i * 86_400_000)), valid: new Uint8Array(200).fill(1) };
    const { found, tests } = await run([day, numberColumn('visits', make(200, (i) => i / 30 + z()))]);
    expect(tests).toBe(0);
    expect(found[0]).toMatchObject({ kind: 'measurement', type: 'trend', title: 'visits rises over time (day)' });
    expect(found[0]!.test).toBeUndefined();
  });

  it('declares samples and gives the same answer each time', async () => {
    const z = gaussian(seededRandom(2));
    const x = make(5000, z);
    const columns = [numberColumn('a', x), numberColumn('b', x.map((v) => v + z()))];
    const first = await run(columns, { sampleSize: 1000 });
    expect(first.sample).toEqual({ rows: 1000, total: 5000, seed: 1 });
    expect(first.found[0]!.scope).toMatchObject({ rowsUsed: 1000, rowsTotal: 5000, sampledWithSeed: 1 });
    expect(await run(columns, { sampleSize: 1000 })).toEqual(first);
    expect((await run(columns, { sampleSize: 1000, seed: 2 })).found[0]!.effect).not.toEqual(first.found[0]!.effect);
  });

  it('says which columns it left out', async () => {
    const { skipped } = await run([
      categoryColumn('id', make(100, (i) => `u${i}`)),
      numberColumn('same', make(100, () => 1)),
      ...noise(1, 100).slice(0, 3),
    ], { maxColumns: 2 });
    expect(skipped.map((s) => s.column)).toEqual(['id', 'same', 'n2']);
  });

  it('handles the full column limit on a full sample in reasonable time', async () => {
    const z = gaussian(seededRandom(4));
    const columns = make(30, (c) => numberColumn(`c${c}`, make(20_000, z)));
    const start = performance.now();
    await run(columns);
    const seconds = (performance.now() - start) / 1000;
    console.log(`30 columns × 20,000 rows: ${seconds.toFixed(1)} s`);
    expect(seconds).toBeLessThan(40);
  }, 60_000);
});
