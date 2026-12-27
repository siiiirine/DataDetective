// Takes the pictures in docs/images from a running site: node scripts/screenshots.mjs [address] [folder for the demo's frames]
import { mkdir } from 'node:fs/promises';
import { chromium } from '@playwright/test';

const site = process.argv[2] ?? 'http://localhost:4173';
const frames = process.argv[3];
const target = new URL('../docs/images/', import.meta.url);
await mkdir(target, { recursive: true });
if (frames) await mkdir(frames, { recursive: true });
const browser = await chromium.launch();
const slow = { timeout: 180_000 };
const fresh = async (options = {}) => {
  const context = await browser.newContext({ baseURL: site, viewport: { width: 1280, height: 800 }, colorScheme: 'light', reducedMotion: 'reduce', ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  return page;
};
const save = async (page, name) => {
  await page.waitForTimeout(700);
  await page.screenshot({ path: new URL(`${name}.png`, target).pathname.replace(/^\/([A-Z]:)/i, '$1') });
  console.log(name);
};
let count = 0;
const frame = async (page) => {
  if (!frames) return;
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${frames}/${String(count++).padStart(2, '0')}.png` });
};
const open = async (page, title) => {
  await page.goto('/datasets');
  await page.getByRole('button', { name: `Open ${title}` }).click();
  await page.getByRole('heading', { name: /What stands out/ }).waitFor(slow);
};
const stage = (page, name) => page.getByRole('navigation', { name: 'Stages' }).getByRole('link', { name, exact: true }).click();
/** Puts an element just below the page header. */
const show = async (locator) => {
  await locator.waitFor(slow);
  await locator.evaluate((element) => element.ownerDocument.defaultView.scrollBy(0, element.getBoundingClientRect().top - 80));
};

const tasks = {
  async story() {
    const page = await fresh();
    await page.goto('/');
    await frame(page);
    await page.goto('/datasets');
    await page.getByRole('heading', { name: 'Does tutoring work?' }).first().waitFor();
    await frame(page);
    await open(page, 'Does tutoring work?');
    await page.locator('figure canvas').first().waitFor();
    await save(page, 'overview');
    await frame(page);
    await stage(page, 'Investigate');
    await page.getByRole('button', { name: /Do tutored students score higher/ }).click();
    await page.getByRole('button', { name: 'Run and record' }).click();
    await show(page.getByText(/exam score tends to be|higher for false than for true/).first());
    await frame(page);
    await page.getByRole('button', { name: 'Check other columns' }).click();
    await show(page.getByRole('row', { name: /^prior level.*Reversed/ }).locator('xpath=ancestor::section[1]'));
    await save(page, 'investigate');
    await frame(page);
    await stage(page, 'Report');
    await page.locator('iframe[title="Report preview"]').waitFor();
    await frame(page);
  },
  async clean() {
    const page = await fresh();
    await open(page, 'Untidy shop orders');
    await stage(page, 'Clean');
    await page.getByText('Different spellings of the same label').first().click();
    await page.getByRole('button', { name: 'Merge spellings…' }).first().click();
    await page.getByRole('region', { name: 'New change' }).getByText(/cells? would change/).waitFor();
    await save(page, 'clean');
  },
  async dark() {
    const page = await fresh({ colorScheme: 'dark' });
    await open(page, 'Doctor visits and insurance');
    await stage(page, 'Explore');
    await page.getByRole('button', { name: 'Chart builder' }).click(slow);
    await show(page.locator('figure').first());
    await page.locator('figure canvas').first().waitFor();
    await save(page, 'explore-dark');
  },
  async model() {
    const page = await fresh();
    await open(page, 'Marathon finish times');
    await stage(page, 'Model');
    await page.getByRole('combobox', { name: 'Predict' }).selectOption('finish minutes');
    await page.getByRole('button', { name: /^Train \d models/ }).click();
    const results = page.getByRole('region', { name: 'Results' });
    await results.getByText(/does best/).waitFor(slow);
    await results.getByRole('button', { name: 'Explanation' }).click();
    await results.getByText('What the model relies on').waitFor(slow);
    await show(results);
    await save(page, 'model');
  },
  async forecast() {
    const page = await fresh();
    await open(page, 'Two years of electricity');
    await stage(page, 'Time');
    await page.getByRole('combobox', { name: 'Figure' }).selectOption('kwh');
    await page.getByRole('region', { name: 'Pattern' }).getByText(/^The level dropped/).waitFor(slow);
    await page.getByRole('button', { name: 'Forecast', exact: true }).click();
    await page.getByRole('button', { name: 'Compare methods and forecast' }).click();
    await page.getByRole('region', { name: 'Forecast methods' }).waitFor(slow);
    await show(page.locator('main figure').first());
    await save(page, 'forecast');
  },
};
const results = await Promise.allSettled(Object.entries(tasks).map(async ([name, run]) => run().catch((error) => Promise.reject(new Error(`${name}: ${error.message}`)))));
await browser.close();
for (const r of results) if (r.status === 'rejected') console.error(r.reason.message);
process.exitCode = results.some((r) => r.status === 'rejected') ? 1 : 0;
