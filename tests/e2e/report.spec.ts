import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { expect, test } from './guarded';

test('opens a sample dataset, investigates it and saves a report', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Try a sample dataset' }).click();
  await page.getByLabel('Subject').selectOption('Education');
  await page.getByRole('button', { name: 'Details of Does tutoring work?' }).click();
  const details = page.getByRole('dialog', { name: 'Does tutoring work?' });
  await expect(details.getByText('CC0 (made by this project)')).toBeVisible();
  await details.getByRole('button', { name: 'Open this dataset' }).click();
  await page.getByRole('link', { name: 'Investigate', exact: true }).click();
  await page.getByRole('button', { name: /Do tutored students score higher/ }).click();
  await page.getByRole('button', { name: 'Run and record' }).click();
  // The raw comparison points the wrong way until the prior level is held constant.
  await expect(page.getByText(/exam score tends to be (lower for true than for false|higher for false than for true)/).first()).toBeVisible();
  await page.getByRole('button', { name: 'Check other columns' }).click();
  await expect(page.getByRole('row', { name: /^prior level.*Reversed/ })).toBeVisible();

  await page.getByRole('link', { name: 'Report', exact: true }).click();
  await page.getByLabel('Conclusions').fill('Tutoring helps at every level.');
  await page.getByLabel('Author').fill('Test author');
  await page.getByRole('checkbox', { name: 'Data quality' }).uncheck();
  const preview = page.frameLocator('iframe[title="Report preview"]');
  await expect(preview.getByRole('heading', { name: 'Conclusions' })).toBeVisible();
  await expect(preview.getByText('Tutoring helps at every level.')).toBeVisible();
  await expect(preview.getByRole('heading', { name: 'Data quality' })).toHaveCount(0);
  await expect(preview.locator('svg').first()).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as HTML' }).click()]);
  const html = await readFile(await file.path(), 'utf8');
  expect(html).toContain('Test author');
  expect(html).not.toMatch(/<script|src="http|url\(http/);
});

test('datasets and report are accessible and fit a phone', async ({ page }) => {
  await page.goto('/datasets');
  const check = async () => {
    for (let i = 0; i < 2; i++) {
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: /Use (light|dark) theme/ }).click();
    }
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.setViewportSize({ width: 1280, height: 720 });
  };
  await page.getByRole('button', { name: 'Details of Iris flowers' }).click();
  await check();
  await page.getByRole('button', { name: 'Open Iris flowers' }).click();
  await page.getByRole('link', { name: 'Report', exact: true }).click();
  await expect(page.frameLocator('iframe').getByRole('heading', { name: 'Iris flowers' })).toBeVisible();
  await check();
});
