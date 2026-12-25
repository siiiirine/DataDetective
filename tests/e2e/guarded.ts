import { expect, test as base, type Page } from '@playwright/test';

/** Every test fails on a page error, a security policy violation, or any request to another origin. */
export const test = base.extend<{ guard: void }>({
  guard: [
    async ({ page, context, baseURL }, use) => {
      const problems: string[] = [];
      // example.invalid is the deliberate leak attempt below; the browser must block it.
      context.on('request', (request) => {
        const url = request.url();
        if (!/^(data|blob):/.test(url) && !url.startsWith(baseURL!)) problems.push(`outside request: ${url}`);
      });
      page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`console: ${message.text()}`);
      });
      await use();
      // The report preview forbids scripts, which also stops the ones this test tool injects there.
      // Status 2152398850 is Firefox's NS_BINDING_ABORTED: the page was left while a font was loading.
      const expected = (text: string) => text.includes('https://example.invalid/') || /downloadable font: download failed.*status=2152398850/.test(text) || /Blocked script execution in 'about:srcdoc'/.test(text);
      expect(problems.filter((text) => !expected(text))).toEqual([]);
    },
    { auto: true },
  ],
});

export async function open(page: Page, name: string, content: string | Buffer) {
  await page.goto('/');
  await page.getByLabel('Dataset file').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) });
}

/** New projects start at the overview. */
export const toData = (page: Page) => page.getByRole('navigation', { name: 'Stages' }).getByRole('link', { name: 'Data', exact: true }).click({ timeout: 60_000 });

export { expect };
