import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './guarded';

// Python takes longer to start when several browsers share the computer.
const slow = { timeout: 120_000 };

test('finds the season, change and faulty readings, forecasts and reports', async ({ page }) => {
  await page.goto('/datasets');
  await page.getByRole('button', { name: 'Open Two years of electricity' }).click();
  await page.getByRole('link', { name: 'Time', exact: true }).click();
  await page.getByRole('combobox', { name: 'Figure' }).selectOption('kwh');
  const pattern = page.getByRole('region', { name: 'Pattern' });
  await expect(pattern.getByText(/^The level dropped by about/)).toBeVisible(slow);
  // The drop on 1 March 2025 and the five faulty readings were put into this data on purpose.
  await expect(pattern.getByRole('region', { name: 'Lasting changes' }).getByRole('row')).toHaveCount(2);
  await expect(pattern.getByRole('region', { name: 'Lasting changes' })).toContainText(/2025-0(2-2[5-9]|3-0[1-5])/);
  expect(await pattern.getByRole('region', { name: 'Unusual periods' }).getByRole('row').count()).toBeGreaterThanOrEqual(6);
  const check = async () => {
    for (let i = 0; i < 2; i++) {
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.getByRole('button', { name: /Use (light|dark) theme/ }).click();
    }
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.setViewportSize({ width: 1280, height: 720 });
  };
  await check();

  await page.getByRole('button', { name: 'Forecast', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Days ahead' }).fill('14');
  await page.getByRole('button', { name: 'Compare methods and forecast' }).click();
  await expect(page.getByRole('region', { name: 'Forecast methods' }).getByRole('row')).toHaveCount(6, slow);
  await check();
  await page.getByRole('button', { name: 'Add to the report' }).click();
  await expect(page.getByRole('button', { name: 'Added to the report' })).toBeDisabled();

  await page.getByRole('button', { name: 'Compare stretches' }).click();
  await expect(page.getByRole('region', { name: 'Comparison' }).getByRole('status')).toContainText(/interval/, slow);
  await check();

  await page.getByRole('link', { name: 'Report', exact: true }).click();
  const report = page.frameLocator('iframe');
  await expect(report.getByRole('heading', { name: 'Forecasts' })).toBeVisible(slow);
  await expect(report.locator('#forecasts svg')).toBeVisible();
});

test('says what is missing when there are no dates', async ({ page }) => {
  await page.goto('/datasets');
  await page.getByRole('button', { name: 'Open Iris flowers' }).click();
  await page.getByRole('link', { name: 'Time', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'No date column' })).toBeVisible();
});
