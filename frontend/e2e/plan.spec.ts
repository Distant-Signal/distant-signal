import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';
import type { TripPlanItinerary, TripPlanResponse } from '../lib/types';
import { cutText, largeTextProblems, setTextSize } from './narrow';
import type * as Api from '../lib/api-types';
import {
  ITINERARY_DEFAULTS,
  SEGMENT_DEFAULTS,
  TRIP_PLAN_DEFAULTS,
  plannedTrainLeg,
  testLegId,
  testPublicId,
  testTrackingId,
} from '../test/apiDefaults';
import { TRAM_LEG } from '../test/transitPlanFixtures';

// /plan in arrive-by mode, end to end against the real api and the seed's
// tiny timetable (frontend/e2e/fixtures/seed.sql, "A tiny timetable for
// /plan"): on 2026-09-17, ZEA to ZEC at 07:30, 08:00 and 08:30, each taking
// 50 minutes. Spec: docs/superpowers/specs/2026-10-19-trips-plan-arrive-by-design.md.
//
// The browser's clock is fixed on the seed's date, so the date picker
// (whose first day is today) keeps the date the URL restores.
//
// `/Trips/plan` is rate limited per client (20 a minute, burst 10), so few
// tests here ask the real api; the rest are answered here.

const FIXED_NOW = new Date('2026-09-17T06:00:00Z'); // 07:00 in London

async function openPlan(page: Page, query: string) {
  await page.clock.setFixedTime(FIXED_NOW);
  await page.goto(`/plan?${query}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Plan a journey' })).toBeVisible();
}

/** The answer to `POST /Journeys/itinerary` for these legs. */
function savedItinerary(id: number, legs: Record<string, unknown>[]): Api.ItineraryResponse {
  const saved = legs.map((leg, index) => {
    const train = leg.kind !== 'untracked';
    return {
      legId: index + 1,
      legPublicId: testLegId(index + 1),
      trackingId: train ? index + 1 : null,
      trackingPublicId: train ? testTrackingId(index + 1) : null,
      kind: train ? ('train' as const) : ('untracked' as const),
    };
  });
  const firstTrain = saved.find((leg) => leg.kind === 'train');
  return {
    journeyId: id,
    journeyPublicId: testPublicId(id),
    legId: 1,
    legPublicId: testLegId(1),
    trackingId: firstTrain?.trackingId ?? null,
    trackingPublicId: firstTrain?.trackingPublicId ?? null,
    resolutionStatus: null,
    legs: saved,
    createdVia: 'web',
  };
}

// Asks the real api again when that limit is reached, once it has room. A
// test's own `page.route` comes before this one.
test.beforeEach(async ({ page }) => {
  await page.route('**/api/Trips/plan?*', async (route) => {
    let response = await route.fetch();
    for (let attempt = 0; response.status() === 429 && attempt < 4; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 3_500));
      response = await route.fetch();
    }
    await route.fulfill({ response });
  });
});

/** Whether the api has `results=departures`. Without it the page asks once,
 * is refused, and asks as it did before. CI runs both. */
const DEPARTURES_SEARCH = process.env.TRIP_PLAN_DEPARTURES === 'true';

/** The end of the list. Only the departures search can say so of the timetable. */
const noMore = (direction: string, day: string) =>
  DEPARTURES_SEARCH ? `No ${direction} journeys in the timetable for ${day}.` : `Found no ${direction} journeys.`;

async function findRoutes(page: Page) {
  const planned = page.waitForResponse((response) => response.url().includes('/api/Trips/plan') && response.ok());
  await page.getByRole('button', { name: 'Find routes' }).click();
  return planned;
}

test('plans by arrival time, then gathers later and earlier routes around it', async ({ page }) => {
  await openPlan(page, 'origin=ZEA&destination=ZEC&date=2026-09-17&arriveBy=09:00');
  await expect(page.getByRole('radio', { name: 'Arrive by' })).toBeChecked();
  await expect(page.getByLabel('Time', { exact: true })).toHaveValue('09:00');

  const response = await findRoutes(page);
  const sent = new URL(response.url()).searchParams;
  expect(sent.get('arriveBy')).toBe('09:00:00');
  expect(sent.has('departAfter')).toBe(false);

  expect(sent.get('count')).toBe('3');
  expect(sent.get('results')).toBe(DEPARTURES_SEARCH ? 'departures' : 'fastest');

  // The trains arriving by 09:00: the 07:30 and the 08:00, arriving 08:50.
  const summary = page.getByTestId('plan-timing-summary');
  const cards = page.locator('[data-plan-entry]');
  await expect(summary).toHaveText('Arrive by 09:00, 17 Sep 2026');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0).getByText('07:30 to 08:20', { exact: true })).toBeVisible();
  await expect(cards.nth(1).getByText('08:00 to 08:50', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/arriveBy=09%3A00/);

  // Later: departs after 08:00, so the 08:30, added below.
  const paged = page.waitForResponse((r) => r.url().includes('/api/Trips/plan'));
  await page.getByRole('button', { name: 'Later routes' }).click();
  expect(new URL((await paged).url()).searchParams.get('departAfter')).toBe('08:01:00');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(2).getByText('08:30 to 09:20', { exact: true })).toBeVisible();

  // The visitor's search is still what the page, form and URL say.
  await expect(summary).toHaveText('Arrive by 09:00, 17 Sep 2026');
  await expect(page.getByRole('radio', { name: 'Arrive by' })).toBeChecked();
  await expect(page).toHaveURL(/arriveBy=09%3A00/);

  // Nothing earlier or later on the seed's day, said in place of each button.
  // The api can know that at once, or only a page or more later.
  for (const direction of ['earlier', 'later']) {
    const button = page.getByRole('button', { name: `${direction === 'earlier' ? 'Earlier' : 'Later'} routes` });
    await expect(async () => {
      if (await button.isVisible()) await button.click({ timeout: 1_000 });
      await expect(button).toHaveCount(0, { timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await expect(page.getByText(noMore(direction, '17 Sep 2026')).last()).toBeVisible();
  }
  await expect(cards).toHaveCount(3);
});

// The api's own answers, from the seed's "More trains than one page".
test('pages the real api by its resumeFrom, both ways and past midnight', async ({ page }) => {
  await openPlan(page, 'origin=ZUA&destination=ZUB&date=2026-09-17&departAfter=21:40');
  const asked: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/Trips/plan') asked.push(url.searchParams.get('results') ?? '');
  });
  const plan = (await (await findRoutes(page)).json()) as TripPlanResponse;
  expect(plan.resumeFrom).toBeDefined();
  const times = page.locator('[data-departure-summary] > p:first-child');
  const first = ['21:40 to 22:20', '22:00 to 22:40', '22:20 to 23:00'];
  await expect(times).toHaveText(first);

  // The slow 21:30 arrives after the 21:40, so a search of its own finds it.
  await page.getByRole('button', { name: 'Earlier routes' }).click();
  const earlier = ['21:00 to 21:40', '21:20 to 22:00', '21:30 to 22:50'];
  await expect(times).toHaveText([...earlier, ...first]);
  await expect(page.getByText('Found no earlier journeys.').last()).toBeVisible();

  // The 17th's last train leaves after midnight, and the 18th's follows it.
  const later = page.getByRole('button', { name: 'Later routes' });
  await later.click();
  const next = ['22:40 to 23:20', '23:00 to 23:40', '00:10 to 00:50'];
  await expect(times).toHaveText([...earlier, ...first, ...next]);
  await later.click();
  await expect(times).toHaveText([...earlier, ...first, ...next, '00:20 to 01:00']);
  await later.click();
  await expect(page.getByText(noMore('later', '18 Sep 2026')).last()).toBeVisible();
  await expect(times).toHaveCount(10);

  // The slow trains' searches are the older kind either way: the 17th's, and
  // the 16th's still running after midnight. Refused, the
  // departures search is asked for once.
  const refusable = asked.filter((results) => results === 'departures').length;
  if (DEPARTURES_SEARCH) expect(asked.filter((results) => results !== 'departures')).toEqual(['fastest', 'fastest']);
  else expect(refusable).toBe(1);
});

test('the toggle switches a search from departure to arrival time', async ({ page }) => {
  await openPlan(page, 'origin=ZEA&destination=ZEC&date=2026-09-17&departAfter=07:00');
  await expect(page.getByRole('radio', { name: 'Depart at' })).toBeChecked();

  await page.getByText('Arrive by', { exact: true }).click();
  await page.getByLabel('Time', { exact: true }).fill('08:30');
  await findRoutes(page);

  // Nothing leaves later and still arrives by 08:30 than the 07:30.
  await expect(page.getByTestId('plan-timing-summary')).toHaveText('Arrive by 08:30, 17 Sep 2026');
  await expect(page.getByText('07:30 to 08:20', { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/arriveBy=08%3A30/);
});

test('says when nothing arrives in time, with what to try', async ({ page }) => {
  await openPlan(page, 'origin=ZEA&destination=ZEC&date=2026-09-17&arriveBy=08:00');
  await findRoutes(page);
  await expect(page.getByText('Try a later arrival time, or search by departure time.')).toBeVisible();
});

test('an arrival just after midnight searches both dates', async ({ page }) => {
  // By 00:50 on the 18th: the 17th's timetable has nothing after
  // midnight, the 18th's 00:10 gets there. The request is the 17th's
  // trains with dayOffset=1, plus the 18th's (acrossMidnight).
  await openPlan(page, 'origin=ZEA&destination=ZEC&date=2026-09-18&arriveBy=00:50');
  const response = await findRoutes(page);
  const sent = new URL(response.url()).searchParams;
  expect(sent.get('date')).toBe('2026-09-17');
  expect(sent.get('dayOffset')).toBe('1');
  expect(sent.get('acrossMidnight')).toBe('true');
  await expect(page.getByTestId('plan-timing-summary')).toHaveText('Arrive by 00:50, 18 Sep 2026');
  // The older search takes no `count` across midnight, and finds one route.
  expect(sent.get('count')).toBe(DEPARTURES_SEARCH ? '3' : null);
  await expect(page.getByText('00:10 to 00:40', { exact: true })).toBeVisible();
});

// The default search, on the seed's ZOA to ZOD: the 08:00 arrives at 09:00
// and overtakes the 08:05, which stays because it is direct.
test('a plain search lists the next departures, a slower direct train among them', async ({ page }) => {
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=07:30');
  await expect(page.getByRole('radio', { name: 'Fastest' })).toBeChecked();
  await findRoutes(page);

  const cards = page.locator('[data-plan-entry]');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0).getByRole('radio', { name: /08:00 to 09:00.*1 h.*Direct/ })).toBeVisible();
  await expect(cards.nth(1).getByRole('radio', { name: /08:05 to 09:20.*1 h 15 min.*Direct/ })).toBeVisible();
  // One train says it all on the card.
  await expect(cards.getByRole('button', { name: /^Details/ })).toHaveCount(0);

  // A click anywhere on a card chooses it.
  await cards.nth(0).click({ position: { x: 4, y: 4 } });
  await expect(cards.nth(0).getByRole('radio')).toBeChecked();
});

/** Answers `/Trips/plan` from a made-up timetable, as the api would: ZOA to
 * ZOD every 20 minutes from 06:00 to 10:40, taking an hour. `slow` adds a
 * train by its departure and arrival; `walk` puts a walk of that many
 * minutes, and 5 to change, before every train. Returns the searches made. */
async function mockTimetable(
  page: Page,
  { slow, walk = 0, tube = false }: { slow?: [departs: string, arrives: string]; walk?: number; tube?: boolean } = {},
): Promise<URLSearchParams[]> {
  const sent: URLSearchParams[] = [];
  const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const clock = (at: number) =>
    `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}:00`;
  const lead = walk > 0 ? walk + 5 : 0;
  const trains = Array.from({ length: 15 }, (_, i) => ({ at: 360 + i * 20, to: 420 + i * 20 }));
  if (slow) trains.push({ at: minutes(slow[0]), to: minutes(slow[1]) });
  trains.sort((a, b) => a.at - b.at);
  const access: TripPlanItinerary['legs'] =
    walk > 0 ? [{ kind: 'transfer', mode: 'WALK', originCrs: 'ZOS', destinationCrs: 'ZOA', minutes: walk }] : [];
  const ride = (from: string, to: string): TripPlanItinerary['legs'][number] => ({
    kind: 'transfer',
    mode: 'TUBE',
    line: 'Bakerloo',
    originCrs: from,
    destinationCrs: to,
    minutes: 10,
  });
  // The train as two, with a Tube ride between them, then a tram with minor
  // delays and another Tube ride.
  const byTube = ([leg]: TripPlanItinerary['legs']): TripPlanItinerary['legs'] =>
    leg?.kind === 'train'
      ? [
          { ...leg, destinationCrs: 'ZOS', scheduledArrival: leg.scheduledDeparture, publicArrival: null },
          ride('ZOS', 'ZOC'),
          {
            ...leg,
            originCrs: 'ZOC',
            trainUid: `${leg.trainUid}B`,
            bookedDeparturePlatform: '12A',
            bookedArrivalPlatform: '14B',
            live: {
              status: 'Late',
              cancelled: false,
              delayMinutes: 3,
              arrivalDelayMinutes: 3,
              reason: 'This train has been delayed by a points failure',
              reasonSource: 'darwin',
              platform: '11A',
              observedAt: null,
              interchangeFeasible: true,
            },
          },
          {
            ...TRAM_LEG,
            serviceDate: leg.serviceDate,
            scheduledDeparture: leg.scheduledArrival,
            scheduledArrival: leg.scheduledArrival,
            notices: [
              {
                kind: 'disruption',
                lineId: 'metrolink:blue',
                severity: 9,
                description: 'Minor Delays',
                message: 'Disruption reported on the Blue Line',
                reason: 'Delays between Piccadilly and Eccles',
              },
            ],
          },
          ride('ZOD', 'ZEC'),
        ]
      : [];
  await page.route('**/api/Trips/plan?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    sent.push(params);
    // An api from before Compare options took a `count` refuses it.
    if (params.get('results') === 'options' && params.has('count')) {
      return route.fulfill({ status: 400, body: 'count needs results=fastest' });
    }
    const count = Number(params.get('count') ?? 1);
    const [after, by] = [params.get('departAfter'), params.get('arriveBy')];
    const all = trains.filter(({ at, to }) => (after ? at - lead >= minutes(after) : to <= minutes(by!)));
    const found = after ? all.slice(0, count) : all.slice(-count);
    // As the api does: where the next page finds the rest, if there are any.
    const rest = all.filter((train) => !found.includes(train));
    const resume = after ? Math.min(...rest.map(({ at }) => at - lead)) : Math.max(...rest.map(({ to }) => to));
    await route.fulfill({
      json: {
        ...avoidVtPlanBase(),
        ...(params.has('count') && { count }),
        ...(params.has('count') && rest.length > 0 && { resumeFrom: { time: clock(resume), dayOffset: 0 } }),
        segments: [
          {
            ...SEGMENT_DEFAULTS,
            originCrs: 'ZOA',
            destinationCrs: 'ZOD',
            itineraries: found.map(({ at, to }) => {
              const itinerary = trainItinerary(`T${at}`, 'GR', clock(at), clock(to), to - at + lead);
              return { ...itinerary, legs: [...access, ...(tube ? byTube(itinerary.legs) : itinerary.legs)] };
            }),
          },
        ],
        journeys: found.map(({ at, to }) => ({
          changeCount: 0,
          accessChangeCount: 0,
          departure: { time: clock(at - lead), dayOffset: 0 },
          arrival: { time: clock(to), dayOffset: 0 },
          totalDurationMinutes: to - at + lead,
        })),
      } satisfies TripPlanResponse,
    });
  });
  return sent;
}

test('earlier and later each add three new departures, keep the place, and say when there are no more', async ({
  page,
}) => {
  await mockTimetable(page);
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=08:00');
  await findRoutes(page);
  const times = page.locator('[data-departure-summary] > p:first-child');
  const from = (hhmm: string[]) =>
    hhmm.map((at) => `${at} to ${String(Number(at.slice(0, 2)) + 1).padStart(2, '0')}${at.slice(2)}`);
  const first = ['08:00', '08:20', '08:40'];
  await expect(times).toHaveText(from(first));

  // The first card stays where it was on screen while three go in above it.
  await page.getByRole('button', { name: 'Earlier routes' }).scrollIntoViewIfNeeded();
  const card = page.locator('[data-plan-entry]').filter({ hasText: '08:00 to 09:00' });
  const before = (await card.boundingBox())!.y;
  await page.getByRole('button', { name: 'Earlier routes' }).click();
  const earlier = ['07:00', '07:20', '07:40'];
  await expect(times).toHaveText(from([...earlier, ...first]));
  expect(Math.abs((await card.boundingBox())!.y - before)).toBeLessThanOrEqual(1);

  const later = page.getByRole('button', { name: 'Later routes' });
  await later.click();
  const next = ['09:00', '09:20', '09:40'];
  await expect(times).toHaveText(from([...earlier, ...first, ...next]));
  await later.click();
  const last = ['10:00', '10:20', '10:40'];
  await expect(times).toHaveText(from([...earlier, ...first, ...next, ...last]));
  // Those are the last, so the button gives way to a line saying so.
  await expect(page.getByText('Found no later journeys.').last()).toBeFocused();
  await expect(later).toHaveCount(0);
  await expect(times).toHaveCount(12);
});

test('earlier routes include a slow direct train that the first one shown overtakes', async ({ page }) => {
  const sent = await mockTimetable(page, { slow: ['07:50', '09:30'] });
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=08:00');
  await findRoutes(page);
  const cards = page.locator('[data-plan-entry]');
  await expect(cards).toHaveCount(3);
  await page.getByRole('button', { name: 'Earlier routes' }).click();
  await expect(cards).toHaveCount(7);
  await expect(cards.nth(3)).toContainText('07:50 to 09:30');
  await expect(cards.nth(4)).toContainText('08:00 to 09:00');
  // It arrives after the 08:00 does, so only the second request finds it.
  expect(sent).toHaveLength(3);
  expect(sent[1]!.get('arriveBy')).toBe('08:59:00');
  expect(sent[2]!.get('departAfter')).toBe('07:00:00');
});

/** `results=departures`'s answers for ZOA to ZOD from 07:30: two trains, then
 * another from 11:46. */
async function mockDepartures(page: Page, { busy = false }: { busy?: boolean } = {}): Promise<URLSearchParams[]> {
  const sent: URLSearchParams[] = [];
  type Row = [uid: string, departs: string, arrives: string, minutes: number];
  const answer = (rows: Row[], resume?: string): TripPlanResponse => ({
    ...avoidVtPlanBase(),
    results: busy ? 'fastest' : 'departures',
    count: 3,
    ...(resume && { resumeFrom: { time: `${resume}:00`, dayOffset: 0 } }),
    segments: [
      {
        ...SEGMENT_DEFAULTS,
        originCrs: 'ZOA',
        destinationCrs: 'ZOD',
        itineraries: rows.map(([uid, departs, arrives, minutes]) =>
          trainItinerary(uid, 'GR', `${departs}:00`, `${arrives}:00`, minutes),
        ),
      },
    ],
    journeys: rows.map(([, departs, arrives, totalDurationMinutes]) => ({
      changeCount: 0,
      accessChangeCount: 0,
      departure: { time: `${departs}:00`, dayOffset: 0 },
      arrival: { time: `${arrives}:00`, dayOffset: 0 },
      totalDurationMinutes,
    })),
  });
  await page.route('**/api/Trips/plan?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    sent.push(params);
    if (busy && params.get('results') === 'departures') return route.fulfill({ status: 503, body: 'busy' });
    const first = !params.get('departAfter')?.startsWith('11');
    const plan = first
      ? answer(
          [
            ['D1', '08:00', '09:00', 60],
            ['D2', '11:45', '12:45', 60],
          ],
          '11:46',
        )
      : answer([['D3', '11:50', '13:30', 100]]);
    await route.fulfill({ json: plan });
  });
  return sent;
}

test('says how far a short page got, and never asks for other routes', async ({ page }) => {
  const sent = await mockDepartures(page);
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=07:30');
  await findRoutes(page);
  const times = page.locator('[data-departure-summary] > p:first-child');
  await expect(times).toHaveText(['08:00 to 09:00', '11:45 to 12:45']);
  await expect(page.getByText('Showing trains that leave up to 11:45.', { exact: true })).toBeVisible();
  await expect(page).not.toHaveURL(/departures/);
  await page.getByRole('button', { name: 'Later routes' }).click();
  await expect(times).toHaveText(['08:00 to 09:00', '11:45 to 12:45', '11:50 to 13:30']);
  await expect(page.getByText('No later journeys in the timetable for 17 Sep 2026.').last()).toBeVisible();
  expect(sent.map((params) => params.get('alternatives'))).toEqual(['false', 'false']);
  expect(sent.map((params) => params.get('count'))).toEqual(['3', '3']);
});

test("names a plan's stations from its own answer, a station with two codes once", async ({ page }) => {
  const names = { ZOA: 'Eastmere', ZOP: 'Northgate Central', ZOQ: 'Northgate Central' };
  const leg = (uid: string, originCrs: string, destinationCrs: string, departs: string, arrives: string) =>
    plannedTrainLeg({
      trainUid: uid,
      serviceDate: '2026-09-17',
      originCrs,
      destinationCrs,
      scheduledDeparture: `${departs}:00`,
      scheduledArrival: `${arrives}:00`,
    });
  await page.route('**/api/Trips/plan?*', (route) =>
    route.fulfill({
      json: {
        ...TRIP_PLAN_DEFAULTS,
        stationNames: names,
        segments: [
          {
            ...SEGMENT_DEFAULTS,
            originCrs: 'ZOA',
            destinationCrs: 'ZZU',
            itineraries: [
              {
                ...ITINERARY_DEFAULTS,
                legs: [
                  leg('N1', 'ZOA', 'ZOP', '08:00', '08:40'),
                  { kind: 'transfer', mode: 'WALK', originCrs: 'ZOP', destinationCrs: 'ZOQ', minutes: 5 },
                  leg('N2', 'ZOQ', 'ZZU', '09:00', '09:40'),
                ],
                changeCount: 1,
                totalDurationMinutes: 100,
              },
            ],
          },
        ],
      } satisfies TripPlanResponse,
    }),
  );
  const searched: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/stations') searched.push(url.searchParams.get('q') ?? '');
  });
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=07:30');
  await findRoutes(page);
  await expect(page.getByRole('heading', { name: 'ZOA · Eastmere to ZZU · Unnamed station' })).toBeVisible();
  const card = page.locator('[data-plan-entry]');
  await expect(card.locator('[data-departure-summary]')).toContainText('Change at Northgate Central, 20 min');
  await expect(card.getByText('Change platforms at Northgate Central', { exact: true })).toBeVisible();
  await expect(card.getByText('ZZU · Unnamed station', { exact: true })).toBeVisible();
  await expect(card).not.toContainText(/ZOP|ZOQ/);
  const { violations } = await new AxeBuilder({ page }).include('[data-plan-entry]').analyze();
  expect(violations).toEqual([]);
  // The form looks its own two ends up; the results search for nothing.
  expect(searched.filter((code) => !['ZOA', 'ZOD'].includes(code))).toEqual([]);
});

test('a busy departures search falls back without a word', async ({ page }) => {
  const sent = await mockDepartures(page, { busy: true });
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=07:30');
  await findRoutes(page);
  await expect(page.locator('[data-plan-entry]')).toHaveCount(2);
  await expect(page.getByText(/unavailable|Showing trains/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Later routes' })).toBeVisible();
  expect(sent.map((params) => params.get('results'))).toEqual(['departures', 'fastest']);
});

test('a trip that starts with a walk says when to set off and when to board', async ({ page }) => {
  await mockTimetable(page, { walk: 10 });
  await openPlan(page, 'origin=ZOS&destination=ZOD&date=2026-09-17&departAfter=08:00');
  await findRoutes(page);
  const cards = page.locator('[data-plan-entry]');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0).getByRole('radio', { name: /08:05 to 09:20.*1 h 15 min.*Board at 08:20/ })).toBeVisible();
  await page.getByRole('button', { name: 'Later routes' }).click();
  await expect(cards).toHaveCount(6);
  await expect(cards.nth(3)).toContainText('09:05 to 10:20');
});

// The api refuses `count` with a stop to call at: one route, no error.
test('a search with a stop to call at asks for the fastest route alone', async ({ page }) => {
  const sent = await mockTimetable(page);
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=08:00&waypoints=ZOS');
  await findRoutes(page);
  await expect(page.locator('[data-plan-entry]')).toHaveCount(1);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.get('waypoints')).toBe('ZOS');
  expect(sent[0]!.has('count')).toBe(false);
  expect(sent[0]!.has('direct')).toBe(false);
});

/** `mockTimetable` with walks and Tube rides between stations whose names are
 * as long as one gets without a space, on a 320px phone. */
async function openLongNamesOnSmallPhone(page: Page, results = '') {
  await page.setViewportSize({ width: 320, height: 800 });
  await mockTimetable(page, { walk: 10, tube: true });
  await page.route('**/api/stations?*', (route) => {
    const code = (new URL(route.request().url()).searchParams.get('q') ?? '').toUpperCase();
    // The walk at the start is between two stations, not two platforms of one.
    return route.fulfill({ json: [{ code, name: code === 'ZOA' ? 'Llanfairpwllgwyn' : 'Penrhyndeudraeth' }] });
  });
  await openPlan(page, `origin=ZOS&destination=ZOD&date=2026-09-17&departAfter=08:00${results}`);
  await findRoutes(page);
}

test('the departure cards fit a 320px phone with 200% text', async ({ page }) => {
  await openLongNamesOnSmallPhone(page);
  const cards = page.locator('[data-plan-entry]');
  await expect(cards).toHaveCount(3);
  await expect(cards.nth(0).locator('[data-departure-summary]')).toContainText(
    /Walk to .+ · Board at 08:20 · Change at .+ \(Tube to .+\), .+ · Tube from /,
  );
  await cards
    .nth(1)
    .getByRole('button', { name: /^Details/ })
    .click();
  await setTextSize(page, 200);
  await expect(async () => {
    expect(await largeTextProblems(page)).toEqual([]);
    expect(await cutText(cards)).toEqual([]);
    // "1 h 25 min" goes under the times, not down the side a letter a line.
    const duration = await cards.nth(0).locator('[data-departure-summary] > p').nth(1).boundingBox();
    expect(duration!.width).toBeGreaterThan(duration!.height);
  }).toPass({ timeout: 5_000 });
});

test('Compare options and its cap on changes fit a 320px phone with 200% text', async ({ page }) => {
  await openLongNamesOnSmallPhone(page, '&results=options');
  const cards = page.locator('[data-plan-entry]');
  await expect(cards).toHaveCount(1);
  // Both long names, on the card and in its legs, open as it is the only one.
  // A name in what is folded away proves nothing.
  const summary = cards.locator('[data-departure-summary]');
  const legs = cards.getByRole('list', { name: 'Legs' });
  const walk = legs.getByText(/^Walk to Llanfairpwllgwyn/);
  const train = legs.getByText('Penrhyndeudraeth', { exact: true }).first();
  await expect(summary).toContainText(/Walk to Llanfairpwllgwyn.*Change at Penrhyndeudraeth/);
  await expect(walk).toBeVisible();
  await expect(train).toBeVisible();
  await expect(summary.locator('[data-status-badge]')).toHaveText('Minor delays');
  await page.getByRole('button', { name: /^Advanced options/ }).click();
  const cap = page.getByRole('combobox', { name: 'Most changes between trains' });
  // Both measured at once, as the page may be scrolling to the results.
  const textUnderRadio = () =>
    cards.evaluate((card) => {
      const radio = card.querySelector('input[type="radio"]')!.getBoundingClientRect();
      const text = card.querySelector('[data-departure-summary]')!.getBoundingClientRect();
      return text.top >= radio.bottom;
    });
  await expect.poll(textUnderRadio).toBe(false);
  await setTextSize(page, 200);
  await expect(async () => {
    expect(await largeTextProblems(page)).toEqual([]);
    expect(await cutText(cards)).toEqual([]);
    // There is little room beside the radio now.
    expect(await textUnderRadio()).toBe(true);
  }).toPass({ timeout: 5_000 });
  await expect(walk).toBeVisible();
  await expect(train).toBeVisible();
  // A closed dropdown cuts off words wider than itself.
  await cap.selectOption('0');
  const spare = await cap.evaluate((select: HTMLSelectElement) => {
    const style = getComputedStyle(select);
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = style.font;
    const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return room - context.measureText(select.selectedOptions[0]!.text).width;
  });
  expect(spare).toBeGreaterThan(0);
});

test("a route that can't be picked fits a 320px phone with 200% text", async ({ page }) => {
  await openLongNamesOnSmallPhone(page, '&results=options');
  const legs: TripPlanItinerary['legs'] = [
    { kind: 'transfer', mode: 'TUBE', line: 'Bakerloo', originCrs: 'ZOS', destinationCrs: 'ZOD', minutes: 10 },
  ];
  await page.route('**/api/Trips/plan?*', (route) =>
    route.fulfill({
      json: {
        ...avoidVtPlan,
        segments: [
          {
            ...avoidVtPlan.segments[0]!,
            itineraries: [
              {
                ...ITINERARY_DEFAULTS,
                legs,
                changeCount: 0,
                totalDurationMinutes: 10,
                labels: [{ kind: 'fewestChanges' }],
              },
            ],
          },
        ],
      } satisfies TripPlanResponse,
    }),
  );
  await findRoutes(page);
  const card = page.locator('[data-plan-entry]');
  await expect(card.getByRole('radio')).toBeDisabled();
  await expect(card.getByText('Fewest train changes')).toBeVisible();
  await setTextSize(page, 200);
  await expect(async () => {
    expect(await largeTextProblems(page)).toEqual([]);
    expect(await cutText(card)).toEqual([]);
  }).toPass({ timeout: 5_000 });
});

for (const width of [320, 390, 844, 1366]) {
  test(`the departure cards fit and have no axe violations at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockTimetable(page, { walk: 10, tube: true });
    await openPlan(page, 'origin=ZOS&destination=ZOD&date=2026-09-17&departAfter=08:00');
    await findRoutes(page);
    const cards = page.locator('[data-plan-entry]');
    await expect(cards).toHaveCount(3);
    await cards
      .nth(1)
      .getByRole('button', { name: /^Details/ })
      .click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const { violations } = await new AxeBuilder({ page }).include('[data-plan-entry]').analyze();
    expect(violations).toEqual([]);
  });
}

// Compare options (DS-196): the seed's "Two routes for /plan's Compare
// options", ZOA to ZOD, fast via ZOS and 20 minutes slower via ZOC.
test('compare options lists another route besides the fastest, labelled', async ({ page }) => {
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=07:30');
  await page.getByText('Compare options', { exact: true }).click();
  const response = await findRoutes(page);
  expect(new URL(response.url()).searchParams.get('results')).toBe('options');

  const cards = page.locator('[data-plan-entry]');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0).getByText('08:00 to 09:00', { exact: true })).toBeVisible();
  await expect(cards.nth(0).getByText('Fastest', { exact: true })).toBeVisible();
  await expect(cards.nth(1).getByText('08:05 to 09:20', { exact: true })).toBeVisible();
  await expect(cards.nth(1).getByText(/^Via /)).toBeVisible();
});

/** Compare options from ZOA to ZOD, as the api answers `count=5`: three routes
 * that differ, the third with a change, then two later trains. A page from after
 * those has one more. */
async function mockCompare(page: Page): Promise<URLSearchParams[]> {
  const sent: URLSearchParams[] = [];
  type Row = [uid: string, departs: string, arrives: string, minutes: number, label: Api.OptionLabel];
  const first: Row[] = [
    ['C1', '08:00', '09:00', 60, { kind: 'fastest' }],
    ['C2', '08:05', '09:20', 75, { kind: 'otherOperator', operators: ['GR'] }],
    ['C3', '08:10', '09:40', 90, { kind: 'alternative', viaCrs: 'ZOC' }],
    ['C4', '08:30', '09:30', 60, { kind: 'laterTrain' }],
    ['C5', '09:00', '10:00', 60, { kind: 'laterTrain' }],
  ];
  await page.route('**/api/Trips/plan?*', async (route) => {
    const params = new URL(route.request().url()).searchParams;
    sent.push(params);
    const counted = params.has('count');
    const rows: Row[] = counted ? first : [['C6', '09:30', '10:30', 60, { kind: 'fastest' }]];
    await route.fulfill({
      json: {
        ...avoidVtPlanBase(),
        results: 'options',
        ...(counted && { count: 5 }),
        segments: [
          {
            ...SEGMENT_DEFAULTS,
            originCrs: 'ZOA',
            destinationCrs: 'ZOD',
            itineraries: rows.map(([uid, departs, arrives, minutes, label]) => {
              const direct = trainItinerary(uid, 'GR', `${departs}:00`, `${arrives}:00`, minutes);
              return { ...(label.kind === 'alternative' ? changingAtZoc(direct) : direct), labels: [label] };
            }),
          },
        ],
        journeys: rows.map(([, departs, arrives, totalDurationMinutes, label]) => ({
          changeCount: 0,
          accessChangeCount: 0,
          departure: { time: `${departs}:00`, dayOffset: 0 },
          arrival: { time: `${arrives}:00`, dayOffset: 0 },
          totalDurationMinutes,
          labels: [label],
        })),
      } satisfies TripPlanResponse,
    });
  });
  return sent;
}

/** `direct`'s train as two, with a change at ZOC: 08:42 to platform 5, and on
 * from platform 11 at 08:50, but the first is 3 minutes late. */
function changingAtZoc(direct: TripPlanItinerary): TripPlanItinerary {
  const [leg] = direct.legs;
  if (leg?.kind !== 'train') throw new Error('fixture');
  return {
    ...direct,
    changeCount: 1,
    legs: [
      {
        ...leg,
        destinationCrs: 'ZOC',
        scheduledArrival: '08:42:00',
        publicArrival: '08:42:00',
        bookedDeparturePlatform: '2',
        bookedArrivalPlatform: '5',
        live: {
          status: 'Late',
          cancelled: false,
          delayMinutes: 3,
          arrivalDelayMinutes: 3,
          reason: null,
          reasonSource: null,
          platform: null,
          observedAt: null,
          interchangeFeasible: null,
        },
      },
      {
        ...leg,
        trainUid: `${leg.trainUid}B`,
        originCrs: 'ZOC',
        scheduledDeparture: '08:50:00',
        publicDeparture: '08:50:00',
        bookedDeparturePlatform: '11',
        bookedArrivalPlatform: '1',
      },
    ],
  };
}

test('Compare options gives the time to change, and the platforms under Details, by keyboard too', async ({ page }) => {
  await mockCompare(page);
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=07:30&results=options');
  await findRoutes(page);
  const cards = page.locator('[data-plan-entry]');
  await expect(cards).toHaveCount(5);
  // Direct trains have no Details.
  await expect(cards.getByRole('button', { name: /^Details/ })).toHaveCount(1);
  const card = cards.nth(2);
  const radio = card.getByRole('radio', { name: /^08:10 to 09:40.*1 change.*3 min late.*Change at .+, 5 min/ });
  await expect(radio).toHaveAccessibleDescription(/^Via /);
  const details = card.getByRole('button', { name: /^Details of the 08:10 to 09:40, Change at / });
  const legs = card.getByRole('list', { name: 'Legs' });
  await expect(details).toHaveAttribute('aria-expanded', 'false');
  await expect(legs).toBeHidden();

  await radio.focus();
  await page.keyboard.press('Tab');
  await expect(details).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(legs.getByText('5 min to change (was 8 min)', { exact: true })).toBeVisible();
  await expect(legs.locator('[data-platform-badge]')).toContainText([
    'Platform 2',
    'Platform 5',
    'Platform 11',
    'Platform 1',
  ]);
  await expect(radio).not.toBeChecked();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Space');
  await expect(radio).toBeChecked();
  await expect(legs).toBeVisible();
});

test('Compare options lists later departures under their own heading, and tracks one', async ({ page }) => {
  const sent = await mockCompare(page);
  let saved: { legs: Record<string, unknown>[] } | null = null;
  await page.route('**/api/Journeys/itinerary', async (route) => {
    saved = route.request().postDataJSON() as { legs: Record<string, unknown>[] };
    await route.fulfill({ json: savedItinerary(990002, saved.legs) });
  });
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=07:30&results=options');
  await findRoutes(page);
  const cards = page.locator('[data-plan-entry]');
  const later = page.locator('[data-apart-trains]');
  await expect(cards).toHaveCount(5);
  await expect(later.getByRole('heading', { level: 3, name: 'Later departures' })).toBeVisible();
  await expect(later.locator('[data-plan-entry]')).toHaveCount(2);
  await expect(cards.nth(2).getByText(/^Via /)).toBeVisible();

  await page.getByRole('button', { name: 'Later routes' }).click();
  await expect(later.locator('[data-plan-entry]')).toHaveCount(3);
  expect(sent.map((params) => [params.get('count'), params.get('departAfter')])).toEqual([
    ['5', '07:30:00'],
    [null, '09:01:00'],
  ]);

  await cards.nth(3).getByRole('radio').check({ force: true });
  await page.getByRole('button', { name: 'Track this journey' }).click();
  await expect.poll(() => saved?.legs.map((leg) => leg.trainUid)).toEqual(['C4']);
});

for (const width of [320, 390, 1366]) {
  test(`Compare options' five fit and have no axe violations at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await mockCompare(page);
    await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=07:30&results=options');
    await findRoutes(page);
    const cards = page.locator('[data-plan-entry]');
    await expect(cards).toHaveCount(5);
    await cards.getByRole('button', { name: /^Details/ }).click();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const { violations } = await new AxeBuilder({ page })
      .include('[data-plan-entry]')
      .include('[data-apart-trains]')
      .analyze();
    expect(violations).toEqual([]);
    if (width > 320) return;
    await setTextSize(page, 200);
    await expect(async () => {
      expect(await largeTextProblems(page)).toEqual([]);
      expect(await cutText(cards)).toEqual([]);
    }).toPass({ timeout: 5_000 });
  });
}

// The operator filter (2026-10-31): the seed's Compare options routes are
// run by VT and GR (`schedule_services`). The filter is restored from the
// URL into Advanced options and sent; the plan is answered here, as the api
// would answer it (its DB tests cover the search), so this file stays
// within `/Trips/plan`'s rate limit.
test('an operator filter from the URL avoids an operator, and says so', async ({ page }) => {
  let sent: URLSearchParams | null = null;
  await page.route('**/api/Trips/plan?*', async (route) => {
    sent = new URL(route.request().url()).searchParams;
    await route.fulfill({ json: avoidVtPlan });
  });
  await openPlan(page, 'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=07:30&avoidOperator=VT');
  await expect(page.getByRole('button', { name: /Advanced options ?\(1 set\)/ })).toBeVisible();
  await expect(page.getByText('Avoid VT', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Find routes' }).click();

  await expect(page.getByText('Showing routes that avoid VT.')).toBeVisible();
  expect(sent!.get('avoidOperator')).toBe('VT');
  const cards = page.locator('[data-plan-entry]');
  await expect(cards).toHaveCount(1);
  await expect(cards.nth(0).getByText('08:05 to 09:20', { exact: true })).toBeVisible();
  await expect(cards.nth(0).getByText('GR', { exact: true })).toBeVisible();

  // "Change" opens Advanced options at the operator field.
  await page.getByRole('button', { name: 'Change' }).click();
  await expect(page.getByRole('radio', { name: 'Avoid these' })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Avoid these' })).toBeFocused();
});

// Prefer (2026-10-31, P3): Compare options with GR preferred. The api's
// answer (fulfilled here, as above) adds GR's route as a labelled option.
test('preferring an operator adds its route to Compare options, labelled', async ({ page }) => {
  let sent: URLSearchParams | null = null;
  await page.route('**/api/Trips/plan?*', async (route) => {
    sent = new URL(route.request().url()).searchParams;
    await route.fulfill({ json: preferGrPlan });
  });
  await openPlan(
    page,
    'origin=ZOA&destination=ZOD&date=2026-09-17&departAfter=07:30&results=options&preferOperator=GR',
  );
  await expect(page.getByText('Prefer GR', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Find routes' }).click();
  const cards = page.locator('[data-plan-entry]');
  await expect(cards).toHaveCount(2);
  expect(sent!.get('preferOperator')).toBe('GR');
  expect(sent!.get('results')).toBe('options');
  await expect(cards.nth(1).getByText('GR only', { exact: true })).toBeVisible();
  await expect(page.locator('[data-operator-filter-banner]')).toHaveCount(0);
});

/** `/Trips/plan`'s answer for ZOA to ZOD with `preferOperator=GR`: VT's
 * fastest route, then GR's, labelled `operatorOnly`. */
const preferGrPlan = {
  ...avoidVtPlanBase(),
  results: 'options',
  avoidOperator: [],
  preferOperator: ['GR'],
  preferOperatorResult: 'added',
  segments: [
    {
      ...SEGMENT_DEFAULTS,
      originCrs: 'ZOA',
      destinationCrs: 'ZOD',
      cappedByMaxChanges: false,
      noResultReason: null,
      itineraries: [
        { ...trainItinerary('E2EOP1', 'VT', '08:00:00', '09:00:00', 60), labels: [{ kind: 'fastest' }] },
        {
          ...trainItinerary('E2EOP2', 'GR', '08:05:00', '09:20:00', 75),
          labels: [{ kind: 'operatorOnly', operators: ['GR'] }],
        },
      ],
    },
  ],
  journeys: [],
} satisfies TripPlanResponse;

/** One direct train itinerary, as the api serves it. */
function trainItinerary(
  uid: string,
  operator: string,
  departure: string,
  arrival: string,
  minutes: number,
): TripPlanItinerary {
  return {
    ...ITINERARY_DEFAULTS,
    legs: [
      plannedTrainLeg({
        trainUid: uid,
        serviceDate: '2026-09-17',
        originCrs: 'ZOA',
        destinationCrs: 'ZOD',
        scheduledDeparture: departure,
        scheduledArrival: arrival,
        publicDeparture: departure,
        publicArrival: arrival,
        operator,
      }),
    ],
    changeCount: 0,
    totalDurationMinutes: minutes,
  };
}

/** The top-level fields every plan answer here shares. */
function avoidVtPlanBase() {
  return {
    ...TRIP_PLAN_DEFAULTS,
    maxChanges: 4,
    serviceDates: ['2026-09-17'],
  };
}

/** `/Trips/plan`'s answer for ZOA to ZOD from 07:30 avoiding VT: only GR's
 * 08:05 via ZOC (the api's own shape, trimmed to what the page reads). */
const avoidVtPlan = {
  ...avoidVtPlanBase(),
  avoidOperator: ['VT'],
  segments: [
    {
      ...SEGMENT_DEFAULTS,
      originCrs: 'ZOA',
      destinationCrs: 'ZOD',
      itineraries: [trainItinerary('E2EOP2', 'GR', '08:05:00', '09:20:00', 75)],
    },
  ],
  journeys: [
    {
      changeCount: 0,
      accessChangeCount: 0,
      departure: { time: '08:05:00', dayOffset: 0 },
      arrival: { time: '09:20:00', dayOffset: 0 },
      totalDurationMinutes: 75,
    },
  ],
} satisfies TripPlanResponse;

// Rail, tram, rail (transit trip planning §11): the seed's "A rail, tram,
// rail route for /plan": ZTA 06:20 to MAN 06:50 (E2ETR1), the Blue Line
// from Piccadilly (9400ZZMAPIC) 07:02 to Eccles (9400ZZMAECC) 07:27,
// and ZTE 07:45 to ZTB 08:15 (E2ETR2), with walks between MAN and
// Piccadilly and between Eccles and ZTE (`transit_rail_links`). The api
// plans it for real; saving is answered here, so no journey is left behind
// for the other specs and screenshots.
test('plans a route with a tram in the middle, and saves the tram as an untracked leg', async ({ page }) => {
  let saved: { legs: Record<string, unknown>[] } | null = null;
  await page.route('**/api/Journeys/itinerary', async (route) => {
    saved = route.request().postDataJSON() as { legs: Record<string, unknown>[] };
    await route.fulfill({ json: savedItinerary(990001, saved.legs) });
  });
  await page.route(`**/api/Journeys/${testPublicId(990001)}`, (route) =>
    route.fulfill({ status: 404, body: 'Not found' }),
  );

  await openPlan(page, 'origin=ZTA&destination=ZTB&date=2026-09-17&departAfter=06:15');
  const response = await findRoutes(page);
  expect(new URL(response.url()).searchParams.get('transit')).toBe('true');

  const card = page.locator('[data-plan-entry]').first();
  await expect(card.locator('[data-departure-summary]').getByText('Tram', { exact: true })).toBeVisible();
  const legs = card.getByRole('list', { name: 'Legs' }).getByRole('listitem');
  // Train, change, tram, change, train.
  await expect(legs).toHaveCount(5);
  await expect(legs.nth(1)).toHaveText(/^12 min to change, walk about \d+ minWalk to Piccadilly tram stop$/);
  await expect(legs.nth(2)).toHaveText(/^07:02Piccadilly25 min.*Tram.*Blue Line.*07:27Eccles$/);
  await expect(legs.nth(3)).toHaveText(/^18 min to change, walk about \d+ minWalk to an unnamed station \(ZTE\)/);
  await expect(card.getByText('Scheduled times, not live')).toBeVisible();
  await expect(card).not.toContainText(/on time|expected|late/i);

  // The card's stretched label covers its radio (a clickable card).
  await card.getByRole('radio').check({ force: true });
  await page.getByRole('button', { name: 'Track this journey' }).click();
  await expect(page.getByText('Journey tracked')).toBeVisible();

  expect(saved).not.toBeNull();
  const savedLegs = saved!.legs;
  expect(savedLegs.map((leg) => leg.transitMode ?? 'train')).toEqual(['train', 'walk', 'tram', 'walk', 'train']);
  expect(savedLegs[0]).toMatchObject({
    trainUid: 'E2ETR1',
    serviceDate: '2026-09-17',
    originCrs: 'ZTA',
    destinationCrs: 'MAN',
  });
  // A walk to a stop is named after it, without its id: the api takes a
  // stop id only on a ride.
  // Each end of a walk between a station and a stop says what it is (DS-239).
  expect(savedLegs[1]).toMatchObject({ kind: 'untracked', destinationName: 'Piccadilly (Metrolink)' });
  expect(savedLegs[1]).not.toHaveProperty('destinationStopId');
  // The tram's own timetabled times (07:02 to 07:27 BST), its line, stations
  // and network ride.
  expect(savedLegs[2]).toEqual({
    kind: 'untracked',
    transitMode: 'tram',
    originName: 'Piccadilly',
    destinationName: 'Eccles',
    lineName: 'Blue Line',
    originStopId: '9400ZZMAPIC',
    destinationStopId: '9400ZZMAECC',
    plannedDeparture: '2026-09-17T06:02:00.000Z',
    plannedArrival: '2026-09-17T06:27:00.000Z',
    // Its network ride, to find it in the timetable again (DS-237).
    transitNetwork: 'metrolink',
    transitLineId: 'blue',
    headsign: 'Eccles',
  });
  expect(savedLegs[3]).toMatchObject({ kind: 'untracked', originName: 'Eccles (Metrolink)' });
  expect(savedLegs[3]).not.toHaveProperty('originStopId');
  expect(savedLegs[4]).toMatchObject({ trainUid: 'E2ETR2', originCrs: 'ZTE', destinationCrs: 'ZTB' });
});

// A timetable TRANSFER link between two different stations (Euston to
// Victoria is a 19-minute one) is a journey of its own: the card says
// "Transfer" (#95), and saving the plan keeps it as an untracked `transfer`
// leg on its times, not a change within one station to drop. One London
// Underground runs (`operator: LT`) is a known Tube hop: "Tube" on the card,
// a `tube` leg saved; so is one with a Tube stop at both ends, which saves
// both stop ids (only a plain transfer's mode can't have them). The plan
// (made-up codes) and the save are answered here, so this spends none of
// the file's `/Trips/plan` budget.
const ZXB_STOP = { id: '940GZZLUZXB', name: 'Zed Bee', modes: ['tube'], lines: [] };
const ZXC_STOP = { id: '940GZZLUZXC', name: 'Zed Cee', modes: ['tube'], lines: [] };
// A transfer leg's `operator` is absent, not `null`, when no operator runs it.
const TRANSFER_CASES = [
  {
    name: 'an untracked transfer leg',
    plan: {},
    label: 'Transfer',
    saved: { transitMode: 'transfer', originName: 'ZXB', destinationName: 'ZXC' },
  },
  {
    name: 'a Tube leg when London Underground runs it',
    plan: { operator: 'LT' },
    label: 'Tube',
    saved: { transitMode: 'tube', originName: 'ZXB', destinationName: 'ZXC' },
  },
  {
    name: 'a Tube leg with both stop ids when both ends are Tube stops',
    plan: { originStop: ZXB_STOP, destinationStop: ZXC_STOP },
    label: 'Tube',
    saved: {
      transitMode: 'tube',
      originName: 'Zed Bee',
      destinationName: 'Zed Cee',
      originStopId: '940GZZLUZXB',
      destinationStopId: '940GZZLUZXC',
    },
  },
];
for (const { name, plan, label, saved: expected } of TRANSFER_CASES) {
  test(`saves a TRANSFER link between two stations as ${name}`, async ({ page }) => {
    const train = (trainUid: string, originCrs: string, destinationCrs: string, dep: string, arr: string) =>
      plannedTrainLeg({
        trainUid,
        serviceDate: '2026-09-17',
        originCrs,
        destinationCrs,
        scheduledDeparture: dep,
        scheduledArrival: arr,
        publicDeparture: dep,
        publicArrival: arr,
      });
    const transferPlan = {
      ...TRIP_PLAN_DEFAULTS,
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'ZEA',
          destinationCrs: 'ZEC',
          itineraries: [
            {
              ...ITINERARY_DEFAULTS,
              legs: [
                train('E2EXF1', 'ZEA', 'ZXB', '08:00:00', '08:40:00'),
                {
                  kind: 'transfer',
                  mode: 'TRANSFER',
                  originCrs: 'ZXB',
                  destinationCrs: 'ZXC',
                  minutes: 19,
                  ...plan,
                },
                train('E2EXF2', 'ZXC', 'ZEC', '09:10:00', '09:50:00'),
              ],
              changeCount: 1,
              totalDurationMinutes: 110,
            },
          ],
        },
      ],
    } satisfies TripPlanResponse;
    await page.route('**/api/Trips/plan?*', (route) => route.fulfill({ json: transferPlan }));
    let saved: { legs: Record<string, unknown>[] } | null = null;
    await page.route('**/api/Journeys/itinerary', async (route) => {
      saved = route.request().postDataJSON() as { legs: Record<string, unknown>[] };
      await route.fulfill({ json: savedItinerary(990002, saved.legs) });
    });
    await page.route(`**/api/Journeys/${testPublicId(990002)}`, (route) =>
      route.fulfill({ status: 404, body: 'Not found' }),
    );

    await openPlan(page, 'origin=ZEA&destination=ZEC&date=2026-09-17&departAfter=07:30');
    await findRoutes(page);
    const card = page.locator('[data-plan-entry]').first();
    const way = label === 'Transfer' ? 'transfer' : label;
    await expect(card.getByText(`30 min to change, ${way} about 19 min`, { exact: true })).toBeVisible();
    await expect(card.getByText(`${label} to ZXC`, { exact: true })).toBeVisible();
    await card.getByRole('radio').check({ force: true });
    await page.getByRole('button', { name: 'Track this journey' }).click();
    await expect(page.getByText('Journey tracked')).toBeVisible();

    expect(saved).not.toBeNull();
    expect(saved!.legs).toEqual([
      {
        trainUid: 'E2EXF1',
        serviceDate: '2026-09-17',
        originCrs: 'ZEA',
        destinationCrs: 'ZXB',
        bookedDeparture: '2026-09-17T07:00:00.000Z',
        bookedArrival: '2026-09-17T07:40:00.000Z',
      },
      // From the first train's arrival (08:40 BST) for 19 minutes.
      {
        kind: 'untracked',
        ...expected,
        plannedDeparture: '2026-09-17T07:40:00.000Z',
        plannedArrival: '2026-09-17T07:59:00.000Z',
      },
      {
        trainUid: 'E2EXF2',
        serviceDate: '2026-09-17',
        originCrs: 'ZXC',
        destinationCrs: 'ZEC',
        bookedDeparture: '2026-09-17T08:10:00.000Z',
        bookedArrival: '2026-09-17T08:50:00.000Z',
      },
    ]);
  });
}

// Wimbledon to Milton Keynes by the District line, as production planned
// it on 2026-11-02 (made-up codes and times here): a walk into a TfL
// station, a timetabled Tube ride, a walk out, then a train. The save is
// answered as the api's validator would (`journeys::attach_untracked_stops`):
// a stop id on a leg whose mode can't have one is a 400, "Only a tube, dlr,
// tram, metro leg can have a stop id." Each walk once carried its stop's id
// and the save failed.
test('saves a plan with walks to and from a Tube station, the stop ids only on the Tube ride', async ({ page }) => {
  const walk = (end: 'to' | 'from', crs: string, stop: { id: string; name: string }) => ({
    kind: 'transfer' as const,
    mode: 'WALK',
    originCrs: end === 'to' ? crs : null,
    destinationCrs: end === 'to' ? null : crs,
    minutes: 4,
    transitWalk: { network: 'tfl', stop, towardsStop: end === 'to', walkMinutes: 2, estimated: true },
  });
  // London Euston's Tube station, named as TfL names it: the walk's two
  // ends would read alike without their kinds (DS-239).
  const euston = { id: '940GZZLUEUS', name: 'Euston' };
  const westTest = { id: '940GZZLUWTS', name: 'West Test' };
  const tubePlan = {
    ...TRIP_PLAN_DEFAULTS,
    segments: [
      {
        ...SEGMENT_DEFAULTS,
        originCrs: 'ZEA',
        destinationCrs: 'ZEC',
        itineraries: [
          {
            ...ITINERARY_DEFAULTS,
            legs: [
              walk('to', 'EUS', euston),
              {
                kind: 'transit',
                network: 'tfl',
                serviceMode: 'tube',
                liveTracking: false,
                realtime: false,
                serviceDate: '2026-09-17',
                scheduledDeparture: '08:09:00',
                scheduledArrival: '08:25:00',
                departureDayOffset: 0,
                arrivalDayOffset: 0,
                line: { id: 'tfl:district', name: 'District', colour: '#13843f' },
                headsign: null,
                originCrs: null,
                destinationCrs: null,
                originStop: { ...euston, platform: null },
                destinationStop: { ...westTest, platform: null },
                headwayMinutes: 4,
                notices: [],
              },
              walk('from', 'ZWT', westTest),
              plannedTrainLeg({
                trainUid: 'E2EWM1',
                serviceDate: '2026-09-17',
                originCrs: 'ZWT',
                destinationCrs: 'ZEC',
                scheduledDeparture: '08:47:00',
                scheduledArrival: '09:50:00',
                publicDeparture: '08:47:00',
                publicArrival: '09:50:00',
              }),
            ],
            changeCount: 1,
            totalDurationMinutes: 110,
          },
        ],
      },
    ],
  } satisfies TripPlanResponse;
  await page.route('**/api/Trips/plan?*', (route) => route.fulfill({ json: tubePlan }));
  const RIDES_WITH_TFL_STOPS = ['tube', 'dlr', 'tram', 'metro'];
  // The names come only once the save is pressed: it waits for them (DS-1366).
  let press = () => {};
  const pressed = new Promise<void>((resolve) => (press = resolve));
  await page.route('**/api/stations?*', async (route) => {
    await pressed;
    await route.continue();
  });
  let saved: { legs: Record<string, unknown>[] } | null = null;
  await page.route('**/api/Journeys/itinerary', async (route) => {
    saved = route.request().postDataJSON() as { legs: Record<string, unknown>[] };
    const refused = saved.legs.some(
      (leg) =>
        (leg.originStopId !== undefined || leg.destinationStopId !== undefined) &&
        !RIDES_WITH_TFL_STOPS.includes(String(leg.transitMode)),
    );
    await (refused
      ? route.fulfill({
          status: 400,
          json: { error: 'invalid_itinerary', message: 'Only a tube, dlr, tram, metro leg can have a stop id.' },
        })
      : route.fulfill({ json: savedItinerary(990003, saved.legs) }));
  });
  await page.route(`**/api/Journeys/${testPublicId(990003)}`, (route) =>
    route.fulfill({ status: 404, body: 'Not found' }),
  );

  await openPlan(page, 'origin=ZEA&destination=ZEC&date=2026-09-17&departAfter=07:30');
  await findRoutes(page);
  const card = page.locator('[data-plan-entry]').first();
  await expect(card.getByText('Walk to Euston (Tube), about 4 min', { exact: true })).toBeVisible();
  await expect(card.getByText(/^\d+ min to change, walk about 2 min$/)).toBeVisible();
  await card.getByRole('radio').check({ force: true });
  await page.getByRole('button', { name: 'Track this journey' }).click();
  press();
  await expect(page.getByText('Journey tracked')).toBeVisible();
  await expect(page.getByText("Couldn't track this journey")).toHaveCount(0);

  expect(saved).not.toBeNull();
  expect(saved!.legs.map((leg) => leg.transitMode ?? 'train')).toEqual(['walk', 'tube', 'walk', 'train']);
  expect(saved!.legs[0]).toMatchObject({
    originName: 'London Euston (National Rail)',
    destinationName: 'Euston (Tube)',
  });
  expect(saved!.legs[0]).not.toHaveProperty('destinationStopId');
  expect(saved!.legs[1]).toMatchObject({
    originName: 'Euston',
    originStopId: '940GZZLUEUS',
    destinationStopId: '940GZZLUWTS',
  });
  expect(saved!.legs[2]).toMatchObject({ originName: 'West Test (Tube)' });
  expect(saved!.legs[2]).not.toHaveProperty('originStopId');
});
