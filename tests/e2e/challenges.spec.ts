import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './guarded';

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

test('a challenge is checked against real results, completed and remembered', async ({ page }) => {
  await page.goto('/challenges');
  await check(page);
  await page.getByRole('button', { name: 'Start: Three kinds of request?' }).click();
  const answer = async (label: string, value: string) => {
    await page.getByRole('spinbutton', { name: new RegExp(`^${label}`) }).fill(value);
    await page.getByRole('spinbutton', { name: new RegExp(`^${label}`) }).press('Enter');
  };
  await answer('Groups', '5');
  await expect(page.getByText('Not this one. Have another look.')).toBeVisible();
  await page.getByRole('button', { name: /^Hint: How many separate/ }).click();
  await check(page);

  // The hints lead to the answers with the tools of the app itself.
  await page.getByRole('link', { name: 'Model', exact: true }).click();
  await page.getByRole('button', { name: 'Groups and odd rows' }).click();
  await page.getByRole('button', { name: 'Find groups', exact: true }).click();
  await expect(page.getByRole('heading', { name: '3 groups' })).toBeVisible(slow);
  await expect(page.getByRole('region', { name: 'What sets each group apart' })).toContainText(/cpu percent high \(7[2-8]/);
  await page.getByRole('combobox', { name: 'Method' }).selectOption('forest');
  await page.getByRole('button', { name: 'Find odd rows', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Odd rows' })).toBeVisible(slow);
  await page.getByRole('link', { name: 'Ask', exact: true }).click();
  await page.getByRole('textbox', { name: 'Ask a question about your data' }).fill('how many rows where response kb is more than 100 and latency ms is more than 300?');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Answer' }).getByRole('status')).toContainText('12 of 1,000 rows');

  await answer('Groups', '3');
  await answer('Percent', '75');
  await answer('Requests', '12');
  await expect(page.locator('summary', { hasText: 'Three kinds of request?' })).toContainText('Completed');
  await page.getByRole('link', { name: 'Challenges' }).click();
  await expect(page.getByRole('status')).toHaveText('1 of 7 completed in this browser');
  await page.getByRole('button', { name: 'Continue Three kinds of request?' }).click();
  await expect(page.locator('summary', { hasText: 'Three kinds of request?' })).toContainText('Completed');
});

test('a worked example opens with fresh results, a timeline and a shareable starting point', async ({ page }) => {
  await page.goto('/datasets');
  await page.getByRole('button', { name: 'Open the example Why the average misled the school' }).click();
  await page.getByRole('button', { name: /Does tutoring go with higher scores at the same prior level/ }).click();
  await expect(page.getByText(/tutoring = true \(compared with false\) goes with a higher exam score/).first()).toBeVisible();
  await page.getByRole('link', { name: 'Report', exact: true }).click();
  await expect(page.frameLocator('iframe').getByText(/only because weaker students take tutoring more often/)).toBeVisible(slow);
  await page.getByRole('button', { name: 'Timeline' }).click();
  await expect(page.getByText('Verdict: Supported by this data')).toBeVisible();
  await check(page);

  await page.getByText('Export project').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'As a starting point for others' }).click();
  const path = await (await download).path();
  const text = await (await import('node:fs/promises')).readFile(path, 'utf8');
  expect(text).toContain('Who gets tutoring?');
  expect(text).not.toMatch(/The direction reverses|"interpretation"|"data"/);
  // Someone else opens it with their own copy of the file.
  await page.goto('/');
  await page.getByLabel('Dataset file').setInputFiles({ name: 'shared.ddproject', mimeType: 'application/json', buffer: Buffer.from(text) });
  await expect(page.getByText('does not contain its data')).toBeVisible();
  await page.getByLabel('Dataset file').setInputFiles('public/gallery/tutoring.csv');
  await page.getByRole('link', { name: 'Investigate', exact: true }).click();
  await expect(page.getByRole('heading', { name: '3 investigations' })).toBeVisible();
  await expect(page.getByText('0 tests').first()).toBeVisible();
});
