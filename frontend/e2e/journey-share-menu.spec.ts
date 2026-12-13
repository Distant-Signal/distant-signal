import { test, expect, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { AXE_TAGS } from './a11y-helpers';
import { SAME_ORIGIN_HEADERS } from './sameOrigin';

test.use({ extraHTTPHeaders: SAME_ORIGIN_HEADERS });

// The journey share menu lists the groups a journey is already shared with
// and unshares them (components/JourneyGroupSection.tsx). Each test makes its
// own throwaway journey through the api (one walk, which needs no timetable)
// and shares it with the seed's group, in which the seed's owner is a member.
// Runs against the seeded e2e stack, logged in as the seed's owner.

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
const HEADERS = { cookie: `distant_signal_session=${SESSION_COOKIE}` };
const GROUP_ID = 'fixture-group-1';
const GROUP_NAME = 'Fixture Family';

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

async function createJourney(request: APIRequestContext, name: string): Promise<string> {
  const created = await request.post('/api/Journeys', {
    headers: HEADERS,
    data: {
      customName: name,
      leg: {
        mode: 'untracked',
        transitMode: 'walk',
        originName: 'Islington',
        destinationName: 'Angel',
        plannedDeparture: fromNow(60 * 24 * 7),
        plannedArrival: fromNow(60 * 24 * 7 + 20),
      },
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  return ((await created.json()) as { journeyPublicId: string }).journeyPublicId;
}

async function sharedWith(request: APIRequestContext, id: string): Promise<string[]> {
  const response = await request.get(`/api/Journeys/${id}`, { headers: HEADERS });
  expect(response.ok()).toBe(true);
  const body = (await response.json()) as { sharedWithGroups: { id: string }[] };
  return body.sharedWithGroups.map((group) => group.id);
}

async function openShareMenu(page: Page, id: string) {
  await page.goto(`/journeys/${id}`);
  await page.getByRole('button', { name: 'Share this journey', exact: true }).click();
  return page.getByRole('dialog', { name: 'Share this journey' });
}

async function expectAxeClean(page: Page) {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('[role="dialog"]').analyze();
    expect(results.violations, colorScheme).toEqual([]);
  }
}

test.describe('the journey share menu and groups (logged in)', () => {
  test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to the seed session');

  let journeyId: string | null = null;

  test.beforeEach(async ({ context, request }) => {
    await logIn(context);
    journeyId = await createJourney(request, 'Share menu fixture');
  });

  test.afterEach(async ({ request }) => {
    if (journeyId === null) return;
    await request.delete(`/api/Journeys/${journeyId}`, { headers: HEADERS });
    journeyId = null;
  });

  test('offers the group, then lists it as shared with Unshare, and unsharing offers it again', async ({
    page,
    request,
  }) => {
    const dialog = await openShareMenu(page, journeyId!);
    expect(await sharedWith(request, journeyId!)).toEqual([]);
    await expect(dialog.getByRole('heading', { name: 'Shared with' })).toHaveCount(0);

    await dialog.getByLabel('Group', { exact: true }).click();
    await page.getByRole('option', { name: GROUP_NAME }).click();
    await dialog.getByRole('button', { name: 'Share', exact: true }).click();

    await expect(dialog.getByRole('status')).toContainText(`Added to ${GROUP_NAME}.`);
    await expect(dialog.getByRole('button', { name: `Unshare with ${GROUP_NAME}` })).toBeVisible();
    // Every group is now shared with, so there is no picker.
    await expect(dialog.getByText('Shared with all your groups.')).toBeVisible();
    await expect(dialog.getByLabel('Group', { exact: true })).toHaveCount(0);
    expect(await sharedWith(request, journeyId!)).toEqual([GROUP_ID]);
    await expectAxeClean(page);

    // The api, not the optimistic row, is what a reload shows.
    await page.reload();
    await page.getByRole('button', { name: 'Share this journey', exact: true }).click();
    await expect(dialog.getByRole('button', { name: `Unshare with ${GROUP_NAME}` })).toBeVisible();

    await dialog.getByRole('button', { name: `Unshare with ${GROUP_NAME}` }).click();
    await expect(dialog.getByRole('status')).toContainText(`Stopped sharing with ${GROUP_NAME}.`);
    await expect(dialog.getByRole('button', { name: `Unshare with ${GROUP_NAME}` })).toHaveCount(0);
    await expect(dialog.getByLabel('Group', { exact: true })).toBeVisible();
    expect(await sharedWith(request, journeyId!)).toEqual([]);
    await expectAxeClean(page);
  });

  test('puts the group back when the unshare request fails', async ({ page, request }) => {
    const share = await request.post(`/api/groups/${GROUP_ID}/journeys`, {
      headers: HEADERS,
      data: { journeyId },
    });
    expect(share.ok()).toBe(true);
    const dialog = await openShareMenu(page, journeyId!);
    await page.route(`**/api/groups/${GROUP_ID}/journeys/*`, (route) => route.fulfill({ status: 500, body: 'boom' }));

    await dialog.getByRole('button', { name: `Unshare with ${GROUP_NAME}` }).click();

    await expect(dialog.getByRole('alert')).toContainText("Couldn't unshare this journey.");
    await expect(dialog.getByRole('button', { name: `Unshare with ${GROUP_NAME}` })).toBeVisible();
    expect(await sharedWith(request, journeyId!)).toEqual([GROUP_ID]);
  });
});
