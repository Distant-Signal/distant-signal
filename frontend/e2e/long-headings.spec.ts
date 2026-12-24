import { expect, test, type Page } from '@playwright/test';
import { gotoOk, sessionState } from './a11y-helpers';
import { brokenWords, clippedOrOverflowing, PHONE_WIDTHS } from './narrow';

// A long name in a page's h1 wraps; it never makes the page scroll sideways.

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
const CUSTOM_LINE_ID = process.env.E2E_CUSTOM_LINE_ID;
/** One word wider than a phone, as somebody might name a line. */
const LONG_NAME = 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch to London commute';

async function nameHeading(page: Page, name: string) {
  await page.waitForLoadState('networkidle');
  await page.getByRole('heading', { level: 1 }).evaluate((h1, text) => {
    h1.textContent = text;
  }, name);
}

for (const width of PHONE_WIDTHS) {
  test.describe(`long headings at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('an Irish line whose real name is long', async ({ page }) => {
      await gotoOk(page, '/island-of-ireland/iarnrod-eireann/lines/DUB-DRO%2FDUN');
      await page.waitForLoadState('networkidle');
      const heading = page.getByRole('heading', { level: 1, name: 'Dublin - Drogheda/Dundalk' });
      await expect(heading).toBeVisible();
      expect(await clippedOrOverflowing(page)).toEqual([]);
      expect(await brokenWords(heading)).toEqual([]);
    });

    // A heading in a row that never wraps, beside a swatch and two buttons.
    test('a tram line', async ({ page }) => {
      await gotoOk(page, '/transit/metrolink/lines/blue?date=2026-09-17');
      await nameHeading(page, LONG_NAME);
      expect(await clippedOrOverflowing(page)).toEqual([]);
    });

    test.describe('logged in', () => {
      test.skip(
        !SESSION_COOKIE || !CUSTOM_LINE_ID,
        'set E2E_SESSION_COOKIE and E2E_CUSTOM_LINE_ID to a custom line of that user',
      );
      if (SESSION_COOKIE) test.use({ storageState: sessionState(SESSION_COOKIE) });

      test('a custom line', async ({ page }) => {
        await gotoOk(page, `/lines/${CUSTOM_LINE_ID}`);
        await nameHeading(page, LONG_NAME);
        expect(await clippedOrOverflowing(page)).toEqual([]);
      });
    });
  });
}
