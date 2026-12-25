import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { expect, open, test, toData } from './guarded';

const sales = [
  'order_id,region,amount,ordered,note',
  ...Array.from({ length: 250 }, (_, i) => {
    const day = String((i % 12) + 1).padStart(2, '0');
    return `${i + 1},${['North', 'South', 'East'][i % 3]},${i % 10 === 0 ? 'NA' : (i * 1.5).toFixed(1)},${day}/03/2025,"note, ${i}"`;
  }),
  '251,North',
].join('\n');

const table = (page: Page) => page.getByRole('region', { name: 'Data table' });

test('opens, explores and reopens a CSV file', async ({ page }) => {
  await open(page, 'sales.csv', sales);
  await toData(page);
  await expect(page.getByText('251 rows × 5 columns')).toBeVisible();
  await expect(page.getByText('1 malformed record').first()).toBeVisible();
  await expect(page.getByText('Has 2 fields instead of 5')).toBeVisible();

  // Ambiguous dates are asked about, never guessed.
  const question = page.getByRole('group', { name: 'Date order of ordered' });
  await question.getByRole('button', { name: 'Day first' }).click();
  await expect(question).toBeHidden();
  await expect(table(page).getByRole('cell', { name: '2025-03-01' }).first()).toBeVisible();

  await table(page).getByRole('button', { name: /^amount/ }).click();
  const panel = page.getByRole('complementary', { name: 'Column amount' });
  await expect(panel.getByText('26 (10%)')).toBeVisible();
  await expect(panel.getByRole('img', { name: /Distribution of amount/ })).toBeVisible();

  await page.getByRole('button', { name: 'Sort by amount' }).click();
  await page.getByRole('button', { name: 'Sort by amount' }).click();
  await expect(table(page).getByRole('rowheader').first()).toHaveText('250');
  await page.getByRole('button', { name: 'Add filter' }).click();
  const filter = page.getByRole('group', { name: 'Filter 1' });
  await filter.getByLabel('Column').selectOption('region');
  await filter.getByLabel('Value').fill('South');
  await expect(page.getByText('83 matching rows')).toBeVisible();
  await page.getByRole('searchbox').fill('note, 1');
  await expect(page.getByText(/matching rows/)).not.toHaveText('83 matching rows');

  await page.getByLabel('Project name').fill('March sales');
  await page.getByLabel('Project name').press('Enter');
  await page.goto('/');
  await page.getByRole('link', { name: 'March sales' }).click();
  await toData(page);
  await expect(table(page).getByRole('cell', { name: '2025-03-01' }).first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('251 rows × 5 columns')).toBeVisible();

  await page.goto('/');
  await page.getByRole('button', { name: 'Delete March sales' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('None yet.')).toBeVisible();
});

test('exports a project without its data and restores it from the original file', async ({ page }) => {
  await open(page, 'sales.csv', sales);
  await toData(page);
  await page.getByRole('group', { name: 'Date order of ordered' }).getByRole('button', { name: 'Month first' }).click();
  await expect(table(page).getByRole('cell', { name: '2025-02-03' }).first()).toBeVisible();
  await page.getByText('Export project').click();
  const [saved] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Without the data' }).click()]);
  const content = await readFile(await saved.path(), 'utf8');
  expect(content).not.toContain('note, 17');

  await open(page, 'sales.ddproject', content);
  await expect(page.getByText('does not contain its data')).toBeVisible();
  const input = page.getByLabel('Dataset file');
  await input.setInputFiles({ name: 'other.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2') });
  await expect(page.getByRole('alert')).toContainText('not the file this project was made from');
  await input.setInputFiles({ name: 'sales.csv', mimeType: 'text/csv', buffer: Buffer.from(sales) });
  await toData(page);
  await expect(table(page).getByRole('cell', { name: '2025-02-03' }).first()).toBeVisible();
});

test('explains files it cannot open', async ({ page }) => {
  for (const [name, content, message] of [
    ['empty.csv', '', 'The file is empty.'],
    ['bad.json', '{"a":', 'not valid JSON'],
    ['fake.xlsx', 'hello', 'does not match its extension'],
    ['x.ddproject', '{}', 'damaged'],
  ] as const) {
    await open(page, name, content);
    await expect(page.getByRole('alert')).toContainText(message);
  }
});

test('shows hostile cell text as text', async ({ page }) => {
  await open(page, 'x.csv', 'name,n\n<img src=x onerror=alert(1)>,1\n<b>bold</b>,2\n');
  await toData(page);
  await expect(table(page).getByText('<img src=x onerror=alert(1)>')).toBeVisible();
  expect(await page.locator('td img, td b').count()).toBe(0);
});

test('opens Excel and Parquet files', async ({ page }) => {
  for (const [name, cell] of [['sheets.xlsx', '2024-03-04'], ['types.parquet', '2024-01-04']] as const) {
    await open(page, name, await readFile(`tests/fixtures/${name}`));
    await toData(page);
    await expect(table(page).getByRole('cell', { name: cell })).toBeVisible();
  }
});

test('the data screen is accessible in both themes and usable on a phone', async ({ page }) => {
  await open(page, 'sales.csv', sales);
  await toData(page);
  await expect(page.getByRole('complementary').getByText('Different values')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: /Use (light|dark) theme/ }).click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
