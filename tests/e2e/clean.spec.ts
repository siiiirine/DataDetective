import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { expect, open, test } from './guarded';

const messy = [
  'city,temp,note',
  ...Array.from({ length: 120 }, (_, i) => `${['Paris', 'paris', 'Lyon'][i % 3]},${i % 12 === 0 ? '' : 10 + (i % 9)},"=n${i}"`),
  'Lyon,12,"=n2"',
].join('\n');

test('finds problems, previews a fix, applies, undoes and restores it', async ({ page }) => {
  await open(page, 'messy.csv', messy);
  await page.getByRole('link', { name: 'Clean', exact: true }).click();
  const changes = page.getByRole('complementary', { name: 'Changes' });
  await expect(page.getByText('Completeness')).toBeVisible();

  await page.getByText('Different spellings of the same label').click();
  await page.getByRole('button', { name: 'Merge spellings…' }).click();
  const editor = page.getByRole('region', { name: 'New change' });
  await expect(editor.getByText('40 cells would change in 1 column.')).toBeVisible();
  // Nothing is applied by looking at a preview.
  await expect(changes.getByText('None yet.')).toBeVisible();
  await editor.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(changes.getByText('Merge 1 label in city')).toBeVisible();
  await expect(page.getByText('Different spellings of the same label')).toBeHidden();

  await page.getByLabel('Make a change').selectOption('fill-missing');
  await editor.getByLabel('Column').selectOption('temp');
  await expect(editor.getByText('10 cells would change')).toBeVisible();
  await expect(editor.getByText(/weakens relationships/)).toBeVisible();
  await editor.getByRole('button', { name: 'Apply', exact: true }).click();
  const missing = changes.getByRole('row', { name: /Missing cells/ });
  await expect(missing).toHaveText(/10\s*0$/);

  await changes.getByRole('button', { name: 'Undo' }).click();
  await expect(missing).toHaveText(/10\s*10$/);
  await changes.getByRole('button', { name: 'Redo' }).click();
  await expect(missing).toHaveText(/10\s*0$/);
  await changes.getByRole('button', { name: 'The original file' }).click();
  await expect(page.getByText('Different spellings of the same label')).toBeVisible();
  await changes.getByRole('button', { name: 'Fill temp with its median' }).click();
  await expect(missing).toHaveText(/10\s*0$/);

  await page.reload();
  await expect(missing).toHaveText(/10\s*0$/);
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export current data as CSV' }).click()]);
  const csv = await readFile(await file.path(), 'utf8');
  expect(csv).toContain("'=n5");
  expect(csv).not.toMatch(/paris/);
});

test('explains changes that are not possible', async ({ page }) => {
  await open(page, 'x.csv', 'a,b\n0,x\n1,y\n2,x\n');
  await page.getByRole('link', { name: 'Clean', exact: true }).click();
  await page.getByLabel('Make a change').selectOption('transform');
  const editor = page.getByRole('region', { name: 'New change' });
  await expect(editor.getByRole('alert')).toContainText('1 value is not allowed');
  await expect(editor.getByRole('button', { name: 'Apply', exact: true })).toBeDisabled();
  await editor.getByLabel('Function').selectOption('sqrt');
  await expect(editor.getByText('1 cell would change')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
  await editor.getByRole('button', { name: 'Cancel' }).click();
  await expect(editor).toBeHidden();
});

test('the clean screen is accessible in both themes and fits a phone', async ({ page }) => {
  await open(page, 'messy.csv', messy);
  await page.getByRole('link', { name: 'Clean', exact: true }).click();
  await page.getByText('temp: ').click();
  await page.getByLabel('Make a change').selectOption('fill-missing');
  await page.getByRole('region', { name: 'New change' }).getByLabel('Column').selectOption('temp');
  await expect(page.getByText('10 cells would change')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.getByRole('button', { name: /Use (light|dark) theme/ }).click();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
