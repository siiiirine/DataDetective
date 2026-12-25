import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './guarded';

const panel = (page: Page, name: string) => page.getByRole('region', { name });

test('serves the strict security policy', async ({ page }) => {
  const response = await page.goto('/');
  const policy = response!.headers()['content-security-policy'];
  expect(policy).toContain("connect-src 'self'");
  expect(policy).not.toContain("'unsafe-eval'");
  // The browser itself must refuse to send data elsewhere.
  const blocked = await page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        document.addEventListener('securitypolicyviolation', (e) => resolve(e.effectiveDirective), { once: true });
        const image = new Image();
        image.src = 'https://example.invalid/leak';
      }),
  );
  expect(blocked).toBe('img-src');
});

test('runs scikit-learn locally', async ({ page }) => {
  await page.goto('/system');
  const check = panel(page, 'Machine learning engine');
  await check.getByRole('button', { name: 'Run check' }).click();
  await expect(check.getByText('1.8.0')).toBeVisible({ timeout: 100_000 });
  const error = await check.locator('dt:text-is("Error against exact answer") + dd').innerText();
  expect(Number(error)).toBeLessThan(1e-10);
  const load = await check.locator('dt:text-is("Load") + dd').innerText();
  const train = await check.locator('dt:text-is("Train") + dd').innerText();
  console.log(`python load ${load}, train ${train}`);
});

test('cancelling Python stops it, and it can run again', async ({ page }) => {
  await page.goto('/system');
  const check = panel(page, 'Machine learning engine');
  await check.getByRole('button', { name: 'Run check' }).click();
  await check.getByRole('button', { name: 'Cancel' }).click();
  await expect(check.getByText('Nothing was changed.')).toBeVisible();
  await check.getByRole('button', { name: 'Run again' }).click();
  await expect(check.getByText('Loading scikit-learn')).toBeVisible({ timeout: 60_000 });
});

test('handles one million rows without freezing the page', async ({ page }) => {
  await page.goto('/system');
  const check = panel(page, 'Large dataset handling');
  await page.evaluate(() => {
    const w = window as unknown as { gap: number };
    w.gap = 0;
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      w.gap = Math.max(w.gap, now - last);
      last = now;
    }, 10);
  });
  await check.getByRole('button', { name: 'Run check' }).click();
  await expect(check.getByText('1,000,000 × 20')).toBeVisible({ timeout: 60_000 });
  const facts = await check.locator('dl').innerText();
  const gap = await page.evaluate(() => (window as unknown as { gap: number }).gap);
  console.log(`${facts.replace(/\n+/g, ' ')} | longest page pause ${Math.round(gap)} ms`);
  expect(gap).toBeLessThan(1000);
});

for (const theme of ['dark', 'light'] as const) {
  test(`is accessible in the ${theme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme });
    for (const path of ['/', '/system', '/missing']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    }
  });
}

test('remembers the chosen theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Use light theme' }).click();
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('fits a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of ['/', '/system']) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  }
});
