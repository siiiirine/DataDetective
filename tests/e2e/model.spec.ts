import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './guarded';

async function sample(page: Page, title: string) {
  await page.goto('/datasets');
  await page.getByRole('button', { name: `Open ${title}` }).click();
  await page.getByRole('link', { name: 'Model', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Set up a prediction' })).toBeVisible();
}
// Python takes longer to start when several browsers share the computer.
const slow = { timeout: 120_000 };

test('trains, compares, explains, simulates and tests models for a number', async ({ page }) => {
  await sample(page, 'Marathon finish times');
  await page.getByRole('combobox', { name: 'Predict' }).selectOption('finish minutes');
  await expect(page.getByRole('checkbox', { name: 'weekly km' })).toBeChecked();
  await page.getByText('Models and their settings').click();
  await page.getByRole('spinbutton', { name: 'Random forest: Trees' }).fill('30');
  await page.getByRole('button', { name: 'Train 5 models' }).click();
  const results = page.getByRole('region', { name: 'Results' });
  await expect(results.getByText(/does best/)).toBeVisible(slow);
  await expect(results.getByRole('region', { name: 'Model comparison' }).getByRole('row')).toHaveCount(6);
  await expect(results.getByText('Predicted against actual')).toBeVisible();

  await results.getByRole('button', { name: 'Explanation' }).click();
  await expect(results.getByText('What the model relies on')).toBeVisible(slow);
  await results.getByText('Show as a table').first().click();
  await expect(results.getByRole('region', { name: /Table for What the model/ }).getByRole('row').nth(1)).toContainText('weekly km');
  await results.getByRole('button', { name: /Look into row/ }).first().click();
  await expect(results.getByRole('status')).toHaveText(/\d/, slow);
  const before = await results.getByRole('status').innerText();
  await results.getByRole('spinbutton', { name: /^weekly km/ }).fill('70');
  await results.getByRole('spinbutton', { name: /^weekly km/ }).press('Enter');
  await expect(results.getByRole('status')).not.toHaveText(before, slow);
  await expect(results.getByRole('region', { name: 'Scenario comparison' })).toBeVisible();

  await results.getByRole('button', { name: 'Scores' }).click();
  await results.getByRole('button', { name: /^Test / }).click();
  await expect(results.getByRole('region', { name: 'Final test scores' })).toBeVisible(slow);
  await expect(results.getByRole('button', { name: /^Test / })).toHaveCount(0);

  // A second run can be compared, and settings come back after a reload.
  await page.getByText('Models and their settings').click();
  await page.getByRole('checkbox', { name: 'temperature' }).uncheck();
  await page.getByRole('button', { name: 'Train 5 models' }).click();
  await page.getByRole('button', { name: 'Runs', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: /^Compare/ })).toHaveCount(2, slow);
  for (const box of await page.getByRole('checkbox', { name: /^Compare/ }).all()) await box.check();
  await expect(page.getByRole('region', { name: 'Settings of both runs' }).getByRole('row', { name: /^Columns used.*Different/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Scores of both runs' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Runs', exact: true }).click();
  await page.getByRole('button', { name: /^Use these settings/ }).first().click();
  await expect(page.getByRole('checkbox', { name: 'temperature' })).not.toBeChecked();
});

test('predicts labels, finds groups and stays accessible', async ({ page }) => {
  await sample(page, 'Iris flowers');
  const check = async () => {
    for (let i = 0; i < 2; i++) {
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
      await page.getByRole('button', { name: /Use (light|dark) theme/ }).click();
    }
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    await page.setViewportSize({ width: 1280, height: 720 });
  };
  await page.getByRole('combobox', { name: 'Predict' }).selectOption('species');
  await page.getByText('Feature preparation').click();
  await page.getByRole('button', { name: 'Preview the features' }).click();
  await expect(page.getByRole('region', { name: 'Prepared features' }).getByRole('columnheader', { name: 'petal width' })).toBeVisible(slow);
  await page.getByRole('button', { name: 'Train 5 models' }).click();
  const results = page.getByRole('region', { name: 'Results' });
  await expect(results.getByText('Right and wrong labels, in cross-validation')).toBeVisible(slow);
  await check();
  await results.getByRole('button', { name: 'What if' }).click();
  await expect(results.getByRole('status')).toHaveText(/%/, slow);
  await results.getByRole('button', { name: 'Copy to a new scenario' }).click();
  await expect(results.getByRole('region', { name: 'Scenario comparison' })).toBeVisible(slow);
  await check();
  await results.getByRole('button', { name: 'Explanation' }).click();
  await expect(results.getByText('Where it goes wrong')).toBeVisible(slow);
  await check();

  await page.getByRole('button', { name: 'Groups and odd rows' }).click();
  await page.getByRole('button', { name: 'Find groups', exact: true }).click();
  await expect(page.getByRole('region', { name: 'What sets each group apart' })).toBeVisible(slow);
  await page.getByLabel('Method').selectOption('forest');
  await page.getByRole('button', { name: 'Find odd rows' }).click();
  await expect(page.getByRole('heading', { name: /The 2 oddest rows/ })).toBeVisible(slow);
  await check();
  await page.getByRole('button', { name: 'Runs', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: /^Compare/ })).toHaveCount(1);
  await check();
});
