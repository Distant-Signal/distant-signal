import { describe, expect, it } from 'vitest';
import { legEndpointName, legRouteAndTime, legDestinationArrivalLabel } from './journeyLegLabel';
import type { JourneyStop } from './types';
import { JOURNEY_STOP_DEFAULTS } from '@/test/apiDefaults';

function stop(overrides: Partial<JourneyStop>): JourneyStop {
  return {
    ...JOURNEY_STOP_DEFAULTS,
    crs: null,
    name: null,
    tiploc: null,
    kind: null,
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

const noPin = { pinOriginCrs: null, pinOriginName: null, pinDestinationCrs: null, pinDestinationName: null };

describe('legEndpointName', () => {
  it('resolves the name from the matching journey stop', () => {
    const stops = [stop({ crs: 'YRK', name: 'York' })];
    expect(legEndpointName('YRK', stops, noPin, 'origin')).toBe('York');
  });

  it('skips a passing point that shares the CRS', () => {
    const stops = [
      stop({ crs: 'WFJ', name: 'Watford Junction (passed)', passingPoint: true }),
      stop({ crs: 'WFJ', name: 'Watford Junction' }),
    ];
    expect(legEndpointName('WFJ', stops, noPin, 'destination')).toBe('Watford Junction');
  });

  it('matches CRS case-insensitively', () => {
    const stops = [stop({ crs: 'YRK', name: 'York' })];
    expect(legEndpointName('yrk', stops, noPin, 'origin')).toBe('York');
  });

  it('falls back to the pin name when the pin CRS matches and no stop resolved a name', () => {
    const pin = {
      pinOriginCrs: 'KGX',
      pinOriginName: 'London Kings Cross',
      pinDestinationCrs: null,
      pinDestinationName: null,
    };
    expect(legEndpointName('KGX', null, pin, 'origin')).toBe('London Kings Cross');
  });

  it('does not use the pin name when the pin CRS is for the other end', () => {
    const pin = {
      pinOriginCrs: 'KGX',
      pinOriginName: 'London Kings Cross',
      pinDestinationCrs: null,
      pinDestinationName: null,
    };
    expect(legEndpointName('YRK', null, pin, 'origin')).toBeNull();
  });

  it('returns null when nothing resolves', () => {
    expect(legEndpointName('YRK', null, null, 'origin')).toBeNull();
    expect(legEndpointName(null, null, null, 'origin')).toBeNull();
  });
});

describe('legRouteAndTime', () => {
  it('renders the route with names and the leg origin departure time', () => {
    const stops = [
      stop({ crs: 'KGX', name: 'London Kings Cross', scheduledDeparture: '2026-09-22T16:00:00Z' }),
      stop({ crs: 'YRK', name: 'York' }),
    ];
    expect(legRouteAndTime('KGX', 'YRK', stops, noPin)).toBe('London Kings Cross (KGX) to York (YRK) · 17:00');
  });

  it('omits the time when the leg origin stop is not found', () => {
    expect(legRouteAndTime('KGX', 'YRK', null, noPin)).toBe('KGX to YRK');
  });

  it('falls back to bare CRS codes when no names resolve', () => {
    const stops = [stop({ crs: 'KGX', name: null }), stop({ crs: 'YRK', name: null })];
    expect(legRouteAndTime('KGX', 'YRK', stops, noPin)).toBe('KGX to YRK');
  });

  it('uses the leg destination stop, not the train terminus, for a mid-route leg', () => {
    const stops = [
      stop({ crs: 'KGX', name: 'London Kings Cross', kind: 'Origin', scheduledDeparture: '2026-09-22T16:00:00Z' }),
      stop({ crs: 'YRK', name: 'York', kind: 'Intermediate' }),
      stop({ crs: 'EDB', name: 'Edinburgh', kind: 'Terminate' }),
    ];
    // Leg is KGX -> YRK even though the train continues to Edinburgh.
    expect(legRouteAndTime('KGX', 'YRK', stops, noPin)).toBe('London Kings Cross (KGX) to York (YRK) · 17:00');
  });
});

describe('a leg on a train that calls twice at its stations', () => {
  const stops = [
    stop({ crs: 'MKC', scheduledDeparture: '2026-09-22T09:31:00Z' }),
    stop({ crs: 'EUS', scheduledArrival: '2026-09-22T10:00:00Z' }),
    stop({ crs: 'MKC', scheduledDeparture: '2026-09-22T10:11:00Z' }),
    stop({ crs: 'EUS', scheduledArrival: '2026-09-22T10:40:00Z' }),
  ];
  const calls = { boardStop: 2, alightStop: 3, departure: null, arrival: null };

  it('shows the times of the calls the api serves', () => {
    expect(legRouteAndTime('MKC', 'EUS', stops, noPin)).toBe('MKC to EUS · 10:31');
    expect(legRouteAndTime('MKC', 'EUS', stops, noPin, calls)).toBe('MKC to EUS · 11:11');
    const leg = { originCrs: 'MKC', destinationCrs: 'EUS', arrivedAtDestination: false, arrivedAt: null, calls };
    expect(legDestinationArrivalLabel(leg, stops)).toBe('arrive est. 11:40');
  });
});

describe('legDestinationArrivalLabel', () => {
  const toYork = { originCrs: 'KGX', destinationCrs: 'YRK', arrivedAtDestination: false, arrivedAt: null, calls: null };

  it('labels a confirmed actual arrival without hedging', () => {
    const stops = [
      stop({
        crs: 'YRK',
        actualArrival: '2026-09-22T18:22:00Z',
        estimatedArrival: '2026-09-22T18:30:00Z',
        scheduledArrival: '2026-09-22T18:00:00Z',
      }),
    ];
    expect(legDestinationArrivalLabel(toYork, stops)).toBe('arrive 19:22');
  });

  it('hedges with "est." when only an estimate is known', () => {
    const stops = [
      stop({ crs: 'YRK', estimatedArrival: '2026-09-22T18:30:00Z', scheduledArrival: '2026-09-22T18:00:00Z' }),
    ];
    expect(legDestinationArrivalLabel(toYork, stops)).toBe('arrive est. 19:30');
  });

  it('hedges with "est." when only the bare schedule is known', () => {
    const stops = [stop({ crs: 'YRK', scheduledArrival: '2026-09-22T18:00:00Z' })];
    expect(legDestinationArrivalLabel(toYork, stops)).toBe('arrive est. 19:00');
  });

  it('reads the call the leg ends at on a train that calls there twice', () => {
    const stops = [
      stop({ crs: 'YRK', actualArrival: '2026-09-22T17:00:00Z' }),
      stop({ crs: 'KGX' }),
      stop({ crs: 'YRK', actualArrival: '2026-09-22T18:22:00Z' }),
      stop({ crs: 'NCL' }),
      stop({ crs: 'YRK', actualArrival: '2026-09-22T19:40:00Z' }),
    ];
    expect(legDestinationArrivalLabel(toYork, stops)).toBe('arrive 19:22');
    const arrived = { ...toYork, arrivedAtDestination: true, arrivedAt: '2026-09-22T19:40:00Z' };
    expect(legDestinationArrivalLabel(arrived, stops)).toBe('arrive 20:40');
    // A leg with no origin of its own starts where the tracked train does.
    const noOrigin = { ...toYork, originCrs: null };
    expect(legDestinationArrivalLabel(noOrigin, stops)).toBe('arrive 18:00');
    expect(legDestinationArrivalLabel({ ...noOrigin, trackedTrainState: { pinOriginCrs: 'KGX' } }, stops)).toBe(
      'arrive 19:22',
    );
  });

  it("uses the leg's own reported arrival when its stop shows none", () => {
    const arrived = { ...toYork, arrivedAtDestination: true, arrivedAt: '2026-09-22T18:22:00Z' };
    const stops = [stop({ crs: 'KGX' }), stop({ crs: 'YRK', scheduledArrival: '2026-09-22T18:00:00Z' })];
    expect(legDestinationArrivalLabel(arrived, stops)).toBe('arrive 19:22');
    expect(legDestinationArrivalLabel(arrived, null)).toBe('arrive 19:22');
  });

  it('returns null when the destination stop cannot be found', () => {
    expect(legDestinationArrivalLabel(toYork, null)).toBeNull();
    expect(legDestinationArrivalLabel(toYork, [stop({ crs: 'NCL' })])).toBeNull();
  });
});
