import { test, expect, type Locator, type Page } from '@playwright/test';
import { SESSION_COOKIE, sessionState, waitUntilHydrated } from './a11y-helpers';
import { openFilters, stopsMoving } from './filters';
import { setTextSize } from './narrow';

// What a field opens, outside the filters panel (list-filters.spec.ts covers
// that): on a page it scrolls with its field and stays open; in a dialog it
// closes with its field out of sight, since it is drawn over the page and
// would hang outside the dialog (lib/listTheme.ts).

const REAL_LINE_ID = process.env.E2E_REAL_LINE_ID ?? 'lner-ecml';
const JOURNEY_ID = process.env.E2E_JOURNEY_ID ?? '1';
// A regular journey of the seed's.
const REGULAR_PATH = '/journeys/regular/900201';

// A dialog's date fields, and what opens each dialog.
const ESCAPE_DIALOGS = [
  {
    path: `/journeys/${JOURNEY_ID}`,
    open: ['More actions for this journey', 'Add a leg'],
    dialogName: 'Add a leg to this journey',
    label: 'Service date',
  },
  {
    path: `/journeys/${JOURNEY_ID}`,
    open: ['More actions for this journey', 'Track this journey again'],
    dialogName: 'Track this journey again',
    label: 'Date',
  },
  { path: REGULAR_PATH, open: ['Pause until'], dialogName: 'Pause until a date?', label: 'Starts again on' },
  { path: REGULAR_PATH, open: ['Add a date'], dialogName: 'Add a date', label: 'Date' },
];

/** The number moves to the journey's own address, a new page: a text size set
 * or a button pressed before that is lost. */
async function gotoJourney(page: Page) {
  await page.goto(`/journeys/${JOURNEY_ID}`);
  await page.waitForURL(/\/journeys\/j_/);
}

async function openAddALeg(page: Page) {
  await gotoJourney(page);
  const button = page.getByRole('button', { name: 'More actions for this journey' });
  await waitUntilHydrated(button);
  await button.click();
  await page.getByRole('menuitem', { name: 'Add a leg', exact: true }).click();
  return page.getByRole('dialog', { name: 'Add a leg to this journey' });
}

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

  test('/journeys/regular/new: with 200% text on a small phone, the last week of "Dates" can be reached', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto('/journeys/regular/new');
    await setTextSize(page, 200);
    const repeats = page.getByRole('combobox', { name: 'Repeats' });
    await waitUntilHydrated(repeats);
    await repeats.click();
    await page.getByRole('option', { name: 'On dates I choose' }).click();
    const field = page.getByRole('button', { name: 'Dates', exact: true });
    await waitUntilHydrated(field);
    await field.click();
    const lastWeek = page.locator('[data-dates-dropdown] table tr').last().getByRole('button').first();
    await expect(lastWeek).toBeVisible();
    await scrollAway(field);
    await expect(lastWeek).toBeVisible();
    await lastWeek.scrollIntoViewIfNeeded();
    await expect(lastWeek).toBeInViewport({ ratio: 1 });
  });

  for (const [screen, viewport] of [
    ['a small phone', { width: 320, height: 568 }],
    ['a phone on its side', { width: 844, height: 390 }],
  ] as const) {
    test(`with 200% text on ${screen}, the arrow keys reach the end of the journey menu`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await gotoJourney(page);
      await setTextSize(page, 200);
      const button = page.getByRole('button', { name: 'More actions for this journey' });
      await waitUntilHydrated(button);
      await button.click();
      const items = page.getByRole('menuitem');
      await expect(items.first()).toBeFocused();
      const menu = await page.getByRole('menu').boundingBox();
      expect(menu!.height, 'the menu to be taller than the screen').toBeGreaterThan(viewport.height);
      for (let item = 1; item < (await items.count()); item++) {
        await page.keyboard.press('ArrowDown');
        await expect(items.nth(item)).toBeFocused();
      }
      await expect(button).not.toBeInViewport();
      const last = page.getByRole('menuitem', { name: 'Delete journey' });
      await expect(last).toBeFocused();
      await expect(last).toBeInViewport({ ratio: 1 });
      await page.keyboard.press('Enter');
      await expect(page.getByRole('dialog', { name: 'Delete this journey?' })).toBeVisible();
    });
  }

  for (const { path, open, dialogName, label } of ESCAPE_DIALOGS) {
    test(`${dialogName}: Escape closes the calendar, then the dialog`, async ({ page }) => {
      // "Track this journey again" shows its date once the routes have answered.
      await page.route(/\/api\/Journeys\/[^/]+\/repeat/, (route) => route.fulfill({ status: 500 }));
      await page.goto(path);
      if (path !== REGULAR_PATH) await page.waitForURL(/\/journeys\/j_/);
      for (const name of open) {
        const control = page
          .getByRole('button', { name, exact: true })
          .or(page.getByRole('menuitem', { name, exact: true }));
        if (name === open[0]) await waitUntilHydrated(control);
        await control.click();
      }
      const dialog = page.getByRole('dialog', { name: dialogName });
      // The real field, not the stand-in shown while its calendar loads.
      const field = dialog.locator('[data-dates-input]').and(dialog.getByLabel(label, { exact: true }));
      await waitUntilHydrated(field);
      const calendar = page.locator('[data-dates-dropdown] table');
      // The dialog takes focus as it opens, which would close a calendar opened before that.
      await expect(dialog.locator(':focus')).toHaveCount(1);
      await field.click();
      await expect(calendar).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(calendar).toHaveCount(0);
      await expect(field).toBeFocused();
      // Not merely on its way out: a closing dialog is still drawn while it fades.
      await page.waitForTimeout(400);
      await expect(dialog).toBeVisible();

      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    });
  }

  test('an empty station field takes no Escape of its own to close its dialog', async ({ page }) => {
    const dialog = await openAddALeg(page);
    const field = dialog.getByRole('combobox', { name: 'From station', exact: true });
    await field.fill('');
    await field.click();
    await expect(field).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('an empty TfL stop field takes no Escape of its own to close its dialog', async ({ page }) => {
    const dialog = await openAddALeg(page);
    await dialog.getByText('Tube, bus or walk', { exact: true }).click();
    const field = dialog.getByRole('combobox', { name: 'From (optional)', exact: true });
    await field.fill('');
    await field.click();
    await expect(field).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });

  test('an empty operator field of a custom line counts no list as open', async ({ page }) => {
    await page.goto('/lines/new');
    const field = page.getByRole('combobox', { name: 'Operators', exact: true });
    await waitUntilHydrated(field);
    await field.click();
    await expect(field).toHaveAttribute('aria-expanded', 'false');
    await field.pressSequentially('c2');
    await expect(page.getByRole('option').first()).toBeVisible();
    await expect(field).toHaveAttribute('aria-expanded', 'true');
  });

  test('an empty station list field takes no Escape of its own to close the filters', async ({ page }) => {
    await page.goto('/trains?station=KGX');
    await openFilters(page);
    const panel = page.getByRole('dialog', { name: 'Filters' });
    await panel.getByRole('button', { name: /Advanced options/ }).click();
    await expect(panel.getByRole('combobox', { name: 'Starts at' })).toBeVisible();
    await stopsMoving(page);
    const field = panel.getByRole('combobox', { name: 'Call at (in order)', exact: true });
    await field.click();
    await expect(field).toHaveAttribute('aria-expanded', 'false');
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  });

  for (const [name, isCalendar] of [
    ['Service date', true],
    ['From station', false],
  ] as const) {
    test(`in a dialog, what ${name} opens doesn't hang outside once it scrolls away`, async ({ page }) => {
      await page.setViewportSize({ width: 844, height: 390 });
      const dialog = await openAddALeg(page);
      const field = isCalendar
        ? // The real field, not the stand-in shown while its calendar loads.
          dialog.locator('[data-dates-input]').and(dialog.getByLabel(name, { exact: true }))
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
