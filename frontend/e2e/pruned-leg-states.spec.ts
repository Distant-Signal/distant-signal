import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { scanPageBothSchemes } from './a11y-helpers';
import { asUser, logInAs } from './missFixtures';

// Journey legs whose train has been pruned (DS-648, DS-638) on the seed's
// `fixture-pruned` journeys (seed.sql, "Pruned train legs"), against the real
// api. The seed leaves the database as ds-workers' retention does after
// about 30 days (no `trains` row, so `trains_id` is NULL) and as the api's
// hourly sweep leaves the leg (`journey_legs.final_*`):
//
//  - 900501: a copy of the train's timetable and its recorded outcome
//    (`trainDetail: "snapshot"`, arrived 7 minutes late);
//  - 900502: a copy with no outcome (a snapshot, "No live record");
//  - 900503: no copy and no outcome (`trainDetail: "unavailable"`, "No live
//    record", and nothing "waiting for its first movement report" for a leg
//    from months ago).
//
// Run at a desktop, a phone and a 320px width (the reflow floor). Needs that
// seed, as CI's e2e job has it.

const PRUNED_SESSION_COOKIE = 'fixture-pruned-session-token-0123456789abcdef';
const publicId = (id: number) => `j_${id.toString(16).padStart(32, '0')}`;
const OUTCOME_JOURNEY = publicId(900501);
const TIMETABLE_JOURNEY = publicId(900502);
const NO_RECORD_JOURNEY = publicId(900503);

const KEPT_NOTE = 'Live details for this train are no longer kept.';
const TIMETABLE_NOTE = 'The booked timetable is shown.';
const WAITING = /Waiting for its first movement report|Matched to a timetabled train/;

interface ApiLeg {
  trainDetail?: string | null;
  snapshotAt?: string | null;
  trackedTrainState?: {
    trainUid?: string | null;
    status?: string | null;
    delayMinutes?: number | null;
    journeyStops?: { tiploc: string }[] | null;
  } | null;
}

async function apiLeg(request: APIRequestContext, id: string): Promise<ApiLeg> {
  const response = await request.get(`/api/Journeys/${id}`, { headers: asUser(PRUNED_SESSION_COOKIE) });
  expect(response.status(), `the api serves journey ${id}`).toBe(200);
  const body = (await response.json()) as { legs: ApiLeg[] };
  const leg = body.legs[0];
  expect(leg, 'the journey has its leg').toBeDefined();
  return leg as ApiLeg;
}

async function expectNoHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'the page scrolls sideways').toBeLessThanOrEqual(1);
}

const VIEWPORTS = [
  { name: 'desktop', viewport: { width: 1366, height: 900 } },
  { name: 'phone', viewport: { width: 390, height: 844 } },
  { name: 'reflow floor', viewport: { width: 320, height: 640 } },
] as const;

for (const { name, viewport } of VIEWPORTS) {
  test.describe(`pruned legs, ${name}`, () => {
    test.use({ viewport });

    test.beforeEach(async ({ context }) => {
      await logInAs(context, PRUNED_SESSION_COOKIE);
    });

    test('a leg with a kept copy shows its timetable and outcome', async ({ page, request }) => {
      const leg = await apiLeg(request, OUTCOME_JOURNEY);
      expect(leg.trainDetail, 'the api serves the leg from its own copy').toBe('snapshot');
      expect(typeof leg.snapshotAt, 'and says when it was written').toBe('string');
      expect(leg.trackedTrainState?.trainUid).toBe('E2EPR1');
      expect(leg.trackedTrainState?.status).toBe('completed');
      expect(leg.trackedTrainState?.delayMinutes).toBe(7);
      expect(leg.trackedTrainState?.journeyStops?.map((stop) => stop.tiploc)).toEqual(['E2EPRA', 'E2EPRM', 'E2EPRB']);

      await page.goto(`/journeys/${OUTCOME_JOURNEY}`);
      const main = page.locator('#main-content');
      await expect(main.getByText(KEPT_NOTE)).toBeVisible();
      await expect(main.getByText(TIMETABLE_NOTE)).toBeVisible();
      // The api says the passenger arrived (DS-952): the leg reads its final delay.
      await expect(main.getByText('Arrived 7 min late')).toBeVisible();
      await expect(main.getByText('Final delay:')).toHaveCount(0);
      await expect(main.getByText('Fixture Millbank').first()).toBeVisible();
      await expect(main.getByText(WAITING)).toHaveCount(0);
      // The outcome is recorded, so the leg is not "no record".
      await expect(main.getByText('No live record')).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    });

    test('a leg with a copy but no outcome reads "No live record"', async ({ page, request }) => {
      const leg = await apiLeg(request, TIMETABLE_JOURNEY);
      expect(leg.trainDetail).toBe('snapshot');
      expect(leg.trackedTrainState?.status ?? null, 'no outcome was recorded').toBeNull();
      expect(leg.trackedTrainState?.delayMinutes ?? null).toBeNull();

      await page.goto(`/journeys/${TIMETABLE_JOURNEY}`);
      const main = page.locator('#main-content');
      await expect(main.getByText(KEPT_NOTE)).toBeVisible();
      await expect(main.getByText(TIMETABLE_NOTE)).toBeVisible();
      await expect(main.getByText('Fixture Millbank').first()).toBeVisible();
      await expect(main.getByText('No live record').first()).toBeVisible();
      // Nothing is invented: no arrival, no delay and no waiting.
      await expect(main.getByText(/This train arrived/)).toHaveCount(0);
      await expect(main.getByText('Final delay:')).toHaveCount(0);
      await expect(main.getByText(WAITING)).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    });

    test('a leg with no copy and no outcome is unavailable and waits for nothing', async ({ page, request }) => {
      const leg = await apiLeg(request, NO_RECORD_JOURNEY);
      expect(leg.trainDetail, 'the api says the detail is gone').toBe('unavailable');
      expect(leg.snapshotAt ?? null).toBeNull();
      expect(leg.trackedTrainState?.trainUid ?? null).toBeNull();

      await page.goto(`/journeys/${NO_RECORD_JOURNEY}`);
      const main = page.locator('#main-content');
      await expect(main.getByText(KEPT_NOTE)).toBeVisible();
      await expect(main.getByText(TIMETABLE_NOTE)).toHaveCount(0);
      await expect(main.getByText('No live record').first()).toBeVisible();
      await expect(main.getByText('Fixture Millbank')).toHaveCount(0);
      await expect(main.getByText(/This train arrived/)).toHaveCount(0);
      await expect(main.getByText(WAITING)).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    });

    test('the journeys list summarises each pruned journey by what it kept', async ({ page }) => {
      await page.goto('/journeys');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      for (const journey of ['Fixture kept outcome', 'Fixture kept timetable', 'Fixture no record']) {
        await expect(page.getByText(journey).first()).toBeVisible();
      }
      // Two of the three kept no outcome.
      await expect(page.getByText('No live record').first()).toBeVisible();
      await expect(page.getByText(WAITING)).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    });

    test("the train page shows the viewer's kept copy and nothing live", async ({ page }) => {
      await page.goto('/train/E2EPR1/2026-08-12');
      const main = page.locator('#main-content');
      await expect(main.getByText(KEPT_NOTE)).toBeVisible();
      await expect(main.getByText(TIMETABLE_NOTE)).toBeVisible();
      await expect(main.getByText(/This train arrived/)).toBeVisible();
      await expect(main.getByText('Fixture Millbank').first()).toBeVisible();
      // No live board: nothing here refreshes or is shared.
      await expect(main.getByText(/refreshes every/)).toHaveCount(0);
      await expect(main.getByRole('button', { name: /^Share/ })).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    });

    test('axe finds nothing on the pruned pages in either scheme', async ({ page }) => {
      for (const path of [
        `/journeys/${OUTCOME_JOURNEY}`,
        `/journeys/${TIMETABLE_JOURNEY}`,
        `/journeys/${NO_RECORD_JOURNEY}`,
        '/journeys',
        '/train/E2EPR1/2026-08-12',
      ]) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        const { violations } = await scanPageBothSchemes(page);
        expect(
          violations.map((v) => `${path} ${v.scheme}: ${v.id}`),
          path,
        ).toEqual([]);
      }
    });
  });
}

test.describe('the pruned train page for someone who cannot read the leg', () => {
  test('shows nothing of the private copy', async ({ page }) => {
    // Anonymous: the copy is the journey owner's (and who it is shared with).
    await page.goto('/train/E2EPR1/2026-08-12');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText(KEPT_NOTE)).toHaveCount(0);
    await expect(page.getByText('Fixture Millbank')).toHaveCount(0);
  });
});
