import { expect, test as base, type Page } from '@playwright/test';

// Without the usual guard, because lost requests are the point here and browsers log them as errors.
const test = base;
const check = (page: Page) => page.getByRole('region', { name: 'Machine learning engine' });
const done = { timeout: 120_000 };

test('a lost connection is explained, and trying again continues', async ({ page, context, browserName }) => {
  let lost = true;
  const asked: string[] = [];
  await context.route('**/pyodide/**', (route) => {
    const name = route.request().url().split('/').at(-1)!;
    asked.push(name);
    return lost && name.startsWith('scipy') ? route.abort('internetdisconnected') : route.continue();
  });
  await page.goto('/system');
  await check(page).getByRole('button', { name: 'Run check' }).click();
  await expect(check(page).getByText(/^\d+ of \d+ MB$/)).toBeVisible({ timeout: 30_000 });
  await expect(check(page).getByText('The connection is weak. Trying again')).toBeVisible({ timeout: 30_000 });
  await expect(check(page).getByRole('alert')).toContainText('The connection was lost', { timeout: 60_000 });
  const before = asked.filter((name) => name.startsWith('numpy')).length;
  lost = false;
  await check(page).getByRole('button', { name: 'Run again' }).click();
  await expect(check(page).getByText('1.8.0')).toBeVisible(done);
  // Private windows of WebKit, which tests use, forget stored files once nothing holds them open.
  if (browserName !== 'webkit') expect(asked.filter((name) => name.startsWith('numpy')).length).toBe(before);
});

test('the Python files are downloaded once', async ({ playwright, browserName, baseURL }, info) => {
  // An ordinary window, because private ones may forget stored files.
  const context = await playwright[browserName].launchPersistentContext(info.outputPath('profile'), { baseURL: baseURL! });
  const page = await context.newPage();
  const large: string[] = [];
  await context.route('**/pyodide/**', (route) => {
    if (/\.(whl|wasm|zip)$/.test(route.request().url())) large.push(route.request().url());
    return route.continue();
  });
  const run = async () => {
    await page.goto('/system');
    await check(page).getByRole('button', { name: 'Run check' }).click();
    await expect(check(page).getByText('1.8.0')).toBeVisible(done);
  };
  await run();
  expect(large.length).toBeGreaterThan(4);
  large.length = 0;
  await run();
  expect(large).toEqual([]);
  await context.close();
});
