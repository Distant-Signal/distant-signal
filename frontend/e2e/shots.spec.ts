import { test, type Page } from '@playwright/test';
import { testPublicId, testTrackingId } from '../test/apiDefaults';
import { BOARD_STATION_CRS, gotoOk, REAL_LINE_ID, sessionState } from './a11y-helpers';
import { journeyActionsButton } from './journeyActions';

// Throwaway: takes screenshots, then fails so that CI uploads them.
test.describe.configure({ retries: 0 });

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
const TRACKING_ID = process.env.E2E_TRACKING_ID ?? '1';

type Shot = readonly [string, string, ((page: Page) => Promise<void>)?];

const openFilters = async (page: Page) => {
  await page.getByRole('button', { name: 'Filters' }).click();
  await page.getByRole('dialog', { name: 'Filters' }).waitFor();
  await page.waitForTimeout(400);
};

const PAGES: readonly Shot[] = [
  ['station', `/stations/${BOARD_STATION_CRS}`],
  [
    'station-long',
    `/stations/${BOARD_STATION_CRS}`,
    async (page) => {
      await page.locator('h1').evaluate((element) => {
        element.textContent = 'Wolverhampton (WVH)';
      });
    },
  ],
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
  ['tracked-train', `/train/by-id/${testTrackingId(Number(TRACKING_ID))}`],
  ['missing-station', '/stations/QQQ'],
  ['missing-incident', '/incidents/NOPE'],
  ['dead-link', '/journeys/shared/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ'],
  ['trains', '/trains'],
  ['trains-results', '/trains?station=ZFA&date=2099-01-05', async (page) => page.waitForTimeout(1500)],
  ['timetable', '/lines/c2c/timetable'],
];

const FILTERS: readonly Shot[] = [
  ['incidents-filters', '/incidents', openFilters],
  ['lines-filters', '/lines', openFilters],
];

const RUNS: readonly { width: number; height: number; shots: readonly Shot[] }[] = [
  { width: 320, height: 568, shots: [...PAGES, ...FILTERS] },
  { width: 390, height: 844, shots: [...PAGES, ...FILTERS] },
  { width: 844, height: 390, shots: FILTERS },
  { width: 1366, height: 768, shots: [...PAGES, ...FILTERS] },
];

test('screenshots', async ({ browser }, testInfo) => {
  test.setTimeout(500_000);
  const baseURL = testInfo.project.use.baseURL ?? 'http://localhost:3000';
  const problems: string[] = [];
  for (const { width, height, shots } of RUNS) {
    for (const colorScheme of ['light', 'dark'] as const) {
      const context = await browser.newContext({
        baseURL,
        viewport: { width, height },
        colorScheme,
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
        ...(SESSION_COOKIE ? { storageState: sessionState(SESSION_COOKIE) } : {}),
      });
      const page = await context.newPage();
      page.setDefaultTimeout(8_000);
      for (const [name, path, prepare] of shots) {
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
