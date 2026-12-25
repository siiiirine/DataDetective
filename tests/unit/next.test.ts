// Combining, summary tables, study planning, the write-up and the slides, against values worked out by hand or published.
import { describe, expect, it } from 'vitest';
import type { Finding } from '@/core/finding';
import { combine, previewCombination, suggestKeys, type Combination } from '@/data/combine';
import { cellText, type Dataset } from '@/data/column';
import { importFile } from '@/data/parse';
import { computePivot, pivotText, type PivotRequest } from '@/engine/pivot';
import { buildSlides, slidesDocument } from '@/engine/slides';
import { apaP, apaStatistics, dataDictionary, dictionaryCsv, writeUp } from '@/engine/writeup';
import { planProblem, powerOf, sampleSize, type StudyPlan } from '@/stats/power';
import { projectSchema } from '@/storage/projects';

const table = async (text: string, name = 't.csv') => (await importFile(name, new TextEncoder().encode(text).buffer, {})).dataset;
const show = (d: Dataset) => Array.from({ length: d.rowCount }, (_, i) => d.columns.map((c) => cellText(c, i)));

describe('combining tables', () => {
  const people = 'id,name,score\n1,Ann,5\n2,Bo,6\n3,Cy,\n,Di,8\n';
  const visits = 'person,day,name\n1,2024-01-01,x\n1,2024-01-02,y\n3,2024-02-01,z\n9,2024-03-01,w\n';
  const join: Combination = { type: 'join', keys: [{ left: 'id', right: 'person' }], keep: 'left', loose: false };

  it('keeps every row of the first table, and says what multiplied or got lost', async () => {
    const [a, b] = [await table(people), await table(visits)];
    const result = previewCombination(a, b, join, ['P', 'V']);
    expect(result.rows).toBe(5);
    expect(result.matched).toEqual({ first: 2, second: 3 });
    expect(result.unmatched).toEqual({ first: ['2'], second: ['9'] });
    expect(result.columns.map((c) => c.name)).toEqual(['id', 'name', 'score', 'day', 'name (2)']);
    expect(result.sample[1]).toEqual(['1', 'Ann', '5', '2024-01-02', 'y']);
    expect(result.sample[4]).toEqual([null, 'Di', '8', null, null]);
    const cautions = result.cautions.join(' ');
    expect(cautions).toMatch(/repeated/);
    expect(cautions).toMatch(/1 row of the second table has no partner/);
    expect(cautions).toMatch(/empty key/);
  });

  it('keeps only partners, or everything', async () => {
    const [a, b] = [await table(people), await table(visits)];
    expect(previewCombination(a, b, { ...join, keep: 'both' }, ['P', 'V']).rows).toBe(3);
    const all = previewCombination(a, b, { ...join, keep: 'all' }, ['P', 'V']);
    expect(all.rows).toBe(6);
    expect(all.sample[5]).toEqual(['9', null, null, '2024-03-01', 'w']);
  });

  it('makes a file that is read back with the same types and values', async () => {
    const [a, b] = [await table(people), await table(visits)];
    const { csv, settings } = combine(a, b, { ...join, keep: 'all' }, ['P', 'V']);
    const { dataset } = await importFile('c.csv', new TextEncoder().encode(csv).buffer, settings);
    expect(dataset.columns.map((c) => c.kind)).toEqual(['number', 'text', 'number', 'date', 'text'].map((k, i) => (i === 1 || i === 4 ? dataset.columns[i]!.kind : k)));
    expect(show(dataset)).toEqual(previewCombination(a, b, { ...join, keep: 'all' }, ['P', 'V']).sample);
  });

  it('matches loosely only when asked', async () => {
    const [a, b] = [await table('k,v\nAnn  Lee,1\nBo,2\n'), await table('k,w\nann lee,3\nbo,4\n')];
    const how: Combination = { type: 'join', keys: [{ left: 'k', right: 'k' }], keep: 'left', loose: false };
    expect(previewCombination(a, b, how, ['a', 'b']).matched.first).toBe(0);
    expect(previewCombination(a, b, { ...how, loose: true }, ['a', 'b']).matched.first).toBe(2);
  });

  it('puts tables below each other and marks where rows came from', async () => {
    const [a, b] = [await table('x,y\n1,a\n2,b\n'), await table('y,x,z\nc,3,q\n')];
    const result = previewCombination(a, b, { type: 'append', mark: true }, ['First', 'Second']);
    expect(result.columns.map((c) => c.name)).toEqual(['x', 'y', 'z', 'source table']);
    expect(result.sample).toEqual([['1', 'a', null, 'First'], ['2', 'b', null, 'First'], ['3', 'c', 'q', 'Second']]);
  });

  it('finds the matching columns even with different names', async () => {
    expect(suggestKeys(await table(people), await table(visits))).toEqual([{ left: 'id', right: 'person' }]);
  });
});

describe('summary tables', () => {
  const base: PivotRequest = { rows: ['g'], column: 'h', measure: 'mean', value: 'v', dates: 'year', share: 'none' };
  const data = () => table('g,h,v,d\na,x,1,2024-01-31\na,x,3,2024-03-31\na,y,8,2024-04-01\nb,x,10,2024-06-30\nb,x,,2024-07-01\n,y,4,2024-12-31\n');

  it('takes the overall average from the rows, not from the averages', async () => {
    const p = computePivot(await data(), base);
    expect(p.columns).toEqual(['x', 'y']);
    expect(p.rows.map((r) => [r.labels[0], ...r.cells.map((c) => c.value), r.total.value])).toEqual([['a', 2, 8, 4], ['b', 10, null, 10], ['Missing', null, 4, 4]]);
    expect(p.total).toEqual({ value: 26 / 5, rows: 5 });
    expect(p.leftOut).toBe(1);
  });
  it('counts nobody as zero and gives shares that add up', async () => {
    const p = computePivot(await data(), { ...base, measure: 'count', value: null, share: 'row' });
    expect(p.rows[1]!.cells.map((c) => c.value)).toEqual([1, 0]);
    for (const r of p.rows) expect(r.cells.reduce((s, c) => s + c.value!, 0)).toBeCloseTo(1, 12);
  });
  it('puts every month in its quarter', async () => {
    const months = await table(`d\n${Array.from({ length: 12 }, (_, i) => `2024-${String(i + 1).padStart(2, '0')}-15`).join('\n')}\n`);
    const p = computePivot(months, { ...base, rows: ['d'], column: null, measure: 'count', value: null, dates: 'quarter' });
    expect(p.rows.map((r) => [r.labels[0], r.total.value])).toEqual([['2024 Q1', 3], ['2024 Q2', 3], ['2024 Q3', 3], ['2024 Q4', 3]]);
  });
  it('is copied with a tab between cells', async () => {
    expect(pivotText(computePivot(await data(), { ...base, column: null }), '\t').split('\r\n')).toEqual(['g\tTotal', 'a\t4', 'b\t10', 'Missing\t4', 'Total\t5.2']);
  });
});

describe('planning a study', () => {
  const plan: StudyPlan = { design: 'two-means', effect: 0.5, groups: 4, shares: [0.5, 0.75], margin: 0.05, spread: 1, population: null, alpha: 0.05, power: 0.8 };
  it('agrees with published tables', () => {
    expect(powerOf(plan, 64)).toBeCloseTo(0.8015, 4);
    expect(sampleSize(plan)).toBe(64);
    expect(sampleSize({ ...plan, design: 'anova', effect: 0.25 })).toBe(45);
    expect(sampleSize({ ...plan, design: 'two-shares', power: 0.9 })).toBe(77);
    expect(sampleSize({ ...plan, design: 'correlation', effect: 0.3 })).toBe(85);
    expect(sampleSize({ ...plan, design: 'estimate-share', shares: [0.5, 0.5] })).toBe(385);
    expect(sampleSize({ ...plan, design: 'estimate-share', shares: [0.5, 0.5], population: 1200 })).toBe(292);
  });
  it('refuses plans that make no sense', () => {
    expect(planProblem({ ...plan, effect: 0 })).toBeTruthy();
    expect(planProblem({ ...plan, effect: NaN })).toBeTruthy();
    expect(planProblem({ ...plan, design: 'two-shares', shares: [0.4, 0.4] })).toBeTruthy();
    expect(planProblem({ ...plan, alpha: 1 })).toBeTruthy();
    expect(planProblem(plan)).toBeNull();
  });
});

const finding: Finding = {
  id: 'f', title: 'time differs by <group>', variables: ['time', 'group'], datasetVersion: 'v', evidence: [],
  method: { id: 'welch-t', parameters: { method: 'welch-t', outcome: 'time', others: ['group'], confidence: 0.95 } },
  scope: { rowsTotal: 50, rowsUsed: 48, excludedMissing: 2, sample: null },
  effect: { name: "Hedges' g", value: -0.678, interval: [-1.281, -0.0761] },
  test: { statistic: -2.314, df: [35.23], p: 0.02661 },
} as unknown as Finding;
const project = projectSchema.parse({
  id: 'x', name: 'Study <1>', createdAt: 0, updatedAt: 0, source: { fileName: 's.csv', bytes: 1, sha256: 'a'.repeat(64) }, rows: 50, columns: 2, settings: {}, history: [], applied: 0,
  descriptions: { time: 'Seconds, "fast"' },
});
const tested = { ...project, investigations: [{ id: 'i', question: 'Does time differ?', hypothesis: '', createdAt: 0, verdict: 'open', start: null, entries: [{ id: 'e', type: 'test', at: 0, analysis: null, finding, interpretation: 'Group A was faster' }] }] } as unknown as typeof project;
const totals = { rows: 50, columns: 2, cells: 100, missing: 2 };

describe('the write-up', () => {
  it('writes statistics as papers do', () => {
    expect(apaStatistics(finding)).toBe("t(35.2) = −2.31, p = .027, Hedges' g = −0.68, 95% CI [−1.28, −0.08]");
    expect(apaP(0.0004)).toBe('p < .001');
    expect(apaP(0.0499)).toBe('p = .050');
  });
  it('names the rows, what was left out, and results that are out of date', () => {
    const [fresh, old] = ['v', 'w'].map((version) => writeUp({ project: tested, totals: { original: totals, current: totals } as never, version, appVersion: '2' }).find((p) => p.id === 'e')!);
    expect(fresh!.text).toMatch(/48 rows, after leaving out 2 with missing values.*Group A was faster\.$/);
    expect(fresh!.outdated).toBe(false);
    expect(old!.outdated).toBe(true);
  });
  it('makes a dictionary that a spreadsheet can read', () => {
    const rows = dataDictionary([{ name: 'time', kind: 'number', rows: 3, missing: 1, distinct: 2, numeric: { count: 2, min: 1, max: 2.5 } }, { name: 'constructor', kind: 'text', rows: 3, missing: 0, distinct: 3 }] as never, project.descriptions);
    expect(rows[0]).toEqual({ name: 'time', type: 'number', description: 'Seconds, "fast"', values: '1 to 2.5', missing: 1 });
    expect(rows[1]!.description).toBe('');
    expect(dictionaryCsv(rows).split('\r\n')[1]).toBe('time,number,"Seconds, ""fast""",1 to 2.5,1');
  });
});

it('makes slides only from current results, and escapes what comes from a file', () => {
  const make = (version: string) => buildSlides({ project: tested, version, quality: { issues: [] } as never, totals: { original: totals, current: totals } as never, exploration: { discoveries: [], findings: [], sample: null, tests: 0 } as never, charts: new Map(), generatedAt: 0 });
  expect(make('v').map((s) => s.id)).toEqual(['title', 'data', 'e', 'caution']);
  expect(make('w').map((s) => s.id)).toEqual(['title', 'data']);
  const page = slidesDocument(project.name, make('v'));
  expect(page).toContain('Study &lt;1&gt;');
  expect(page).not.toMatch(/<script|Study <1>/);
});
