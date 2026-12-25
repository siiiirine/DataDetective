import AxeBuilder from '@axe-core/playwright';
import { expect, test } from './guarded';

test('answers questions, shows its reading and accepts corrections', async ({ page }) => {
  await page.goto('/datasets');
  await page.getByRole('button', { name: 'Open Untidy shop orders' }).click();
  await page.getByRole('link', { name: 'Ask', exact: true }).click();
  const box = page.getByRole('textbox', { name: 'Ask a question about your data' });
  const answer = page.getByRole('region', { name: 'Answer' });
  const ask = async (q: string, heading: string) => {
    await box.fill(q);
    await box.press('Enter');
    await expect(answer.getByRole('heading', { name: heading, exact: true })).toBeVisible();
    await expect(answer.getByRole('progressbar')).toHaveCount(0);
  };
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
  await ask('average rating by product on tuesdays', 'Average of rating for each product');
  await expect(page.getByText('Not used: "tuesdays"')).toBeVisible();
  await expect(answer.getByRole('region', { name: 'Figures by group' })).toBeVisible();
  await check();

  await page.getByRole('combobox', { name: 'Figure' }).selectOption('max');
  await page.getByRole('button', { name: 'Show the answer' }).click();
  await expect(answer.getByRole('heading', { name: 'Largest of rating for each product' })).toBeVisible();

  await ask('are there duplicate rows?', 'Rows that repeat an earlier one');
  await expect(answer).toContainText('Repeated rows: 15 of');
  await ask('which columns have missing values', 'Missing values in every column');
  await ask('find unusual values', 'Unusual values in every column');
  await ask('what influences rating?', 'Which columns go with rating');
  await ask('orders over time', 'Number of rows over date');
  await expect(answer.getByRole('img')).toBeVisible();
  await ask('distribution of quantity', 'How the values of quantity are spread');
  await ask('why did the model perform poorly', 'How the last trained model did, and why');
  await expect(answer).toContainText('No model has been trained');

  await box.fill('sing me a song');
  await box.press('Enter');
  await expect(page.getByText(/does not fit any calculation/)).toBeVisible();
  await expect(answer).toHaveCount(0);

  await ask('does quantity affect rating?', 'How quantity and rating go together');
  await answer.getByRole('button', { name: 'Investigate further' }).click();
  await expect(page.getByRole('button', { name: /does quantity affect rating/ })).toBeVisible();

  await page.getByRole('link', { name: 'Ask', exact: true }).click();
  await ask('can we predict the delivery days', 'Predict delivery days from the other columns');
  await answer.getByRole('link', { name: /Set up a prediction/ }).click();
  await expect(page.getByRole('combobox', { name: 'Predict' })).toHaveValue('delivery days');
});
