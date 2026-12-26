import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Papa from 'papaparse';
import { describe, expect, it } from 'vitest';
import { cellText, findColumn } from '@/data/column';
import { inferColumn } from '@/data/infer';
import { importFile } from '@/data/parse';
import { findOrder } from '@/data/scales';
import { analyse } from '@/engine/analyse';
import { explore, exploreDefaults } from '@/engine/explore';
import { profileDataset } from '@/engine/profile';
import { inspectQuality } from '@/engine/quality';
import { suggestQuestions } from '@/engine/questions';
import { questionSets, repeatedSets, sharedOrder } from '@/engine/sets';
import { analysisSchema } from '@/core/investigation';
import { applyOperation, looseNumber, madeFrom } from '@/operations/apply';
import { previewOperation } from '@/operations/preview';
import { RawBuilder } from '@/data/parse/raw';

const encode = (text: string) => new TextEncoder().encode(text).buffer;
const folder = new URL('../reference/spss/', import.meta.url);
const read = (name: string) => readFileSync(fileURLToPath(new URL(name, folder)));

it('does not present a calculated column as a discovery about its sources', async () => {
  const text = `a,b,c\n${Array.from({ length: 60 }, (_, i) => `${(i * 7) % 23},${(i * 5) % 19},${((i * 7) % 23) + ((i * 5) % 9)}`).join('\n')}`;
  const { dataset } = await importFile('x.csv', encode(text), {});
  const steps = [
    { type: 'add-column', name: 'sum', from: { kind: 'combine', column: 'a', with: 'b', by: 'plus' } },
    { type: 'add-column', name: 'twice', from: { kind: 'combine', column: 'sum', with: 'sum', by: 'plus' } },
    { type: 'rename-column', column: 'a', to: 'first' },
  ] as const;
  const made = madeFrom(steps);
  expect(Object.fromEntries([...made].map(([k, v]) => [k, [...v].sort()]))).toEqual({ sum: ['b', 'first'], twice: ['b', 'first', 'sum'] });
  const data = steps.reduce((d, op) => applyOperation(d, op), dataset);
  const pairs = async (options: object) => (await explore(data, profileDataset(data), 'v', { ...exploreDefaults, ...options }, () => Promise.resolve())).findings.filter((f) => f.type !== 'change').map((f) => f.variables.join());
  expect(await pairs({})).toContain('first,sum');
  const left = await pairs({ made });
  expect(left).toContain('first,c');
  expect(left.filter((p) => /sum|twice/.test(p)).sort()).toEqual(['c,sum', 'c,twice']);
});

describe('SPSS files', () => {
  const [names, ...rows] = Papa.parse<string[]>(read('survey.csv').toString('utf8').trim()).data;
  it.each(['survey.sav', 'survey.zsav'])('reads %s as R does', async (name) => {
    const { dataset, report } = await importFile(name, new Uint8Array(read(name)).buffer, {});
    expect(dataset.columns.map((c) => c.name)).toEqual(names);
    expect(dataset.rowCount).toBe(rows.length);
    dataset.columns.forEach((column, j) =>
      rows.forEach((row, i) => {
        const expected = row[j] === 'NA' || row[j] === '' ? null : row[j]!;
        const mine = cellText(column, i);
        if (column.kind === 'number' && expected !== null && mine !== null) expect(Number(mine), `${column.name} ${i}`).toBeCloseTo(Number(expected), 9);
        else expect(mine, `${column.name} ${i}`).toBe(expected);
      }),
    );
    expect(report.format).toBe('sav');
    expect(report.descriptions).toMatchObject({ stress: 'I feel stressed during exams', income: 'Monthly income' });
    expect(findColumn(dataset, 'stress')).toMatchObject({ kind: 'category', levels: ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'] });
    // The code for "No answer" is a missing value, not an income, and does not call for a warning.
    expect(cellText(findColumn(dataset, 'income'), 0)).toBeNull();
    expect(report.notices.filter((n) => n.includes('only some'))).toEqual([]);
  });
  it('refuses damaged files and other programs with a clear message', async () => {
    const bytes = new Uint8Array(read('survey.sav'));
    await expect(importFile('cut.sav', bytes.slice(0, 3000).buffer, {})).rejects.toThrow(/SPSS|damaged|incomplete|ends/i);
    for (const [name, content] of [['a.dta', 'x'], ['a.sas7bdat', 'x'], ['a.rds', 'x'], ['thesis.docx', 'PK\x03\x04word'], ['a.pdf', '%PDF-1.7']] as const) await expect(importFile(name, encode(content), {}), name).rejects.toThrow(/CSV|Excel|table/i);
  });
});

describe('answers of people', () => {
  it('knows the order of usual answers in three languages', () => {
    expect(findOrder(['Agree', 'Strongly disagree', 'Neutral', 'Disagree', 'Strongly agree'])).toEqual(['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree']);
    expect(findOrder(['Toujours', 'Jamais', 'Parfois', 'Souvent'])).toEqual(['Jamais', 'Parfois', 'Souvent', 'Toujours']);
    expect(findOrder(['أوافق', 'لا أوافق', 'محايد'])).toEqual(['لا أوافق', 'محايد', 'أوافق']);
    expect(findOrder(['25-34', '18-24', '65+', '35-64'])).toEqual(['18-24', '25-34', '35-64', '65+']);
    for (const labels of [['red', 'blue', 'green'], ['Paris', 'High Wycombe', 'Low Moor'], ['A', 'B', 'C']]) expect(findOrder(labels)).toBeNull();
  });
  it('gives questions one order even when nobody chose some answer', () => {
    const [full, part] = [['Disagree', 'Neutral', 'Agree', 'Strongly agree'], ['Strongly disagree', 'Disagree', 'Agree']];
    expect(sharedOrder([full, part])).toEqual(['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree']);
    expect(sharedOrder([full, ['Never', 'Often', 'Always']])).toBeNull();
  });
  it('reads numbers that people typed', () => {
    const cases: [string, number | null][] = [['10', 10], ['about 12', 12], ['15 hours', 15], ['5-10', 7.5], ['5 to 10 h', 7.5], ['entre 2 et 4', 3], ['~20', 20], ['-4', -4], ['1,200 DA', 1200], ['none', null], ['', null], ['covid-19', null], ['2024-01-05', null], ['1/2', null], ['10-5', null]];
    for (const [text, value] of cases) expect(looseNumber(text), text).toBe(value);
    expect(looseNumber('2,5 h', 'decimal')).toBe(2.5);
  });
  it('reads money and spaces as numbers, and names the sign', () => {
    const builder = new RawBuilder();
    ['1 200 €', '350 €', '15,5 €', '20 €'].forEach((t) => builder.push(t));
    const { column, inference } = inferColumn(builder.build('price'), []);
    expect(column).toMatchObject({ kind: 'number', values: Float64Array.from([1200, 350, 15.5, 20]) });
    expect(inference.reason).toContain('€');
  });
});

/** Answers to a form, as Google Forms exports them, with a title above and a total below. */
function form(n = 60) {
  const scale = ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'];
  const tools = ['Excel', 'SPSS', 'R', 'Python'];
  const at = (value: number) => scale[Math.min(4, Math.max(0, Math.round(value)))]!;
  const rows = Array.from({ length: n }, (_, i) => {
    const calm = 2 + 2 * Math.sin(i * 1.3);
    const wave = (k: number) => 0.7 * Math.sin(i * k);
    const [group, before] = [i % 2 ? 'Control' : 'Course', Math.round(50 + 10 * Math.sin(i * 2.1))];
    const after = before + (i % 2 ? 1 : 8) + Math.round(3 * Math.sin(i * 3.7));
    const chosen = tools.filter((_, t) => (i * (t + 3)) % 7 < 3).join(';');
    const hours = ['10', '5-10', 'about 12', '15 hours', '8'][i % 5]!;
    return [`2024/01/${String(1 + (i % 28)).padStart(2, '0')} 3:45:12 PM GMT+1`, group, at(calm + wave(2.9)), at(calm + wave(5.1)), at(4 - calm + wave(4.3)), hours, chosen, before, after].join(',');
  });
  return `Student survey 2024\n\nTimestamp,Group,I can concentrate.,I sleep well.,I feel stressed.,"How many hours do you study per week?",Which tools do you use?,score_before,score_after\n${rows.join('\n')}\nTotal,,,,,,,3000,3270\n`;
}

describe('a form from start to end', () => {
  it('is read, cleaned, explored and tested', async () => {
    const { dataset, report } = await importFile('form.csv', encode(form()), {});
    expect(report.above).toEqual(['Student survey 2024']);
    const kinds = Object.fromEntries(dataset.columns.map((c) => [c.name, c.kind]));
    expect(kinds).toMatchObject({ Timestamp: 'date', Group: 'category', 'I sleep well.': 'category', score_before: 'number' });
    const quality = (data: typeof dataset) => inspectQuality(data, profileDataset(data), Date.UTC(2025, 0, 1)).issues;
    const fix = (data: typeof dataset, check: string) => {
      const issue = quality(data).find((i) => i.check === check)!;
      expect(issue, check).toBeDefined();
      expect(previewOperation(data, issue.fixes[0]!.operation).columnsAffected.length + previewOperation(data, issue.fixes[0]!.operation).rowsRemoved).toBeGreaterThan(0);
      return applyOperation(data, issue.fixes[0]!.operation);
    };
    let data = fix(dataset, 'summary-rows');
    expect(data.rowCount).toBe(60);
    data = fix(data, 'mixed-numbers');
    expect(findColumn(data, 'How many hours do you study per week?')).toMatchObject({ kind: 'number' });
    data = fix(data, 'several-answers');
    expect(data.columns.slice(-4).map((c) => c.name.split(': ')[1]).sort()).toEqual(['Excel', 'Python', 'R', 'SPSS']);
    expect(quality(data).filter((i) => i.check === 'summary-rows' || i.check === 'mixed-numbers' || i.check === 'several-answers')).toEqual([]);

    const profiles = profileDataset(data);
    expect(repeatedSets(profiles)).toEqual([['score_before', 'score_after']]);
    const [items] = questionSets(profiles);
    expect(items).toEqual(['I can concentrate.', 'I sleep well.', 'I feel stressed.']);
    const alpha = analyse(data, analysisSchema.parse({ method: 'reliability', outcome: items![0], others: items!.slice(1) }), 'v');
    expect(alpha.finding.test).toBeUndefined();
    expect(alpha.checks[0]!.detail).toContain('“I feel stressed.” goes against the others');
    expect(alpha.interpretation).toMatch(/With the scoring reversed, alpha would be 0\.9\d, which is usually called very high/);

    const exploration = await explore(data, profiles, 'v', exploreDefaults, () => Promise.resolve());
    expect(exploration.findings.find((f) => f.type === 'change')?.title).toBe('score_after is higher than score_before in the same row');
    // Answers with an order are compared by their order, not as unrelated labels.
    const pair = exploration.findings.find((f) => f.variables.includes('I can concentrate.') && f.variables.includes('I sleep well.'))!;
    expect(pair.method.id).toBe('spearman');
    // Nothing is said about how a question relates to the columns made from it.
    expect(exploration.findings.filter((f) => f.variables.every((v) => v.startsWith('Which tools')) && f.id.includes('missing '))).toEqual([]);
    const questions = suggestQuestions(exploration, profiles);
    expect(questions[0]!.start?.method).toBe('mixed-anova');
    expect(questions.map((q) => q.start?.method)).toEqual(expect.arrayContaining(['paired-t', 'reliability']));
    const results = questions.flatMap((q) => (q.start ? [analyse(data, q.start, 'v')] : []));
    expect(results[0]!.interpretation).toMatch(/did not change in the same way.*largest in Course/);
    for (const r of results) expect(r.interpretation).not.toMatch(/undefined|NaN/);
  });

  it('keeps the order of answers through cleaning, and builds scores', async () => {
    const { dataset } = await importFile('form.csv', encode(form()), {});
    const merged = applyOperation(dataset, { type: 'merge-labels', column: 'I sleep well.', mapping: [{ from: 'Strongly agree', to: 'Agree' }] });
    expect(findColumn(merged, 'I sleep well.')).toMatchObject({ levels: ['Strongly disagree', 'Disagree', 'Neutral', 'Agree'] });
    const ordered = applyOperation(dataset, { type: 'order-labels', column: 'Group', labels: ['Course', 'Control'] });
    expect(findColumn(ordered, 'Group')).toMatchObject({ levels: ['Course', 'Control'] });
    expect(previewOperation(dataset, { type: 'order-labels', column: 'Group', labels: ['Course', 'Control'] }).columnsAffected).toEqual(['Group']);
    const levels = ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'];
    const scored = applyOperation(dataset, { type: 'add-column', name: 'calm', from: { kind: 'score', column: 'I sleep well.', with: ['I feel stressed.'], method: 'mean', reversed: ['I feel stressed.'], levels, low: 1, high: 5 } });
    const place = (name: string, row: number) => levels.indexOf(cellText(findColumn(dataset, name), row)!) + 1;
    for (const row of [0, 7, 31]) expect(cellText(findColumn(scored, 'calm'), row)).toBe(String((place('I sleep well.', row) + 6 - place('I feel stressed.', row)) / 2));
    expect(cellText(findColumn(scored, 'calm'), 60)).toBeNull();
  });
});
