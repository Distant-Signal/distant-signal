import { test, type Page } from '@playwright/test';
import { testPublicId } from '../test/apiDefaults';
import { BOARD_STATION_CRS, gotoOk, REAL_LINE_ID, sessionState } from './a11y-helpers';
import { journeyActionsButton } from './journeyActions';

// Throwaway: takes screenshots, then fails so that CI uploads them.
test.describe.configure({ retries: 0 });

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

const PAGES: readonly (readonly [string, string, ((page: Page) => Promise<void>)?])[] = [
  ['station', `/stations/${BOARD_STATION_CRS}`],
  ['line', `/lines/${REAL_LINE_ID}`],
  ['tram-line', '/transit/metrolink/lines/blue?date=2026-09-17'],
  ['tfl-stop', '/tfl/stops/940GZZLUKSX?date=2026-09-17'],
  ['irish-line', '/island-of-ireland/iarnrod-eireann/lines/DUB-DRO%2FDUN'],
  ['journey', `/journeys/${testPublicId(1)}`],
  [
    'journey-menu',
    `/journeys/${testPublicId(1)}`,
    async (page) => {
      await journeyActionsButton(page).click();
      await page.getByRole('menuitem', { name: 'Delete journey' }).waitFor();
    },
  ],
  [
    'clear',
    '/track?mode=pick',
    async (page) => {
      const origin = page.getByRole('combobox', { name: 'Origin station' });
      await origin.fill('MKC');
      await origin.blur();
      await page.getByLabel('Clear Origin station').waitFor();
    },
  ],
  [
    'form-line',
    '/lines/new',
    async (page) => {
      await page.getByRole('button', { name: 'Create line' }).click();
      await page.locator('[aria-invalid="true"]').first().waitFor();
    },
  ],
];

test('screenshots', async ({ browser }, testInfo) => {
  test.setTimeout(400_000);
  const baseURL = testInfo.project.use.baseURL ?? 'http://localhost:3000';
  const problems: string[] = [];
  for (const width of [320, 390, 1366]) {
    for (const colorScheme of ['light', 'dark'] as const) {
      const context = await browser.newContext({
        baseURL,
        viewport: { width, height: width === 320 ? 568 : 844 },
        colorScheme,
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
        ...(SESSION_COOKIE ? { storageState: sessionState(SESSION_COOKIE) } : {}),
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      for (const [name, path, prepare] of PAGES) {
        try {
          await gotoOk(page, path);
          await page.waitForTimeout(700);
          await prepare?.(page);
          await page.screenshot({ path: testInfo.outputPath(`${name}-${width}-${colorScheme}.png`) });
        } catch (error) {
          problems.push(`${name} ${width}: ${String(error).slice(0, 200)}`);
        }
      }
      await context.close();
    }
  }
  throw new Error(`Expected: the screenshots are taken. ${problems.join(' | ')}`);
});
