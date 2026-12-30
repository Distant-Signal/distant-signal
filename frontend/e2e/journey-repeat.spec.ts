import { test, expect, type APIRequestContext, type BrowserContext, type Locator } from '@playwright/test';
import { scanPageBothSchemes } from './a11y-helpers';
import { londonDate } from './dates';
import { chooseJourneyAction } from './journeyActions';
import { cutText, largeTextProblems, setTextSize } from './narrow';
import { londonWallClockToUtc } from '../lib/londonWallClock';
import type { JourneyDetail, JourneyRepeat, RegularPlanOption } from '../lib/types';

// "Track this journey again" and "Move this journey": the whole route
// planned again, the same trains preferred, shown before saving. Runs
// against the seeded e2e stack, logged in as the seed's owner, on journeys
// it makes for itself on the repeat fixture (seed.sql: E2ERP1 00:05 ZRA to
// ZRB, E2ERP2 00:45 ZRB to ZRC, and the 01:05 and 01:45 after them, on
// London's tomorrow and the day after), and on a route with a tram.

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

async function logIn(context: BrowserContext, base: URL) {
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

/** The two-leg journey on `date`: E2ERP1 then E2ERP2. */
async function saveJourney(request: APIRequestContext, base: URL, name: string, date: string): Promise<string> {
  const created = await request.post('/api/Journeys/itinerary', {
    headers: {
      cookie: `distant_signal_session=${SESSION_COOKIE}`,
      origin: base.origin,
      'content-type': 'application/json',
    },
    data: {
      customName: name,
      legs: [
        { trainUid: 'E2ERP1', serviceDate: date, originCrs: 'ZRA', destinationCrs: 'ZRB' },
        { trainUid: 'E2ERP2', serviceDate: date, originCrs: 'ZRB', destinationCrs: 'ZRC' },
      ],
    },
  });
  expect(created.ok(), await created.text()).toBe(true);
  return ((await created.json()) as { journeyPublicId: string }).journeyPublicId;
}

async function deleteJourney(request: APIRequestContext, base: URL, id: number | string) {
  await request.delete(`/api/Journeys/${id}`, {
    headers: { cookie: `distant_signal_session=${SESSION_COOKIE}`, origin: base.origin },
  });
}

test.describe('track again and move', () => {
  test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to the seed session');

  test('repeats a two-leg journey with the same trains', async ({ page, context, request }) => {
    const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
    await logIn(context, base);
    const journeyId = await saveJourney(request, base, 'E2E repeat', londonDate(1));
    let repeatedId: string | null = null;
    try {
      await page.goto(`/journeys/${journeyId}`);
      await chooseJourneyAction(page, 'Track this journey again');
      // The numeric URL moved to the journey's opaque one.
      const originalPath = new URL(page.url()).pathname;

      const dialog = page.getByRole('dialog', { name: 'Track this journey again' });
      await expect(dialog.getByText('The same trains as before.')).toBeVisible();
      await expect(dialog.getByLabel('Time')).toHaveValue('00:05');
      const track = dialog.getByRole('button', { name: /^Track this journey, the 00:05 / });
      await expect(track).toBeVisible();
      const results = await scanPageBothSchemes(page);
      expect(results.violations).toEqual([]);

      await track.click();
      await page.waitForURL(
        (url) => /^\/journeys\/j_[0-9a-f]{32}$/.test(url.pathname) && url.pathname !== originalPath,
      );
      repeatedId = new URL(page.url()).pathname.split('/').pop() ?? null;
      // Both legs, the same trains, under the journey's own name.
      await expect(page.getByRole('heading', { level: 1, name: 'E2E repeat' })).toBeVisible();
      const legs = await request.get(`/api/Journeys/${repeatedId}`, {
        headers: { cookie: `distant_signal_session=${SESSION_COOKIE}` },
      });
      const detail = (await legs.json()) as { legs: { trackedTrainState: { trainUid: string } | null }[] };
      expect(detail.legs.map((leg) => leg.trackedTrainState?.trainUid)).toEqual(['E2ERP1', 'E2ERP2']);
    } finally {
      await deleteJourney(request, base, journeyId);
      if (repeatedId !== null) await deleteJourney(request, base, repeatedId);
    }
  });

  test('offers the ways that leave later, with their day', async ({ page, context, request }) => {
    const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
    await logIn(context, base);
    const journeyId = await saveJourney(request, base, 'E2E later', londonDate(1));
    // Answered here: the seed has no way that leaves so late.
    const way = (departs: string, arrives: string): RegularPlanOption => ({
      departure: `2026-12-31T${departs}:00Z`,
      arrival: `2026-12-31T${arrives}:00Z`,
      changeCount: 0,
      legs: [
        {
          kind: 'train',
          trainUid: 'Z00001',
          serviceDate: '2026-12-31',
          originCrs: 'ZRA',
          originName: 'Eastmere Junction',
          destinationCrs: 'ZRC',
          destinationName: 'Westmere',
          departure: `2026-12-31T${departs}:00Z`,
          arrival: `2026-12-31T${arrives}:00Z`,
          operator: null,
          operatorName: null,
        },
      ],
    });
    const answer: JourneyRepeat = {
      status: 'no_service',
      unsupported: null,
      date: '2026-12-30',
      time: '23:30',
      originalTime: '23:30',
      reason: null,
      choice: null,
      alternatives: [way('05:40', '06:25'), way('06:10', '06:55')],
      via: [],
      missing: [],
      changeLimit: null,
      search: null,
    };
    try {
      await page.route('**/api/Journeys/*/repeat*', (route) => route.fulfill({ json: answer }));
      await page.goto(`/journeys/${journeyId}`);
      await chooseJourneyAction(page, 'Track this journey again');
      const dialog = page.getByRole('dialog', { name: 'Track this journey again' });
      await expect(
        dialog.getByText('Nothing suitable leaves soon enough after 23:30. These leave later.'),
      ).toBeVisible();
      await expect(dialog.getByText('Leaves Thu 31 Dec, arrives 06:25')).toBeVisible();
      await expect(
        dialog.getByRole('button', {
          name: 'Track this journey, the 05:40 Eastmere Junction to Westmere on Thu 31 Dec',
        }),
      ).toBeEnabled();
      expect((await scanPageBothSchemes(page)).violations).toEqual([]);
      await page.setViewportSize({ width: 320, height: 844 });
      await setTextSize(page, 200);
      await expect(async () => {
        expect(await largeTextProblems(page)).toEqual([]);
        expect(await cutText(dialog)).toEqual([]);
      }).toPass({ timeout: 5_000 });
    } finally {
      await deleteJourney(request, base, journeyId);
    }
  });

  /** The 07:02 Blue Line tram on `date`. */
  function tramRide(date: string) {
    const at = (time: string) => londonWallClockToUtc(`${date} ${time}:00`).toISOString();
    return {
      kind: 'untracked',
      transitMode: 'tram',
      lineName: 'Blue Line',
      originName: 'Piccadilly',
      destinationName: 'Eccles',
      originStopId: '9400ZZMAPIC',
      destinationStopId: '9400ZZMAECC',
      plannedDeparture: at('07:02'),
      plannedArrival: at('07:27'),
      transitNetwork: 'metrolink',
      transitLineId: 'blue',
      headsign: 'Eccles',
    };
  }

  /** A journey tomorrow by train, tram and train (seed.sql: E2ETR1 06:20 ZTA
   * to MAN, the 07:02 Blue Line tram, E2ETR2 07:45 ZTE to ZTB). */
  async function saveTramJourney(request: APIRequestContext, base: URL): Promise<string> {
    const date = londonDate(1);
    const created = await request.post('/api/Journeys/itinerary', {
      headers: { cookie: `distant_signal_session=${SESSION_COOKIE}`, origin: base.origin },
      data: {
        customName: 'E2E tram',
        legs: [
          { trainUid: 'E2ETR1', serviceDate: date, originCrs: 'ZTA', destinationCrs: 'MAN' },
          tramRide(date),
          { trainUid: 'E2ETR2', serviceDate: date, originCrs: 'ZTE', destinationCrs: 'ZTB' },
        ],
      },
    });
    expect(created.ok(), await created.text()).toBe(true);
    return ((await created.json()) as { journeyPublicId: string }).journeyPublicId;
  }

  const ridesOf = async (request: APIRequestContext, id: string) => {
    const response = await request.get(`/api/Journeys/${id}`, {
      headers: { cookie: `distant_signal_session=${SESSION_COOKIE}` },
    });
    const { legs } = (await response.json()) as JourneyDetail;
    return legs
      .filter((leg) => leg.transitMode === 'tram')
      .map((leg) => [leg.originStopId, leg.transitNetwork, leg.transitLineId]);
  };

  test('repeats and moves a journey with a tram, which keeps its timetable', async ({ page, context, request }) => {
    const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
    await logIn(context, base);
    const journeyId = await saveTramJourney(request, base);
    let repeatedId: string | null = null;
    const tram = [['9400ZZMAPIC', 'metrolink', 'blue']];
    try {
      expect(await ridesOf(request, journeyId)).toEqual(tram);
      await page.goto(`/journeys/${journeyId}`);
      await chooseJourneyAction(page, 'Move this journey');
      const move = page.getByRole('dialog', { name: 'Move this journey' });
      await expect(move.getByText('The same trains as before.')).toBeVisible();
      await move.getByRole('button', { name: /^Move to these trains, the 06:20 / }).click();
      await expect(move).toBeHidden();
      expect(await ridesOf(request, journeyId)).toEqual(tram);

      // Before 06:20 it would plan today, which the seed has no trains on.
      await page.route('**/api/Journeys/*/repeat', (route) =>
        route.continue({ url: `${route.request().url()}?date=${londonDate(1)}` }),
      );
      const originalPath = new URL(page.url()).pathname;
      await chooseJourneyAction(page, 'Track this journey again');
      await page.getByRole('button', { name: /^Track this journey, the 06:20 / }).click();
      await page.waitForURL((url) => url.pathname.startsWith('/journeys/j_') && url.pathname !== originalPath);
      repeatedId = new URL(page.url()).pathname.split('/').pop() ?? '';
      expect(await ridesOf(request, repeatedId)).toEqual(tram);
      await expect(page.locator('[data-timetabled-leg]').getByRole('link', { name: 'Blue Line' })).toBeVisible();
    } finally {
      await deleteJourney(request, base, journeyId);
      if (repeatedId) await deleteJourney(request, base, repeatedId);
    }
  });

  test('repeats and moves a journey of only a tram, and says when its timetable is out', async ({
    page,
    context,
    request,
  }) => {
    const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
    await logIn(context, base);
    const created = await request.post('/api/Journeys/itinerary', {
      headers: { cookie: `distant_signal_session=${SESSION_COOKIE}`, origin: base.origin },
      data: { customName: 'E2E tram only', legs: [tramRide(londonDate(1))] },
    });
    expect(created.ok(), await created.text()).toBe(true);
    const journeyId = ((await created.json()) as { journeyPublicId: string }).journeyPublicId;
    let repeatedId: string | null = null;
    const tram = [['9400ZZMAPIC', 'metrolink', 'blue']];
    const fits = async (dialog: Locator) => {
      expect((await scanPageBothSchemes(page)).violations).toEqual([]);
      await page.setViewportSize({ width: 320, height: 844 });
      await setTextSize(page, 200);
      await expect(async () => {
        expect(await largeTextProblems(page)).toEqual([]);
        expect(await cutText(dialog)).toEqual([]);
      }).toPass({ timeout: 5_000 });
      await setTextSize(page, 100);
      await page.setViewportSize({ width: 1280, height: 720 });
    };
    try {
      await page.goto(`/journeys/${journeyId}`);
      await chooseJourneyAction(page, 'Move this journey');
      const move = page.getByRole('dialog', { name: 'Move this journey' });
      const first = move.getByRole('button', { name: /^Move to this route, the 07:02 / });
      await expect(first).toBeVisible();
      await expect(move).not.toContainText(/train/i);
      await fits(move);
      await move.getByLabel('Time').fill('07:10');
      await move.getByRole('button', { name: 'Find routes' }).click();
      await expect(first).toBeHidden();
      const moving = page.waitForRequest((sent) => sent.url().endsWith('/move'));
      await move.getByRole('button', { name: /^Move to this route, the 07:14 / }).click();
      expect((await moving).headers()['idempotency-key']).toBeTruthy();
      await expect(move).toBeHidden();
      expect(await ridesOf(request, journeyId)).toEqual(tram);

      // The trams' timetable ends tomorrow, a day before the trains'.
      let day = 2;
      await page.route(/\/api\/Journeys\/[^/]+\/repeat/, (route) => {
        const url = new URL(route.request().url());
        url.searchParams.set('date', londonDate(day));
        return route.continue({ url: url.href });
      });
      await chooseJourneyAction(page, 'Save this journey again');
      const again = page.getByRole('dialog', { name: 'Save this journey again' });
      await expect(
        again.getByText("We don't have the Metrolink timetable for that day yet. Try an earlier date."),
      ).toBeVisible();
      await fits(again);
      await expect(again.getByRole('status')).toContainText("We don't have the Metrolink timetable");

      // The longest answer: three timetables, each missing for its own reason.
      let longest = true;
      await page.route(/\/api\/Journeys\/[^/]+\/repeat/, async (route) => {
        if (!longest) return route.fallback();
        longest = false;
        const response = await route.fetch();
        const missing: JourneyRepeat['missing'] = [
          { network: null, reason: 'not_out_yet' },
          { network: 'metrolink', reason: 'ended' },
          { network: 'tfl', reason: 'absent' },
        ];
        const answer = (await response.json()) as JourneyRepeat;
        return route.fulfill({ json: { ...answer, status: 'pending', choice: null, alternatives: [], missing } });
      });
      await again.getByRole('button', { name: 'Find routes' }).click();
      await expect(
        again.getByText(
          "Our Metrolink timetable has ended, and we don't have the next one yet. We don't have the train timetable for that day yet. We don't have a TfL timetable for that day. Another date won't help.",
        ),
      ).toBeVisible();
      await fits(again);
      day = 1;
      await again.getByRole('button', { name: 'Find routes' }).click();
      const originalPath = new URL(page.url()).pathname;
      const saving = page.waitForRequest('**/api/Journeys/itinerary');
      await again.getByRole('button', { name: /^Save this journey, the 07:14 / }).click();
      expect((await saving).headers()['idempotency-key']).toBeTruthy();
      await page.waitForURL((url) => url.pathname.startsWith('/journeys/j_') && url.pathname !== originalPath);
      repeatedId = new URL(page.url()).pathname.split('/').pop() ?? '';
      expect(await ridesOf(request, repeatedId)).toEqual(tram);
      await expect(page.getByRole('heading', { level: 1, name: 'E2E tram only' })).toBeVisible();
    } finally {
      await deleteJourney(request, base, journeyId);
      if (repeatedId) await deleteJourney(request, base, repeatedId);
    }
  });

  test('says when a tram has lost its timetable since', async ({ page, context, request }) => {
    const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
    await logIn(context, base);
    const journeyId = await saveTramJourney(request, base);
    const NOTE =
      "We couldn't find your Blue Line ride from Piccadilly in the timetable, so we can only show the times you planned for it.";
    const made: string[] = [];
    try {
      // Planned with a line, then a stop, that the timetable no longer has.
      await page.route(/\/api\/Journeys\/[^/]+\/repeat/, async (route) => {
        const url = new URL(route.request().url());
        url.searchParams.set('date', londonDate(1));
        const response = await route.fetch({ url: url.href });
        const plan = await response.text();
        const body =
          url.searchParams.get('basis') === 'current'
            ? plan.replaceAll('"9400ZZMAECC"', '"9400ZZMAXXX"')
            : plan.replaceAll('"transitLineId":"blue"', '"transitLineId":"e2e-no-such-line"');
        expect(body).not.toBe(plan);
        await route.fulfill({ response, body });
      });
      await page.goto(`/journeys/${journeyId}`);

      await chooseJourneyAction(page, 'Track this journey again');
      const again = page.getByRole('dialog', { name: 'Track this journey again' });
      // Closed before the answer, it opens again to say so.
      let answer = () => {};
      const closed = new Promise<void>((resolve) => (answer = resolve));
      await page.route('**/api/Journeys/itinerary', async (route) => {
        const response = await route.fetch();
        await closed;
        await route.fulfill({ response });
      });
      await again.getByRole('button', { name: /^Track this journey, the 06:20 / }).click();
      await page.keyboard.press('Escape');
      await expect(again).toBeHidden();
      answer();
      const tracked = again.getByRole('group', { name: 'Journey tracked' });
      await expect(tracked).toContainText(NOTE);
      await expect(tracked).toBeFocused();
      await again.getByRole('link', { name: 'View journey' }).click();
      await expect(page).toHaveURL(
        (url) => url.pathname.startsWith('/journeys/j_') && !url.pathname.endsWith(journeyId),
      );
      made.push(new URL(page.url()).pathname.split('/').pop() ?? '');
      await expect(again).toBeHidden();
      await page.goto(`/journeys/${journeyId}`);

      await chooseJourneyAction(page, 'Move this journey');
      const move = page.getByRole('dialog', { name: 'Move this journey' });
      await move.getByRole('button', { name: /^Move to these trains, the 06:20 / }).click();
      const notice = move.getByRole('group', { name: 'Journey moved' });
      await expect(notice).toContainText(NOTE);
      await expect(notice).toBeFocused();
      expect(await ridesOf(request, journeyId)).toEqual([['9400ZZMAPIC', null, null]]);
      expect((await scanPageBothSchemes(page)).violations).toEqual([]);
      await page.setViewportSize({ width: 320, height: 844 });
      await setTextSize(page, 200);
      await expect(async () => {
        expect(await largeTextProblems(page)).toEqual([]);
        expect(await cutText(move)).toEqual([]);
      }).toPass({ timeout: 5_000 });
      await move.getByRole('button', { name: 'Done' }).click();
      await expect(move).toBeHidden();
    } finally {
      for (const id of [journeyId, ...made]) await deleteJourney(request, base, id);
    }
  });

  test('moves a journey to a later time', async ({ page, context, request }) => {
    const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
    await logIn(context, base);
    const journeyId = await saveJourney(request, base, 'E2E move', londonDate(2));
    try {
      await page.goto(`/journeys/${journeyId}`);
      await chooseJourneyAction(page, 'Move this journey');

      const dialog = page.getByRole('dialog', { name: 'Move this journey' });
      await expect(dialog.getByText('The same trains as before.')).toBeVisible();
      await dialog.getByLabel('Time').fill('01:05');
      await dialog.getByRole('button', { name: 'Find trains' }).click();
      await expect(dialog.getByText('The same operator, close to your time.')).toBeVisible();
      const results = await scanPageBothSchemes(page);
      expect(results.violations).toEqual([]);

      await dialog.getByRole('button', { name: /^Move to these trains, the 01:05 / }).click();
      await expect(dialog).toBeHidden();

      const moved = await request.get(`/api/Journeys/${journeyId}`, {
        headers: { cookie: `distant_signal_session=${SESSION_COOKIE}` },
      });
      const detail = (await moved.json()) as {
        customName: string | null;
        legs: { serviceDate: string; trackedTrainState: { trainUid: string } | null }[];
      };
      expect(detail.customName).toBe('E2E move');
      expect(detail.legs.map((leg) => leg.trackedTrainState?.trainUid)).toEqual(['E2ERP3', 'E2ERP4']);
      expect(detail.legs.every((leg) => leg.serviceDate === londonDate(2))).toBe(true);
    } finally {
      await deleteJourney(request, base, journeyId);
    }
  });
});
