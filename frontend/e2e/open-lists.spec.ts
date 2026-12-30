import { test, expect, type Locator } from '@playwright/test';
import { SESSION_COOKIE, sessionState, waitUntilHydrated } from './a11y-helpers';
import { setTextSize } from './narrow';

// What a field opens, outside the filters panel (list-filters.spec.ts covers
// that): on a page it scrolls with its field and stays open; in a dialog it
// closes with its field out of sight, since it is drawn over the page and
// would hang outside the dialog (lib/listTheme.ts).

const REAL_LINE_ID = process.env.E2E_REAL_LINE_ID ?? 'lner-ecml';
const JOURNEY_ID = process.env.E2E_JOURNEY_ID ?? '1';

/** Scrolls `field` just above the top of what it scrolls in. */
async function scrollAway(field: Locator) {
  await field.evaluate((el) => {
    let box = el.parentElement;
    while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight))
      box = box.parentElement;
    const scroller = box ?? document.scrollingElement!;
    const top = box && box !== document.body ? box.getBoundingClientRect().top : 0;
    scroller.scrollTop += el.getBoundingClientRect().bottom - top + 20;
  });
  await expect(field).not.toBeInViewport();
  await field.page().evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
}

test.describe('open lists', () => {
  test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to a raw distant_signal_session value');
  test.use({ storageState: SESSION_COOKIE ? sessionState(SESSION_COOKIE) : undefined });

  for (const [screen, viewport] of [
    ['a small phone', { width: 320, height: 568 }],
    ['a phone on its side', { width: 844, height: 390 }],
  ] as const) {
    for (const [path, name] of [
      ['/trains', 'Date (optional)'],
      ['/trains?headcode=1S00', 'Date (optional)'],
      ['/track', 'Date'],
      [`/lines/${REAL_LINE_ID}/history?from=2026-12-01&to=2026-12-10`, 'Pick a date range'],
    ] as const) {
      test(`${path}: with 200% text on ${screen}, the calendar's last week can be reached`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto(path);
        await setTextSize(page, 200);
        const field = page.locator('[data-dates-input]').and(page.getByLabel(name)).first();
        await waitUntilHydrated(field);
        await field.click();
        const lastWeek = page.locator('[data-dates-dropdown] table tr').last().getByRole('button').first();
        await expect(lastWeek).toBeVisible();
        await scrollAway(field);
        await expect(lastWeek).toBeVisible();
        await lastWeek.scrollIntoViewIfNeeded();
        await expect(lastWeek).toBeInViewport({ ratio: 1 });
      });
    }

    test(`/journeys/regular/new: with 200% text on ${screen}, an open list stays when its field scrolls away`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto('/journeys/regular/new');
      await setTextSize(page, 200);
      const field = page.getByRole('combobox', { name: 'Repeats' });
      await waitUntilHydrated(field);
      await field.click();
      const option = page.getByRole('option').last();
      await expect(option).toBeVisible();
      await scrollAway(field);
      await expect(option).toBeVisible();
    });
  }

  for (const [name, isCalendar] of [
    ['Service date', true],
    ['From station', false],
  ] as const) {
    test(`in a dialog, what ${name} opens doesn't hang outside once it scrolls away`, async ({ page }) => {
      await page.setViewportSize({ width: 844, height: 390 });
      await page.goto(`/journeys/${JOURNEY_ID}`);
      await page.getByRole('button', { name: 'More actions for this journey' }).click();
      await page.getByRole('menuitem', { name: 'Add a leg', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Add a leg to this journey' });
      const field = isCalendar
        ? dialog.getByLabel(name, { exact: true })
        : dialog.getByRole('combobox', { name, exact: true });
      await field.click();
      if (!isCalendar) await field.fill('lon');
      const open = isCalendar ? page.locator('[data-month-level] table') : page.getByRole('option');
      await expect(open.first()).toBeVisible();
      await scrollAway(field);
      await expect(open.first()).toBeHidden();
    });
  }
});
