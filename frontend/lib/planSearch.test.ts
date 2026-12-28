import { afterEach, describe, expect, it, vi } from 'vitest';
import { departuresQuery, loadMore, MAX_REQUESTS_PER_PAGE, RequestBudget, searchPlan } from './planSearch';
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

function stubAnswers(...answers: TripPlanResponse[]) {
  const fetchMock = vi.fn<(url: string) => Promise<unknown>>();
  for (const plan of answers) fetchMock.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(plan) });
  vi.stubGlobal('fetch', fetchMock);
  return (call: number) => new URL(fetchMock.mock.calls[call]![0], 'http://localhost').searchParams;
}

afterEach(() => vi.unstubAllGlobals());

describe('departuresQuery', () => {
  it('asks a plain search for five departures and every direct train, by either time', () => {
    expect(departuresQuery(base)).toEqual({ ...base, count: 5, direct: 'all' });
    const arriveBy = { ...base, departAfter: undefined, arriveBy: '10:00' };
    expect(departuresQuery(arriveBy)).toEqual({ ...arriveBy, count: 5, direct: 'all' });
  });

  it.each([
    ['Compare options', { ...base, results: 'options' as const }],
    ['stops to call at', { ...base, waypointCrs: ['WFJ'] }],
    ['no time', { ...base, departAfter: undefined }],
    ['leaving before 03:00', { ...base, departAfter: '02:59' }],
    ['arriving before 03:00', { ...base, departAfter: undefined, arriveBy: '00:30' }],
  ])('leaves a search the api refuses `count` for as it was: %s', (_name, query) => {
    const sent = apiQuery(query);
    expect(departuresQuery(sent)).toBe(sent);
  });

  it('ignores a stop field left empty', () => {
    expect(departuresQuery({ ...base, waypointCrs: [''] }).count).toBe(5);
  });
});

describe('searchPlan', () => {
  it('sends the departures search and says which date it was for', async () => {
    const sent = stubAnswers(answer(['A', '09:05', '10:05']));
    const page = await searchPlan(base);
    expect(sent(0).get('count')).toBe('5');
    expect(sent(0).get('direct')).toBe('all');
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

  it('searches the day before for a time just after midnight, without `count`', async () => {
    const sent = stubAnswers(answer());
    const page = await searchPlan({ ...base, departAfter: '00:30' });
    expect(sent(0).has('count')).toBe(false);
    expect(sent(0).get('acrossMidnight')).toBe('true');
    expect(page.serviceDate).toBe('2026-10-23');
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
 * ends when no train is left. */
function mockServices(services: Service[], walk?: number) {
  const requests: URLSearchParams[] = [];
  const fetchMock = vi.fn((url: string) => {
    const params = new URL(url, 'http://localhost').searchParams;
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
    if (count === 0) {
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
      plan.journeys[i] = { ...plan.journeys[i]!, departure: at(it.departs), arrival: at(it.arrives) };
    });
    const body: TripPlanResponse = {
      ...plan,
      ...(count > 0 && { count }),
      ...(resume !== undefined && { resumeFrom: at(resume) }),
    };
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  });
  vi.stubGlobal('fetch', fetchMock);
  return requests;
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
async function clickToTheEnd(start: PlanList, direction: PageDirection, requests: URLSearchParams[]) {
  let list = start;
  for (let click = 0; !isDone(list, direction); click += 1) {
    expect(click).toBeLessThan(200);
    const before = requests.length;
    const more = await loadMore(list, direction, new RequestBudget());
    expect(more.error).toBeUndefined();
    expect(requests.length - before).toBeLessThanOrEqual(MAX_REQUESTS_PER_PAGE);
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

describe('loadMore', () => {
  // Every 20 minutes from 06:00 to 11:40, an hour each, and slow ones.
  const regular: Train[] = Array.from({ length: 18 }, (_, i) => [`T${i}`, clock(360 + i * 20), clock(420 + i * 20)]);

  it('adds five later departures with one request, and ends when there is nowhere to go on from', async () => {
    const requests = mockApi(regular);
    const first = await listFor(base);
    expect(uids(first)).toEqual(['T9', 'T10', 'T11', 'T12', 'T13']);
    const more = await loadMore(first, 'later', new RequestBudget());
    expect(requests).toHaveLength(2);
    expect(requests[1]!.get('departAfter')).toBe('10:21:00');
    expect(more.added).toBe(4);
    expect(isDone(more.list, 'later')).toBe(true);
  });

  it('says there is no more at once when the search found it all', async () => {
    mockApi(regular);
    expect(isDone(await listFor({ ...base, departAfter: '11:20' }), 'later')).toBe(true);
    expect(isDone(await listFor(arriveBy('07:20')), 'earlier')).toBe(true);
  });

  it('adds the slower direct trains an earlier page cannot find, with one more request', async () => {
    // Leaves before the first shown and arrives after it.
    const requests = mockApi([...regular, ['SLOW', '08:50', '10:20']]);
    const more = await loadMore(await listFor(base), 'earlier', new RequestBudget());
    expect(requests[1]!.get('arriveBy')).toBe('09:59:00');
    expect(requests[2]!.get('departAfter')).toBe('07:20:00');
    expect(requests).toHaveLength(3);
    expect(uids(more.list).slice(0, 7)).toEqual(['T4', 'T5', 'T6', 'T7', 'T8', 'SLOW', 'T9']);
  });

  it('goes on past empty pages, three requests a click, and carries on from there', async () => {
    const requests = mockApi([['B', '18:00', '19:00']]);
    const start = startList(base, DATE, {
      ...answer(['A', '09:05', '10:05']),
      resumeFrom: { time: '09:06:00', dayOffset: 0 },
    })!;
    const one = await loadMore(start, 'later', new RequestBudget());
    expect(requests).toHaveLength(3);
    expect(one).toMatchObject({ added: 0 });
    expect(isDone(one.list, 'later')).toBe(false);
    expect(one.list.laterFrom + 1).toBe(12 * 60 + 6);
    expect(uids(await clickToTheEnd(one.list, 'later', requests))).toEqual(['A', 'B']);
  });

  it('leaves a request for the next click when the rate limit is near', async () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0);
    const requests = mockApi([['B', '23:30', '23:50']]);
    const list = { ...startList(base, DATE, answer(['A', '03:05', '03:35']))!, laterDone: false, laterFrom: 190 };
    const budget = new RequestBudget();
    let more = await loadMore(list, 'later', budget);
    more = await loadMore(more.list, 'later', budget);
    expect(requests).toHaveLength(6);
    more = await loadMore(more.list, 'later', budget);
    // Three more, and one kept back.
    expect(requests).toHaveLength(9);
    more = await loadMore(more.list, 'later', budget);
    expect(requests).toHaveLength(10);
    // Three seconds bring one back: still one for each click.
    now.mockReturnValue(3000);
    more = await loadMore(more.list, 'later', budget);
    expect(requests).toHaveLength(11);
    now.mockReturnValue(33_000);
    await loadMore(more.list, 'later', budget);
    expect(requests).toHaveLength(14);
    now.mockRestore();
  });

  it('keeps what it found when a later request fails, and carries on from there', async () => {
    mockApi([...regular, ['SLOW', '08:50', '10:20']]);
    const start = await listFor(base);
    const api = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementationOnce(api).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const failed = await loadMore(start, 'earlier', new RequestBudget());
    expect(failed.error).toBeInstanceOf(TypeError);
    expect(failed.added).toBe(5);
    expect(uids(failed.list)).not.toContain('SLOW');
    const again = await loadMore(failed.list, 'earlier', new RequestBudget());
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
        const more = await loadMore(list, direction, new RequestBudget());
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
    const more = await loadMore(start, 'later', new RequestBudget());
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
    await loadMore(start, 'later', new RequestBudget());
    expect(Object.fromEntries(sent(0))).toMatchObject({
      date: DATE,
      departAfter: '00:00:00',
      dayOffset: '1',
      acrossMidnight: 'true',
    });
    expect(sent(0).has('count')).toBe(false);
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
    expect((await loadMore(start, 'earlier', new RequestBudget())).added).toBe(1);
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

  it('misses no journey on one day, whichever way it is paged', async () => {
    const random = randomFrom(7);
    for (let round = 0; round < 150; round += 1) {
      const services: Service[] = Array.from({ length: 3 + random(60) }, (_, i) => {
        const departs = 200 + random(900);
        const arrives = departs + 20 + random(random(3) === 0 ? 240 : 40);
        return { uid: `R${i}`, date: 0, departs, arrives, direct: random(2) === 0 };
      });
      const requests = mockServices(services);
      // Every direct train, and each connecting journey nothing beats.
      const wanted = (by: number) => {
        const inTime = services.filter((it) => it.arrives <= by);
        const best = new Set(unbeaten(inTime).map(({ it }) => it));
        return inTime.filter((it) => it.direct || best.has(it)).map((it) => it.uid);
      };
      const start = await listIfAny({ ...base, departAfter: clock(300 + random(600)) });
      if (start) {
        const all = await clickToTheEnd(await clickToTheEnd(start, 'later', requests), 'earlier', requests);
        expect(uids(all)).toEqual(expect.arrayContaining(wanted(Infinity)));
      }
      const by = 500 + random(700);
      const list = await listIfAny(arriveBy(clock(by)));
      if (list)
        expect(uids(await clickToTheEnd(list, 'earlier', requests))).toEqual(expect.arrayContaining(wanted(by)));
    }
  });

  it.each([
    ['', undefined],
    [' and a walk will do', 60],
  ])("misses no journey around midnight, when the days' own trains run past it%s", async (_name, walk) => {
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
      const requests = mockServices(services, walk);
      const asked = 1320 + random(119);
      const evening = await clickPast(
        await listFor({ ...base, departAfter: clock(asked) }),
        'later',
        1440 + 300,
        requests,
      );
      const best = unbeaten(services.filter((it) => it.date === 0 || it.date === 1)).filter(worthIt);
      // After the overnight hours the next date's own trains take over.
      const later = best.filter(
        ({ it, from }) => from >= asked && from < 1440 + 300 && (from < 1440 + 180 || it.date === 1),
      );
      expect(uids(evening)).toEqual(expect.arrayContaining(later.map(({ it }) => it.uid)));

      const morning = 200 + random(100);
      const early = await clickPast(await listFor({ ...base, departAfter: clock(morning) }), 'earlier', -120, requests);
      const before = unbeaten(services.filter((it) => it.date === 0 || it.date === -1)).filter(worthIt);
      const earlier = before.filter(({ it, from, to }) => from < morning && to > -120 && (to < 180 || it.date === 0));
      expect(uids(early)).toEqual(expect.arrayContaining(earlier.map(({ it }) => it.uid)));
    }
  });

  /** Clicks until the list has got as far as `to`, checking its order. */
  async function clickPast(start: PlanList, direction: PageDirection, to: number, requests: URLSearchParams[]) {
    let list = start;
    for (let click = 0; click < 200 && !isDone(list, direction); click += 1) {
      if (direction === 'later' ? list.laterFrom >= to : list.earlierBefore <= to) break;
      const before = requests.length;
      const more = await loadMore(list, direction, new RequestBudget());
      expect(requests.length - before).toBeLessThanOrEqual(MAX_REQUESTS_PER_PAGE);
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
      list = (await loadMore(list, 'later', new RequestBudget())).list;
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
    const requests = mockServices([service('SLOW', 300, 480), service('FAST', 330, 400), service('NEXT', 360, 430)]);
    const start = await listFor({ ...base, departAfter: undefined });
    expect(uids(start)).toEqual(['FAST']);
    expect(uids(await clickToTheEnd(start, 'earlier', requests))).toEqual(['SLOW', 'FAST']);
  });

  it('finds a connection that sets off before the time asked for and arrives after it', async () => {
    const requests = mockServices([
      { uid: 'OVER', date: 0, departs: 530, arrives: 600, direct: false },
      { uid: 'FAR', date: 0, departs: 1100, arrives: 1160, direct: true },
    ]);
    // Nothing leaves for hours, so the first pages are empty.
    const start = await listFor(base);
    expect(uids(start)).toEqual([]);
    const early = await loadMore(start, 'earlier', new RequestBudget());
    expect(uids(early.list)).toEqual(['OVER']);
    const all = await clickToTheEnd(await clickToTheEnd(start, 'later', requests), 'earlier', requests);
    expect(uids(all)).toEqual(['OVER', 'FAR']);
  });
});
