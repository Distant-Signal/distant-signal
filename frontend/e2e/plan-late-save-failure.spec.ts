import { test, expect } from '@playwright/test';
import type { TripPlanResponse } from '../lib/types';
import { ITINERARY_DEFAULTS, SEGMENT_DEFAULTS, TRIP_PLAN_DEFAULTS, plannedTrainLeg } from '../test/apiDefaults';
import { scanPageBothSchemes } from './a11y-helpers';
import { cutText, largeTextProblems, setTextSize } from './narrow';

// A save that fails after another route is chosen (DS-1203). The plan and
// the save are answered here: the answer has to come late.

const route = (uid: string, departs: string, arrives: string) => ({
  ...ITINERARY_DEFAULTS,
  legs: [
    plannedTrainLeg({
      trainUid: uid,
      serviceDate: '2026-09-17',
      originCrs: 'ZEA',
      destinationCrs: 'ZEC',
      scheduledDeparture: `${departs}:00`,
      scheduledArrival: `${arrives}:00`,
    }),
  ],
  changeCount: 0,
  totalDurationMinutes: 50,
});
const PLAN: TripPlanResponse = {
  ...TRIP_PLAN_DEFAULTS,
  segments: [
    {
      ...SEGMENT_DEFAULTS,
      originCrs: 'ZEA',
      destinationCrs: 'ZEC',
      itineraries: [route('Z00001', '10:15', '11:05'), route('Z00002', '10:45', '11:35')],
    },
  ],
};

for (const [width, percent] of [
  [320, 200],
  [390, 100],
  [1366, 100],
] as const) {
  test(`names the earlier route, at ${width}px with ${percent}% text`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.route('**/api/Trips/plan?*', (r) => r.fulfill({ json: PLAN }));
    await page.route('**/api/stations?*', (r) => {
      const code = (new URL(r.request().url()).searchParams.get('q') ?? '').toUpperCase();
      return r.fulfill({ json: [{ code, name: code === 'ZEA' ? 'Eastmere Junction' : 'Westmere' }] });
    });
    let answer = () => {};
    const chosenAnother = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/api/Journeys/itinerary', async (r) => {
      await chosenAnother;
      await r.fulfill({ status: 503, body: '' });
    });
    await page.goto('/plan?origin=ZEA&destination=ZEC&date=2026-09-17&departAfter=10:00');
    await page.getByRole('button', { name: 'Find routes' }).click();
    const cards = page.locator('[data-plan-entry]');
    // The card's stretched label covers its radio (a clickable card).
    await cards.nth(0).getByRole('radio').check({ force: true });
    await expect(cards.nth(0).locator('[data-departure-details]')).toContainText('Eastmere Junction');
    await page.getByRole('button', { name: 'Track this journey' }).click();
    const second = cards.nth(1).getByRole('radio');
    await second.check({ force: true });
    await second.focus();
    answer();

    const alert = page.getByRole('alert').filter({ hasText: 'you chose before' });
    await expect(alert).toContainText(
      "Couldn't track the route you chose before, the 10:15 from Eastmere Junction, arriving 11:05",
    );
    await expect(alert).toContainText('It may have been saved anyway. Check your journeys');
    await expect(alert.getByRole('link', { name: /^your journeys/ })).toHaveAttribute('target', '_blank');
    await expect(second).toBeFocused();
    // The save is over, so nothing it disabled stays so.
    await expect(page.getByRole('radio', { name: 'I know my route' })).toBeEnabled();
    expect((await scanPageBothSchemes(page)).violations).toEqual([]);
    await setTextSize(page, percent);
    await expect(async () => {
      expect(await largeTextProblems(page)).toEqual([]);
      expect(await cutText(alert)).toEqual([]);
    }).toPass({ timeout: 5_000 });

    // Chosen again, it is the ordinary error.
    await cards.nth(0).getByRole('radio').check({ force: true });
    await expect(alert).toHaveCount(0);
    await expect(page.getByText("Couldn't track this journey. Try again.")).toBeVisible();
  });
}
