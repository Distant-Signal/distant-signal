import { test, expect, type Page } from '@playwright/test';
import { scanPageBothSchemes } from './a11y-helpers';
import { createMultiLegJourney, deleteJourney, logIn, SESSION_COOKIE } from './screenReaderFixtures';

// "Change train" on a leg: a train that leaves after the service date's
// midnight is listed with a note, and after a change on a leg that is not the
// last, an offer to re-check the later trains.
//
// The candidates and the pick are answered by the test: the seed has no
// published timetable for the candidates route to search (the same stand-in
// as screen-reader-tree.spec.ts), and the api's own candidates list is
// covered by its tests. The journey is real, made through the api on the
// seed's fixture trains, so the page, the later legs and their connection
// state are the real ones.

test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to the seed session');

const AFTER_MIDNIGHT = 'After midnight, still the same rail day';

interface Live {
  status: 'en_route' | 'cancelled';
  delayMinutes: number | null;
  delayProvisional: boolean;
  cancelled: boolean;
  cancelReason: string | null;
  lastReportedLocation: string | null;
}

const LATE_12: Live = {
  status: 'en_route',
  delayMinutes: 12,
  delayProvisional: false,
  cancelled: false,
  cancelReason: null,
  lastReportedLocation: null,
};

const CANCELLED: Live = {
  status: 'cancelled',
  delayMinutes: null,
  delayProvisional: false,
  cancelled: true,
  cancelReason: null,
  lastReportedLocation: null,
};

async function mockCandidatesAndPick(page: Page, lives: Record<string, Live> = {}): Promise<void> {
  const row = (uid: string, scheduled: string, arrival: string, dayOffset: number) => ({
    uid,
    scheduled,
    dayOffset,
    live: lives[uid] ?? null,
    predictedStart: null,
    destinationCrs: 'ZMB',
    originCrs: 'ZMA',
    destinationArrival: arrival,
    legOriginCrs: 'ZMA',
    legDestinationCrs: 'ZMB',
    legDestinationArrival: arrival,
    legDestinationArrivalDayOffset: dayOffset,
    operator: null,
  });
  await page.route(/\/api\/Journeys\/[^/]+\/legs\/[^/]+\/candidates/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        results: [
          row('E2EMJ1', '09:00', '09:40', 0),
          row('E2EMJ2', '09:30', '10:10', 0),
          row('E2EMJ4', '00:20', '01:00', 1),
        ],
        nextCursor: null,
        earlier: [],
      }),
    }),
  );
  await page.route(/\/api\/Journeys\/[^/]+\/legs\/[^/]+\/train$/, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
  );
}

test.describe('later trains and the re-check offer', () => {
  test('notes a train after midnight, offers a re-check after a change, and has no axe violations', async ({
    page,
    context,
    request,
  }) => {
    await logIn(context);
    const id = await createMultiLegJourney(request, 'E2E later trains');
    try {
      await mockCandidatesAndPick(page);
      await page.goto(`/journeys/${id}`);
      await page
        .locator('[id^="leg-l_"]')
        .first()
        .getByRole('button', { name: /^Change train/ })
        .click();
      const picker = page.locator('[id^="leg-l_"]:visible').first();
      await expect(picker.getByText(AFTER_MIDNIGHT)).toHaveCount(1);

      // Picking a train refreshes the page, which keeps its title throughout
      // (next.config.mjs, `htmlLimitedBots`).
      await page.evaluate(() => {
        new MutationObserver(() => {
          if (!document.title) document.documentElement.dataset.lostTitle = 'true';
        }).observe(document.head, { childList: true, subtree: true, characterData: true });
      });
      await picker.getByRole('button', { name: /^Track this train: 09:30/ }).click();
      const offer = page.getByRole('status').filter({ hasText: 'Train changed' });
      await expect(offer).toBeVisible();
      await expect(offer.getByRole('button', { name: 'Re-check the rest of your journey' })).toBeVisible();
      const results = await scanPageBothSchemes(page);
      expect(results.violations).toEqual([]);

      await offer.getByRole('button', { name: 'Dismiss' }).click();
      await expect(page.getByText('Train changed')).toHaveCount(0);
      await expect(page.locator('html')).not.toHaveAttribute('data-lost-title');
    } finally {
      await deleteJourney(request, id);
    }
  });

  test('shows a late train as expected and will not pick a cancelled one, with no axe violations', async ({
    page,
    context,
    request,
  }) => {
    await logIn(context);
    const id = await createMultiLegJourney(request, 'E2E live candidates');
    try {
      await mockCandidatesAndPick(page, { E2EMJ2: LATE_12, E2EMJ4: CANCELLED });
      await page.goto(`/journeys/${id}`);
      await page
        .locator('[id^="leg-l_"]')
        .first()
        .getByRole('button', { name: /^Change train/ })
        .click();
      const picker = page.locator('[id^="leg-l_"]:visible').first();
      await expect(picker.getByText('Expected 09:42, arriving 10:22')).toHaveCount(1);
      await expect(picker.getByRole('button', { name: /^Track this train: 09:30/ })).toBeEnabled();
      await expect(picker.getByRole('button', { name: /^Track this train: 00:20/ })).toBeDisabled();
      const results = await scanPageBothSchemes(page);
      expect(results.violations).toEqual([]);
    } finally {
      await deleteJourney(request, id);
    }
  });
});
