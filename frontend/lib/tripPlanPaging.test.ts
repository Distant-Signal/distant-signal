import { describe, expect, it } from 'vitest';
import { itineraryKey, listPlan, mergePage, pageEntries, pageQuery, startList, type PlanList } from './tripPlanPaging';
import { apiQuery } from './tripPlanTiming';
import { buildTripPlanQuery, type TripPlanQuery } from './tripPlan';
import type { TripPlanItinerary, TripPlanLeg, TripPlanResponse } from './types';
import { ITINERARY_DEFAULTS, SEGMENT_DEFAULTS, TRIP_PLAN_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';

const base: TripPlanQuery = {
  originCrs: 'EUS',
  destinationCrs: 'MKC',
  waypointCrs: [],
  date: '2026-10-24',
  departAfter: '08:00',
  results: 'fastest',
};

type At = [string, number];

interface Ride {
  uid: string;
  departure: At;
  arrival: At;
  /** Live minutes late at the boarding call (the journey's times include it). */
  late?: number;
  serviceDate?: string;
}

function minutes([time, dayOffset]: At): number {
  const [h = 0, m = 0] = time.split(':').map(Number);
  return dayOffset * 1440 + h * 60 + m;
}

function clock(total: number): At {
  const day = Math.floor(total / 1440);
  const rest = total - day * 1440;
  return [`${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}:00`, day];
}

function trainLeg(ride: Ride, serviceDate: string): Extract<TripPlanLeg, { kind: 'train' }> {
  return plannedTrainLeg({
    trainUid: ride.uid,
    serviceDate: ride.serviceDate ?? serviceDate,
    originCrs: 'EUS',
    destinationCrs: 'MKC',
    scheduledDeparture: ride.departure[0],
    departureDayOffset: ride.departure[1],
    scheduledArrival: ride.arrival[0],
    arrivalDayOffset: ride.arrival[1],
    ...(ride.late
      ? {
          live: {
            status: 'Late',
            cancelled: false,
            delayMinutes: ride.late,
            arrivalDelayMinutes: ride.late,
            reason: null,
            reasonSource: 'trust',
            platform: null,
            observedAt: null,
            interchangeFeasible: null,
          },
        }
      : {}),
  });
}

/** A one-segment page of single-train journeys on `serviceDate`; each
 * journey's times are the train's, plus its live delay. */
function page(serviceDate: string, ...rides: Ride[]): TripPlanResponse {
  const itineraries: TripPlanItinerary[] = rides.map((ride) => ({
    ...ITINERARY_DEFAULTS,
    legs: [trainLeg(ride, serviceDate)],
    changeCount: 0,
    totalDurationMinutes: minutes(ride.arrival) - minutes(ride.departure),
  }));
  return {
    ...TRIP_PLAN_DEFAULTS,
    results: 'fastest',
    segments: [
      { ...SEGMENT_DEFAULTS, originCrs: 'EUS', destinationCrs: 'MKC', cappedByMaxChanges: false, itineraries },
    ],
    journeys: rides.map((ride) => {
      const departure = clock(minutes(ride.departure) + (ride.late ?? 0));
      const arrival = clock(minutes(ride.arrival) + (ride.late ?? 0));
      return {
        changeCount: 0,
        accessChangeCount: 0,
        departure: { time: departure[0], dayOffset: departure[1] },
        arrival: { time: arrival[0], dayOffset: arrival[1] },
        totalDurationMinutes: minutes(ride.arrival) - minutes(ride.departure),
      };
    }),
  };
}

const ride = (uid: string, departure: string, arrival: string, extra: Partial<Ride> = {}): Ride => ({
  uid,
  departure: [`${departure}:00`, 0],
  arrival: [`${arrival}:00`, 0],
  ...extra,
});

function started(query: TripPlanQuery, plan: TripPlanResponse): PlanList {
  const list = startList(query, apiQuery(query).date, plan);
  if (!list) throw new Error('expected a list');
  return list;
}

function uids(list: PlanList): string[] {
  return list.entries.map((entry) => {
    const leg = entry.parts[0]?.legs[0];
    return leg?.kind === 'train' ? leg.trainUid : '?';
  });
}

describe('itineraryKey', () => {
  it('is the same for the same journey whatever its live times', () => {
    const onTime = page('2026-10-24', ride('A', '08:00', '08:50'));
    const late = page('2026-10-24', ride('A', '08:00', '08:50', { late: 12 }));
    expect(itineraryKey(onTime.segments[0]!.itineraries)).toBe(itineraryKey(late.segments[0]!.itineraries));
  });

  it('tells apart another train, service date, boarding point and transfer', () => {
    const key = (legs: TripPlanLeg[]) =>
      itineraryKey([{ ...ITINERARY_DEFAULTS, legs, changeCount: 0, totalDurationMinutes: 0 }]);
    const a = trainLeg(ride('A', '08:00', '08:50'), '2026-10-24');
    const keys = new Set([
      key([a]),
      key([{ ...a, trainUid: 'B' }]),
      key([{ ...a, serviceDate: '2026-10-25' }]),
      key([{ ...a, originCrs: 'WFJ' }]),
      key([{ ...a, scheduledDeparture: '08:01:00' }]),
      key([a, { kind: 'transfer', mode: 'WALK', originCrs: 'MKC', destinationCrs: 'MKC', minutes: 5 }]),
    ]);
    expect(keys.size).toBe(6);
  });
});

describe('pageQuery (the cursors)', () => {
  it('pages from the journey that arrives first: later from its departure, earlier from its arrival', () => {
    // An options page: the API orders it by changes, not time. A leaves
    // last, but another journey may leave between the two.
    const list = started(base, page('2026-10-24', ride('A', '08:45', '10:30'), ride('B', '08:20', '10:10')));
    expect(pageQuery(list, 'later')).toEqual({ ...base, departAfter: '08:21' });
    const { departAfter: _departAfter, ...rest } = base;
    expect(pageQuery(list, 'earlier')).toEqual({ ...rest, arriveBy: '10:09' });
  });

  it('keeps the rest of the search and drops a stale overnight mapping', () => {
    const query: TripPlanQuery = { ...base, results: 'options', viaCrs: ['RUG'], maxChanges: 2 };
    const list = started(query, page('2026-10-24', ride('A', '08:00', '08:50')));
    expect(pageQuery(list, 'later')).toMatchObject({ results: 'options', viaCrs: ['RUG'], maxChanges: 2 });
    expect(pageQuery(list, 'later').dayOffset).toBeUndefined();
  });

  it('pages from the live departure of a late first train, not its timetabled one', () => {
    // Timetabled 08:00, running 10 late: the planner searched on 08:10, so
    // "after 08:01" would find the same train again, for ever.
    const list = started(base, page('2026-10-24', ride('A', '08:00', '08:50', { late: 10 })));
    expect(pageQuery(list, 'later').departAfter).toBe('08:11');
    expect(pageQuery(list, 'earlier').arriveBy).toBe('08:59');
  });

  it('crosses midnight into the next calendar day, searched across both service dates', () => {
    const list = started(base, page('2026-10-24', { uid: 'A', departure: ['23:58:00', 0], arrival: ['00:40:00', 1] }));
    const later = pageQuery(list, 'later');
    expect(later).toMatchObject({ date: '2026-10-24', departAfter: '23:59' });
    const next = mergePage(
      list,
      'later',
      page('2026-10-24', { uid: 'B', departure: ['23:59:00', 0], arrival: ['00:45:00', 1] }),
      '2026-10-24',
    ).list;
    const afterMidnight = pageQuery(next, 'later');
    expect(afterMidnight).toMatchObject({ date: '2026-10-25', departAfter: '00:00' });
    const sent = new URLSearchParams(buildTripPlanQuery(apiQuery(afterMidnight)));
    expect(sent.get('date')).toBe('2026-10-24');
    expect(sent.get('departAfter')).toBe('00:00:00');
    expect(sent.get('dayOffset')).toBe('1');
    expect(sent.get('acrossMidnight')).toBe('true');
  });

  it("counts a page sent as the previous service date from the list's own date", () => {
    // The visitor searched 00:30 on the 25th: sent as the 24th, dayOffset 1.
    const query = { ...base, date: '2026-10-25', departAfter: '00:30' };
    const list = started(query, page('2026-10-24', { uid: 'A', departure: ['00:35:00', 1], arrival: ['01:20:00', 1] }));
    expect(pageQuery(list, 'later')).toMatchObject({ date: '2026-10-25', departAfter: '00:36' });
    expect(pageQuery(list, 'earlier')).toMatchObject({ date: '2026-10-25', arriveBy: '01:19' });
    // A later page from the 25th's own timetable lines up with it.
    const next = mergePage(list, 'later', page('2026-10-25', ride('B', '05:30', '06:20')), '2026-10-25').list;
    expect(next.entries.map((entry) => entry.departure)).toEqual([1475, 1440 + 330]);
    expect(pageQuery(next, 'later')).toMatchObject({ date: '2026-10-25', departAfter: '05:31' });
  });
});

describe('pages of departures (`count`)', () => {
  const departures = (...rides: Ride[]) => ({ ...page('2026-10-24', ...rides), count: 5 });
  // SLOW is overtaken by FAST, and listed because it is direct.
  const slow = ride('SLOW', '08:10', '09:40');
  const fast = ride('FAST', '08:20', '09:20');

  it('goes on after the last to leave, and back from the first to arrive', () => {
    const list = started(base, departures(slow, fast));
    expect(pageQuery(list, 'later').departAfter).toBe('08:21');
    expect(pageQuery(list, 'earlier').arriveBy).toBe('09:19');
    expect(list.earlierLeaving).toBe(490);
  });

  it('does the same for an arrive-by search', () => {
    const query: TripPlanQuery = { ...base, departAfter: undefined, arriveBy: '10:00' };
    const list = started(query, departures(slow, fast));
    expect(pageQuery(list, 'later').departAfter).toBe('08:21');
    expect(pageQuery(list, 'earlier').arriveBy).toBe('09:19');
  });

  it('adds five whole new departures, then says there are no more', () => {
    const list = started(base, departures(slow, fast));
    const next = ['08:40', '09:00', '09:20', '09:40', '10:00'].map((at, i) => ride(`N${i}`, at, '11:30'));
    const more = { ...departures(...next), resumeFrom: { time: '10:01:00', dayOffset: 0 } };
    const merged = mergePage(list, 'later', more, '2026-10-24');
    expect(merged.list.laterDone).toBe(false);
    expect(merged.added).toBe(5);
    expect(uids(merged.list)).toEqual(['SLOW', 'FAST', 'N0', 'N1', 'N2', 'N3', 'N4']);
    expect(pageQuery(merged.list, 'later').departAfter).toBe('10:01');
    // Empty, with more to find after it.
    const empty = { ...departures(), resumeFrom: { time: '11:01:00', dayOffset: 0 } };
    const past = mergePage(merged.list, 'later', empty, '2026-10-24');
    expect(past.list.laterDone).toBe(false);
    expect(pageQuery(past.list, 'later').departAfter).toBe('11:01');
    const end = mergePage(past.list, 'later', departures(), '2026-10-24');
    expect(end.added).toBe(0);
    expect(end.list.laterDone).toBe(true);
    expect(uids(end.list)).toHaveLength(7);
  });
});

describe('pages in "Compare options" mode', () => {
  const uidsAfter = (list: PlanList, direction: 'earlier' | 'later', plan: TripPlanResponse) =>
    mergePage(list, direction, plan, '2026-10-24');

  it('finds the journeys before a direct train that leaves hours later', () => {
    // The direct trains are cancelled until 18:00, so the option with the
    // fewest changes leaves then. The next route is the 11:10, not 18:01.
    const direct = ride('DIRECT', '18:00', '20:00');
    const list = started(base, page('2026-10-24', direct, ride('A', '10:10', '12:30')));
    expect(pageQuery(list, 'later').departAfter).toBe('10:11');
    const { list: next, added } = uidsAfter(list, 'later', page('2026-10-24', direct, ride('B', '11:10', '13:30')));
    expect(added).toBe(1);
    expect(uids(next)).toEqual(['DIRECT', 'A', 'B']);
    expect(pageQuery(next, 'later').departAfter).toBe('11:11');
  });

  it('finds the journeys after a direct train that arrives hours earlier', () => {
    const query: TripPlanQuery = { ...base, departAfter: undefined, arriveBy: '13:00' };
    const direct = ride('DIRECT', '05:00', '06:30');
    const list = started(query, page('2026-10-24', direct, ride('B', '11:00', '12:50')));
    expect(pageQuery(list, 'later').departAfter).toBe('11:01');
    expect(pageQuery(list, 'earlier').arriveBy).toBe('12:49');
    const { list: next, added } = uidsAfter(list, 'earlier', page('2026-10-24', direct, ride('A', '10:00', '11:50')));
    expect(added).toBe(1);
    expect(uids(next)).toEqual(['A', 'DIRECT', 'B']);
    expect(pageQuery(next, 'earlier').arriveBy).toBe('11:49');
  });
});

describe('mergePage', () => {
  const first = () => started(base, page('2026-10-24', ride('B', '08:00', '08:50')));

  it('appends a later page below and prepends an earlier one above', () => {
    let list = first();
    list = mergePage(list, 'later', page('2026-10-24', ride('C', '08:30', '09:20')), '2026-10-24').list;
    list = mergePage(list, 'earlier', page('2026-10-24', ride('A', '07:30', '08:20')), '2026-10-24').list;
    expect(uids(list)).toEqual(['A', 'B', 'C']);
    expect(listPlan(list).segments[0]!.itineraries).toHaveLength(3);
    expect(listPlan(list).journeys).toHaveLength(3);
  });

  it('drops a journey already shown, even with new live times', () => {
    const list = first();
    const { list: next, added } = mergePage(
      list,
      'later',
      page('2026-10-24', ride('B', '08:00', '08:50', { late: 5 }), ride('C', '08:30', '09:20')),
      '2026-10-24',
    );
    expect(added).toBe(1);
    expect(uids(next)).toEqual(['B', 'C']);
  });

  it('keeps an earlier page to journeys leaving before the earliest shown', () => {
    // Arrives before 08:50 but leaves after 08:00: not "earlier".
    const { list, added } = mergePage(
      first(),
      'earlier',
      page('2026-10-24', ride('X', '08:05', '08:45'), ride('A', '07:30', '08:20')),
      '2026-10-24',
    );
    expect(added).toBe(1);
    expect(uids(list)).toEqual(['A', 'B']);
  });

  it('moves the cursor on even when nothing was added', () => {
    const list = first();
    const { list: next, added } = mergePage(
      list,
      'later',
      page('2026-10-24', ride('B', '08:00', '08:50', { late: 3 })),
      '2026-10-24',
    );
    expect(added).toBe(0);
    expect(pageQuery(next, 'later').departAfter).toBe('08:04');
    expect(next.laterDone).toBe(false);
  });

  it('moves on past a journey served at a time before the one asked for', () => {
    // Searched on a 30 minute delay, served on the 10 it really had: it
    // left before "after 08:11", and is not a later journey.
    const list = started(base, page('2026-10-24', ride('B', '08:00', '08:50', { late: 10 })));
    const again = page('2026-10-24', ride('B', '08:00', '08:50', { late: 10 }), ride('X', '08:05', '08:55'));
    const { list: next, added } = mergePage(list, 'later', again, '2026-10-24');
    expect(added).toBe(0);
    expect(uids(next)).toEqual(['B']);
    expect(pageQuery(next, 'later').departAfter).toBe('08:12');
    const earlier = mergePage(
      list,
      'earlier',
      page('2026-10-24', ride('B', '08:00', '08:50', { late: 10 })),
      '2026-10-24',
    );
    expect(earlier.added).toBe(0);
    expect(pageQuery(earlier.list, 'earlier').arriveBy).toBe('08:58');
  });

  it('steps past a walk, which a later train can beat, instead of ending the day there', () => {
    const walk = page('2026-10-24', ride('W', '08:00', '08:20'));
    walk.segments[0]!.itineraries[0]!.legs = [
      { kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'MKC', minutes: 20 },
    ];
    const start = started(base, walk);
    expect(pageQuery(start, 'later').departAfter).toBe('08:01');
    const later = mergePage(start, 'later', walk, '2026-10-24');
    expect(later.added).toBe(0);
    expect(later.list.laterDone).toBe(false);
    expect(pageQuery(later.list, 'later').departAfter).toBe('08:06');
    const found = mergePage(later.list, 'later', page('2026-10-24', ride('T', '08:10', '08:15')), '2026-10-24');
    expect(found.added).toBe(1);

    expect(pageQuery(start, 'earlier').arriveBy).toBe('08:19');
    const earlier = mergePage(start, 'earlier', walk, '2026-10-24');
    expect(earlier.added).toBe(0);
    expect(earlier.list.earlierDone).toBe(false);
    expect(pageQuery(earlier.list, 'earlier').arriveBy).toBe('08:14');
  });

  it('counts a working journey besides a broken best one, and passes over neither', () => {
    // The 08:10 is the first to arrive but broken. A direct 08:12 arriving at
    // 08:50 would be lost by asking from after the working 08:20.
    const broken = page('2026-10-24', ride('X', '08:10', '08:40'), ride('A', '08:20', '09:10'));
    broken.journeys[0]!.liveFeasible = false;
    broken.journeys[1]!.liveFeasible = true;
    const start = started(base, broken);
    expect(pageQuery(start, 'later').departAfter).toBe('08:11');
    const later = mergePage(start, 'later', page('2026-10-24', ride('D', '08:12', '08:50')), '2026-10-24');
    expect(later.added).toBe(1);
    // Earlier: before the working one arrives, and any leaving before it.
    expect(pageQuery(start, 'earlier').arriveBy).toBe('09:09');
    const earlier = mergePage(start, 'earlier', page('2026-10-24', ride('E', '08:15', '09:00')), '2026-10-24');
    expect(earlier.added).toBe(1);

    // The working one leaves first: later steps from it.
    const slower = page('2026-10-24', ride('A', '08:05', '09:10'), ride('X', '08:10', '08:40'));
    slower.journeys[0]!.liveFeasible = true;
    slower.journeys[1]!.liveFeasible = false;
    expect(pageQuery(started(base, slower), 'later').departAfter).toBe('08:06');
    // None works: from the best one.
    slower.journeys[0]!.liveFeasible = false;
    expect(pageQuery(started(base, slower), 'later').departAfter).toBe('08:11');
  });

  it('never pages later from before the time asked for, whatever a broken journey says', () => {
    // Asked from 10:21. The broken 10:05 has already left.
    const query = { ...base, departAfter: '10:21' };
    const broken = page('2026-10-24', ride('X', '10:05', '10:35'), ride('A', '10:40', '11:10'));
    broken.journeys[0]!.liveFeasible = false;
    const start = started(query, broken);
    expect(pageQuery(start, 'later').departAfter).toBe('10:22');
    // It comes back on the next page: on by a minute, passing over nothing.
    const next = mergePage(start, 'later', broken, '2026-10-24');
    expect(next.added).toBe(0);
    expect(next.list.laterDone).toBe(false);
    expect(pageQuery(next.list, 'later').departAfter).toBe('10:23');
    // Once it is gone, from the best journey as usual.
    const gone = mergePage(next.list, 'later', page('2026-10-24', ride('B', '10:30', '11:00')), '2026-10-24');
    expect(gone.added).toBe(1);
    expect(pageQuery(gone.list, 'later').departAfter).toBe('10:31');
  });

  it('never pages earlier from after the time asked for, whatever a broken journey says', () => {
    // Asked to arrive by 11:00. The broken one now arrives at 11:20.
    const { departAfter: _departAfter, ...rest } = base;
    const query = { ...rest, arriveBy: '11:00' };
    const broken = page('2026-10-24', ride('A', '09:40', '10:30'), ride('X', '10:05', '11:20'));
    broken.journeys[1]!.liveFeasible = false;
    const start = started(query, broken);
    expect(pageQuery(start, 'earlier').arriveBy).toBe('10:59');
    const next = mergePage(start, 'earlier', broken, '2026-10-24');
    expect(next.list.earlierDone).toBe(false);
    expect(pageQuery(next.list, 'earlier').arriveBy).toBe('10:58');
  });

  it('reads the time asked for on the service date of an overnight search', () => {
    // 00:30 on the 25th is searched on the 24th's late trains.
    const query = { ...base, date: '2026-10-25', departAfter: '00:30' };
    const broken = page(
      '2026-10-24',
      { uid: 'X', departure: ['00:10:00', 1], arrival: ['00:40:00', 1] },
      { uid: 'A', departure: ['00:50:00', 1], arrival: ['01:20:00', 1] },
    );
    broken.journeys[0]!.liveFeasible = false;
    expect(pageQuery(started(query, broken), 'later')).toMatchObject({ date: '2026-10-25', departAfter: '00:31' });
  });

  it('marks a direction done when its page has no journey', () => {
    const empty: TripPlanResponse = { ...page('2026-10-24'), journeys: [] };
    const { list, added } = mergePage(first(), 'earlier', empty, '2026-10-24');
    expect(added).toBe(0);
    expect(list.earlierDone).toBe(true);
    expect(list.laterDone).toBe(false);
    expect(uids(list)).toEqual(['B']);
  });

  it('carries a provisional page into the list', () => {
    const { list } = mergePage(
      first(),
      'later',
      { ...page('2026-10-24', ride('C', '08:30', '09:20')), provisional: true },
      '2026-10-24',
    );
    expect(listPlan(list).provisional).toBe(true);
  });
});

describe('startList / pageEntries', () => {
  it('is null for a search with no journey, or one whose segments and journeys disagree', () => {
    expect(startList(base, '2026-10-24', { ...page('2026-10-24'), journeys: [] })).toBeNull();
    const plan = page('2026-10-24', ride('A', '08:00', '08:50'));
    expect(pageEntries({ ...plan, journeys: [] }, '2026-10-24', '2026-10-24')).toBeNull();
  });

  it('keeps each journey of a waypoint plan whole, across its segments', () => {
    const one = page('2026-10-24', ride('A', '08:00', '08:50'), ride('B', '08:20', '09:10'));
    const two = page('2026-10-24', ride('C', '09:00', '09:40'), ride('D', '09:20', '10:00'));
    const plan: TripPlanResponse = {
      ...one,
      segments: [one.segments[0]!, { ...two.segments[0]!, originCrs: 'MKC', destinationCrs: 'BHM' }],
      journeys: [
        { ...one.journeys[0]!, arrival: two.journeys[0]!.arrival },
        { ...one.journeys[1]!, arrival: two.journeys[1]!.arrival },
      ],
    };
    const list = started(base, plan);
    expect(list.entries.map((entry) => entry.parts.length)).toEqual([2, 2]);
    expect(pageQuery(list, 'earlier').arriveBy).toBe('09:39');
    expect(listPlan(list).segments[1]!.itineraries).toEqual(two.segments[0]!.itineraries);
  });
});
