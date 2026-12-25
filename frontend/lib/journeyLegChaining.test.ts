import { describe, it, expect } from 'vitest';
import {
  connectionGapMinutes,
  connectionText,
  journeyCanAddLeg,
  journeyFirstLegStart,
  journeyPriorArrival,
  journeyPriorDestination,
  journeyPriorDestinationCrs,
  journeyPriorDestinationName,
  legDepartureInstant,
  legExpectedArrivalInstant,
  legExpectedDepartureInstant,
  resolvePriorOriginCrs,
} from './journeyLegChaining';
import type { JourneyDetail, JourneyLegDetail, JourneyStop, TrackedTrainState } from './types';
import {
  JOURNEY_DETAIL_DEFAULTS,
  JOURNEY_LEG_DEFAULTS,
  JOURNEY_STOP_DEFAULTS,
  TRACKED_TRAIN_STATE_DEFAULTS,
  testLegId,
} from '@/test/apiDefaults';

function leg(overrides: Partial<JourneyLegDetail> = {}): JourneyLegDetail {
  return {
    kind: 'train',
    ...JOURNEY_LEG_DEFAULTS,
    id: 1,
    originCrs: 'WAT',
    originName: null,
    destinationCrs: 'CLJ',
    destinationName: null,
    serviceDate: '2026-09-22',
    departAfter: null,
    departBefore: null,
    arriveAfter: null,
    arriveBefore: null,
    windowSearched: false,
    matchMode: 'manual',
    trackedTrainState: null,
    legSkip: null,
    ...overrides,
  };
}

function trackedState(overrides: Partial<TrackedTrainState> = {}): TrackedTrainState {
  return {
    ...TRACKED_TRAIN_STATE_DEFAULTS,
    id: 1,
    serviceDate: '2026-09-22',
    pinOriginCrs: 'WAT',
    pinDestinationCrs: 'CLJ',
    pinOriginName: null,
    pinDestinationName: null,
    resolutionStatus: 'resolved',
    trainUid: 'P12345',
    trainId: null,
    status: 'en_route',
    lastReportedLocation: null,
    lastEventType: null,
    delayMinutes: 0,
    nextCallingPoint: null,
    etaNext: null,
    etaSource: null,
    scheduleDestinationCrs: 'CLJ',
    scheduleDestinationName: null,
    scheduleCallingPoints: null,
    journeyStops: null,
    mayHaveArrived: false,
    customName: null,
    sharedGroupCount: 0,
    ...overrides,
  };
}

function journey(legs: JourneyLegDetail[]): JourneyDetail {
  return {
    ...JOURNEY_DETAIL_DEFAULTS,
    id: 1,
    publicId: 'j_1',
    customName: null,
    createdAt: '2026-09-22T00:00:00Z',
    legs,
    isOwner: true,
    shareLink: null,
    sharedWithGroups: [],
  };
}

describe('journeyPriorDestinationCrs', () => {
  it('returns null for a journey with no legs', () => {
    expect(journeyPriorDestinationCrs(journey([]))).toBeNull();
  });

  it("prefers the last leg's own destinationCrs", () => {
    expect(journeyPriorDestinationCrs(journey([leg({ destinationCrs: 'RDG' })]))).toBe('RDG');
  });

  it("falls back to the matched train's scheduleDestinationCrs when the leg's own destinationCrs is null", () => {
    const j = journey([
      leg({ destinationCrs: null, trackedTrainState: trackedState({ scheduleDestinationCrs: 'EDB' }) }),
    ]);
    expect(journeyPriorDestinationCrs(j)).toBe('EDB');
  });

  it('reads off the LAST leg, not the first, for a multi-leg journey', () => {
    const j = journey([leg({ id: 1, destinationCrs: 'YRK' }), leg({ id: 2, destinationCrs: 'NCL' })]);
    expect(journeyPriorDestinationCrs(j)).toBe('NCL');
  });

  it('returns null when neither the leg nor its matched train has a destination', () => {
    const j = journey([leg({ destinationCrs: null, trackedTrainState: null })]);
    expect(journeyPriorDestinationCrs(j)).toBeNull();
  });
});

describe('journeyCanAddLeg', () => {
  it('is false for a journey with no legs', () => {
    expect(journeyCanAddLeg(journey([]))).toBe(false);
  });

  it('is false while the last leg is unmatched (no trackedTrainState)', () => {
    expect(journeyCanAddLeg(journey([leg({ trackedTrainState: null })]))).toBe(false);
  });

  it('is true once the last leg is matched', () => {
    expect(journeyCanAddLeg(journey([leg({ trackedTrainState: trackedState() })]))).toBe(true);
  });

  it('checks the LAST leg, not an earlier one, in a multi-leg journey', () => {
    const j = journey([leg({ id: 1, trackedTrainState: trackedState() }), leg({ id: 2, trackedTrainState: null })]);
    expect(journeyCanAddLeg(j)).toBe(false);
  });
});

function stop(crs: string, overrides: Partial<JourneyStop> = {}): JourneyStop {
  return {
    ...JOURNEY_STOP_DEFAULTS,
    crs,
    name: null,
    tiploc: null,
    kind: 'Intermediate',
    scheduledArrival: null,
    scheduledDeparture: null,
    actualArrival: null,
    actualDeparture: null,
    estimatedArrival: null,
    estimatedDeparture: null,
    lastEventType: null,
    variationStatus: null,
    delayMinutes: null,
    stopStatus: 'Unknown',
    skipSource: null,
    platform: null,
    plannedPlatform: null,
    platformChanged: false,
    ...overrides,
  };
}

/** A matched WAT to CLJ leg on a train with the given stops. */
function matchedJourney(journeyStops: JourneyStop[] | null): JourneyDetail {
  return journey([leg({ trackedTrainState: trackedState({ journeyStops }) })]);
}

describe('journeyPriorArrival', () => {
  it("reads the public arrival at the last leg's destination, in London time", () => {
    const j = matchedJourney([
      stop('WAT', { kind: 'Origin', publicDeparture: '2026-09-22T09:00:00Z' }),
      stop('CLJ', {
        // BST: 09:07Z is 10:07 in London. The working time is ignored.
        publicArrival: '2026-09-22T09:07:00Z',
        scheduledArrival: '2026-09-22T09:06:00Z',
      }),
      stop('WOK', { kind: 'Terminate', publicArrival: '2026-09-22T09:30:00Z' }),
    ]);
    expect(journeyPriorArrival(j)).toEqual({ date: '2026-09-22', time: '10:07' });
  });

  it("reads a late train's estimated or actual arrival instead", () => {
    const late = (overrides: Partial<JourneyStop>) =>
      matchedJourney([
        stop('WAT', { kind: 'Origin', publicDeparture: '2026-09-22T09:00:00Z' }),
        stop('CLJ', { kind: 'Terminate', publicArrival: '2026-09-22T09:07:00Z', ...overrides }),
      ]);
    expect(journeyPriorArrival(late({ estimatedArrival: '2026-09-22T09:20:00Z' }))).toEqual({
      date: '2026-09-22',
      time: '10:20',
    });
    expect(
      journeyPriorArrival(late({ estimatedArrival: '2026-09-22T09:20:00Z', actualArrival: '2026-09-22T09:24:00Z' })),
    ).toEqual({ date: '2026-09-22', time: '10:24' });
  });

  it('ignores early running: the timetabled arrival stays the floor', () => {
    const j = matchedJourney([
      stop('WAT', { kind: 'Origin', publicDeparture: '2026-09-22T09:00:00Z' }),
      stop('CLJ', {
        kind: 'Terminate',
        publicArrival: '2026-09-22T09:07:00Z',
        estimatedArrival: '2026-09-22T09:04:00Z',
      }),
    ]);
    expect(journeyPriorArrival(j)).toEqual({ date: '2026-09-22', time: '10:07' });
  });

  it('moves to the next day for an arrival after London midnight', () => {
    const j = matchedJourney([
      stop('WAT', { kind: 'Origin', publicDeparture: '2026-09-22T22:40:00Z' }),
      // 23:15Z on 22 September is 00:15 on 23 September in London (BST).
      stop('CLJ', { kind: 'Terminate', publicArrival: '2026-09-22T23:15:00Z' }),
    ]);
    expect(journeyPriorArrival(j)).toEqual({ date: '2026-09-23', time: '00:15' });
  });

  it('uses the working arrival only when the API sent no public times', () => {
    // GMT in December: London time is UTC.
    const j = matchedJourney([stop('WAT'), stop('CLJ', { scheduledArrival: '2026-12-01T18:04:00Z' })]);
    expect(journeyPriorArrival(j)).toEqual({ date: '2026-12-01', time: '18:04' });
  });

  it('picks the call after the origin when the route visits the destination twice', () => {
    const j = journey([
      leg({
        originCrs: 'WAT',
        destinationCrs: 'CLJ',
        trackedTrainState: trackedState({
          journeyStops: [
            stop('CLJ', { kind: 'Origin', publicDeparture: '2026-09-22T08:00:00Z' }),
            stop('WAT', { publicArrival: '2026-09-22T08:10:00Z', publicDeparture: '2026-09-22T08:15:00Z' }),
            stop('CLJ', { kind: 'Terminate', publicArrival: '2026-09-22T08:25:00Z' }),
          ],
        }),
      }),
    ]);
    expect(journeyPriorArrival(j)).toEqual({ date: '2026-09-22', time: '09:25' });
  });

  it('follows the arrival the api reports when the train calls at the destination twice', () => {
    const stops = [
      stop('WAT', { publicDeparture: '2026-12-01T23:00:00Z' }),
      stop('CLJ', { publicArrival: '2026-12-01T23:10:00Z', actualArrival: '2026-12-01T23:11:00Z' }),
      stop('RMD', { publicArrival: '2026-12-01T23:40:00Z' }),
      stop('CLJ', { publicArrival: '2026-12-02T00:15:00Z', actualArrival: '2026-12-02T00:21:00Z' }),
    ];
    const arrivedAt = (at: string | null) =>
      leg({
        originCrs: 'WAT',
        destinationCrs: 'CLJ',
        arrivedAtDestination: at !== null,
        arrivedAt: at,
        trackedTrainState: trackedState({ journeyStops: stops }),
      });
    const second = arrivedAt('2026-12-02T00:21:00Z');
    expect(journeyPriorArrival(journey([second]))).toEqual({ date: '2026-12-02', time: '00:21' });
    expect(legExpectedArrivalInstant(second)).toBe('2026-12-02T00:21:00Z');
    expect(legExpectedArrivalInstant(arrivedAt('2026-12-01T23:11:00Z'))).toBe('2026-12-01T23:11:00Z');
  });

  it('is null for a journey with no legs', () => {
    expect(journeyPriorArrival(journey([]))).toBeNull();
  });

  it('is null for an unmatched last leg', () => {
    expect(journeyPriorArrival(journey([leg({ trackedTrainState: null })]))).toBeNull();
  });

  it('is null when the train has no stop list', () => {
    expect(journeyPriorArrival(matchedJourney(null))).toBeNull();
  });

  it('is null when the destination has no known arrival', () => {
    expect(journeyPriorArrival(matchedJourney([stop('WAT'), stop('CLJ')]))).toBeNull();
  });

  it('is null when no stop is the destination', () => {
    const j = matchedJourney([stop('WAT'), stop('WOK', { publicArrival: '2026-09-22T09:30:00Z' })]);
    expect(journeyPriorArrival(j)).toBeNull();
  });
});

/** Spec 2026-10-20 §2.3: untracked legs chain like train legs, from their
 * planned times. */
describe('chaining across untracked legs', () => {
  const tube = leg({
    id: 2,
    kind: 'untracked',
    originCrs: null,
    destinationCrs: null,
    originName: 'Brixton',
    destinationName: 'Euston',
    matchMode: 'manual',
    transitMode: 'tube',
    // 23:35 to 23:58 UTC on 22 Sep is 00:35 to 00:58 BST on the 23rd.
    plannedDeparture: '2026-09-22T23:35:00Z',
    plannedArrival: '2026-09-22T23:58:00Z',
    untrackedStatus: 'planned',
  });

  it('a next leg can follow an untracked leg, starting from its planned arrival and place', () => {
    const j = journey([tube]);
    expect(journeyCanAddLeg(j)).toBe(true);
    expect(journeyPriorArrival(j)).toEqual({ date: '2026-09-23', time: '00:58' });
    expect(journeyPriorDestinationCrs(j)).toBeNull();
    expect(journeyPriorDestinationName(j)).toBe('Euston');
  });

  it('an open train leg still cannot be chained onto', () => {
    expect(journeyCanAddLeg(journey([tube, leg({ id: 3, trackedTrainState: null })]))).toBe(false);
  });

  it('works out the gap between a train arrival and a Tube departure, and back', () => {
    const train = leg({
      id: 1,
      originCrs: 'WAT',
      destinationCrs: 'CLJ',
      trackedTrainState: trackedState({
        journeyStops: [
          stop('WAT', { publicDeparture: '2026-09-22T23:00:00Z' }),
          stop('CLJ', { publicArrival: '2026-09-22T23:20:00Z' }),
        ],
      }),
    });
    expect(legDepartureInstant(train)).toBe('2026-09-22T23:00:00Z');
    expect(legDepartureInstant(tube)).toBe('2026-09-22T23:35:00Z');
    expect(connectionGapMinutes(train, tube)).toBe(15);
    expect(connectionGapMinutes(tube, train)).toBe(-58);
    expect(connectionGapMinutes(tube, leg({ id: 4, trackedTrainState: null }))).toBeNull();
  });
});

describe('the next leg starts where the last one ended, whatever kind it was', () => {
  const STATIONS = [
    { code: 'EUS', name: 'London Euston' },
    { code: 'EUS', name: 'Euston Square' },
    { code: 'VXH', name: 'Vauxhall' },
  ];
  /** Lookups that know Euston's Tube stop and a small station list, and
   * record what was asked. */
  function lookups() {
    const asked: string[] = [];
    return {
      asked,
      lookups: {
        railCrsForStop: (stopId: string) => {
          asked.push(`stop:${stopId}`);
          return Promise.resolve(stopId === '940GZZLUEUS' ? 'EUS' : null);
        },
        searchStations: (q: string) => {
          asked.push(`search:${q}`);
          const lower = q.toLowerCase();
          return Promise.resolve(
            STATIONS.filter((s) => s.code.toLowerCase() === lower || s.name.toLowerCase().includes(lower)),
          );
        },
      },
    };
  }
  const untracked = (overrides: Partial<JourneyLegDetail>) =>
    leg({
      id: 2,
      kind: 'untracked',
      originCrs: null,
      destinationCrs: null,
      originName: 'Vauxhall',
      transitMode: 'tube',
      plannedDeparture: '2026-09-22T08:00:00Z',
      plannedArrival: '2026-09-22T08:16:00Z',
      untrackedStatus: 'planned',
      ...overrides,
    });

  it('a train leg: its own station code, with no lookup', async () => {
    const { asked, lookups: l } = lookups();
    const j = journey([leg({ destinationCrs: 'eus', destinationName: 'London Euston' })]);
    expect(journeyPriorDestination(j)).toEqual({ crs: 'eus', stopId: null, name: 'London Euston' });
    await expect(resolvePriorOriginCrs(journeyPriorDestination(j), l)).resolves.toBe('EUS');
    expect(asked).toEqual([]);
  });

  it("a Tube leg picked from TfL's stops: the stop's National Rail station", async () => {
    const { asked, lookups: l } = lookups();
    const j = journey([untracked({ destinationName: 'Euston', destinationStopId: '940GZZLUEUS' })]);
    const prior = journeyPriorDestination(j);
    expect(prior).toEqual({ crs: null, stopId: '940GZZLUEUS', name: 'Euston' });
    await expect(resolvePriorOriginCrs(prior, l)).resolves.toBe('EUS');
    expect(asked).toEqual(['stop:940GZZLUEUS']);
    // The time carries over from the planned arrival (09:16 BST).
    expect(journeyPriorArrival(j)).toEqual({ date: '2026-09-22', time: '09:16' });
  });

  it('a Tube leg with only a place name: the station of exactly that name', async () => {
    const { lookups: l } = lookups();
    const j = journey([untracked({ destinationName: 'London Euston' })]);
    await expect(resolvePriorOriginCrs(journeyPriorDestination(j), l)).resolves.toBe('EUS');
    // Case and spaces don't matter; a part of a name is not a station.
    const typed = journey([untracked({ destinationName: '  london EUSTON ' })]);
    await expect(resolvePriorOriginCrs(journeyPriorDestination(typed), l)).resolves.toBe('EUS');
    const partial = journey([untracked({ destinationName: 'Euston' })]);
    await expect(resolvePriorOriginCrs(journeyPriorDestination(partial), l)).resolves.toBeNull();
    expect(journeyPriorDestinationName(partial)).toBe('Euston');
  });

  it('a stop with no station falls back to the name', async () => {
    const { asked, lookups: l } = lookups();
    const j = journey([untracked({ destinationName: 'Vauxhall', destinationStopId: '940GZZLUVXL' })]);
    await expect(resolvePriorOriginCrs(journeyPriorDestination(j), l)).resolves.toBe('VXH');
    expect(asked).toEqual(['stop:940GZZLUVXL', 'search:Vauxhall']);
  });

  it('a walk to a station by name, or by the code the planner writes when it has no name', async () => {
    const { lookups: l } = lookups();
    const walk = (destinationName: string) =>
      journey([untracked({ transitMode: 'walk', destinationName, destinationStopId: null })]);
    await expect(resolvePriorOriginCrs(journeyPriorDestination(walk('Vauxhall')), l)).resolves.toBe('VXH');
    await expect(resolvePriorOriginCrs(journeyPriorDestination(walk('VXH')), l)).resolves.toBe('VXH');
  });

  it('a walk to a place that is not a station: no station, only the place for an untracked next leg', async () => {
    const { lookups: l } = lookups();
    const j = journey([untracked({ transitMode: 'walk', destinationName: 'Home' })]);
    await expect(resolvePriorOriginCrs(journeyPriorDestination(j), l)).resolves.toBeNull();
    expect(journeyPriorDestinationName(j)).toBe('Home');
  });

  it('a failed lookup is no station, not an error', async () => {
    const failing = {
      railCrsForStop: () => Promise.reject(new Error('offline')),
      searchStations: () => Promise.reject(new Error('offline')),
    };
    const j = journey([untracked({ destinationName: 'London Euston', destinationStopId: '940GZZLUEUS' })]);
    await expect(resolvePriorOriginCrs(journeyPriorDestination(j), failing)).resolves.toBeNull();
    await expect(resolvePriorOriginCrs(journeyPriorDestination(journey([])), failing)).resolves.toBeNull();
  });
});

describe('journeyFirstLegStart', () => {
  it('names where and when the first leg starts, for a leg inserted before it', () => {
    const train = leg({
      id: 4,
      publicId: testLegId(4),
      originCrs: 'WAT',
      originName: 'London Waterloo',
      trackedTrainState: trackedState({ journeyStops: [stop('WAT', { publicDeparture: '2026-09-22T08:00:00Z' })] }),
    });
    expect(journeyFirstLegStart(journey([train]))).toEqual({
      legRef: testLegId(4),
      place: 'London Waterloo',
      crs: 'WAT',
      stopId: null,
      departure: { date: '2026-09-22', time: '09:00' },
    });
    expect(journeyFirstLegStart(journey([]))).toBeNull();
  });
});

describe('legExpectedDepartureInstant', () => {
  it("prefers the origin's reported departure, then its estimate, then the timetable", () => {
    const withStop = (overrides: Partial<JourneyStop>) =>
      leg({
        trackedTrainState: trackedState({
          journeyStops: [stop('WAT', { publicDeparture: '2026-09-22T08:00:00Z', ...overrides })],
        }),
      });
    expect(legExpectedDepartureInstant(withStop({}))).toBe('2026-09-22T08:00:00Z');
    expect(legExpectedDepartureInstant(withStop({ estimatedDeparture: '2026-09-22T08:07:00Z' }))).toBe(
      '2026-09-22T08:07:00Z',
    );
    expect(
      legExpectedDepartureInstant(
        withStop({ estimatedDeparture: '2026-09-22T08:07:00Z', actualDeparture: '2026-09-22T08:09:00Z' }),
      ),
    ).toBe('2026-09-22T08:09:00Z');
  });

  it("is an untracked leg's planned departure, and null with no stop list", () => {
    expect(legExpectedDepartureInstant(leg({ kind: 'untracked', plannedDeparture: '2026-09-22T07:40:00Z' }))).toBe(
      '2026-09-22T07:40:00Z',
    );
    expect(legExpectedDepartureInstant(leg({ trackedTrainState: trackedState({ journeyStops: null }) }))).toBeNull();
  });
});

describe('connectionText: the connector between two legs', () => {
  const train = leg({
    id: 1,
    trackedTrainState: trackedState({
      journeyStops: [
        stop('WAT', { publicDeparture: '2026-09-22T09:00:00Z' }),
        stop('CLJ', { publicArrival: '2026-09-22T09:10:00Z' }),
      ],
    }),
  });
  const onward = (connection?: JourneyLegDetail['connection']) =>
    leg({
      id: 2,
      originCrs: 'CLJ',
      destinationCrs: 'RDG',
      trackedTrainState: trackedState({
        journeyStops: [
          stop('CLJ', { publicDeparture: '2026-09-22T09:20:00Z' }),
          stop('RDG', { publicArrival: '2026-09-22T10:00:00Z' }),
        ],
      }),
      ...(connection === undefined ? {} : { connection }),
    });

  it('words a tight change as short of the usual time, never as missed', () => {
    const text = connectionText(train, onward({ gapMinutes: 3, minimumChangeMinutes: 5, state: 'tight' }));
    expect(text).toBe('3 min to change, usually needs 5');
    expect(text).not.toMatch(/miss|not enough/i);
    const negative = connectionText(train, onward({ gapMinutes: -2, minimumChangeMinutes: 5, state: 'tight' }));
    expect(negative).toBe('The next leg is due to leave before this one arrives, but it has not left yet');
    expect(negative).not.toMatch(/miss/i);
  });

  it('reads a state it does not know as at risk, never missed', () => {
    const unknown = { gapMinutes: 6, minimumChangeMinutes: 5, state: 'somethingNew' } as unknown as NonNullable<
      JourneyLegDetail['connection']
    >;
    expect(connectionText(train, onward(unknown))).toBe('6 min to change, tight (needs 5)');
    expect(connectionText(train, onward({ gapMinutes: 6, minimumChangeMinutes: 5, state: 'unknown' }))).toBe(
      '6 min to change (needs 5)',
    );
  });

  it("says how much of the minimum is the traveller's own extra time", () => {
    const connection = (extra?: number, state: 'ok' | 'atRisk' | 'tight' | 'missed' = 'ok') => ({
      gapMinutes: 6,
      minimumChangeMinutes: 8,
      state,
      ...(extra === undefined ? {} : { extraMinutes: extra }),
    });
    expect(connectionText(train, onward(connection(3)))).toBe('6 min to change (needs 8, including 3 extra)');
    expect(connectionText(train, onward(connection(3, 'atRisk')))).toBe(
      '6 min to change, tight (needs 8, including 3 extra)',
    );
    expect(connectionText(train, onward(connection(3, 'tight')))).toBe(
      '6 min to change, usually needs 8, including 3 extra',
    );
    expect(connectionText(train, onward(connection(3, 'missed')))).toBe(
      '6 min to change, not enough (needs 8, including 3 extra)',
    );
    expect(connectionText(train, onward(connection()))).toBe('6 min to change (needs 8)');
    expect(connectionText(train, onward(connection(0)))).toBe('6 min to change (needs 8)');
  });

  it("names the station's minimum change time from the api", () => {
    expect(connectionText(train, onward({ gapMinutes: 8, minimumChangeMinutes: 5, state: 'ok' }))).toBe(
      '8 min to change (needs 5)',
    );
    expect(connectionText(train, onward({ gapMinutes: 6, minimumChangeMinutes: 5, state: 'atRisk' }))).toBe(
      '6 min to change, tight (needs 5)',
    );
    expect(connectionText(train, onward({ gapMinutes: 3, minimumChangeMinutes: 5, state: 'missed' }))).toBe(
      '3 min to change, not enough (needs 5)',
    );
    expect(connectionText(train, onward({ gapMinutes: -2, minimumChangeMinutes: 5, state: 'missed' }))).toBe(
      'The next leg leaves before this one arrives',
    );
  });

  it("falls back to the page's own gap when the api couldn't measure one", () => {
    expect(connectionText(train, onward({ gapMinutes: null, minimumChangeMinutes: null, state: 'unknown' }))).toBe(
      '10 min to change',
    );
  });

  it("falls back to the page's own gap when the api sent no connection", () => {
    expect(connectionText(train, onward())).toBe('10 min to change');
  });
});

describe('legExpectedArrivalInstant on an arrived leg (DS-952)', () => {
  const noActual = (extra: Partial<JourneyLegDetail> = {}) =>
    leg({
      id: 1,
      originCrs: 'WAT',
      destinationCrs: 'CLJ',
      trackedTrainState: trackedState({
        journeyStops: [
          stop('WAT', { publicDeparture: '2026-09-22T23:00:00Z' }),
          stop('CLJ', { publicArrival: '2026-09-22T23:20:00Z', estimatedArrival: '2026-09-22T23:40:00Z' }),
        ],
      }),
      ...extra,
    });

  it("falls back to the api's arrival time when the stop shows no actual arrival", () => {
    expect(legExpectedArrivalInstant(noActual({ arrivedAtDestination: true, arrivedAt: '2026-09-22T23:18:00Z' }))).toBe(
      '2026-09-22T23:18:00Z',
    );
  });

  it("keeps the stop's own actual arrival first, and the estimate when not arrived", () => {
    const reported = noActual({ arrivedAtDestination: true, arrivedAt: '2026-09-22T23:18:00Z' });
    expect(legExpectedArrivalInstant(noActual())).toBe('2026-09-22T23:40:00Z');
    const withActual = {
      ...reported,
      trackedTrainState: {
        ...reported.trackedTrainState!,
        journeyStops: reported.trackedTrainState!.journeyStops!.map((s) =>
          s.crs === 'CLJ' ? { ...s, actualArrival: '2026-09-22T23:19:00Z' } : s,
        ),
      },
    };
    expect(legExpectedArrivalInstant(withActual)).toBe('2026-09-22T23:19:00Z');
  });
});

describe('a leg on a train that calls twice at its stations', () => {
  const stop = (crs: string, overrides: Partial<JourneyStop>): JourneyStop =>
    ({ ...JOURNEY_STOP_DEFAULTS, crs, name: crs, ...overrides }) as JourneyStop;
  const twice = trackedState({
    journeyStops: [
      stop('WAT', { scheduledDeparture: '2026-09-22T09:31:00Z' }),
      stop('CLJ', { scheduledArrival: '2026-09-22T10:00:00Z' }),
      stop('WAT', { scheduledDeparture: '2026-09-22T10:11:00Z' }),
      stop('CLJ', { scheduledArrival: '2026-09-22T10:40:00Z' }),
    ],
  });

  it('leaves and arrives at the calls the api serves', () => {
    const calls = { boardStop: 2, alightStop: 3, departure: null, arrival: null };
    const picked = leg({ trackedTrainState: twice, calls });
    expect(legExpectedDepartureInstant(picked)).toBe('2026-09-22T10:11:00Z');
    expect(legExpectedArrivalInstant(picked)).toBe('2026-09-22T10:40:00Z');
    const unsaid = leg({ trackedTrainState: twice });
    expect(legExpectedDepartureInstant(unsaid)).toBe('2026-09-22T09:31:00Z');
    expect(legExpectedArrivalInstant(unsaid)).toBe('2026-09-22T10:00:00Z');
  });
});
