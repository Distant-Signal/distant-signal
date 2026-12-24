import { expect, test, type Page } from '@playwright/test';
import { BOARD_STATION_CRS, gotoOk } from './a11y-helpers';
import { brokenWords, clippedOrOverflowing, cutText, outsideRow, PHONE_WIDTHS, setTextSize, withText } from './narrow';

// Every kind of board on small phones: a row wraps a long destination or
// detail, it doesn't cut it, and it doesn't break inside a word; with larger
// text, the status is still there to read.

/** The boards: a row, and the part of it that must never be cut (the whole
 * row, but for the station board, which clamps a cancellation's reason). A
 * line's timetable has the train search's rows (`ServiceRow`), and no trains
 * in the seed. */
const BOARDS: { name: string; path: string; row: string; whole?: string }[] = [
  {
    name: 'a TfL stop',
    path: '/tfl/stops/940GZZLUKSX?date=2026-09-17',
    row: 'li[data-arrival], li[data-trip]',
  },
  { name: 'a tram stop', path: '/transit/metrolink/stops/9400ZZMAPIC?date=2026-09-17', row: 'li[data-trip]' },
  {
    name: 'an Irish station',
    path: '/island-of-ireland/iarnrod-eireann/stations/8220IR0007',
    row: 'li[data-train-code]',
  },
  { name: 'a train search', path: '/trains?station=ZFA&date=2099-01-05', row: 'li[data-uid]' },
  {
    name: 'a station board',
    path: `/stations/${BOARD_STATION_CRS}`,
    row: '#board tbody tr',
    whole: '#board tbody td:nth-child(2)',
  },
  {
    name: 'a station arrivals board',
    path: `/stations/${BOARD_STATION_CRS}?board=arrivals`,
    row: '#board tbody tr',
    whole: '#board tbody td:nth-child(2)',
  },
];

/** Two long words and two names: longer than any row's first line. */
const LONG_NAME = 'Wolverhampton and Edinburgh Waverley';

async function openBoard(page: Page, { path, row, whole = row }: (typeof BOARDS)[number]) {
  await gotoOk(page, path);
  const rows = page.locator(row).filter({ visible: true });
  await expect(rows.first()).toBeVisible();
  return { rows, text: page.locator(whole).filter({ visible: true }) };
}

for (const width of PHONE_WIDTHS) {
  test.describe(`board rows at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });
    for (const board of BOARDS) {
      test(board.name, async ({ page }) => {
        const { rows, text } = await openBoard(page, board);
        const check = async () => {
          expect(await cutText(text)).toEqual([]);
          expect(await brokenWords(text)).toEqual([]);
          expect(await outsideRow(rows)).toEqual([]);
          expect(await clippedOrOverflowing(page)).toEqual([]);
        };
        await check();
        // The seed's names are short, so again with a long one in each row.
        await withText(rows.locator('[data-destination]'), LONG_NAME, check);
      });
    }
  });
}

for (const width of [320, 390]) {
  test.describe(`board rows with large text at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });
    for (const board of BOARDS) {
      for (const percent of [125, 150, 200]) {
        test(`${board.name}, ${percent}%`, async ({ page }) => {
          const { rows, text } = await openBoard(page, board);
          await setTextSize(page, percent);
          const check = async () => {
            expect(await cutText(text)).toEqual([]);
            expect(await outsideRow(rows)).toEqual([]);
          };
          await check();
          await withText(rows.locator('[data-destination]'), LONG_NAME, check);
        });
      }
    }
  });
}
