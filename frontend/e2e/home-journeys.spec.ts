import { test, expect, type APIRequestContext, type BrowserContext } from '@playwright/test';
import { REFRESH_INTERVAL_MS } from '../lib/refresh';
import { scanPage, sessionState } from './a11y-helpers';
import { SAME_ORIGIN_HEADERS } from './sameOrigin';

test.use({ extraHTTPHeaders: SAME_ORIGIN_HEADERS });

// The logged-in home page's journey sections: "Current journey" for the
// journey under way, and "Upcoming journeys" for the ones still to come; a
// train tracked on its own is a one-leg journey in them, and there is no
// "Tracked trains" list. The page renders on the
// server from the api, so this runs against the seeded e2e stack
// (frontend/e2e/fixtures/seed.sql), logged in as the seed's owner, whose
// 2099 journey "Fixture door to door" is always upcoming.
//
// A journey under way needs times around the server's own now, which a
// fixed seed can't give, so the test makes one through the api (a walk and
// a Tube ride, which need no timetable) and deletes it afterwards.

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
const CURRENT_NAME = 'E2E journey under way';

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

function untrackedLeg(mode: string, from: string, to: string, departIn: number, arriveIn: number) {
  return {
    mode: 'untracked',
    transitMode: mode,
    originName: from,
    destinationName: to,
    plannedDeparture: fromNow(departIn),
    plannedArrival: fromNow(arriveIn),
  };
}

/** A walk under way now, then a Tube ride: returns the journey's id.
 * Named per test, so a leftover from a failed run can't be mistaken for
 * this one. */
async function createJourneyUnderWay(request: APIRequestContext, name: string): Promise<string> {
  const headers = { cookie: `distant_signal_session=${SESSION_COOKIE}` };
  const created = await request.post('/api/Journeys', {
    headers,
    data: { customName: name, leg: untrackedLeg('walk', 'Islington', 'Angel', -10, 20) },
  });
  expect(created.ok(), await created.text()).toBe(true);
  const { journeyPublicId: journeyId } = (await created.json()) as { journeyPublicId: string };
  const added = await request.post(`/api/Journeys/${journeyId}/legs`, {
    headers,
    data: { ...untrackedLeg('tube', 'Angel', 'Bank', 25, 45), lineName: 'Northern line' },
  });
  expect(added.ok(), await added.text()).toBe(true);
  return journeyId;
}

test.describe('home page journeys (logged in)', () => {
  test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to the seed session');
  // One at a time: each test's journey would otherwise be under way during
  // the other's, and show as "Also in progress" there.
  test.describe.configure({ mode: 'serial' });

  let journeyId: string | null = null;

  test.beforeEach(async ({ context }) => {
    await logIn(context);
  });

  test.afterEach(async ({ request }) => {
    if (journeyId === null) return;
    await request.delete(`/api/Journeys/${journeyId}`, {
      headers: { cookie: `distant_signal_session=${SESSION_COOKIE}` },
    });
    journeyId = null;
  });

  test('the journey page shows the leave-by, with no Change on another day', async ({ page }) => {
    await page.goto(`/journeys/${process.env.E2E_JOURNEY_ID ?? '1'}`);
    await expect(page.getByText('Leave by 06:20')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Change', exact: true })).toHaveCount(0);
  });

  test('upcoming journeys lead the page, with no Tracked trains list', async ({ page }) => {
    await page.goto('/');
    const upcoming = page.getByRole('region', { name: 'Upcoming journeys' });
    await expect(upcoming.getByRole('link', { name: /Fixture door to door/ })).toBeVisible();
    // Its ten minutes to the start give it a leave-by (regular journeys
    // design §5.4), counting down until then.
    await expect(upcoming.getByText('Leave by 06:20')).toBeVisible();
    await expect(upcoming.getByText(/^in \d+ (h|min)\b/)).toBeVisible();
    await expect(upcoming.getByRole('link', { name: 'View all' })).toHaveAttribute('href', '/journeys');
    await expect(page.getByRole('heading', { name: 'Tracked trains' })).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Home');
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`a journey under way is the current journey (${colorScheme})`, async ({ page, request }) => {
      await page.emulateMedia({ colorScheme });
      const name = `${CURRENT_NAME} (${colorScheme})`;
      journeyId = await createJourneyUnderWay(request, name);
      await page.goto('/');

      const current = page.getByRole('region', { name: 'Current journey' });
      // The card's link is named by the journey's name alone; the facts
      // are elsewhere in the card.
      const card = current
        .locator('[data-clickable-card]')
        .filter({ has: page.getByRole('link', { name, exact: true }) });
      const link = card.getByRole('link', { name, exact: true });
      await expect(card).toBeVisible();
      await expect(card).toContainText('Now, leg 1 of 2');
      await expect(card).toContainText('Walk, Islington to Angel');
      await expect(card).toContainText('Next change');
      // It sits above the upcoming list.
      const currentBox = await current.boundingBox();
      const upcomingBox = await page.getByRole('region', { name: 'Upcoming journeys' }).boundingBox();
      expect(currentBox && upcomingBox && currentBox.y < upcomingBox.y).toBe(true);

      const results = await scanPage(page);
      expect(results.violations).toEqual([]);

      // Keyboard: the card's link goes to the journey page.
      await link.focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(/\/journeys\/j_[0-9a-f]{32}$/);
    });
  }
});

// Every "Log in" leads to a page that says what logging in gives you and
// which accounts work, before the login service's own screen.
test.describe('logging in, explained first', () => {
  for (const [width, height] of [
    [390, 844],
    [1366, 768],
  ] as const) {
    test(`from the bar at ${width}px, keeping the page to come back to`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/stations?q=x');
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Log in' }).click();

      await expect(page.getByRole('heading', { level: 1, name: 'Log in or sign up' })).toBeVisible();
      await expect(page).toHaveTitle(/^Log in or sign up/);
      const main = page.locator('main');
      await expect(main.getByText(/Discord, Google or personal Microsoft account/)).toBeVisible();
      // Not pressed: it leaves the site for the login service.
      for (const [name, option] of [
        ['Continue with Discord', 'discord'],
        ['Continue with Google', 'google'],
        ['Continue with Microsoft', 'microsoft'],
        ['Staff sign-in', 'staff'],
      ] as const) {
        const go = main.getByRole('link', { name });
        await expect(go).toBeInViewport({ ratio: 1 });
        await expect(go).toHaveAttribute(
          'href',
          `/api/auth/login?return_to=%2Faccount%3Freturn_to%3D%252Fstations%253Fq%253Dx&with=${option}`,
        );
      }
      const bar = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Log in' });
      await expect(bar).toHaveAttribute('aria-current', 'page');
      await expect(main.getByRole('region', { name: 'With an account' })).toBeVisible();
      await main.getByRole('region', { name: 'Without one' }).getByRole('link', { name: 'Plan a journey' }).click();
      await expect(page).toHaveURL(/\/plan$/);
    });
  }

  // The reminder of the last button pressed is not in the HTML: it appears
  // with the page's scripts, when a finger may already be on its way.
  for (const width of [320, 390, 1366]) {
    for (const [option, name] of [
      ['discord', 'Continue with Discord'],
      ['google', 'Continue with Google'],
      ['microsoft', 'Continue with Microsoft'],
    ] as const) {
      test(`the reminder of ${option} moves no button at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await page.addInitScript((last) => localStorage.setItem('ds-last-login-option', last), option);
        let letScriptsRun = () => {};
        const held = new Promise<void>((resolve) => (letScriptsRun = resolve));
        await page.route(/\/_next\/static\/.*\.js/, async (route) => {
          await held;
          await route.continue();
        });
        await page.goto('/account', { waitUntil: 'commit' });

        const main = page.getByRole('main');
        const buttons = main.getByRole('link', { name: /^(Continue with|Staff sign-in)/ });
        const tops = async () => {
          await expect(buttons).toHaveCount(4);
          await page.evaluate(() => document.fonts.ready);
          return buttons.evaluateAll((all) => all.map((button) => button.getBoundingClientRect().top + window.scrollY));
        };
        await expect(main.getByText(/^Use the same one each time/)).toBeVisible();
        const before = await tops();
        letScriptsRun();
        await expect(main.getByText(`You pressed "${name}" last time.`)).toBeVisible();
        expect(await tops()).toEqual(before);
      });
    }
  }

  // The api adds `login=failed` to the page it returns to, or to the home
  // page when the login was cancelled at the login service.
  for (const [from, to] of [
    ['/account?return_to=%2Fgroups&login=failed', '/account?return_to=%2Fgroups'],
    ['/?login=failed', '/account'],
  ] as const) {
    test(`says once that a login failed (${from})`, async ({ page }) => {
      await page.goto(from);
      const notice = page.getByRole('main').getByRole('alert');
      await expect(notice).toHaveText("Couldn't log you in. Try again.");
      await expect(page).toHaveURL(to);
      expect((await scanPage(page)).violations).toEqual([]);

      await page.reload();
      await expect(page.getByRole('link', { name: 'Continue with Discord' })).toBeVisible();
      await expect(notice).toHaveCount(0);
    });
  }

  // Next keeps its own state in each history entry and its own copy of the
  // address, so taking `login=failed` out must leave both right.
  test('Back returns to the log-in page after a failed login', async ({ page }) => {
    await page.goto('/account?return_to=%2Fgroups&login=failed');
    await expect(page.getByRole('main').getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL('/account?return_to=%2Fgroups');
    await page.getByRole('main').getByRole('link', { name: 'Plan a journey' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Plan a journey' })).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL('/account?return_to=%2Fgroups');
    await expect(page.getByRole('heading', { level: 1, name: 'Log in or sign up' })).toBeVisible();
  });

  test('a refresh keeps the failed login on the page and out of the address', async ({ page }) => {
    await page.clock.install();
    await page.goto('/account?return_to=%2Fgroups&login=failed');
    const notice = page.getByRole('main').getByRole('alert');
    await expect(notice).toBeVisible();
    await expect(page).toHaveURL('/account?return_to=%2Fgroups');

    // Twice: the second request is sent from what the first one left. So wait
    // for each to be on the page too, when the router rewrites the history
    // entry: a refresh that starts before that ends in a full load, which
    // loses the notice. Only this clock puts two that close together.
    for (let refresh = 0; refresh < 2; refresh += 1) {
      let answered = false;
      const refreshed = page.waitForResponse((res) => {
        answered ||= new URL(res.url()).pathname === '/account' && res.request().headers().rsc === '1';
        return answered;
      });
      const applied = page.waitForEvent('framenavigated', () => answered);
      await page.clock.runFor(REFRESH_INTERVAL_MS + 1000);
      expect(new URL((await refreshed).url()).searchParams.has('login')).toBe(false);
      await applied;
    }
    await expect(page).toHaveURL('/account?return_to=%2Fgroups');
    await expect(notice).toHaveText("Couldn't log you in. Try again.");
  });

  test.describe('logged in', () => {
    test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to the seed session');
    test.use({ storageState: SESSION_COOKIE ? sessionState(SESSION_COOKIE) : undefined });

    test('a second "Confirm it\'s you" does not bring the first one\'s failure back', async ({ page }) => {
      // Never sent on: the seed account must not be deleted.
      await page.route('**/api/account', (route) =>
        route.fulfill({ status: 403, json: { error: 'recent_login_required', message: 'x' } }),
      );
      await page.goto('/account?login=failed');
      await expect(page.getByRole('main').getByRole('alert')).toHaveText("Couldn't log you in. Try again.");
      await expect(page).toHaveURL('/account');

      await page.getByRole('button', { name: 'Delete my account' }).click();
      await page.getByLabel(/^Type "delete my account"/).fill('delete my account');
      await page.getByRole('button', { name: 'Confirm delete my account permanently' }).click();
      await expect(page.getByRole('link', { name: "Confirm it's you" })).toHaveAttribute(
        'href',
        '/api/auth/login?reauth=1&return_to=%2Faccount',
      );
    });
  });
});

// Logged out, the same section is a teaser: what tracking a journey gives
// you, the one login flow (which also signs new visitors up) and the
// planner. On a phone it must leave "Right now" starting above the fold.
test.describe('home page journeys teaser (logged out)', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`offers log in or sign up, and keeps Right now above the fold (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto('/');

      const teaser = page.getByRole('region', { name: 'Upcoming journeys' });
      await expect(teaser.getByRole('heading', { level: 2, name: 'Upcoming journeys' })).toBeVisible();
      await expect(teaser.getByRole('link', { name: 'Log in or sign up' })).toHaveAttribute(
        'href',
        '/account?return_to=%2F',
      );
      await expect(teaser.getByRole('link', { name: 'Plan a journey' })).toHaveAttribute('href', '/plan');

      const rightNow = await page.getByRole('heading', { name: 'Right now' }).boundingBox();
      expect(rightNow && rightNow.y + rightNow.height <= 844).toBe(true);

      const results = await scanPage(page);
      expect(results.violations).toEqual([]);
    });
  }
});
