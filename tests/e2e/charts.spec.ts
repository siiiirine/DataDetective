import { flats } from './flats';
import { expect, open, test } from './guarded';
/** On a slow device the page can be seen after it became narrow and before its charts are redrawn. */
test('a chart that is not redrawn yet does not widen the page', async ({ page }) => {
  await page.addInitScript(() => {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  });
  const measure = async (name: string) => {
    await expect(page.locator('figure canvas').first()).toBeVisible({ timeout: 60_000 });
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBeLessThanOrEqual(360);
    await page.setViewportSize({ width: 1280, height: 720 });
  };
  await page.goto('/');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Learn' }).click();
  await measure('learn');
  await open(page, 'flats.csv', flats);
  await measure('overview');
  await page.getByRole('navigation', { name: 'Stages' }).getByRole('link', { name: 'Investigate', exact: true }).click();
  await page.getByRole('button', { name: 'Statistics lab' }).click();
  await page.getByLabel('Outcome').selectOption('rent');
  await page.getByLabel('Compared with').selectOption('city');
  await page.getByRole('button', { name: 'Run the test' }).click();
  await measure('lab');
});
