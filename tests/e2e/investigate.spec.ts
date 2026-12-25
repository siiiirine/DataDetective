import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { flats } from './flats';
import { expect, open, test } from './guarded';

async function investigate(page: Page) {
  await open(page, 'flats.csv', flats);
  await page.getByRole('link', { name: 'Investigate', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Does rent change with area?' })).toBeVisible();
}

test('takes a question from suggestion to a conclusion tested on held-back rows', async ({ page }) => {
  await investigate(page);
  await page.getByRole('button', { name: 'Hold back rows' }).click();
  await expect(page.getByRole('heading', { name: '30% of the rows are held back' })).toBeVisible();
  await page.getByRole('button', { name: 'Investigate: Does rent change with area?' }).click();
  const result = page.getByRole('region', { name: 'Result' });
  await page.getByRole('button', { name: 'Run and record' }).click();
  await expect(result.getByText(/rent tends to rise as area rises/)).toBeVisible();
  await expect(result.getByText(/held-back rows left out/)).toBeVisible();

  await page.getByLabel('Status').selectOption('Supported by this data');
  await expect(page.getByText(/The rows that suggested an idea cannot also confirm it/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save the conclusion' })).toBeDisabled();
  await page.getByRole('combobox', { name: 'Rows' }).selectOption('confirm');
  await page.getByRole('button', { name: 'Run and record' }).click();
  await expect(result.getByText(/held-back rows only/)).toBeVisible();

  await page.getByRole('button', { name: 'Check other columns' }).click();
  await expect(page.getByRole('region', { name: 'Other explanations' }).getByRole('cell', { name: 'city' })).toBeVisible();
  await page.getByRole('button', { name: 'Add to the record' }).click();
  await page.getByLabel('Reason').fill('Clear on both sets of rows.');
  await page.getByRole('button', { name: 'Save the conclusion' }).click();
  await expect(page.getByText('4 entries, newest first.')).toBeVisible();

  await page.reload();
  await expect(page.getByRole('button', { name: /Does rent change with area.*2 tests.*Supported by this data/ })).toBeVisible();
});

test('keeps an own question, a revised hypothesis and notes', async ({ page }) => {
  await investigate(page);
  await page.getByRole('textbox', { name: 'Question' }).fill('Is Paris dearer?');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'State one' }).click();
  await page.getByRole('textbox', { name: 'Hypothesis' }).fill('Rent is higher in Paris.');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Hypothesis revised')).toBeVisible();
  await page.getByRole('textbox', { name: 'Note' }).fill('Look at the size too.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await expect(page.getByText('Look at the size too.')).toBeVisible();
  await page.getByRole('button', { name: 'Delete this investigation' }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ask your own question' })).toBeVisible();
});

test('the lab offers only methods that fit, and explains a regression', async ({ page }) => {
  await investigate(page);
  await page.getByRole('button', { name: 'Statistics lab' }).click();
  await page.getByLabel('Outcome').selectOption('city');
  await page.getByLabel('Compared with').selectOption('rent');
  await expect(page.getByText(/No method answers/)).toBeVisible();
  await page.getByRole('button', { name: 'Swap the columns' }).click();
  await expect(page.getByLabel('Method')).toHaveValue('welch-anova');
  await page.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.getByText(/Paris has the highest average/)).toBeVisible();

  await page.getByLabel('Compared with').selectOption('area');
  await page.getByLabel('Method').selectOption('regression');
  await page.getByRole('checkbox', { name: 'city' }).check();
  await page.getByRole('button', { name: 'Run the test' }).click();
  await expect(page.getByRole('cell', { name: /city = Paris/ })).toBeVisible();
  await expect(page.getByText('Errors against predictions')).toBeVisible();
  await expect(page.locator('figure canvas')).toHaveCount(2);
});

test('investigate is accessible in both themes and fits a phone', async ({ page }) => {
  await investigate(page);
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
  await page.getByRole('button', { name: 'Investigate: Does rent change with area?' }).click();
  await page.getByRole('button', { name: 'Run and record' }).click();
  await expect(page.locator('figure canvas').first()).toBeVisible();
  await check();
});
