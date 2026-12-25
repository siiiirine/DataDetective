import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test, toData } from './guarded';

// Python takes longer to start when several browsers share the computer.
const slow = { timeout: 120_000 };
async function check(page: Page) {
  for (let i = 0; i < 2; i++) {
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.getByRole('button', { name: /Use (light|dark) theme/ }).click();
  }
  await page.setViewportSize({ width: 360, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await page.setViewportSize({ width: 1280, height: 720 });
}
async function openSample(page: Page, title: string) {
  await page.goto('/datasets');
  await page.getByRole('button', { name: `Open ${title}`, exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Stages' })).toBeVisible(slow);
}

test('draws every new chart type, filters it, compares and saves it', async ({ page }) => {
  await openSample(page, 'Iris flowers');
  await page.getByRole('link', { name: 'Explore', exact: true }).click();
  await expect(page.getByRole('button', { name: /The rows form 2 separate groups/ })).toBeVisible(slow);
  await page.getByRole('button', { name: 'Chart builder' }).click();
  const chart = page.getByRole('region', { name: 'Chart', exact: true });
  const type = (name: string) => page.getByRole('radio', { name: new RegExp(`^${name}`) });
  const pick = (label: string, value: string) => page.getByRole('combobox', { name: label }).selectOption(value);

  await pick('Across', 'sepal length');
  await type('Pair plot').click();
  await pick('Colour by', 'species');
  await expect(chart.getByRole('img', { name: /^Pairs of sepal length/ })).toBeVisible();
  await type('Parallel lines').click();
  await expect(chart.getByRole('img', { name: /^Rows across/ })).toBeVisible();
  await pick('Second column', 'petal length');
  await type('Bubble').click();
  await expect(chart.getByText('The area of a bubble shows sepal width.')).toBeVisible();
  await chart.getByRole('button', { name: 'Zoom' }).click();
  await expect(chart.getByRole('button', { name: 'Show everything' })).toBeVisible();

  await chart.getByText('Only some rows').click();
  await chart.getByRole('button', { name: 'Add filter' }).click();
  const filter = chart.getByRole('group', { name: 'Filter 1' });
  await filter.getByRole('combobox', { name: 'Column' }).selectOption('species');
  await filter.getByRole('textbox', { name: 'Value' }).fill('setosa');
  await expect(chart.getByText('Only rows where species is setosa: 50 of 150.')).toBeVisible();
  await chart.getByRole('button', { name: 'Keep this chart' }).click();
  await expect(page.getByRole('heading', { name: 'Kept charts' })).toBeVisible();
  await check(page);

  for (const [name, file] of [['Save as HTML', /\.html$/], ['Save as PNG', /\.png$/], ['Save as SVG', /\.svg$/]] as const) {
    const download = page.waitForEvent('download');
    await chart.getByRole('button', { name }).click();
    expect((await download).suggestedFilename()).toMatch(file);
  }
  // Kept charts survive a reload and reach the report.
  await page.reload();
  await page.getByRole('button', { name: 'Chart builder' }).click();
  await expect(page.getByRole('heading', { name: 'Kept charts' })).toBeVisible(slow);
  await page.getByRole('link', { name: 'Report', exact: true }).click();
  await expect(page.frameLocator('iframe').getByRole('heading', { name: 'Selected charts' })).toBeVisible(slow);
});

test('stacks, divides and filters by clicking a bar', async ({ page }) => {
  await openSample(page, 'How people travel');
  await page.getByRole('link', { name: 'Explore', exact: true }).click();
  await page.getByRole('button', { name: 'Chart builder' }).click();
  const chart = page.getByRole('region', { name: 'Chart', exact: true });
  await expect(chart.getByRole('img', { name: /^Number of rows by mode/ })).toBeVisible(slow);
  await page.waitForTimeout(500);
  await chart.getByRole('img').scrollIntoViewIfNeeded();
  const box = (await chart.locator('canvas').first().boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.155, box.y + box.height * 0.6);
  await expect(chart.getByText('Only rows where mode is train: 63 of 210.')).toBeVisible();
  await chart.getByRole('button', { name: 'Remove filter 1' }).click();
  for (const name of ['Pie', 'Treemap']) {
    await page.getByRole('radio', { name: new RegExp(`^${name}`) }).click();
    await expect(chart.getByText(/harder to compare than lengths/)).toBeVisible();
    await expect(chart.getByRole('img')).toBeVisible();
  }
  // Dragging a column sets it, as the list does.
  await page.getByRole('radio', { name: /^Bar/ }).click();
  await page.getByRole('list', { name: 'Columns to drag' }).getByText('household income').dragTo(page.getByRole('combobox', { name: 'Second column' }));
  await expect(page.getByRole('combobox', { name: 'Second column' })).toHaveValue('household income');
});

test('places coordinates on a map without contacting anyone', async ({ page }) => {
  await page.goto('/');
  const cities = 'name,longitude,latitude,size\nOslo,10.75,59.91,big\nRome,12.5,41.9,big\nParis,2.35,48.86,big\nBergen,5.32,60.39,small\nPorto,-8.61,41.15,small\nVienna,16.37,48.21,big\n';
  await page.getByLabel('Dataset file').setInputFiles({ name: 'cities.csv', mimeType: 'text/csv', buffer: Buffer.from(cities) });
  await page.getByRole('link', { name: 'Explore', exact: true }).click();
  await page.getByRole('button', { name: 'Chart builder' }).click();
  await page.getByRole('combobox', { name: 'Across' }).selectOption('longitude');
  await page.getByRole('combobox', { name: 'Second column' }).selectOption('latitude');
  await page.getByRole('radio', { name: /^Map of points.*Best fit/ }).click();
  await page.getByRole('combobox', { name: 'Colour by' }).selectOption('size');
  await expect(page.getByText(/There is no background map/)).toBeVisible();
});

test('creates a column, compares it with the original, and describes the dataset', async ({ page }) => {
  await openSample(page, 'Untidy shop orders');
  await toData(page);
  await page.getByText('About this dataset').click();
  await expect(page.getByText('Fingerprint of the file (SHA-256)')).toBeVisible();
  await expect(page.getByText(/^date: .*2025.* to .*2025/)).toBeVisible();
  await check(page);
  await page.getByRole('link', { name: 'Clean', exact: true }).click();
  const make = page.getByRole('combobox', { name: 'Make a change' });
  await make.selectOption('add-column');
  await page.getByRole('textbox', { name: 'Name of the new column' }).fill('weekday');
  await expect(page.getByText('The new column weekday would be added.')).toBeVisible();
  await check(page);
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  const compared = page.getByRole('region', { name: 'Original and cleaned' });
  await expect(compared.getByText('Not in the original file.')).toBeVisible();
  await make.selectOption('fill-missing');
  await page.getByRole('combobox', { name: 'Column', exact: true }).selectOption('delivery days');
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await compared.getByRole('combobox', { name: 'Changed column' }).selectOption('delivery days');
  await expect(compared.getByText(/47 missing/)).toBeVisible();
  await expect(compared.getByText(/^0 missing/)).toBeVisible();
});

test('guides a newcomer, and stops when asked', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Try a challenge' })).toBeVisible();
  await openSample(page, 'Iris flowers');
  const guide = page.getByRole('complementary', { name: 'Guidance' });
  await expect(guide).toContainText('Get your bearings');
  await guide.getByRole('link', { name: /^Next, Data/ }).click();
  await expect(guide).toContainText('See what the dataset contains.');
  await guide.getByRole('link', { name: /^Next, Clean/ }).click();
  await expect(guide).toContainText('Start with the issues marked High');
  await guide.getByRole('button', { name: 'Hide guidance' }).click();
  await expect(guide).toBeHidden();
  await page.getByRole('link', { name: 'Settings' }).click();
  await expect(page.getByRole('radio', { name: /^Advanced/ })).toBeChecked();
  await page.getByRole('spinbutton', { name: 'Rows compared at most' }).fill('5000');
  await check(page);
  await page.reload();
  await expect(page.getByRole('spinbutton', { name: 'Rows compared at most' })).toHaveValue('5000');
  await page.getByRole('button', { name: 'Delete all projects…' }).click();
  await page.getByRole('button', { name: 'Delete everything' }).click();
  await expect(page.getByRole('status').filter({ hasText: /^0 projects/ })).toBeVisible();
});
