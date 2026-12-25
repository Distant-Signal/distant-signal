import { expect, test, type Page } from '@playwright/test';
import { BOARD_STATION_CRS, gotoOk } from './a11y-helpers';
import {
  brokenWords,
  clippedOrOverflowing,
  cutButtons,
  cutText,
  outsideRow,
  PHONE_WIDTHS,
  setTextSize,
  withText,
} from './narrow';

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

/** An operator's name longer than any in the seed. */
const LONG_OPERATOR = 'London North Eastern Railway and Partners';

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

// The operator filter's select is as wide as its longest option, and it is
// the select that gives way to "Show", not the other way round.
for (const width of PHONE_WIDTHS) {
  test(`a long operator name leaves the filter's button whole at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await gotoOk(page, `/stations/${BOARD_STATION_CRS}`);
    const show = page.locator('#board').getByRole('button', { name: 'Show', exact: true });
    await expect(show).toBeVisible();
    await withText(page.locator('#board select[name="operator"] option').last(), LONG_OPERATOR, async () => {
      const buttons = page.locator('main .mantine-Button-root');
      expect(await brokenWords(buttons)).toEqual([]);
      expect(await cutButtons(buttons)).toEqual([]);
      expect(await clippedOrOverflowing(page)).toEqual([]);
    });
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

// A cancelled train with a reason and a details line ("c2c · Headcode 2Z42"):
// two lines, not one drawn over the other. No train in the seed's search has
// both, so the search's own answer is marked cancelled on its way back.
for (const width of [320, 390, 1366]) {
  test(`a cancelled train's reason and details are apart at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.route('**/api/trains/search?*', async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as { results: { live: unknown }[] };
      for (const train of body.results) {
        train.live = {
          status: 'cancelled',
          delayMinutes: 0,
          delayProvisional: false,
          cancelled: true,
          cancelReason: 'Points failure (including no fault found)',
          lastReportedLocation: null,
        };
      }
      await route.fulfill({ response, json: body });
    });
    await gotoOk(page, '/trains?station=ZFA&date=2099-01-05');
    const row = page.locator('li[data-uid]').first();
    await expect(row).toContainText('Reason: points failure');
    await expect(row).toContainText('Headcode');
    const overlaps = await row.evaluate((el) => {
      const lines: { text: string; rect: DOMRect }[] = [];
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        // Visually hidden text sits in a box of a pixel or two.
        if ((walker.currentNode.parentElement?.getBoundingClientRect().width ?? 0) <= 2) continue;
        for (const rect of Array.from(range.getClientRects())) {
          if (rect.width > 2) lines.push({ text: walker.currentNode.textContent ?? '', rect });
        }
      }
      return lines.flatMap((a, i) =>
        lines
          .slice(i + 1)
          .filter(
            (b) =>
              Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left) > 2 &&
              Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top) > 4,
          )
          .map((b) => `${a.text} / ${b.text}`),
      );
    });
    expect(overlaps).toEqual([]);
  });
}
