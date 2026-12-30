import { test, expect } from '@playwright/test';
import { waitUntilHydrated } from './a11y-helpers';
import { FRIEND_SESSION_COOKIE, logInAs } from './missFixtures';
import { SAME_ORIGIN_HEADERS } from './sameOrigin';

// "Skip next" on /journeys/regular, then its refresh failing: Next.js loads the
// whole page again, and "Undo" has to survive that (lib/keptSkip.ts). The rest
// of "Skip next" is in regular-journeys.spec.ts.

test.use({ extraHTTPHeaders: SAME_ORIGIN_HEADERS });

const made: string[] = [];
test.afterEach(async ({ page }) => {
  for (const path of made.splice(0)) await page.request.delete(path);
});

test('a skip can still be undone when the refresh after it fails', async ({ page, context }) => {
  await logInAs(context, FRIEND_SESSION_COOKIE);
  const created = await page.request.post('/api/JourneyTemplates', {
    data: {
      mode: 'plan',
      originCrs: 'KGX',
      destinationCrs: 'EUS',
      target: { kind: 'depart_after', time: '05:45', dayOffset: 0 },
      usualItinerary: { legs: [{ trainUid: 'W90951', originCrs: 'KGX', destinationCrs: 'EUS', departs: '05:50' }] },
      daysOfWeek: 127,
      skipBankHolidays: false,
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { templatePublicId: templateId } = (await created.json()) as { templatePublicId: string };
  made.push(`/api/JourneyTemplates/${templateId}`);
  const skipped = async () => {
    const detail = await page.request.get(`/api/JourneyTemplates/${templateId}`);
    return ((await detail.json()) as { skippedDates: string[] }).skippedDates;
  };

  await page.goto(`/journeys/regular/${templateId}`);
  const skipNext = page.getByRole('button', { name: 'Skip next' });
  await waitUntilHydrated(skipNext);
  await skipNext.click();

  // Fails the refresh, and only it: the reload after it is not a refresh.
  let failed = 0;
  await page.route(`**/journeys/regular/${templateId}?_rsc=*`, async (route) => {
    failed += 1;
    await route.abort('connectionreset');
  });
  const reloaded = page.waitForEvent('load');
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /^Skip \d/ })
    .click();
  await reloaded;
  expect(failed).toBeGreaterThan(0);
  await page.unroute(`**/journeys/regular/${templateId}?_rsc=*`);

  await expect(page.getByText(/^Skipped \d{1,2} [A-Z][a-z]{2} \d{4}\.$/)).toBeVisible();
  expect(await skipped()).toHaveLength(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(skipNext).toBeVisible();
  await expect.poll(skipped).toEqual([]);
});
