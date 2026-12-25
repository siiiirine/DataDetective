import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, open, test, toData } from './guarded';

const slow = { timeout: 60_000 };
async function check(page: Page) {
  for (let i = 0; i < 2; i++) {
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.getByRole('button', { name: /Use (light|dark) theme/ }).click();
  }
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  // Nothing may stick out of its card either.
  expect(await page.evaluate(() => [...document.querySelectorAll('main .bg-surface')].filter((card) => getComputedStyle(card).overflowX === 'visible' && card.scrollWidth > card.clientWidth + 1).map((card) => card.textContent?.slice(0, 60)))).toEqual([]);
  await page.setViewportSize({ width: 1280, height: 720 });
}
async function sample(page: Page, title: string) {
  await page.goto('/datasets');
  await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
  await expect(page.getByRole('heading', { name: 'What stands out' })).toBeVisible(slow);
}
const paste = (page: Page, text: string) =>
  page.evaluate((cells) => {
    const data = new DataTransfer();
    data.setData('text/plain', cells);
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
const stage = (page: Page, name: string) => page.getByRole('navigation', { name: 'Stages' }).getByRole('link', { name, exact: true }).click();
const view = (page: Page, name: string) => page.getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true }).click();

test('the overview says what matters first and leads on', async ({ page }) => {
  await sample(page, 'Untidy shop orders');
  await expect(page.getByRole('heading', { name: /^615 rows with 4 numbers/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Product almost determines price' })).toBeVisible();
  await expect(page.getByText(/4 extreme values of 9,999/).first()).toBeVisible();
  await check(page);
  await page.getByRole('link', { name: 'See all 8 and fix them' }).click();
  await expect(page.getByRole('complementary', { name: 'Changes' })).toBeVisible();

  await open(page, 'bad.csv', 'when,v\n03/04/2025,1\n05/06/2025,2\n07/08/2025\n');
  await expect(page.getByText(/1 row of the file has too few or too many cells/)).toBeVisible(slow);
  await page.getByRole('group', { name: 'Date order of when' }).getByRole('button', { name: 'Day first' }).click();
  await expect(page.getByText(/when runs from 2025-04-03 to 2025-08-07/)).toBeVisible();
});

test('opens copied cells and combines two tables', async ({ page, browserName }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'pasted', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Paste a table' });
  await expect(dialog.getByRole('button', { name: 'Open the table' })).toBeDisabled();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await dialog.getByRole('textbox', { name: 'Cells' }).fill('city\tpeople\nParis\t2100000\nLyon\t520000\nNice\t340000\n');
  await dialog.getByRole('button', { name: 'Open the table' }).click();
  await expect(page.getByRole('heading', { name: /^3 rows/ })).toBeVisible(slow);

  // Firefox does not let a page build a clipboard event with content.
  if (browserName !== 'firefox') {
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'pasted', exact: true })).toBeVisible();
    await paste(page, 'a\tb\n1\t2\n3\t4\n5\t6\n7\t8\n');
    await expect(page.getByRole('heading', { name: /^4 rows/ })).toBeVisible(slow);
  }

  await open(page, 'shops.csv', 'shop,town\n1,Paris\n2,Paris\n3,Lyon\n4,Rome\n');
  await toData(page);
  await page.getByText('Add another table').click();
  await page.getByLabel('Second table').setInputFiles({ name: 'cities.csv', mimeType: 'text/csv', buffer: Buffer.from('city,people\nParis,2100000\nLyon,520000\nNice,340000\n') });
  await expect(page.getByRole('combobox', { name: 'Match this column' })).toHaveValue('town');
  await expect(page.getByRole('combobox', { name: 'With, in cities' })).toHaveValue('city');
  await expect(page.getByText('4 rows × 3 columns').last()).toBeVisible();
  await expect(page.getByText(/1 row of the second table has no partner/)).toBeVisible();
  await expect(page.getByText(/Without a partner here: Rome/)).toBeVisible();
  await check(page);
  await page.getByRole('combobox', { name: 'Keep' }).selectOption('both');
  await expect(page.getByText('3 rows × 3 columns')).toBeVisible();
  await page.getByRole('button', { name: 'Make the new project' }).click();
  await expect(page.getByRole('heading', { name: /^3 rows/ })).toBeVisible(slow);
  await toData(page);
  await expect(page.getByRole('region', { name: 'Data table' }).getByRole('cell', { name: '520,000' }).or(page.getByRole('region', { name: 'Data table' }).getByRole('cell', { name: '520000' }))).toBeVisible();
  await page.goto('/');
  await expect(page.getByRole('link', { name: /shops \+ cities/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^shops/ }).first()).toBeVisible();
});

test('makes a summary table that can be saved', async ({ page }) => {
  await sample(page, 'Untidy shop orders');
  await stage(page, 'Explore');
  await view(page, 'Summary table');
  await page.getByRole('combobox', { name: 'Show' }).selectOption('count');
  await page.getByRole('combobox', { name: 'Down' }).selectOption('product');
  await page.getByRole('combobox', { name: 'Across' }).selectOption('date');
  await page.getByRole('combobox', { name: 'Group dates by' }).selectOption('quarter');
  const table = page.getByRole('region', { name: 'Number of rows by product and date' });
  await expect(table.getByRole('columnheader', { name: '2025 Q4' })).toBeVisible();
  await expect(table.getByRole('row', { name: /^All/ }).getByRole('cell').last()).toHaveText('615');
  await page.getByRole('combobox', { name: 'As', exact: true }).selectOption('row');
  await expect(table.getByRole('row', { name: /^Backpack/ }).getByRole('cell').last()).toHaveText('100%');
  await check(page);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as CSV' }).click()]);
  expect(await readFile(await file.path(), 'utf8')).toMatch(/^\uFEFFproduct,2025 Q1,2025 Q2,2025 Q3,2025 Q4,Total/);
});

test('writes sentences, a notebook and slides from a test', async ({ page }) => {
  await sample(page, 'Does tutoring work?');
  await stage(page, 'Investigate');
  await page.getByRole('button', { name: /Do tutored students score higher/ }).click();
  await page.getByRole('button', { name: 'Run and record' }).click();
  await expect(page.getByText(/exam score tends to be/).first()).toBeVisible();
  await stage(page, 'Report');

  await view(page, 'Write-up');
  await expect(page.getByText(/on 900 rows: .*p [=<] \.\d+.*CI \[/)).toBeVisible(slow);
  await page.getByRole('textbox', { name: 'What exam score means' }).fill('Points out of 100');
  await page.getByRole('textbox', { name: 'What exam score means' }).blur();
  await check(page);
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'What exam score means' })).toHaveValue('Points out of 100', slow);

  await view(page, 'Python');
  await expect(page.getByText(/# DataDetective reported p = /)).toBeVisible();
  await check(page);
  const [notebook] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as notebook' }).click()]);
  expect(notebook.suggestedFilename()).toMatch(/\.ipynb$/);
  expect((JSON.parse(await readFile(await notebook.path(), 'utf8')) as { nbformat: number }).nbformat).toBe(4);

  await view(page, 'Slides');
  await expect(page.getByRole('heading', { name: 'Slides from this project' })).toBeVisible(slow);
  await check(page);
  await page.getByRole('checkbox', { name: 'The data', exact: true }).uncheck();
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as HTML' }).click()]);
  const html = await readFile(await saved.path(), 'utf8');
  expect(html).toContain('<svg');
  expect(html).not.toMatch(/<script|src="http|url\(http|>The data</);
  await page.getByRole('button', { name: 'Present', exact: true }).click();
  const show = page.getByRole('dialog', { name: /^Slides of/ });
  await expect(show.getByRole('group', { name: /^1 of \d+: Does tutoring work\?/ })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(show.getByRole('group', { name: /^2 of/ })).toBeVisible();
  await page.keyboard.press('End');
  await expect(show.getByRole('button', { name: 'Next slide' })).toBeDisabled();
  await show.getByRole('button', { name: 'End the presentation' }).click();
  await expect(show).toBeHidden();
});

test('teaches: sample size, choice of test, and words', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Learn' }).click();
  await expect(page.getByText('in total, 64 in each of the 2 groups')).toBeVisible();
  await check(page);
  await page.getByRole('combobox', { name: 'What do you want to do?' }).selectOption('estimate-share');
  await expect(page.getByText('385', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Size of the whole group' }).fill('1200');
  await expect(page.getByText('292', { exact: true })).toBeVisible();
  await page.getByRole('textbox', { name: 'Margin of error' }).fill('0');
  await expect(page.getByText('385', { exact: true })).toBeHidden();

  await view(page, 'Which test fits?');
  await expect(page.getByRole('heading', { name: "Welch's t-test" })).toBeVisible();
  await page.getByRole('radio', { name: 'Three or more' }).check();
  await page.getByRole('radio', { name: /^Few and lopsided/ }).check();
  await expect(page.getByRole('heading', { name: /Kruskal/ })).toBeVisible();
  await check(page);

  await view(page, 'Words explained');
  await page.getByRole('searchbox', { name: 'Search the words' }).fill('p-value');
  await expect(page.getByText(/not the probability that the hypothesis is true/)).toBeVisible();
  await check(page);
  await page.getByRole('searchbox').fill('zzzz');
  await expect(page.getByRole('status')).toContainText('Nothing here about');
});
