import { test, expect, type Page } from '@playwright/test';
import type { TripPlanLeg, TripPlanResponse, TripPlanTransitLeg } from '../lib/types';
import { ITINERARY_DEFAULTS, SEGMENT_DEFAULTS, TRIP_PLAN_DEFAULTS } from '../test/apiDefaults';
import { scanPageBothSchemes } from './a11y-helpers';
import { journeyActionsButton } from './journeyActions';
import { cutText, largeTextProblems, setTextSize } from './narrow';
import { deleteJourney, logIn, londonTomorrow, SESSION_COOKIE } from './screenReaderFixtures';

// Saving a planned trip with no train (DS-1198): a walk to King's Cross St.
// Pancras, then the Victoria line of the seeded TfL network. `/Trips/plan`
// plans no Tube in this stack, so the plan is answered here; the save, the
// journey page and the Journeys list are the real api's. Each journey is
// deleted again.

const KINGS_CROSS = { id: '940GZZLUKSX', name: "King's Cross St. Pancras" };

/** `line` as the planner names it (`tfl:victoria`). */
function tubePlan(line: string): TripPlanResponse {
  const walk: TripPlanLeg = {
    kind: 'transfer',
    mode: 'WALK',
    originCrs: 'ZEA',
    destinationCrs: null,
    minutes: 4,
    transitWalk: { network: 'tfl', stop: KINGS_CROSS, towardsStop: true, walkMinutes: 2, estimated: true },
  };
  const ride: TripPlanTransitLeg = {
    kind: 'transit',
    network: 'tfl',
    serviceMode: 'tube',
    liveTracking: false,
    realtime: false,
    serviceDate: londonTomorrow(),
    scheduledDeparture: '09:09:00',
    scheduledArrival: '09:25:00',
    departureDayOffset: 0,
    arrivalDayOffset: 0,
    line: { id: line, name: 'Victoria', colour: '#1f97d4' },
    headsign: null,
    originCrs: null,
    destinationCrs: null,
    originStop: { ...KINGS_CROSS, platform: null },
    destinationStop: { id: '940GZZLUWWL', name: 'Walthamstow Central', platform: null },
    headwayMinutes: 4,
    notices: [],
  };
  return {
    ...TRIP_PLAN_DEFAULTS,
    segments: [
      {
        ...SEGMENT_DEFAULTS,
        originCrs: 'ZEA',
        destinationCrs: 'ZEC',
        itineraries: [
          { ...ITINERARY_DEFAULTS, legs: [walk, ride], changeCount: 0, totalDurationMinutes: 20, scheduledOnly: true },
        ],
      },
    ],
  };
}

async function planTubeTrip(page: Page, line: string) {
  await page.route('**/api/Trips/plan?*', (route) => route.fulfill({ json: tubePlan(line) }));
  await page.goto(`/plan?origin=ZEA&destination=ZEC&date=${londonTomorrow()}&departAfter=09:00`);
  await page.getByRole('button', { name: 'Find routes' }).click();
  const card = page.locator('[data-plan-entry]').first();
  // The card's stretched label covers its radio (a clickable card).
  await card.getByRole('radio').check({ force: true });
  await expect(page.getByRole('button', { name: 'Make this a regular journey' })).toHaveCount(0);
}

const notWiderThanThePage = async (page: Page, width: number) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

test.describe('saving a planned trip with no train', () => {
  test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to the seed session');

  for (const width of [320, 390, 1366]) {
    test(`saves it, and shows it on its page and in the list, at ${width}px`, async ({ page, context, request }) => {
      await page.setViewportSize({ width, height: 844 });
      await logIn(context);
      await planTubeTrip(page, 'tfl:victoria');
      await notWiderThanThePage(page, width);
      expect((await scanPageBothSchemes(page)).violations).toEqual([]);

      await page.getByRole('button', { name: 'Save this journey' }).click();
      const view = page.getByRole('link', { name: 'View journey' });
      await expect(view).toBeVisible();
      const href = (await view.getAttribute('href')) ?? '';
      try {
        const notice = page.getByRole('alert').filter({ hasText: 'Journey saved' });
        await expect(notice).toBeFocused();
        await expect(notice).toContainText("It has no train, so we can't track it live.");
        await expect(notice).not.toContainText('in the timetable');
        await expect(page.getByText("Tube: Victoria, King's Cross St. Pancras to Walthamstow Central")).toBeVisible();
        await notWiderThanThePage(page, width);
        expect((await scanPageBothSchemes(page)).violations).toEqual([]);

        await view.click();
        await expect(page).toHaveURL(/\/journeys\/j_/);
        // Its timetable link was kept.
        const ride = page.locator('[data-timetabled-leg]');
        await expect(ride.getByRole('link', { name: 'Victoria' })).toBeVisible();
        await expect(page.locator('#main-content')).not.toContainText(/needs a train|pick a train/i);
        await journeyActionsButton(page).click();
        await expect(page.getByRole('menuitem', { name: 'Delete journey' })).toBeVisible();
        await expect(page.getByRole('menuitem', { name: 'Make this a regular journey' })).toHaveCount(0);
        await page.keyboard.press('Escape');
        // The menu fades out; axe would find it outside any landmark.
        await expect(page.getByRole('menu')).toHaveCount(0);
        await notWiderThanThePage(page, width);
        expect((await scanPageBothSchemes(page)).violations).toEqual([]);

        await page.goto('/journeys');
        const row = page.getByRole('listitem').filter({ has: page.locator(`a[href="${href}"]`) });
        await expect(row.getByText('Planned', { exact: true })).toBeVisible();
      } finally {
        await deleteJourney(request, href.split('/').pop() ?? '');
      }
    });
  }

  test('says when the ride was saved without its timetable, at 320px with 200% text too', async ({
    page,
    context,
    request,
  }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await logIn(context);
    await planTubeTrip(page, 'tfl:e2e-no-such-line');
    await page.getByRole('button', { name: 'Save this journey' }).click();
    const view = page.getByRole('link', { name: 'View journey' });
    await expect(view).toBeVisible();
    const id = ((await view.getAttribute('href')) ?? '').split('/').pop() ?? '';
    try {
      const notice = page.getByRole('alert').filter({ hasText: 'Journey saved' });
      await expect(notice).toContainText(
        "We couldn't find your Victoria line ride from King's Cross St. Pancras in the timetable, so we can only show the times you planned for it.",
      );
      await expect(page.getByText("Tube: Victoria, King's Cross St. Pancras to Walthamstow Central")).toBeVisible();
      expect((await scanPageBothSchemes(page)).violations).toEqual([]);
      await setTextSize(page, 200);
      await expect(async () => {
        expect(await largeTextProblems(page)).toEqual([]);
        expect(await cutText(notice)).toEqual([]);
      }).toPass({ timeout: 5_000 });
    } finally {
      await deleteJourney(request, id);
    }
  });
});
