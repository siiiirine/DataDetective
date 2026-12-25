import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { flats } from './flats';
import { expect, open, test } from './guarded';

async function explore(page: Page) {
  await open(page, 'flats.csv', flats);
  await page.getByRole('link', { name: 'Explore', exact: true }).click();
}
const view = (page: Page, name: string) => page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click();

test('lists discoveries with their evidence and opens the chart', async ({ page }) => {
  await explore(page);
  await expect(page.getByRole('heading', { name: /discoveries$/ })).toBeVisible();
  await expect(page.getByText(/tests compared the columns/)).toBeVisible();
  await expect(page.getByRole('button', { name: /Gaps in stay depend on city/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /mood/ })).toHaveCount(0);

  await page.getByRole('button', { name: /rent tends to rise with area/ }).click();
  await expect(page.getByText(/Adjusted p-value < 0.001/)).toBeVisible();
  await expect(page.getByText('It shows an association, not a cause.')).toBeVisible();
  await expect(page.getByText(/All 400 rows/).first()).toBeVisible();
  await expect(page.locator('figure canvas').first()).toBeVisible();
  await page.getByRole('button', { name: 'Adjust this chart' }).click();
  await expect(page.getByRole('radio', { name: /Scatter/ })).toBeChecked();
});

test('shows how values that are missing depend on another column', async ({ page }) => {
  await explore(page);
  await page.getByRole('button', { name: /Gaps in stay depend on city/ }).click();
  await expect(page.locator('figcaption')).toHaveText('Share of stay missing (%) by city');
});

test('compares any pair from the correlation table', async ({ page }) => {
  await explore(page);
  await view(page, 'Relationships');
  await page.getByRole('button', { name: /^area and mood:/ }).click();
  await expect(page.getByRole('heading', { name: 'No clear relationship between area and mood' })).toBeVisible();
  await page.getByLabel('Second column').selectOption('city');
  await expect(page.locator('figcaption')).toHaveText('area by city');
});

test('draws every chart type and saves image files', async ({ page }) => {
  await explore(page);
  await view(page, 'Variables');
  await page.getByRole('button', { name: 'Chart rent' }).click();
  const settings = page.getByRole('region', { name: 'Chart settings' });
  const type = (name: string) => settings.getByRole('radio', { name: new RegExp(`^${name}`) });
  const title = page.locator('figcaption');
  const draws = async (name: string, text: string) => {
    await type(name).check();
    await expect(title).toHaveText(text);
    await expect(page.locator('figure canvas').first()).toBeVisible();
  };
  await expect(title).toHaveText('Distribution of rent');
  await expect(type('Scatter')).toBeDisabled();
  await draws('Density', 'Distribution of rent');
  await settings.getByRole('combobox', { name: 'Colour by' }).selectOption('city');
  await expect(title).toHaveText('Distribution of rent by city');

  await settings.getByRole('combobox', { name: 'Across' }).selectOption('city');
  await settings.getByRole('combobox', { name: 'Second column' }).selectOption('rent');
  await draws('Box', 'rent by city');
  await draws('Violin', 'rent by city');
  await draws('Bar', 'Median of rent by city');
  await settings.getByRole('combobox', { name: 'Show' }).selectOption('mean');
  await expect(title).toHaveText('Mean of rent by city');

  await settings.getByRole('combobox', { name: 'Across' }).selectOption('area');
  await draws('Heatmap', 'Rows for each combination of area and rent');
  await draws('Scatter', 'rent against area');
  await expect(page.getByText(/Dashed line: straight-line fit/)).toBeVisible();
  await settings.getByRole('combobox', { name: 'Across' }).selectOption('listed');
  await draws('Line', 'Mean of rent per week');

  await page.getByText('Show as a table').click();
  await expect(page.getByRole('region', { name: /^Table for/ }).getByRole('row')).not.toHaveCount(1);
  for (const [button, start] of [['Save as PNG', 'PNG'], ['Save as SVG', '<svg']] as const) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
    expect((await readFile(await file.path())).subarray(0, 20).toString('latin1')).toContain(start);
  }
});

test('says so when nothing stands out', async ({ page }) => {
  await open(page, 'small.csv', 'a,b\n3,x\n1,y\n2,x\n5,y\n4,x\n');
  await page.getByRole('link', { name: 'Explore', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Nothing stands out' })).toBeVisible();
});

test('explore is accessible in both themes and fits a phone', async ({ page }) => {
  await explore(page);
  await page.getByRole('button', { name: /rent tends to rise with area/ }).click();
  await expect(page.locator('figure canvas').first()).toBeVisible();
  for (const name of ['Discoveries', 'Variables', 'Relationships', 'Chart builder']) {
    await view(page, name);
    await expect(page.locator('main').getByRole('heading').or(page.locator('figcaption')).first()).toBeVisible();
    if (name !== 'Variables' && name !== 'Discoveries') await expect(page.locator('figure canvas').first()).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.getByRole('button', { name: /Use (light|dark) theme/ }).click();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(360);
    await page.setViewportSize({ width: 1280, height: 720 });
  }
});
