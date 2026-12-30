import { test, expect, type APIRequestContext, type BrowserContext } from '@playwright/test';
import { SAME_ORIGIN_HEADERS } from './sameOrigin';
import { chooseJourneyAction } from './journeyActions';

test.use({ extraHTTPHeaders: SAME_ORIGIN_HEADERS });

// Deleting a journey waits 10 seconds before the DELETE is sent, so it can
// be undone (components/PendingDeleteToasts.tsx, lib/pendingDeletes.ts).
// Each test makes its own throwaway journey through the api (one walk, which
// needs no timetable), deletes it through the page and checks what the api
// still holds. Runs against the seeded e2e stack, logged in as the seed's
// owner.

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
const HEADERS = { cookie: `distant_signal_session=${SESSION_COOKIE}` };

async function logIn(context: BrowserContext) {
  const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
  await context.addCookies([
    {
      name: 'distant_signal_session',
      value: SESSION_COOKIE ?? '',
      domain: base.hostname,
      path: '/',
      expires: -1,
      httpOnly: true,
      secure: base.protocol === 'https:',
      sameSite: 'Lax',
    },
  ]);
}

const fromNow = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

const walk = () => ({
  mode: 'untracked',
  transitMode: 'walk',
  originName: 'Islington',
  destinationName: 'Angel',
  plannedDeparture: fromNow(60 * 24 * 7),
  plannedArrival: fromNow(60 * 24 * 7 + 20),
});

async function createJourney(request: APIRequestContext, name: string, leg: object = walk()): Promise<string> {
  const created = await request.post('/api/Journeys', { headers: HEADERS, data: { customName: name, leg } });
  expect(created.ok(), await created.text()).toBe(true);
  return ((await created.json()) as { journeyPublicId: string }).journeyPublicId;
}

const status = async (request: APIRequestContext, id: string) =>
  (await request.get(`/api/Journeys/${id}`, { headers: HEADERS })).status();

async function confirmDelete(page: import('@playwright/test').Page, id: string) {
  await page.goto(`/journeys/${id}`);
  await chooseJourneyAction(page, 'Delete journey');
  await expect(page.getByRole('dialog')).toContainText('You can undo for a few seconds');
  await page.getByRole('button', { name: 'Confirm delete journey' }).click();
  // Shown at once, on this page, for ten seconds: looked for first, as
  // /journeys can take longer than that to load on a busy runner.
  await expect(page.getByRole('status', { name: 'Notifications' })).toContainText('Journey deleted');
  await expect(page).toHaveURL(/\/journeys$/);
}

test.describe('undoing a journey delete (logged in)', () => {
  test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to the seed session');

  let journeyId: string | null = null;
  const others: string[] = [];

  test.beforeEach(async ({ context }) => {
    await logIn(context);
  });

  test.afterEach(async ({ request }) => {
    for (const id of others.splice(0)) await request.delete(`/api/Journeys/${id}`, { headers: HEADERS });
    if (journeyId === null) return;
    await request.delete(`/api/Journeys/${journeyId}`, { headers: HEADERS });
    journeyId = null;
  });

  test('Undo keeps the journey: nothing is sent, and it stays after the window', async ({ page, request }) => {
    const name = 'E2E undo me';
    journeyId = await createJourney(request, name);
    await confirmDelete(page, journeyId);
    await expect(page.getByRole('link', { name })).toHaveCount(0);
    expect(await status(request, journeyId)).toBe(200);

    await page.getByRole('button', { name: 'Undo: Journey deleted' }).click();
    await expect(page.getByRole('link', { name })).toBeVisible();
    await page.waitForTimeout(11_000);
    expect(await status(request, journeyId)).toBe(200);
  });

  test('without Undo the DELETE is sent once the window has passed', async ({ page, request }) => {
    journeyId = await createJourney(request, 'E2E let it go');
    await confirmDelete(page, journeyId);
    expect(await status(request, journeyId)).toBe(200);
    await expect.poll(() => status(request, journeyId as string), { timeout: 20_000 }).toBe(404);
    await expect(page.getByText('Journey deleted')).toHaveCount(0);
  });

  test('leaving the page sends the DELETE at once', async ({ page, request }) => {
    journeyId = await createJourney(request, 'E2E leave the page');
    await confirmDelete(page, journeyId);
    // A full navigation fires pagehide, well inside the 10 seconds.
    await page.goto('/privacy');
    // Chromium drops some of these: then this page sends it again once its
    // scripts have run, which on a busy runner can take over five seconds.
    await expect.poll(() => status(request, journeyId as string), { timeout: 15_000 }).toBe(404);
  });

  test.describe('when the browser drops the DELETE', () => {
    // It would serve the scripts the test blocks.
    test.use({ serviceWorkers: 'block' });

    test('a DELETE the browser dropped is sent by the next page, which never shows the journey', async ({
      page,
      request,
    }) => {
      journeyId = await createJourney(request, 'E2E dropped on leaving');
      const row = page.locator(`main a[href="/journeys/${journeyId}"]`);
      // What Chromium sometimes does with a request made as the page goes.
      await page.addInitScript(() => {
        const send = window.fetch;
        window.fetch = (input, init) =>
          init?.keepalive && init.method === 'DELETE' ? new Promise(() => {}) : send(input, init);
      });
      await confirmDelete(page, journeyId);

      // With no JavaScript yet, the server's list has it, but hidden.
      await page.route('**/_next/static/**/*.js', (route) => route.abort());
      await page.goto('/journeys');
      await expect(row).toHaveCount(1);
      await expect(row).toBeHidden();
      expect(await status(request, journeyId)).toBe(200);

      await page.unroute('**/_next/static/**/*.js');
      await page.goto('/journeys');
      await expect(row).toBeHidden();
      await expect.poll(() => status(request, journeyId as string), { timeout: 5_000 }).toBe(404);
      await expect(page.getByRole('alert').filter({ hasText: "Couldn't" })).toHaveCount(0);
      await expect
        .poll(() => page.evaluate(() => sessionStorage.getItem('ds-unfinished-deletes')))
        .toMatch(/^\[\{[^}]*"done":true\}\]$/);
    });

    test('a dropped "Stop tracking" of a train that a journey keeps leaves a newer tracking alone', async ({
      page,
      request,
    }) => {
      // Nobody else's, as every project logs in as the same visitor.
      const trainUid = Math.random().toString(36).slice(2, 8).toUpperCase().padEnd(6, '0');
      const train = { mode: 'knownTrain', trainUid, serviceDate: fromNow(60 * 24 * 7).slice(0, 10) };
      const bigger = await createJourney(request, 'E2E keeps the train');
      others.push(bigger);
      const added = await request.post(`/api/Journeys/${bigger}/legs`, { headers: HEADERS, data: train });
      expect(added.ok(), await added.text()).toBe(true);
      const own = await createJourney(request, 'E2E stopped', train);
      others.push(own);
      const tracked = async () => {
        const mine = await request.get('/api/Train/mine', { headers: HEADERS });
        const trains = (await mine.json()) as {
          publicId: string;
          trainUid: string;
          singleLegJourneyPublicIds: string[];
        }[];
        return trains.find((item) => item.trainUid === trainUid);
      };
      const before = await tracked();
      expect(before?.singleLegJourneyPublicIds).toEqual([own]);

      await page.addInitScript(() => {
        const send = window.fetch;
        window.fetch = (input, init) =>
          init?.keepalive && init.method === 'DELETE' ? new Promise(() => {}) : send(input, init);
      });
      await page.goto(`/train/by-id/${before?.publicId}`);
      await page.getByRole('button', { name: 'Stop tracking' }).click();
      await page.getByRole('button', { name: 'Confirm stop tracking' }).click();
      await expect(page.getByRole('status', { name: 'Notifications' })).toContainText('Stopped tracking this train');
      await expect(page).toHaveURL(/\/journeys$/);

      // Tracked again before the next page: the same train id.
      const newer = await createJourney(request, 'E2E tracked again', train);
      others.push(newer);
      await page.goto('/privacy');
      await expect.poll(() => status(request, own), { timeout: 15_000 }).toBe(404);
      await expect(page.getByRole('status', { name: 'Notifications' })).toContainText('This train is still tracked');
      expect(await tracked()).toMatchObject({ publicId: before?.publicId, singleLegJourneyPublicIds: [newer] });
    });
  });
});
