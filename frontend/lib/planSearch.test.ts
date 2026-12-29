import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  departuresRequest,
  fallbackRequest,
  loadMore,
  MAX_REQUESTS_PER_PAGE,
  PlanSession,
  searchPlan,
} from './planSearch';
import { isDone, startList, type PageDirection, type PlanList } from './tripPlanPaging';
import { apiQuery } from './tripPlanTiming';
import type { TripPlanQuery } from './tripPlan';
import type { TripPlanResponse } from './types';
import { ITINERARY_DEFAULTS, SEGMENT_DEFAULTS, TRIP_PLAN_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';

const DATE = '2026-10-24';
const base: TripPlanQuery = {
  originCrs: 'EUS',
  destinationCrs: 'MKC',
  waypointCrs: [],
  date: DATE,
  departAfter: '09:00',
  results: 'fastest',
};

type Train = [uid: string, departs: string, arrives: string];

/** The api's answer listing `trains`, all direct. */
function answer(...trains: Train[]): TripPlanResponse {
  const at = (time: string) => ({ time: `${time}:00`, dayOffset: 0 });
  return {
    ...TRIP_PLAN_DEFAULTS,
    count: 5,
    segments: [
      {
        ...SEGMENT_DEFAULTS,
        originCrs: 'EUS',
        destinationCrs: 'MKC',
        itineraries: trains.map(([trainUid, departs, arrives]) => ({
          ...ITINERARY_DEFAULTS,
          legs: [
            plannedTrainLeg({
              trainUid,
              serviceDate: DATE,
              originCrs: 'EUS',
              destinationCrs: 'MKC',
              scheduledDeparture: `${departs}:00`,
              scheduledArrival: `${arrives}:00`,
            }),
          ],
          changeCount: 0,
          totalDurationMinutes: 60,
        })),
      },
    ],
    journeys: trains.map(([, departs, arrives]) => ({
      changeCount: 0,
      accessChangeCount: 0,
      departure: at(departs),
      arrival: at(arrives),
      totalDurationMinutes: 60,
    })),
  };
}

/** `results=departures`'s answer listing `trains`, all direct. */
const departuresAnswer = (...trains: Train[]): TripPlanResponse => ({ ...answer(...trains), results: 'departures' });

/** An answer to a search without `count`. */
function departuresFree({ count: _count, ...plan }: TripPlanResponse): TripPlanResponse {
  return plan;
}

const refusal = (status: number, body = '') => ({ ok: false, status, text: () => Promise.resolve(body) });

/** Answers each request in turn; a number is a refusal with that status. */
function stubAnswers(...answers: (TripPlanResponse | number)[]) {
  const fetchMock = vi.fn<(url: string) => Promise<unknown>>();
  answers.forEach((plan, i) =>
    fetchMock.mockResolvedValueOnce(
      typeof plan === 'number' ? refusal(plan, `Refused ${i + 1}.`) : { ok: true, json: () => Promise.resolve(plan) },
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  return (call: number) => new URL(fetchMock.mock.calls[call]![0], 'http://localhost').searchParams;
}

beforeEach(() => {
  // Each 503 is logged.
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('fallbackRequest', () => {
  it('asks a plain search for three departures and every direct train, by either time', () => {
    expect(fallbackRequest(base)).toEqual({ ...base, count: 3, direct: 'all' });
    const arriveBy = { ...base, departAfter: undefined, arriveBy: '10:00' };
    expect(fallbackRequest(arriveBy)).toEqual({ ...arriveBy, count: 3, direct: 'all' });
  });

  it.each([
    ['Compare options', { ...base, results: 'options' as const }],
    ['stops to call at', { ...base, waypointCrs: ['WFJ'] }],
    ['no time', { ...base, departAfter: undefined }],
    ['leaving before 03:00', { ...base, departAfter: '02:59' }],
    ['arriving before 03:00', { ...base, departAfter: undefined, arriveBy: '00:30' }],
  ])('leaves a search the api refuses `count` for as it was: %s', (_name, query) => {
    const sent = apiQuery(query);
    expect(fallbackRequest(sent)).toBe(sent);
  });

  it('ignores a stop field left empty', () => {
    expect(fallbackRequest({ ...base, waypointCrs: [''] }).count).toBe(3);
  });
});

describe('departuresRequest', () => {
  it('asks for three departures and no other routes', () => {
    expect(departuresRequest(base)).toEqual({ ...base, results: 'departures', count: 3, alternatives: false });
  });

  it('is used before 03:00 too, on both dates', () => {
    expect(departuresRequest(apiQuery({ ...base, departAfter: '00:30' }))).toMatchObject({
      results: 'departures',
      date: '2026-10-23',
      dayOffset: 1,
      acrossMidnight: true,
    });
  });

  it.each([
    ['Compare options', { ...base, results: 'options' as const }],
    ['stops to call at', { ...base, waypointCrs: ['WFJ'] }],
    ['no time', { ...base, departAfter: undefined }],
    ['"Prefer these" operators', { ...base, operatorMode: 'prefer' as const, operators: ['GR'] }],
    ['a cap on changes', { ...base, maxChanges: 2 }],
    ['a cap of no changes', { ...base, maxChanges: 0 }],
  ])('is not used with %s', (_name, query) => {
    expect(departuresRequest(apiQuery(query))).toBeNull();
  });
});

describe('searchPlan', () => {
  it('sends the departures search and says which date it was for', async () => {
    const sent = stubAnswers(departuresAnswer(['A', '09:05', '10:05']));
    const page = await searchPlan(base);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
    expect(sent(0).get('results')).toBe('departures');
    expect(sent(0).get('count')).toBe('3');
    expect(sent(0).has('direct')).toBe(false);
    expect(sent(0).get('alternatives')).toBe('false');
    expect(page.serviceDate).toBe(DATE);
  });

  it('looks past an empty first page, three requests at most', async () => {
    const empty: TripPlanResponse = { ...answer(), resumeFrom: { time: '10:00:00', dayOffset: 0 } };
    let sent = stubAnswers(empty, answer(['A', '10:05', '11:05']));
    expect((await searchPlan(base)).plan.journeys).toHaveLength(1);
    expect(sent(1).get('departAfter')).toBe('10:00:00');
    sent = stubAnswers(empty, empty, empty, empty);
    const page = await searchPlan(base);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(3);
    // Still a list, to look further from.
    const list = startList(base, DATE, page.plan)!;
    expect(list.entries).toEqual([]);
    expect(isDone(list, 'later')).toBe(false);
  });

  it('searches the day before for a time just after midnight, and falls back without `count`', async () => {
    const sent = stubAnswers(503, departuresFree(answer(['A', '00:40', '01:40'])));
    const page = await searchPlan({ ...base, departAfter: '00:30' });
    expect(sent(1).get('results')).toBe('fastest');
    expect(sent(1).has('count')).toBe(false);
    expect(sent(1).get('acrossMidnight')).toBe('true');
    expect(page.serviceDate).toBe('2026-10-23');
  });

  it('looks further on both dates past an empty first page before 03:00, and hands over after it', async () => {
    const empty = (time: string): TripPlanResponse => ({
      ...departuresAnswer(),
      resumeFrom: { time: `${time}:00`, dayOffset: 1 },
    });
    const sent = stubAnswers(empty('02:10'), empty('05:00'));
    const query = { ...base, departAfter: '00:30' };
    const page = await searchPlan(query);
    expect(Object.fromEntries(sent(1))).toMatchObject({
      date: '2026-10-23',
      departAfter: '02:10:00',
      acrossMidnight: 'true',
    });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    const next = stubAnswers(departuresAnswer(['A', '05:10', '06:10']));
    await loadMore(startList(query, page.serviceDate, page.plan)!, 'later', new PlanSession());
    expect(next(0).get('alternatives')).toBe('false');
    expect(next(0).has('acrossMidnight')).toBe(false);
    expect(next(0).get('date')).toBe(DATE);
    expect(next(0).get('departAfter')).toBe('05:00:00');
  });

  it('falls back when the departures search is busy, for that search alone', async () => {
    const session = new PlanSession();
    let sent = stubAnswers(503, { ...answer(['A', '09:05', '10:05']), resumeFrom: { time: '09:06:00', dayOffset: 0 } });
    expect((await searchPlan(base, session)).plan.journeys).toHaveLength(1);
    expect([sent(0).get('results'), sent(1).get('results')]).toEqual(['departures', 'fastest']);
    expect(sent(1).get('direct')).toBe('all');
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
    sent = stubAnswers(departuresAnswer(['A', '09:05', '10:05']));
    await searchPlan(base, session);
    expect(sent(0).get('results')).toBe('departures');
  });

  it('asks a busy departures search once more before believing that nothing is left', async () => {
    const sent = stubAnswers(503, answer(), departuresAnswer(['A', '23:05', '23:55']));
    expect((await searchPlan(base)).plan.journeys).toHaveLength(1);
    expect(sent(2).get('results')).toBe('departures');
    stubAnswers(503, answer(['B', '09:05', '10:05']), 503);
    const { plan } = await searchPlan(base);
    expect(plan.journeys).toHaveLength(1);
    expect(isDone(startList(base, DATE, plan)!, 'later')).toBe(true);
  });

  it('never asks again once a search with no options of its own is refused', async () => {
    const session = new PlanSession();
    stubAnswers(400, answer(['A', '09:05', '10:05']));
    await searchPlan(base, session);
    const sent = stubAnswers(answer(['A', '09:05', '10:05']), answer(['A', '09:05', '10:05']));
    await searchPlan(base, session);
    await searchPlan({ ...base, viaCrs: ['WFJ'] }, session);
    expect([sent(0).get('results'), sent(1).get('results')]).toEqual(['fastest', 'fastest']);
  });

  it('remembers a refusal with options for those options alone', async () => {
    const session = new PlanSession();
    const odd = { ...base, viaCrs: ['WFJ', 'TRI', 'HML'] };
    stubAnswers(400, answer(['A', '09:05', '10:05']));
    await searchPlan(odd, session);
    const sent = stubAnswers(answer(['A', '09:05', '10:05']), departuresAnswer(['A', '09:05', '10:05']));
    await searchPlan({ ...odd, departAfter: '10:00' }, session);
    await searchPlan(base, session);
    expect([sent(0).get('results'), sent(1).get('results')]).toEqual(['fastest', 'departures']);
  });

  it("gives today's search's own error when it is refused as well, and remembers nothing", async () => {
    const session = new PlanSession();
    stubAnswers(400, 400);
    await expect(searchPlan(base, session)).rejects.toMatchObject({ status: 400, message: 'Refused 2.' });
    const sent = stubAnswers(departuresAnswer(['A', '09:05', '10:05']));
    await searchPlan(base, session);
    expect(sent(0).get('results')).toBe('departures');
  });

  it('still finds a route over the cap on changes', async () => {
    const requests = mockServices(
      [{ uid: 'C', date: 0, departs: 600, arrives: 700, direct: false }],
      undefined,
      () => 'on',
    );
    const { plan } = await searchPlan({ ...base, maxChanges: 0 });
    expect(plan.journeys).toHaveLength(1);
    expect(requests.map((sent) => [sent.get('results'), sent.get('maxChanges')])).toEqual([['fastest', '0']]);
  });

  it('asks nothing more for a search that a newer one replaced', async () => {
    let current = true;
    const refuse = () => {
      current = false;
      return Promise.resolve(refusal(503));
    };
    stubAnswers();
    vi.mocked(fetch).mockImplementationOnce(refuse as never);
    await expect(searchPlan(base, new PlanSession(), () => current)).rejects.toThrow();
    expect(asked()).toBe(1);

    // Nor again after an empty fallback.
    current = true;
    stubAnswers(503);
    vi.mocked(fetch).mockImplementationOnce((() => {
      current = false;
      return Promise.resolve({ ok: true, json: () => Promise.resolve(answer()) });
    }) as never);
    await searchPlan(base, new PlanSession(), () => current);
    expect(asked()).toBe(2);
  });

  it('does not ask a busy search again when few requests are left', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const session = new PlanSession();
    for (let i = 0; i < 6; i += 1) session.budget.spend();
    stubAnswers(503, answer(), departuresAnswer(['A', '23:05', '23:55']));
    expect((await searchPlan(base, session)).plan.journeys).toHaveLength(0);
    expect(asked()).toBe(2);
  });

  it.each([429, 500, 504])('does not ask twice after a %i', async (status) => {
    stubAnswers(status);
    await expect(searchPlan(base)).rejects.toMatchObject({ status });
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });
});

describe('searchPlan with "Compare options"', () => {
  const compare: TripPlanQuery = { ...base, results: 'options' };
  const options = (...trains: Train[]): TripPlanResponse => ({ ...answer(...trains), results: 'options' });
  const A: Train = ['A', '09:05', '10:05'];
  const counts = (sent: (call: number) => URLSearchParams) =>
    vi.mocked(fetch).mock.calls.map((_, call) => sent(call).get('count'));

  it('asks for five options, with nothing the api refuses beside them', async () => {
    const sent = stubAnswers(options(A));
    await searchPlan(compare);
    expect(sent(0).get('results')).toBe('options');
    expect(sent(0).get('count')).toBe('5');
    expect(sent(0).has('direct')).toBe(false);
    expect(sent(0).has('alternatives')).toBe(false);
    expect(asked()).toBe(1);
  });

  it.each([
    ['stops to call at', { waypointCrs: ['WFJ'] }],
    ['no time', { departAfter: undefined }],
    ['a time before 03:00', { departAfter: '00:30' }],
    ['"Prefer these" operators', { operatorMode: 'prefer' as const, operators: ['GR'] }],
    ['a cap on changes', { maxChanges: 0 }],
  ])('asks for five with %s too', async (_name, more) => {
    const sent = stubAnswers(options(A));
    await searchPlan({ ...compare, ...more });
    expect(counts(sent)).toEqual(['5']);
  });

  it('asks an api that refuses the count without it, and not again', async () => {
    const session = new PlanSession();
    let sent = stubAnswers(400, departuresFree(options(A)));
    expect((await searchPlan(compare, session)).plan.journeys).toHaveLength(1);
    expect(counts(sent)).toEqual(['5', null]);
    sent = stubAnswers(departuresFree(options(A)));
    await searchPlan(compare, session);
    expect(counts(sent)).toEqual([null]);
    // It says nothing about the departures search.
    sent = stubAnswers(departuresAnswer(A));
    await searchPlan(base, session);
    expect(sent(0).get('results')).toBe('departures');
  });

  it("gives today's search's own error when it is refused as well, and remembers nothing", async () => {
    const session = new PlanSession();
    stubAnswers(400, 400);
    await expect(searchPlan(compare, session)).rejects.toMatchObject({ status: 400, message: 'Refused 2.' });
    const sent = stubAnswers(options(A));
    await searchPlan(compare, session);
    expect(counts(sent)).toEqual(['5']);
  });

  it('asks without the count when the api is too busy for it, and with it the next time', async () => {
    const session = new PlanSession();
    let sent = stubAnswers(503, departuresFree(options(A)));
    expect((await searchPlan(compare, session)).plan.journeys).toHaveLength(1);
    expect(counts(sent)).toEqual(['5', null]);
    sent = stubAnswers(options(A));
    await searchPlan(compare, session);
    expect(counts(sent)).toEqual(['5']);
    // Too busy for any search.
    stubAnswers(503, 503);
    await expect(searchPlan(compare, session)).rejects.toMatchObject({ status: 503 });
  });

  it.each([404, 429, 500])('does not ask twice after a %i', async (status) => {
    stubAnswers(status);
    await expect(searchPlan(compare)).rejects.toMatchObject({ status });
    expect(asked()).toBe(1);
  });

  it('is not taken for a list of departures that has ended', async () => {
    const plan = options(A, ['L', '09:35', '10:35']);
    plan.journeys[1]!.labels = [{ kind: 'laterTrain' }];
    const list = startList(compare, DATE, plan)!;
    expect(isDone(list, 'later')).toBe(false);
    expect(isDone(list, 'earlier')).toBe(false);
    // A further page has the few that differ, and starts after the last shown.
    const sent = stubAnswers(departuresFree(options(['M', '10:05', '11:05'])));
    const more = await loadMore(list, 'later', new PlanSession());
    expect(more.added).toBe(1);
    expect(asked()).toBe(1);
    expect(sent(0).get('departAfter')).toBe('09:36:00');
    expect(sent(0).get('results')).toBe('options');
    expect(sent(0).has('count')).toBe(false);
  });
});

/** One journey of a made-up timetable: a direct train, or one with a change,
 * of the service date `date` days from `DATE`. In minutes from that date's
 * midnight, so past 1440 it runs on into the next. */
interface Service {
  uid: string;
  date: number;
  departs: number;
  arrives: number;
  direct: boolean;
}

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const dayOf = (date: string) => Math.round((Date.parse(date) - Date.parse(DATE)) / 86_400_000);

/** What the api answers from `services`, as `plan_trip_series` and
 * `merge_departures` do. With `count`: up to eight direct trains, and a series
 * of the best journeys, each from a minute past the last, which gives up when
 * the next is over an hour away. Of both, `count` are listed, and `resumeFrom`
 * finds the rest. Without: the one best journey. Each on the trains of the
 * date asked for, and with `acrossMidnight` the next date's too.
 *
 * With `walk`, walking that many minutes is always possible as well. It is
 * listed once, the series steps on 5 minutes from it, 12 times at most, and
 * ends when no train is left.
 *
 * `departures` is what `results=departures` does each time: `on`, `busy` or
 * `off`. `requests` leaves out the refused ones. On ([`departuresPage`]), it
 * lists every direct train and each connection none beats, by four hours, or
 * by as many minutes as `stops` says, when the search stops early. */
function mockServices(
  services: Service[],
  walk?: number,
  departures: () => 'on' | 'busy' | 'off' = () => 'off',
  stops: () => number | null = () => null,
) {
  const requests: URLSearchParams[] = [];
  const fetchMock = vi.fn((url: string) => {
    const params = new URL(url, 'http://localhost').searchParams;
    const departuresMode = params.get('results') === 'departures';
    if (departuresMode) {
      const state = departures();
      if (state !== 'on') return Promise.resolve(refusal(state === 'busy' ? 503 : 400));
    }
    requests.push(params);
    const day = dayOf(params.get('date')!);
    const across = params.get('acrossMidnight') === 'true';
    const after = params.has('departAfter') || !params.has('arriveBy');
    const time = params.get('departAfter') ?? params.get('arriveBy') ?? '00:00';
    const bound = minutes(time) + Number(params.get('dayOffset') ?? 0) * 1440;
    const pool = services
      .filter((it) => it.date === day || (across && it.date === day + 1))
      .map((it) => {
        const shift = (it.date - day) * 1440;
        return { ...it, departs: it.departs + shift, arrives: it.arrives + shift };
      })
      .sort((a, b) => a.departs - b.departs || a.arrives - b.arrives);
    const isWalk = (it: Service) => it.uid === 'WALK';
    const best = (at: number): Service | undefined => {
      const left = pool.filter((it) => (after ? it.departs >= at : it.arrives <= at));
      if (walk !== undefined) {
        const departs = after ? at : at - walk;
        left.push({ uid: 'WALK', date: day, departs, arrives: departs + walk, direct: false });
      }
      return left.sort((a, b) =>
        after ? a.arrives - b.arrives || b.departs - a.departs : b.departs - a.departs || a.arrives - b.arrives,
      )[0];
    };

    const count = Number(params.get('count') ?? 0);
    let kept: Service[];
    let resume: number | undefined;
    let others: Service[] = [];
    let cutShort = false;
    if (departuresMode) {
      // A hard limit here, where `fastest` only says that a route is over it.
      const allowed = params.get('maxChanges') === '0' ? pool.filter((it) => it.direct) : pool;
      const stop = stops();
      cutShort = stop !== null;
      ({ kept, resume, others } = departuresPage(allowed, bound, after, count, walk, stop));
      if (params.get('alternatives') === 'false') others = [];
      kept = [...kept, ...others];
    } else if (count === 0) {
      kept = [best(bound)].filter((it) => it !== undefined);
    } else {
      const series: Service[] = [];
      let at = bound;
      let more = true;
      let walks = 0;
      while (series.length < count && walks < 12) {
        const next = best(at);
        more = next !== undefined;
        if (!next) break;
        if (isWalk(next)) {
          more = pool.some((it) => (after ? it.departs >= at : it.departs < at));
          if (!series.some(isWalk) && next.departs >= 0) series.push(next);
          if (!more) break;
          walks += 1;
          at += after ? 5 : -5;
          continue;
        }
        if (after ? next.departs > at + 60 : next.arrives < at - 60) {
          at += after ? 60 : -60;
          break;
        }
        series.push(next);
        at = after ? next.departs + 1 : next.arrives - 1;
      }
      const end = more ? { next: at, departs: series.at(-1)?.departs ?? Infinity } : undefined;
      const all = pool.filter((it) => it.direct && (after ? it.departs >= bound : it.arrives <= bound));
      const direct = after ? all.slice(0, 8) : all.slice(-8);
      const full = direct.length >= count;
      const edge = full ? (after ? direct.at(-1) : direct[0]) : undefined;
      const bounds = [...(end ? [end.next] : []), ...(edge ? [after ? edge.departs + 1 : edge.arrives - 1] : [])];
      const merged = [...direct, ...series.filter((it) => !it.direct)].sort(
        (a, b) => a.departs - b.departs || a.arrives - b.arrives,
      );
      const within = (it: Service) =>
        after
          ? (!edge || it.departs <= edge.departs) && (!end || it.departs < end.next)
          : (!edge || it.departs >= edge.departs) && (!end || it.departs >= end.departs || it.arrives > end.next);
      kept = merged.filter(within);
      const dropped = merged.filter((it) => !within(it));
      const extra = Math.max(0, kept.length - count);
      if (after) {
        dropped.push(...kept.splice(kept.length - extra));
        bounds.push(...dropped.map((it) => it.departs));
        if (bounds.length > 0) resume = Math.max(Math.min(...bounds), bound + 1);
      } else {
        const now = kept.filter((it) => it.arrives === bound);
        const later = kept.filter((it) => it.arrives !== bound);
        dropped.push(...later.splice(0, extra));
        kept = [...now, ...later].sort((a, b) => a.departs - b.departs || a.arrives - b.arrives);
        bounds.push(...dropped.map((it) => it.arrives));
        if (bounds.length > 0) resume = Math.min(Math.max(...bounds), bound - 1);
        if (resume !== undefined && resume < 0) resume = undefined;
      }
    }

    const at = (value: number) => ({ time: `${clock(value % 1440)}:00`, dayOffset: Math.floor(value / 1440) });
    const { count: _count, ...plan } = answer(...kept.map((it): Train => [it.uid, '00:00', '00:00']));
    kept.forEach((it, i) => {
      const itinerary = plan.segments[0]!.itineraries[i]!;
      const leg = itinerary.legs[0]!;
      if (!it.direct) itinerary.legs = [leg, { ...leg }];
      if (isWalk(it)) {
        itinerary.legs = [
          { kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'MKC', minutes: walk ?? 0 },
        ];
      }
      plan.journeys[i] = {
        ...plan.journeys[i]!,
        departure: at(it.departs),
        arrival: at(it.arrives),
        labels: others.includes(it) ? [{ kind: 'alternative', viaCrs: null }] : [],
      };
    });
    const body: TripPlanResponse = {
      ...plan,
      ...(departuresMode && { results: 'departures' }),
      ...(count > 0 && { count }),
      ...(resume !== undefined && { resumeFrom: at(resume), searchCutShort: cutShort }),
    };
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return requests;
}

/** A page of `results=departures` from `pool`: those leaving (arriving by) in
 * the four hours from `bound`, the last minute included, `count` of them and
 * any in the last one's minute, or fewer and the first one past them. Then two
 * connections from the next pages as other routes. A walk is on every page, on
 * top. A search that `stop`s early lists what it got to, which can be nothing,
 * and never knows that no more is left. */
function departuresPage(
  pool: Service[],
  bound: number,
  after: boolean,
  count: number,
  walk: number | undefined,
  stop: number | null,
) {
  const PAGE = 240;
  const at = (it: Service) => (after ? it.departs : -it.arrives);
  const from = after ? bound : -bound;
  const inTime = pool.filter((it) => at(it) >= from);
  const beats = (a: Service, b: Service) =>
    a.departs >= b.departs && a.arrives <= b.arrives && (a.departs > b.departs || a.arrives < b.arrives);
  const sensible = inTime
    .filter((it) => it.direct || !inTime.some((other) => beats(other, it)))
    .filter((it) => walk === undefined || it.arrives - it.departs <= walk - 5)
    .sort((a, b) => at(a) - at(b));
  const page = sensible.filter((it) => at(it) <= from + (stop ?? PAGE));
  const cut =
    page.length >= count
      ? at(page[count - 1]!)
      : stop !== null
        ? from + stop
        : Math.max(from + PAGE, sensible[page.length] ? at(sensible[page.length]!) : 0);
  const kept = sensible.filter((it) => at(it) <= cut);
  const rest = sensible.filter((it) => at(it) > cut);
  const next = after ? cut + 1 : -cut - 1;
  const resume = (rest.length > 0 || stop !== null) && next >= 0 && next < 2880 ? next : undefined;
  kept.sort((a, b) => a.departs - b.departs || a.arrives - b.arrives);
  if (walk !== undefined) {
    const departs = after ? bound : bound - walk;
    if (departs >= 0) kept.push({ uid: 'WALK', date: 0, departs, arrives: departs + walk, direct: false });
  }
  return { kept, resume, others: rest.filter((it) => !it.direct).slice(0, 2) };
}

/** [`mockServices`] for direct trains, all of `DATE`. */
const mockApi = (trains: Train[]) =>
  mockServices(
    trains.map(([uid, departs, arrives]) => ({
      uid,
      date: 0,
      departs: minutes(departs),
      arrives: minutes(arrives),
      direct: true,
    })),
  );

const clock = (at: number) => `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`;
const uids = (list: PlanList) => list.entries.map((entry) => entry.key.split('@')[0] ?? '');

/** Clicks until there is no more, each with a budget of its own: a click
 * makes five requests at most, and the list only grows, in order. */
const asked = () => vi.mocked(fetch).mock.calls.length;

async function clickToTheEnd(start: PlanList, direction: PageDirection) {
  let list = start;
  for (let click = 0; !isDone(list, direction); click += 1) {
    expect(click).toBeLessThan(200);
    const before = asked();
    const more = await loadMore(list, direction, new PlanSession());
    expect(more.error).toBeUndefined();
    expect(asked() - before).toBeLessThanOrEqual(MAX_REQUESTS_PER_PAGE);
    expect(more.list.entries).toHaveLength(list.entries.length + more.added);
    list = more.list;
  }
  expect(new Set(uids(list)).size).toBe(list.entries.length);
  const departures = list.entries.map((entry) => entry.departure);
  expect(departures).toEqual([...departures].sort((a, b) => a - b));
  return list;
}

/** A search and the list it starts. */
async function listIfAny(query: TripPlanQuery): Promise<PlanList | null> {
  const page = await searchPlan(query);
  return startList(query, page.serviceDate, page.plan);
}
const listFor = async (query: TripPlanQuery) => (await listIfAny(query))!;
const arriveBy = (time: string): TripPlanQuery => ({ ...base, departAfter: undefined, arriveBy: time });

/** A planner that knows `results=departures` is switched off. */
function switchedOff(): PlanSession {
  const session = new PlanSession();
  session.departures.refuse(base);
  return session;
}

describe('loadMore', () => {
  // Every 20 minutes from 06:00 to 11:40, an hour each, and slow ones.
  const regular: Train[] = Array.from({ length: 18 }, (_, i) => [`T${i}`, clock(360 + i * 20), clock(420 + i * 20)]);

  it('adds three later departures with one request, and ends when there is nowhere to go on from', async () => {
    const requests = mockApi(regular);
    const first = await listFor({ ...base, departAfter: '09:20' });
    expect(uids(first)).toEqual(['T10', 'T11', 'T12']);
    const more = await loadMore(first, 'later', new PlanSession());
    expect(requests).toHaveLength(2);
    expect(requests[1]!.get('departAfter')).toBe('10:01:00');
    expect(more.added).toBe(3);
    expect(isDone(more.list, 'later')).toBe(false);
    const last = await loadMore(more.list, 'later', new PlanSession());
    expect(requests).toHaveLength(3);
    expect(uids(last.list)).toEqual(['T10', 'T11', 'T12', 'T13', 'T14', 'T15', 'T16', 'T17']);
    expect(isDone(last.list, 'later')).toBe(true);
  });

  it('says there is no more at once when the search found it all', async () => {
    mockApi(regular);
    expect(isDone(await listFor({ ...base, departAfter: '11:20' }), 'later')).toBe(true);
    expect(isDone(await listFor(arriveBy('07:20')), 'earlier')).toBe(true);
  });

  it('adds the slower direct trains an earlier page cannot find, with one more request', async () => {
    // Leaves before the first shown and arrives after it.
    const requests = mockApi([...regular, ['SLOW', '08:50', '10:20']]);
    const more = await loadMore(await listFor(base), 'earlier', new PlanSession());
    expect(requests[1]!.get('arriveBy')).toBe('09:59:00');
    expect(requests[2]!.get('departAfter')).toBe('08:00:00');
    expect(requests).toHaveLength(3);
    expect(uids(more.list).slice(0, 5)).toEqual(['T6', 'T7', 'T8', 'SLOW', 'T9']);
  });

  it('goes on past empty pages, three requests a click, and carries on from there', async () => {
    const requests = mockApi([['B', '18:00', '19:00']]);
    const start = startList(base, DATE, {
      ...answer(['A', '09:05', '10:05']),
      resumeFrom: { time: '09:06:00', dayOffset: 0 },
    })!;
    const one = await loadMore(start, 'later', new PlanSession());
    expect(requests).toHaveLength(3);
    expect(one).toMatchObject({ added: 0 });
    expect(isDone(one.list, 'later')).toBe(false);
    expect(one.list.laterFrom + 1).toBe(12 * 60 + 6);
    expect(uids(await clickToTheEnd(one.list, 'later'))).toEqual(['A', 'B']);
  });

  it('leaves a request for the next click when the rate limit is near', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    const requests = mockApi([['B', '23:30', '23:50']]);
    const list = { ...startList(base, DATE, answer(['A', '03:05', '03:35']))!, laterDone: false, laterFrom: 190 };
    const session = switchedOff();
    let more = await loadMore(list, 'later', session);
    more = await loadMore(more.list, 'later', session);
    expect(requests).toHaveLength(6);
    more = await loadMore(more.list, 'later', session);
    // Three more, and one kept back.
    expect(requests).toHaveLength(9);
    more = await loadMore(more.list, 'later', session);
    expect(requests).toHaveLength(10);
    // Three seconds bring one back: still one for each click.
    now.mockReturnValue(3000);
    more = await loadMore(more.list, 'later', session);
    expect(requests).toHaveLength(11);
    now.mockReturnValue(33_000);
    await loadMore(more.list, 'later', session);
    expect(requests).toHaveLength(14);
    now.mockRestore();
  });

  it('keeps what it found when a later request fails, and carries on from there', async () => {
    mockApi([...regular, ['SLOW', '08:50', '10:20']]);
    const start = await listFor(base);
    const api = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementationOnce(api).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const failed = await loadMore(start, 'earlier', switchedOff());
    expect(failed.error).toBeInstanceOf(TypeError);
    expect(failed.added).toBe(3);
    expect(uids(failed.list)).not.toContain('SLOW');
    const again = await loadMore(failed.list, 'earlier', switchedOff());
    expect(uids(again.list)).toContain('SLOW');
  });

  it.each(['later', 'earlier'] as const)(
    'gets through a day of %s pages with only the same walk',
    async (direction) => {
      // Each page has the walk again, from its own time, and covers an hour.
      const requests: URLSearchParams[] = [];
      const walkAt = (at: number, resume: number | null): TripPlanResponse => {
        const plan = answer(['W', clock(at), clock(at + 14)]);
        plan.segments[0]!.itineraries[0]!.legs = [
          { kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 14 },
        ];
        return { ...plan, ...(resume !== null && { resumeFrom: { time: `${clock(resume)}:00`, dayOffset: 0 } }) };
      };
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string) => {
          const params = new URL(url, 'http://localhost').searchParams;
          requests.push(params);
          const [after, by] = [params.get('departAfter'), params.get('arriveBy')];
          const [hours, minutes] = (after ?? by)!.split(':').map(Number);
          const at = hours! * 60 + minutes!;
          const plan = after
            ? walkAt(at, at + 60 < 1440 ? at + 60 : null)
            : walkAt(Math.max(0, at - 14), at > 60 ? at - 60 : null);
          return Promise.resolve({ ok: true, json: () => Promise.resolve(plan) });
        }),
      );
      let list = await listFor({ ...base, departAfter: '12:00' });
      let clicks = 0;
      for (; !isDone(list, direction); clicks += 1) {
        const [before, was] = [requests.length, list];
        const more = await loadMore(list, direction, new PlanSession());
        list = more.list;
        expect(more.added).toBe(0);
        expect(requests.length - before).toBeLessThanOrEqual(3);
        // Each click gets further.
        expect([list.laterFrom, list.earlierBefore, list.sweep]).not.toEqual([
          was.laterFrom,
          was.earlierBefore,
          was.sweep,
        ]);
      }
      expect(list.entries).toHaveLength(1);
      // About one request an hour, and not the whole day again for slow trains.
      expect(requests.length).toBeLessThanOrEqual(17);
      expect(clicks).toBeLessThanOrEqual(6);
    },
  );

  it('passes over a page that only repeats journeys', async () => {
    const start = startList(base, DATE, {
      ...answer(['A', '09:05', '10:05']),
      resumeFrom: { time: '09:06:00', dayOffset: 0 },
    })!;
    const sent = stubAnswers(
      { ...answer(['A', '09:05', '10:05']), resumeFrom: { time: '09:30:00', dayOffset: 0 } },
      answer(['B', '09:40', '10:40']),
    );
    const more = await loadMore(start, 'later', new PlanSession());
    expect(sent(1).get('departAfter')).toBe('09:30:00');
    expect(uids(more.list)).toEqual(['A', 'B']);
    expect(isDone(more.list, 'later')).toBe(true);
  });

  it("goes on past midnight with both dates' trains, from midnight itself", async () => {
    const start = startList(base, DATE, {
      ...answer(['A', '23:50', '23:59']),
      resumeFrom: { time: '00:20:00', dayOffset: 1 },
    })!;
    const sent = stubAnswers(answer());
    await loadMore(start, 'later', new PlanSession());
    expect(Object.fromEntries(sent(0))).toMatchObject({
      results: 'departures',
      date: DATE,
      departAfter: '00:00:00',
      dayOffset: '1',
      acrossMidnight: 'true',
      alternatives: 'false',
    });
  });

  it.each([
    ['with a via, where the api lists no direct trains', { ...base, viaCrs: ['WFJ'] }],
    ['with Compare options', { ...base, results: 'options' as const }],
  ])('asks once for earlier routes %s', async (_name, query) => {
    const plan = (train: Train): TripPlanResponse => {
      const full: TripPlanResponse = { ...answer(train), resumeFrom: { time: '07:00:00', dayOffset: 0 } };
      if (query.results !== 'options') return full;
      const { count: _count, resumeFrom: _resume, ...rest } = full;
      return rest;
    };
    const start = startList(query, DATE, plan(['A', '09:05', '10:05']))!;
    stubAnswers(plan(['E', '08:05', '09:05']));
    expect((await loadMore(start, 'earlier', new PlanSession())).added).toBe(1);
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1);
  });

  /** A made-up sequence, so a failure comes back the same. */
  function randomFrom(start: number) {
    let seed = start;
    return (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * below);
    };
  }

  /** Those no other journey beats: none leaves as late and arrives as soon. */
  const unbeaten = (services: Service[]) => {
    const abs = services.map((it) => ({ it, from: it.departs + it.date * 1440, to: it.arrives + it.date * 1440 }));
    return abs.filter((a) => !abs.some((b) => b !== a && b.from >= a.from && b.to <= a.to));
  };

  type Mode = 'on' | 'cut' | 'mixed' | 'off';
  /** How `results=departures` answers: always, always but often stopping early,
   * half the time (and then often stopping early too), or never. */
  const answering = (mode: Mode, random: (below: number) => number) => () => {
    if (mode === 'mixed') return random(2) === 0 ? 'on' : 'busy';
    return mode === 'cut' ? 'on' : mode;
  };
  const stopping = (mode: Mode, random: (below: number) => number) => () =>
    (mode === 'cut' || mode === 'mixed') && random(2) === 0 ? random(200) : null;

  it.each<Mode>(['on', 'cut', 'mixed', 'off'])(
    'misses no journey on one day, whichever way it is paged: %s',
    async (mode) => {
      const random = randomFrom(7);
      for (let round = 0; round < 150; round += 1) {
        const services: Service[] = Array.from({ length: 3 + random(60) }, (_, i) => {
          const departs = 200 + random(900);
          const arrives = departs + 20 + random(random(3) === 0 ? 240 : 40);
          return { uid: `R${i}`, date: 0, departs, arrives, direct: random(2) === 0 };
        });
        mockServices(services, undefined, answering(mode, random), stopping(mode, random));
        // Every direct train, and each connecting journey nothing beats.
        const wanted = (by: number) => {
          const inTime = services.filter((it) => it.arrives <= by);
          const best = new Set(unbeaten(inTime).map(({ it }) => it));
          return inTime.filter((it) => it.direct || best.has(it)).map((it) => it.uid);
        };
        const start = await listIfAny({ ...base, departAfter: clock(300 + random(600)) });
        if (start) {
          const all = await clickToTheEnd(await clickToTheEnd(start, 'later'), 'earlier');
          expect(uids(all)).toEqual(expect.arrayContaining(wanted(Infinity)));
        }
        const by = 500 + random(700);
        const list = await listIfAny(arriveBy(clock(by)));
        if (list) expect(uids(await clickToTheEnd(list, 'earlier'))).toEqual(expect.arrayContaining(wanted(by)));
      }
    },
  );

  it.each<[Mode, string, number | undefined]>([
    ['on', '', undefined],
    ['on', ' and a walk will do', 60],
    ['cut', '', undefined],
    ['cut', ' and a walk will do', 60],
    ['mixed', '', undefined],
    ['mixed', ' and a walk will do', 60],
    ['off', '', undefined],
    ['off', ' and a walk will do', 60],
  ])("misses no journey around midnight, when the days' own trains run past it: %s%s", async (mode, _name, walk) => {
    // A walk hides the trains that save less than one step on it.
    const worthIt = ({ from, to }: { from: number; to: number }) => walk === undefined || to - from <= walk - 5;
    const random = randomFrom(11);
    for (let round = 0; round < 150; round += 1) {
      // Three dates, each with trains from 04:00 until after the next midnight.
      const services: Service[] = Array.from({ length: 60 + random(60) }, (_, i) => {
        const departs = random(4) === 0 ? random(100) : 240 + random(1300);
        const arrives = departs + 20 + random(random(3) === 0 ? 200 : 40);
        return { uid: `R${i}`, date: random(3) - 1, departs, arrives, direct: random(2) === 0 };
      });
      const late = 1445 + random(90);
      services.push({ uid: 'LATE', date: 0, departs: late, arrives: late + 55, direct: true });
      services.push({ uid: 'NEXT', date: 1, departs: 20, arrives: 65, direct: true });
      services.push({ uid: 'EARLY', date: 0, departs: 30, arrives: 80, direct: true });
      mockServices(services, walk, answering(mode, random), stopping(mode, random));
      const asked = 1320 + random(119);
      const evening = await clickPast(await listFor({ ...base, departAfter: clock(asked) }), 'later', 1440 + 300);
      const best = unbeaten(services.filter((it) => it.date === 0 || it.date === 1)).filter(worthIt);
      // After the overnight hours the next date's own trains take over.
      const later = best.filter(
        ({ it, from }) => from >= asked && from < 1440 + 300 && (from < 1440 + 180 || it.date === 1),
      );
      expect(uids(evening)).toEqual(expect.arrayContaining(later.map(({ it }) => it.uid)));

      const morning = 200 + random(100);
      let start = await listFor({ ...base, departAfter: clock(morning) });
      // With nothing found yet there is no first arrival to look back from.
      while (start.entries.length === 0) start = (await loadMore(start, 'later', new PlanSession())).list;
      const early = await clickPast(start, 'earlier', -120);
      const before = unbeaten(services.filter((it) => it.date === 0 || it.date === -1)).filter(worthIt);
      const earlier = before.filter(({ it, from, to }) => from < morning && to > -120 && (to < 180 || it.date === 0));
      expect(uids(early)).toEqual(expect.arrayContaining(earlier.map(({ it }) => it.uid)));

      if (walk !== undefined || mode === 'mixed' || mode === 'off') continue;
      // Every direct train too, however slow, of either date. Today's search
      // finds one route at a time in these hours.
      const by = await listIfAny(arriveBy(clock(morning + 60)));
      const arriving = by && (await clickPast(by, 'earlier', -120));
      for (let list of [early, ...(arriving ? [arriving] : [])]) {
        for (let click = 0; list.sweep; click += 1) {
          expect(click).toBeLessThan(50);
          list = (await loadMore(list, 'earlier', new PlanSession())).list;
        }
        const until = list.query.arriveBy ? { from: Infinity, to: morning + 60 } : { from: morning, to: Infinity };
        const slow = services
          .filter((it) => it.direct && it.date < 1)
          .map((it) => ({ it, from: it.departs + it.date * 1440, to: it.arrives + it.date * 1440 }))
          .filter(({ from, to }) => from >= list.swept! && from < until.from && to <= until.to)
          .filter(({ to }) => to >= list.earlierBefore);
        expect(uids(list)).toEqual(expect.arrayContaining(slow.map(({ it }) => it.uid)));
      }
    }
  });

  /** Clicks until the list has got as far as `to`, checking its order. */
  async function clickPast(start: PlanList, direction: PageDirection, to: number) {
    let list = start;
    for (let click = 0; click < 200 && !isDone(list, direction); click += 1) {
      if (direction === 'later' ? list.laterFrom >= to : list.earlierBefore <= to) break;
      const before = asked();
      const more = await loadMore(list, direction, new PlanSession());
      expect(asked() - before).toBeLessThanOrEqual(MAX_REQUESTS_PER_PAGE);
      list = more.list;
    }
    expect(direction === 'later' ? list.laterFrom : -list.earlierBefore).toBeGreaterThanOrEqual(
      direction === 'later' ? to : -to,
    );
    expect(new Set(uids(list)).size).toBe(list.entries.length);
    const departures = list.entries.map((entry) => entry.departure);
    expect(departures).toEqual([...departures].sort((a, b) => a - b));
    return list;
  }

  it.each<[string, TripPlanQuery, Service]>([
    [
      'leaving before a time in the small hours',
      { ...base, departAfter: '01:14' },
      { uid: 'SLOW', date: 0, departs: 55, arrives: 175, direct: true },
    ],
    [
      "of the day before's, leaving in the small hours and arriving after them",
      { ...base, departAfter: '03:30' },
      { uid: 'SLOW', date: -1, departs: 1440 + 130, arrives: 1440 + 290, direct: true },
    ],
    [
      "of the day before's, by a time to arrive",
      arriveBy('06:00'),
      { uid: 'SLOW', date: -1, departs: 1440 + 130, arrives: 1440 + 290, direct: true },
    ],
    [
      "of the day before's, leaving before midnight, by a time to arrive",
      arriveBy('06:00'),
      { uid: 'SLOW', date: -1, departs: 1400, arrives: 1440 + 290, direct: true },
    ],
  ])('finds the slow direct train %s', async (_name, query, slow) => {
    const train = (uid: string, date: number, departs: number): Service => {
      return { uid, date, departs, arrives: departs + 40, direct: true };
    };
    const others = [
      train('P1', -1, 1300),
      train('P2', -1, 1445),
      train('P3', -1, 1530),
      // Enough on the day itself for a first page that doesn't reach the night.
      ...[100, 200, 220, 240, 260, 280].map((departs) => train(`N${departs}`, 0, departs)),
    ];
    mockServices([...others, slow], undefined, () => 'on');
    expect(uids(await clickToTheEnd(await listFor(query), 'earlier'))).toContain('SLOW');
  });

  it('passes over a day before with no timetable', async () => {
    const start = startList(base, DATE, { ...departuresAnswer(['A', '09:05', '10:05']) })!;
    const sent = stubAnswers(departuresAnswer(['E', '08:05', '09:05']), answer(), 404);
    const more = await loadMore(start, 'earlier', new PlanSession());
    expect(sent(2).get('date')).toBe('2026-10-23');
    expect(more.error).toBeUndefined();
    expect(uids(more.list)).toEqual(['E', 'A']);
    expect(isDone(more.list, 'earlier')).toBe(true);
  });

  it('keeps the first page in order when a Tube ride or a walk is on it', async () => {
    const plan = departuresAnswer(['A', '09:05', '10:05'], ['B', '09:30', '10:30'], ['W', '09:10', '09:50']);
    plan.segments[0]!.itineraries[2]!.legs = [
      { kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'MKC', minutes: 40 },
    ];
    expect(startList(base, DATE, plan)!.entries.map((entry) => entry.departure)).toEqual([545, 550, 570]);
  });

  it('makes five requests a click at most, and leaves two for the next, when the search is busy', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    mockServices([{ uid: 'B', date: 0, departs: 1410, arrives: 1430, direct: true }], undefined, () => 'busy');
    const list = { ...startList(base, DATE, answer(['A', '03:05', '03:35']))!, laterDone: false, laterFrom: 190 };
    const session = new PlanSession();
    let more = await loadMore(list, 'later', session);
    expect(asked()).toBe(4);
    more = await loadMore(more.list, 'later', session);
    expect(asked()).toBe(8);
    await loadMore(more.list, 'later', session);
    expect(asked()).toBe(10);
    now.mockRestore();
  });

  it("lists the next date's trains among the last of this one", async () => {
    const at = (uid: string, date: number, departs: number): Service => {
      return { uid, date, departs, arrives: departs + 40, direct: true };
    };
    mockServices([
      at('A', 0, 1430),
      at('B', 0, 1450),
      at('C', 0, 1480),
      at('N1', 1, 20),
      at('N2', 1, 55),
      at('N3', 1, 330),
    ]);
    let list = await listFor({ ...base, departAfter: '23:30' });
    expect(uids(list)).toEqual(['A', 'B', 'C']);
    expect(isDone(list, 'later')).toBe(false);
    const steps: string[][] = [];
    while (!isDone(list, 'later')) {
      list = (await loadMore(list, 'later', new PlanSession())).list;
      steps.push(uids(list));
    }
    expect(steps.slice(0, 3)).toEqual([
      ['A', 'B', 'N1', 'C'],
      ['A', 'B', 'N1', 'C', 'N2'],
      ['A', 'B', 'N1', 'C', 'N2', 'N3'],
    ]);
  });

  it('looks for slow direct trains after a search with no time', async () => {
    const service = (uid: string, departs: number, arrives: number): Service => {
      return { uid, date: 0, departs, arrives, direct: true };
    };
    mockServices([service('SLOW', 300, 480), service('FAST', 330, 400), service('NEXT', 360, 430)]);
    const start = await listFor({ ...base, departAfter: undefined });
    expect(uids(start)).toEqual(['FAST']);
    expect(uids(await clickToTheEnd(start, 'earlier'))).toEqual(['SLOW', 'FAST']);
  });

  it('finds a connection that sets off before the time asked for and arrives after it', async () => {
    mockServices([
      { uid: 'OVER', date: 0, departs: 530, arrives: 600, direct: false },
      { uid: 'FAR', date: 0, departs: 1100, arrives: 1160, direct: true },
    ]);
    // Nothing leaves for hours, so the first pages are empty.
    const start = await listFor(base);
    expect(uids(start)).toEqual([]);
    const early = await loadMore(start, 'earlier', new PlanSession());
    expect(uids(early.list)).toEqual(['OVER']);
    const all = await clickToTheEnd(await clickToTheEnd(start, 'later'), 'earlier');
    expect(uids(all)).toEqual(['OVER', 'FAR']);
  });

  const at = (time: string, dayOffset = 0) => ({ time: `${time}:00`, dayOffset });
  it('says why a departures page has fewer than it could, and nothing for a full one or a fallback', () => {
    const short = { ...departuresAnswer(['A', '09:05', '10:05']), resumeFrom: at('13:10') };
    const reach = (plan: TripPlanResponse) => startList(base, DATE, plan)!.laterPage.short;
    expect(reach(short)).toBe('time');
    expect(reach({ ...short, searchCutShort: true })).toBe('cut');
    expect(reach({ ...short, count: 1 })).toBeNull();
    expect(reach({ ...short, results: 'fastest' })).toBeNull();
    expect(reach(departuresAnswer(['A', '09:05', '10:05']))).toBeNull();
    // Lists trains past midnight, where the next page starts.
    const late = departuresAnswer(['A', '23:30', '23:50'], ['B', '00:10', '00:40']);
    late.journeys[1]!.departure = at('00:10', 1);
    expect(reach({ ...late, resumeFrom: at('01:00', 1) })).toBe('cut');
  });

  it.each([
    ['01:30', '03:00:00'],
    ['05:00', '05:01:00'],
  ])("goes on with the second date's own trains after a last page to %s across midnight", async (last, from) => {
    const query = { ...base, departAfter: '01:00' };
    const plan = departuresAnswer(['A', last, '06:00']);
    plan.journeys[0]!.departure = at(last, 1);
    plan.journeys[0]!.arrival = at('06:00', 1);
    const list = startList(query, '2026-10-23', plan)!;
    expect(isDone(list, 'later')).toBe(false);
    const sent = stubAnswers(departuresAnswer());
    const more = await loadMore(list, 'later', new PlanSession());
    expect(Object.fromEntries(sent(0))).toMatchObject({ date: DATE, departAfter: from });
    expect(isDone(more.list, 'later')).toBe(true);
    expect(more.list.laterPage.timetable).toBe(DATE);
  });

  it('stays with the older search for the rest of a click once the departures search is busy', async () => {
    const list = startList(base, DATE, { ...answer(['A', '09:05', '10:05']), resumeFrom: at('09:06') })!;
    const sent = stubAnswers(503, { ...answer(), resumeFrom: at('10:06') }, answer(['B', '10:30', '11:30']), 503);
    const more = await loadMore(list, 'later', new PlanSession());
    // The last asks once more, as nothing is left.
    expect([0, 1, 2, 3].map((call) => sent(call).get('results'))).toEqual([
      'departures',
      'fastest',
      'fastest',
      'departures',
    ]);
    expect(uids(more.list)).toEqual(['A', 'B']);
  });

  it('looks for slow trains back to the first of an earlier page across midnight, not to its whole day', async () => {
    const query = { ...base, departAfter: '02:00' };
    const night = (uid: string, departs: string, arrives: string, resume: string): TripPlanResponse => {
      const plan = departuresAnswer([uid, departs, arrives]);
      plan.journeys[0]!.departure = at(departs, 1);
      plan.journeys[0]!.arrival = at(arrives, 1);
      return { ...plan, resumeFrom: at(resume, 1) };
    };
    const list = startList(query, '2026-10-23', night('A', '02:10', '02:50', '02:11'))!;
    const sent = stubAnswers(night('E', '01:00', '01:40', '01:39'), answer(), answer());
    await loadMore(list, 'earlier', new PlanSession());
    expect(sent(0).get('acrossMidnight')).toBe('true');
    // The trains of either date.
    expect(['date', 'departAfter', 'dayOffset'].map((name) => sent(1).get(name))).toEqual([DATE, '01:00:00', null]);
    expect(['date', 'departAfter', 'dayOffset'].map((name) => sent(2).get(name))).toEqual([
      '2026-10-23',
      '01:00:00',
      '1',
    ]);
  });

  it('names the later of the two dates when nothing at all leaves after midnight', async () => {
    const start = startList(base, DATE, { ...departuresAnswer(['A', '23:50', '23:59']), resumeFrom: at('00:20', 1) })!;
    stubAnswers(departuresAnswer());
    const more = await loadMore(start, 'later', new PlanSession());
    expect(isDone(more.list, 'later')).toBe(true);
    expect(more.list.laterPage.timetable).toBe('2026-10-25');
  });

  it('lists a walk once, though every page has its own', async () => {
    const walk = (uid: string, departs: string): TripPlanResponse => {
      const plan = departuresAnswer([uid, departs, '23:00'], ['T', departs, '23:30']);
      plan.segments[0]!.itineraries[0]!.legs = [
        { kind: 'transfer', mode: uid, originCrs: 'EUS', destinationCrs: 'KGX', minutes: 14 },
      ];
      return plan;
    };
    const list = startList(base, DATE, { ...walk('WALK', '09:00'), resumeFrom: at('09:30') })!;
    stubAnswers(walk('TUBE', '09:30'));
    const more = await loadMore(list, 'later', new PlanSession());
    expect(more.added).toBe(1);
    expect(more.list.entries).toHaveLength(3);
  });

  it('looks for slow trains after an earlier page only where a page can have missed one', async () => {
    const page = (results: 'departures' | 'fastest'): TripPlanResponse => {
      return { ...answer(['E', '07:00', '08:00']), results, resumeFrom: at('07:30') };
    };
    const first = (query: TripPlanQuery, results: 'departures' | 'fastest') =>
      startList(query, DATE, { ...answer(['A', '09:00', '09:50']), results, resumeFrom: at('09:49') })!;
    const requests = async (list: PlanList, plan: TripPlanResponse) => {
      stubAnswers(plan, answer());
      await loadMore(list, 'earlier', new PlanSession());
      return vi.mocked(fetch).mock.calls.length;
    };
    expect(await requests(first(arriveBy('10:00'), 'departures'), page('departures'))).toBe(1);
    expect(await requests(first(arriveBy('10:00'), 'fastest'), page('departures'))).toBe(2);
    expect(await requests(first(base, 'departures'), page('departures'))).toBe(2);
  });

  it('lists what leaves before 03:00 on either date', async () => {
    const random = randomFrom(3);
    for (let round = 0; round < 150; round += 1) {
      const services: Service[] = Array.from({ length: 40 }, (_, i) => {
        const departs = random(3) === 0 ? random(200) : 1300 + random(300);
        return {
          uid: `R${i}`,
          date: random(2) - 1,
          departs,
          arrives: departs + 20 + random(90),
          direct: random(2) === 0,
        };
      });
      mockServices(services, undefined, () => 'on');
      const asked = random(170);
      const list = await listIfAny({ ...base, departAfter: clock(asked) });
      if (!list) continue;
      const all = await clickPast(list, 'later', 1440 + 180);
      const wanted = unbeaten(services).filter(({ from }) => from >= asked && from < 180);
      expect(uids(all)).toEqual(expect.arrayContaining(wanted.map(({ it }) => it.uid)));
    }
  });

  it("goes on from the next midnight when the last page's trains run past it", async () => {
    const train = (uid: string, date: number, departs: number): Service => {
      return { uid, date, departs, arrives: departs + 30, direct: true };
    };
    // Nothing between the small hours and the next night.
    mockServices(
      [train('A', 0, 80), train('B', 0, 1440 + 40), train('C', 1, 30), train('D', 1, 50)],
      undefined,
      () => 'on',
    );
    const start = await listFor({ ...base, departAfter: '01:15' });
    expect(uids(start)).toEqual(['A', 'B']);
    expect(uids(await clickToTheEnd(start, 'later'))).toEqual(['A', 'C', 'B', 'D']);
  });

  it("goes on with both dates' trains after midnight, where a walk will do as well", () => {
    const plan = departuresAnswer(['A', '23:30', '23:50'], ['W', '20:30', '21:30']);
    plan.segments[0]!.itineraries[1]!.legs = [
      { kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'MKC', minutes: 60 },
    ];
    const page = { ...plan, resumeFrom: at('00:26', 1) };
    const query = { ...base, departAfter: '20:30' };
    expect(startList(query, DATE, page)).toMatchObject({ laterFrom: 1439, laterOn: null });
    // The older search stays on its own date, as before.
    expect(startList(query, DATE, { ...page, results: 'fastest' })).toMatchObject({ laterFrom: 1465, laterOn: DATE });
  });

  it.each<[Mode, number | undefined]>([
    ['on', undefined],
    ['on', 60],
    ['cut', undefined],
    ['cut', 60],
  ])('says nothing untrue of how far it got, with trains crowded around midnight: %s, walk %s', async (mode, walk) => {
    const random = randomFrom(23);
    for (let round = 0; round < 400; round += 1) {
      const times = [() => 1200 + random(400), () => random(1440), () => 1440 + random(90), () => random(90)];
      const services: Service[] = Array.from({ length: 1 + random(8) }, (_, i) => {
        const departs = times[random(4)]!();
        return { uid: `R${i}`, date: random(4) - 1, departs, arrives: departs + 15 + random(80), direct: true };
      });
      mockServices(services, walk, answering(mode, random), stopping(mode, random));
      const from = random(3) === 0 ? random(180) : random(1440);
      let list = await listIfAny({ ...base, departAfter: clock(from) });
      if (!list) continue;
      const shift = list.serviceDate === DATE ? 0 : 1440;
      const missing = (until: number, lastDate: number) =>
        services
          .map((it) => ({ it, leaves: it.departs + it.date * 1440 }))
          .filter(({ it, leaves }) => it.date <= lastDate && leaves >= from && leaves <= until)
          .filter(({ it }) => it.date >= 0 && (walk === undefined || it.arrives - it.departs <= walk - 5))
          .map(({ it }) => it.uid)
          .filter((uid) => !uids(list!).includes(uid));
      for (let click = 0; ; click += 1) {
        expect(click).toBeLessThan(40);
        // "Showing trains that leave up to".
        if (list.laterPage.short === 'time') expect(missing(list.laterFrom - shift, 3)).toEqual([]);
        if (isDone(list, 'later')) break;
        list = (await loadMore(list, 'later', new PlanSession())).list;
      }
      // "No later journeys in the timetable for".
      if (list.laterPage.proven) expect(missing(Infinity, dayOf(list.laterPage.timetable))).toEqual([]);
    }
  });
});
