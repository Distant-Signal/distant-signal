import { test } from '@playwright/test';
import { gotoOk, waitUntilHydrated } from './a11y-helpers';

// Throwaway: takes screenshots, then fails so that CI uploads them.
test.describe.configure({ retries: 0 });

const FORMS = [
  ['line', '/lines/new', 'Create line'],
  ['track', '/track?mode=pick', 'Track this train'],
  ['window', '/track?mode=window&origin=KGX&destination=EUS', 'Search for a train'],
] as const;

test('screenshots', async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL ?? 'http://localhost:3000';
  for (const [width, colorScheme] of [
    [390, 'light'],
    [390, 'dark'],
    [1366, 'light'],
    [1366, 'dark'],
  ] as const) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 844 },
      colorScheme,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    for (const [name, path, submit] of FORMS) {
      await gotoOk(page, path);
      const button = page.getByRole('button', { name: submit });
      await waitUntilHydrated(button);
      await button.click();
      await page.locator('[aria-invalid="true"]').first().waitFor({ timeout: 5_000 });
      await page.screenshot({ path: testInfo.outputPath(`${name}-${width}-${colorScheme}.png`), fullPage: true });
    }
    await context.close();
  }
  throw new Error('Expected: the screenshots are taken');
});
