import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import planted from '../fixtures/planted.json' with { type: 'json' };
import { expect, open, test, toData } from './guarded';

const slow = { timeout: 90_000 };
/** Playwright's Safari engine for Windows lacks OffscreenCanvas, which Safari itself has had since 16.4. */
const canDraw = (page: import('@playwright/test').Page) => page.evaluate(() => typeof OffscreenCanvas !== 'undefined');
const checks = (page: import('@playwright/test').Page) => page.getByRole('heading', { name: /^Checks of/ });

test('an image archive is checked, corrected and prepared for training', async ({ page }) => {
  await page.goto('/');
  test.skip(!(await canDraw(page)), 'No OffscreenCanvas in this engine.');
  await open(page, 'signs.zip', await readFile('public/gallery/media/signs.zip'));
  const review = page.getByRole('dialog', { name: '530 images found' });
  await expect(review.getByText('Labels come from the folder names.')).toBeVisible();
  await review.getByRole('button', { name: 'Measure and open' }).click();
  await expect(checks(page)).toHaveText(`Checks of ${planted.signs.items} images`, slow);

  // The planted faults, and nothing invented beside them.
  await expect(page.getByText(`16 images in ${planted.signs.copies.length} groups of copies cross the splits.`)).toBeVisible();
  await expect(page.getByText('One file is damaged')).toBeVisible();
  await page.getByRole('button', { name: /^Show .*Some labels look doubtful/ }).click();
  const tiles = page.getByRole('main').getByRole('listitem').getByRole('button');
  for (const { file } of planted.signs.wrong) await expect(tiles.filter({ hasText: file.split('/').at(-1)! })).toBeVisible();
  expect(await tiles.count()).toBeLessThanOrEqual(planted.signs.wrong.length + 4);

  const wrong = planted.signs.wrong[0]!;
  await tiles.filter({ hasText: wrong.file.split('/').at(-1)! }).click();
  const detail = page.getByRole('dialog');
  await expect(detail.getByRole('img')).toBeVisible();
  await detail.getByRole('button', { name: `Use “${wrong.true}”` }).click();
  await expect(detail.getByText('Originally')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(detail).toBeHidden();

  await page.getByRole('button', { name: 'Prepare', exact: true }).click();
  await page.getByRole('button', { name: 'Leave out 8 spare copies' }).click();
  await expect(page.getByText('8 items left out, 1 label corrected')).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Save as CSV' }).click()]);
  const list = await readFile(await file.path(), 'utf8');
  expect(list).toContain(`${wrong.file},${wrong.true},train`);
  expect(list.trim().split('\r\n')).toHaveLength(planted.signs.items - 8 + 1);

  // The decisions survive a reload, and the table still shows the data as it was.
  await page.reload();
  await page.getByRole('button', { name: 'Prepare', exact: true }).click(slow);
  await expect(page.getByText('8 items left out, 1 label corrected')).toBeVisible();
  await page.getByRole('link', { name: 'Data', exact: true }).click();
  await expect(page.getByRole('columnheader', { name: /sharpness/ })).toBeVisible();
  await page.getByRole('link', { name: 'Report', exact: true }).click();
  await expect(page.frameLocator('iframe[title="Report preview"]').getByRole('heading', { name: 'Checks of the images' })).toBeVisible(slow);
});

test('a browser that cannot process images says so', async ({ page }) => {
  await page.goto('/datasets');
  test.skip(await canDraw(page), 'This browser can process images.');
  await page.getByRole('button', { name: 'Open Handwritten digits' }).click();
  await expect(page.getByRole('alert')).toContainText('This browser cannot process images in the background.', slow);
});

test('signals from NumPy arrays show their faults and lengths', async ({ page }) => {
  await open(page, 'gestures.npz', await readFile('public/gallery/media/gestures.npz'));
  const review = page.getByRole('dialog', { name: '480 signals found' });
  await expect(review.getByRole('combobox', { name: 'Read the numbers as' })).toHaveValue('steps-first');
  await review.getByRole('button', { name: 'Measure and open' }).click();
  await expect(checks(page)).toBeVisible(slow);
  await expect(page.getByText('6 signals in 3 groups of copies cross the splits.')).toBeVisible();
  await page.getByRole('button', { name: /^Show .*Some labels look doubtful/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'shown' })).toHaveText('4 shown');
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Map of 480 items by similarity' })).toBeVisible();
});

test('rows of a table become signals or texts', async ({ page }) => {
  const rows = Array.from({ length: 30 * 40 }, (_, i) => `r${Math.floor(i / 40)},${i % 40},${Math.sin(i / (1 + (Math.floor(i / 40) % 2)) + i * i).toFixed(4)},${Math.floor(i / 40) % 2 ? 'slow' : 'fast'}`);
  await open(page, 'long.csv', `recording,step,value,activity\n${rows.join('\n')}\n`);
  await toData(page);
  await page.getByText('Read the rows as signals or texts').click();
  await expect(page.getByRole('combobox', { name: 'Which signal a row belongs to' })).toHaveValue('recording');
  await expect(page.getByRole('combobox', { name: 'Label' })).toHaveValue('activity');
  await page.getByRole('button', { name: 'Measure and open' }).click();
  await expect(checks(page)).toHaveText('Checks of 30 signals', slow);
});

test('a folder of texts is read, and mixed or unknown files are explained', async ({ page }) => {
  await page.goto('/');
  const texts = Array.from({ length: 24 }, (_, i) => ({ name: `${i % 2 ? 'praise' : 'complaint'}${i}.txt`, mimeType: 'text/plain', buffer: Buffer.from(i % 2 ? `Lovely and quick, thank you ${i}` : `It broke after ${i} days. Refund please!`) }));
  await page.getByLabel('Dataset file').setInputFiles(texts);
  await page.getByRole('dialog', { name: '24 texts found' }).getByRole('button', { name: 'Measure and open' }).click();
  await expect(checks(page)).toHaveText('Checks of 24 texts', slow);

  await page.goto('/');
  await page.getByLabel('Dataset file').setInputFiles([1, 2].map((i) => ({ name: `${i}.bin`, mimeType: 'application/octet-stream', buffer: Buffer.from('x') })));
  await expect(page.getByRole('alert')).toContainText('No images, signals or texts were found.');
  await page.getByLabel('Dataset file').setInputFiles({ name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('PK nothing') });
  await expect(page.getByRole('alert')).toContainText('damaged');
});

test('previews travel with an exported project', async ({ page }) => {
  await page.goto('/datasets');
  test.skip(!(await canDraw(page)), 'No OffscreenCanvas in this engine.');
  await page.getByRole('button', { name: 'Open Handwritten digits' }).click();
  await expect(checks(page)).toHaveText('Checks of 1,797 images', slow);
  await page.getByText('Export project').click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'With the data', exact: true }).click()]);
  const content = await readFile(await file.path());
  await open(page, 'digits.ddproject', content);
  await page.getByRole('link', { name: 'Images', exact: true }).click(slow);
  await expect(checks(page)).toHaveText('Checks of 1,797 images', slow);
});

test('the image views are accessible in both themes and fit a phone', async ({ page }) => {
  await page.goto('/datasets');
  test.skip(!(await canDraw(page)), 'No OffscreenCanvas in this engine.');
  await page.getByRole('button', { name: 'Open Road signs with hidden faults' }).click();
  await expect(checks(page)).toBeVisible(slow);
  for (const view of ['Health', 'Gallery', 'Map', 'Prepare']) {
    await page.getByRole('button', { name: view, exact: true }).click();
    for (const theme of ['light', 'dark']) {
      if ((await page.locator('html').getAttribute('data-theme')) !== theme) await page.getByRole('button', { name: `Use ${theme} theme` }).click();
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    }
    await page.setViewportSize({ width: 360, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    // Nothing may stick out of its card either.
    expect(await page.locator('main section').evaluateAll((cards) => cards.filter((c) => c.scrollWidth > c.clientWidth + 1).length)).toBe(0);
    await page.setViewportSize({ width: 1280, height: 720 });
  }
});

test('with motion on, pages change smoothly and the keyboard reaches everything', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Distribution' }).click();
  await expect(page.getByText('The middle half finish within 30 minutes of each other.')).toBeVisible();
  // Quick changes one after another must not raise errors or lose a click.
  await page.getByRole('button', { name: /Use (dark|light) theme/ }).click();
  for (const name of ['Sample datasets', 'Challenges', 'Settings', 'Projects']) await page.getByRole('link', { name, exact: true }).click();
  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Search and go to' });
  await palette.getByRole('combobox').fill('iris');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('Iris flowers', slow);
  await page.keyboard.press('Control+k');
  await palette.getByRole('combobox').fill('explore');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/explore$/);
});
