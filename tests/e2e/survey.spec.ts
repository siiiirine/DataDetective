import AxeBuilder from '@axe-core/playwright';
import { zipSync } from 'fflate';
import { readFileSync } from 'node:fs';
import { expect, open, test, toData } from './guarded';

const scale = ['Strongly disagree', 'Disagree', 'Neutral', 'Agree', 'Strongly agree'];
const at = (value: number) => scale[Math.min(4, Math.max(0, Math.round(value)))]!;
/** Answers as a form exports them, with a title above and a total below. */
const form = `Student survey 2024\n\nTimestamp,Group,I can concentrate.,I sleep well.,I feel stressed.,How many hours do you study per week?,Which tools do you use?,score_before,score_after\n${Array.from({ length: 60 }, (_, i) => {
  const calm = 2 + 2 * Math.sin(i * 1.3);
  const before = Math.round(50 + 10 * Math.sin(i * 2.1));
  return [
    `2024/01/${String(1 + (i % 28)).padStart(2, '0')} 3:45:12 PM GMT+1`, i % 2 ? 'Control' : 'Course', at(calm + 0.7 * Math.sin(i * 2.9)), at(calm + 0.7 * Math.sin(i * 5.1)), at(4 - calm + 0.7 * Math.sin(i * 4.3)),
    ['10', '5-10', 'about 12', '15 hours', '8'][i % 5], ['Excel', 'SPSS', 'R', 'Python'].filter((_, t) => (i * (t + 3)) % 7 < 3).join(';'), before, before + (i % 2 ? 1 : 8) + Math.round(3 * Math.sin(i * 3.7)),
  ].join(',');
}).join('\n')}\nTotal,,,,,,,3000,3270\n`;

test('takes a messy form from the file to a tested answer', async ({ page }, info) => {
  const shot = (name: string) => (process.env['SHOTS'] ? page.screenshot({ path: `${process.env['SHOTS']}/${info.project.name}-${name}.png`, fullPage: true }) : Promise.resolve());
  const stage = (name: string) => page.getByRole('navigation', { name: 'Stages' }).getByRole('link', { name, exact: true }).click();
  await open(page, 'form.csv', form);
  await expect(page.getByText('title row above the table was left out: “Student survey 2024”')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: /What stands out/ })).toBeVisible({ timeout: 60_000 });
  await shot('1-overview');

  await stage('Clean');
  const editor = page.getByRole('region', { name: 'New change' });
  const fix = async (problem: string, button: string, effect: string | RegExp) => {
    await page.getByRole('region', { name: /things to look at/ }).getByText(problem).first().click();
    await page.getByRole('button', { name: `${button}…` }).first().click();
    await expect(editor.getByText(effect).first()).toBeVisible();
    await shot(`2-${button}`);
    await editor.getByRole('button', { name: 'Apply', exact: true }).click();
    await expect(editor).toBeHidden();
  };
  await fix('Rows with totals or notes', 'Remove these rows', /1 row of 61/);
  await fix('Numbers written in different ways', 'Read numbers and ranges', /becomes its middle/);
  await fix('Several answers in one cell', 'Split into yes/no columns', /new columns .* and 1 more would be added/);

  await page.getByLabel('Make a change').selectOption('order-labels');
  await editor.getByLabel('Column').selectOption('Group');
  await editor.getByRole('button', { name: 'Move Course up' }).click();
  await expect(editor.getByText('1 column would change.')).toBeVisible();
  await expect(editor.getByRole('heading')).toHaveText('Put the answers of Group in order: Course < Control');
  await shot('3-order');
  await editor.getByRole('button', { name: 'Cancel' }).click();

  await page.getByLabel('Make a change').selectOption('add-column');
  await editor.getByLabel('Name of the new column').fill('calm');
  await editor.getByLabel('Made from').selectOption('score');
  await editor.getByRole('checkbox', { name: 'Reverse I feel stressed.' }).check();
  await expect(editor.getByText('Strongly disagree = 1', { exact: false })).toBeVisible();
  await expect(editor.getByText(/new column calm would be added/)).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await shot('4-score');
  await editor.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(editor).toBeHidden();

  // The score is made from the questions, so its link with them is no discovery.
  await stage('Explore');
  await expect(page.getByText(/tends to rise with/).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/calm tends to|and calm carry/)).toHaveCount(0);

  await stage('Investigate');
  await expect(page.getByText('Does the change from score_before to score_after depend on Group?')).toBeVisible({ timeout: 60_000 });
  await shot('5-investigate');
  await page.getByRole('link', { name: 'Statistics lab' }).or(page.getByRole('button', { name: 'Statistics lab' })).or(page.getByRole('tab', { name: 'Statistics lab' })).first().click();
  const lab = page.getByRole('main');
  await lab.getByLabel('Outcome').selectOption('score_before');
  await lab.getByLabel('Compared with').selectOption('Group');
  await lab.getByLabel('Method').selectOption('mixed-anova');
  await lab.getByRole('checkbox', { name: 'score_after' }).check();
  await expect(lab.getByText('Order used: score_before, score_after')).toBeVisible();
  await lab.getByRole('button', { name: 'Run the test' }).click();
  const result = page.getByRole('region', { name: 'Result', exact: true });
  await expect(result.getByText(/The groups of Group did not change in the same way/)).toBeVisible({ timeout: 30_000 });
  await expect(result.getByRole('heading', { name: /Which groups changed differently/ })).toBeVisible();
  await expect(result.getByRole('img').first()).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await shot('6-mixed');

  await lab.getByLabel('Outcome').selectOption('I can concentrate.');
  await lab.getByLabel('Compared with').selectOption('I sleep well.');
  await lab.getByLabel('Method').selectOption('reliability');
  await lab.getByRole('checkbox', { name: 'I feel stressed.' }).check();
  await lab.getByRole('button', { name: 'Run the test' }).click();
  await expect(result.getByText(/“I feel stressed.” goes against the others/)).toBeVisible();
  await expect(result.getByText('p-value')).toHaveCount(0);
  await shot('7-reliability');
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await shot('8-phone');
});

test('opens an SPSS file with its labels and questions', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Dataset file').setInputFiles({ name: 'survey.sav', mimeType: 'application/octet-stream', buffer: readFileSync(new URL('../reference/spss/survey.sav', import.meta.url)) });
  await toData(page);
  await expect(page.getByText('SPSS').first()).toBeVisible();
  await expect(page.getByText('Strongly agree').first()).toBeVisible();
});

test('opens the zipped CSV that Google Forms gives', async ({ page }) => {
  await open(page, 'form.csv.zip', Buffer.from(zipSync({ 'form.csv': new TextEncoder().encode(form) })));
  await expect(page.getByText('title row above the table was left out: “Student survey 2024”')).toBeVisible({ timeout: 60_000 });
});

test('says so when there are too few rows', async ({ page }) => {
  await open(page, 'tiny.csv', 'name,age,score\nA,20,3\nB,25,4\nC,31,5\nD,28,4\n');
  await expect(page.getByText('There are only 4 rows. That is enough to list the values, but not to find patterns or run tests.')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('heading', { name: 'Too few rows to compare' })).toBeVisible();
});

test('refuses files of other programs with advice', async ({ page }) => {
  await open(page, 'thesis.docx', 'PK\x03\x04 a Word file');
  await expect(page.getByRole('alert').first()).toContainText(/table|CSV|Excel/, { timeout: 30_000 });
});
