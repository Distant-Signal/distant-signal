import { afterEach, describe, expect, it, vi } from 'vitest';
import { ITINERARY_DEFAULTS, SEGMENT_DEFAULTS, TRIP_PLAN_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';
import { stationNamesFetch } from '@/test/stationNames';
import {
  findPlanStationNames,
  isPlatformChange,
  mergeStationNames,
  nameStationsIn,
  planStationNames,
  stationInSentence,
  stationNameToSave,
} from './planStationNames';
import type { TripPlanLeg, TripPlanResponse } from './types';

const ST_PANCRAS = 'London St Pancras International';

const plan: TripPlanResponse = {
  ...TRIP_PLAN_DEFAULTS,
  segments: [
    {
      ...SEGMENT_DEFAULTS,
      originCrs: 'BTN',
      destinationCrs: 'KGX|EUS',
      itineraries: [
        {
          ...ITINERARY_DEFAULTS,
          legs: [
            plannedTrainLeg({
              trainUid: 'A1',
              serviceDate: '2026-10-24',
              originCrs: 'BTN',
              destinationCrs: 'SPL',
              scheduledDeparture: '09:00:00',
              scheduledArrival: '10:20:00',
            }),
          ],
          changeCount: 0,
          totalDurationMinutes: 80,
        },
      ],
      noResultReason: { constraint: 'avoidCombined', values: ['CRE', 'GR', '09:30', 'group:LON'], message: '' },
    },
  ],
};

const walk = (fields: object = {}): TripPlanLeg => ({
  kind: 'transfer',
  mode: 'WALK',
  originCrs: 'SPL',
  destinationCrs: 'STP',
  minutes: 5,
  ...fields,
});

afterEach(() => vi.unstubAllGlobals());

describe('planStationNames', () => {
  it('has every station of the plan, null for one the api has no name for', () => {
    const names = planStationNames({ ...plan, stationNames: { BTN: 'Brighton', SPL: ST_PANCRAS, KGX: 'Kings Cross' } });
    expect(names).toEqual(
      new Map([
        ['BTN', 'Brighton'],
        ['KGX', 'Kings Cross'],
        ['EUS', null],
        ['SPL', ST_PANCRAS],
        ['CRE', null],
      ]),
    );
  });

  it('is null for a plan without the field, but not for one with nothing in it', () => {
    expect(planStationNames(plan)).toBeNull();
    expect(planStationNames({ ...plan, stationNames: {} })?.get('BTN')).toBeNull();
  });
});

describe('findPlanStationNames', () => {
  it('searches for each code, and calls none it did not find unnamed', async () => {
    vi.stubGlobal('fetch', stationNamesFetch({ BTN: 'Brighton' }));
    const names = await findPlanStationNames(plan);
    expect(names).toEqual(new Map([['BTN', 'Brighton']]));
    expect(stationInSentence('SPL', names)).toBe('SPL');
    expect(stationNameToSave('SPL', names)).toBeUndefined();
  });

  it('leaves the code of a refused search bare', async () => {
    const search = stationNamesFetch({ BTN: 'Brighton' });
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) =>
        String(input).includes('q=SPL') ? Promise.resolve(new Response('', { status: 429 })) : search(input),
      ),
    );
    expect(await findPlanStationNames(plan)).toEqual(new Map([['BTN', 'Brighton']]));
  });

  it('calls no station unnamed when every search failed', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    expect((await findPlanStationNames(plan)).get('BTN')).toBeUndefined();
  });
});

describe('mergeStationNames', () => {
  it('adds names and never loses one', () => {
    const known = new Map([
      ['BTN', 'Brighton'],
      ['SPL', null],
    ]);
    const more = new Map([
      ['BTN', null],
      ['SPL', ST_PANCRAS],
      ['CRE', null],
    ]);
    expect(mergeStationNames(known, more)).toEqual(
      new Map([
        ['BTN', 'Brighton'],
        ['SPL', ST_PANCRAS],
        ['CRE', null],
      ]),
    );
  });
});

describe('a station in words', () => {
  const names = new Map([
    ['BTN', 'Brighton'],
    ['SPL', null],
    ['tiploc:KESWBUS', null],
  ]);

  it.each([
    ['BTN', 'Brighton', 'Brighton'],
    ['SPL', 'an unnamed station (SPL)', 'Unnamed station (SPL)'],
    ['tiploc:KESWBUS', 'an unnamed stop', 'Unnamed stop'],
    ['CRE', 'CRE', undefined],
  ])('%s is "%s" in a sentence', (code, sentence, saved) => {
    expect(stationInSentence(code, names)).toBe(sentence);
    expect(stationNameToSave(code, names)).toBe(saved);
  });

  it('has a choice of stations and a route in words', () => {
    const named = new Map([
      ['BTN', 'Brighton'],
      ['KGX', 'London Kings Cross'],
      ['EUS', 'London Euston'],
    ]);
    expect(nameStationsIn('No itinerary for BTN -> KGX|EUS: the KGX|EUS -> CRE segment has none.', named)).toBe(
      'No itinerary for Brighton to London Kings Cross or London Euston: the London Kings Cross or London Euston to CRE segment has none.',
    );
  });

  it("names the stations in the api's sentence and nothing else", () => {
    const text = 'No itinerary from BTN to SPL departing after 09:00 on 2026-10-24 calls at tiploc:KESWBUS or CRE.';
    expect(nameStationsIn(text, names)).toBe(
      'No itinerary from Brighton to an unnamed station (SPL) departing after 09:00 on 2026-10-24 calls at an unnamed stop or CRE.',
    );
  });
});

describe('a station group in the words of the api', () => {
  const groups = [{ group: 'LON', code: 'group:LON', name: 'London Terminals', members: [] }];

  it.each([
    'passes through any of group:LON (calling there or not)',
    'passes through group:LON (calling there or not)',
  ])('names it in "%s"', (text) => {
    expect(nameStationsIn(text, new Map(), groups)).toBe(
      'passes through any of the London Terminals (calling there or not)',
    );
    expect(nameStationsIn(text, new Map())).toBe('passes through any of a group of stations (calling there or not)');
  });
});

describe('isPlatformChange', () => {
  const nameOf = (code: string) => ({ SPL: ST_PANCRAS, STP: ST_PANCRAS, KGX: 'London Kings Cross' })[code];

  it('is a walk or transfer between two codes of one name', () => {
    expect(isPlatformChange(walk(), nameOf)).toBe(true);
    expect(isPlatformChange(walk({ mode: 'TRANSFER' }), nameOf)).toBe(true);
  });

  it.each([
    ['to another station', { destinationCrs: 'KGX' }],
    ['within one code', { destinationCrs: 'SPL' }],
    ['by Tube', { mode: 'TUBE' }],
    ['to somewhere with no code', { destinationCrs: null }],
    ['between two with no name', { originCrs: 'AAA', destinationCrs: 'BBB' }],
  ])('is not one %s', (_what, fields) => {
    expect(isPlatformChange(walk(fields), nameOf)).toBe(false);
  });
});
