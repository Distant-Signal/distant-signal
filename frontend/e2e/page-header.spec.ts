import { expect, test } from '@playwright/test';
import { testPublicId } from '../test/apiDefaults';
import { BOARD_STATION_CRS, gotoOk, REAL_LINE_ID, sessionState } from './a11y-helpers';
import { journeyActionsButton } from './journeyActions';
import { PHONE_WIDTHS } from './narrow';

// Station, line and stop pages share one header: the buttons stay level with
// the name on a phone, and a station's board comes before the links that
// start something else.

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

const PAGES = [
  ['a station', `/stations/${BOARD_STATION_CRS}`],
  ['a line', `/lines/${REAL_LINE_ID}`],
  ['a tram line', '/transit/metrolink/lines/blue?date=2026-09-17'],
  ['a tram stop', '/transit/metrolink/stops/9400ZZMAPIC?date=2026-09-17'],
  ['a Tube stop', '/tfl/stops/940GZZLUKSX?date=2026-09-17'],
  ['an Irish line', '/island-of-ireland/iarnrod-eireann/lines/DUB-DRO%2FDUN'],
] as const;

for (const width of PHONE_WIDTHS) {
  test.describe(`page header at ${width}px`, () => {
    test.use({ viewport: { width, height: 568 } });

    for (const [name, path] of PAGES) {
      test(`${name}: the share button is level with the name`, async ({ page }) => {
        await gotoOk(page, path);
        const heading = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
        const share = (await page.getByRole('button', { name: 'Share this page' }).boundingBox())!;
        expect(share.y).toBeLessThan(heading.y + heading.height);
        expect(share.x).toBeGreaterThanOrEqual(heading.x + heading.width);
      });
    }

    test('a station: no separator starts or ends a line of page links', async ({ page }) => {
      await gotoOk(page, `/stations/${BOARD_STATION_CRS}`);
      const list = page.getByRole('navigation', { name: 'On this page' }).locator('ul');
      // Every line's first item starts at the page's edge, with its own
      // separator to the left of that, where the list is clipped.
      const starts = await list.evaluate((element) => {
        const edge = element.parentElement!.getBoundingClientRect().left;
        const seen = new Set<number>();
        return [...element.querySelectorAll('li')].flatMap((item) => {
          const row = Math.round(item.getBoundingClientRect().top);
          if (seen.has(row)) return [];
          seen.add(row);
          return [Math.round(item.querySelector('a')!.getBoundingClientRect().left - edge)];
        });
      });
      expect(starts.length).toBeGreaterThan(1);
      expect(starts.every((start) => start === 0)).toBe(true);
      expect(await list.evaluate((element) => getComputedStyle(element).clipPath)).toContain('inset');
    });

    test('a station: the board comes before the links to track or plan', async ({ page }) => {
      await gotoOk(page, `/stations/${BOARD_STATION_CRS}`);
      const board = (await page.locator('#board').boundingBox())!;
      for (const name of ['Track a train from here', 'Plan a journey from here']) {
        const link = page.getByRole('link', { name }).filter({ visible: true });
        await expect(link).toHaveCount(1);
        expect((await link.boundingBox())!.y).toBeGreaterThan(board.y + board.height);
      }
    });

    test.describe('logged in', () => {
      test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to a raw distant_signal_session value');
      if (SESSION_COOKIE) test.use({ storageState: sessionState(SESSION_COOKIE) });

      test('a journey: its actions are level with the name, so its status comes next', async ({ page }) => {
        await gotoOk(page, `/journeys/${testPublicId(1)}`);
        const heading = (await page.getByRole('heading', { level: 1 }).boundingBox())!;
        const menu = (await journeyActionsButton(page).boundingBox())!;
        expect(menu.y).toBeLessThan(heading.y + heading.height);
        expect(menu.x).toBeGreaterThan(heading.x + heading.width);
        // No button of its own between the name and the journey's legs.
        await expect(page.getByRole('button', { name: 'Delete journey' })).toHaveCount(0);
      });
    });
  });
}
