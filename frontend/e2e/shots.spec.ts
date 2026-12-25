import { test, type Page } from '@playwright/test';
import { gotoOk } from './a11y-helpers';
import { withCancelledTrains } from './shotsRoute';

// Throwaway: takes screenshots, then fails so that CI uploads them.
test.describe.configure({ retries: 0 });

const VIEWS = [
  [390, 'light'],
  [390, 'dark'],
  [1366, 'light'],
  [1366, 'dark'],
] as const;

const PAGES: Record<string, string> = {
  home: '/',
  plan: '/plan',
  track: '/track?mode=pick',
  station: '/stations/KGX',
};

async function settle(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 9_000 }).catch(() => undefined);
}

test('screenshots', async ({ browser }, testInfo) => {
  test.setTimeout(240_000);
  const baseURL = testInfo.project.use.baseURL ?? 'http://localhost:3000';
  for (const [width, colorScheme] of VIEWS) {
    const context = await browser.newContext({
      baseURL,
      viewport: { width, height: 844 },
      colorScheme,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
    });
    const page = await context.newPage();
    for (const [name, path] of Object.entries(PAGES)) {
      await gotoOk(page, path);
      await settle(page);
      await page.screenshot({ path: testInfo.outputPath(`${name}-${width}-${colorScheme}.png`), fullPage: true });
    }
    await withCancelledTrains(page);
    await gotoOk(page, '/trains?station=ZFA&date=2099-01-05');
    await page.getByText('Reason:').first().waitFor();
    await page
      .locator('ul:has(> li[data-uid])')
      .first()
      .screenshot({ path: testInfo.outputPath(`cancelled-${width}-${colorScheme}.png`) });
    await context.close();
  }
  const context = await browser.newContext({ baseURL, viewport: { width: 320, height: 800 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  for (const [name, path] of Object.entries(PAGES)) {
    await gotoOk(page, path);
    await settle(page);
    await page.evaluate(() => {
      document.documentElement.style.fontSize = '200%';
    });
    await page.waitForTimeout(300);
    await page.screenshot({ path: testInfo.outputPath(`${name}-t200-320-light.png`), fullPage: true });
  }
  throw new Error('Expected: the screenshots are taken');
});
