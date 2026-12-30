import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { ITINERARY_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';
import {
  RAIL_TRAM_RAIL,
  REPLACEMENT_BUS_LEG,
  TRAIN_FROM_MCV,
  TRAIN_INTO_MAN,
  TRAM_LEG,
} from '@/test/transitPlanFixtures';
import type { TripPlanItinerary, TripPlanLeg, TripPlanLegLive } from '@/lib/types';
import { RouteLegs } from './RouteLegs';

const NAMES = new Map<string, string | null>([
  ['SPL', 'London St Pancras International'],
  ['STP', 'London St Pancras International'],
  ['ZZU', null],
  ['SPT', 'Stockport'],
  ['SHF', 'Sheffield'],
  ['LDS', 'Leeds'],
  ['EUS', 'London Euston'],
  ['KGX', 'London Kings Cross'],
  ['MAN', 'Manchester Piccadilly'],
  ['MCV', 'Manchester Victoria'],
]);

const live = (fields: Partial<TripPlanLegLive>): TripPlanLegLive => ({
  status: 'OnTime',
  cancelled: false,
  delayMinutes: 0,
  arrivalDelayMinutes: 0,
  reason: null,
  reasonSource: null,
  platform: null,
  observedAt: null,
  interchangeFeasible: null,
  ...fields,
});

const train = (from: string | null, to: string, departs: string, arrives: string, fields: object = {}) =>
  plannedTrainLeg({
    trainUid: `${from ?? ''}${to}`,
    serviceDate: '2026-10-24',
    originCrs: from,
    destinationCrs: to,
    scheduledDeparture: `${departs}:00`,
    scheduledArrival: `${arrives}:00`,
    ...fields,
  });

/** The words of each leg in the list. */
function show(
  legs: TripPlanLeg[],
  fields: Partial<TripPlanItinerary> = {},
  props: Partial<Parameters<typeof RouteLegs>[0]> = {},
): (string | null)[] {
  const { unmount } = renderWithMantine(
    <RouteLegs
      itinerary={{ ...ITINERARY_DEFAULTS, legs, changeCount: 1, totalDurationMinutes: 114, ...fields }}
      stationNames={NAMES}
      operatorName={(code) => (code === 'EM' ? 'East Midlands Railway' : 'Northern')}
      {...props}
    />,
  );
  const items = within(screen.getByRole('list', { name: 'Legs' })).getAllByRole('listitem');
  const words = items.map((item) => item.textContent);
  unmount();
  return words;
}

describe('RouteLegs', () => {
  it('lists each train with its platforms and length, and the time to change between them', () => {
    expect(
      show([
        train('SPT', 'SHF', '11:20', '12:02', {
          operator: 'EM',
          bookedDeparturePlatform: '2',
          bookedArrivalPlatform: '5',
        }),
        train('SHF', 'LDS', '12:15', '13:14', { operator: 'NT', bookedDeparturePlatform: '1' }),
      ]),
    ).toEqual([
      '11:20StockportPlatform 2 (booked) (booked, not confirmed)42 min, East Midlands Railway' +
        '12:02SheffieldPlatform 5 (booked) (booked, not confirmed)',
      '13 min to change',
      '12:15SheffieldPlatform 1 (booked) (booked, not confirmed)59 min, Northern13:14Leeds',
    ]);
  });

  it('says when a late train is expected, why, and what is left to change', () => {
    const [first, change] = show([
      train('SPT', 'SHF', '11:20', '12:02', {
        live: live({ status: 'Departed', delayMinutes: 6, arrivalDelayMinutes: 5, reason: 'a points failure' }),
      }),
      train('SHF', 'LDS', '12:15', '13:14'),
    ]);
    expect(first).toBe(
      '11:20StockportLeft 11:26, 6 min late42 minA points failure12:02SheffieldExpected 12:07, 5 min late',
    );
    expect(change).toBe('8 min to change (was 13 min)');
  });

  it('says once that a change relies on the next train being late', () => {
    const [, change, next] = show([
      train('SPT', 'SHF', '11:20', '12:02', { live: live({ delayMinutes: 15, arrivalDelayMinutes: 15 }) }),
      train('SHF', 'LDS', '12:15', '13:14', {
        live: live({
          status: 'Late',
          delayMinutes: 12,
          arrivalDelayMinutes: 12,
          reliesOnLateDeparture: {
            scheduledDeparture: '12:15:00',
            expectedDeparture: '12:27:00',
            delayMinutes: 12,
            slackIfOnTimeMinutes: -7,
          },
        }),
      }),
    ]);
    expect(change).toBe('10 min to change if the next train stays late');
    expect(next).toContain("12:15SheffieldRelies on this train running late. It's due to leave at 12:27");
    expect(next).not.toContain('Expected 12:27');
  });

  it('gives a cancelled train no booked platform and no time to change', () => {
    const [first, change] = show([
      train('SPT', 'SHF', '11:20', '12:02', { bookedDeparturePlatform: '2', live: live({ cancelled: true }) }),
      train('SHF', 'LDS', '12:15', '13:14'),
    ]);
    expect(first).toBe('11:20Stockport42 minCancelled12:02Sheffield');
    expect(change).toBe('Change here');
  });

  // It may still call here: the api's `cancelled` is also for a train that no
  // longer calls where the traveller gets off.
  it("doesn't say that a cancelled train has left its live platform", () => {
    const [first] = show([
      train('SPT', 'SHF', '11:20', '12:02', { live: live({ cancelled: true, platform: '2' }) }),
      train('SHF', 'LDS', '12:15', '13:14'),
    ]);
    expect(first).toBe('11:20Stockport42 minCancelled12:02Sheffield');
  });

  it("doesn't give a delayed train's last report as when it is expected", () => {
    const [first, change] = show([
      train('SPT', 'SHF', '11:20', '12:02', {
        live: live({ status: 'Delayed', delayMinutes: 0, arrivalDelayMinutes: 2 }),
      }),
      train('SHF', 'LDS', '12:15', '13:14'),
    ]);
    expect(first).toBe('11:20StockportDelayed42 min12:02Sheffield');
    expect(change).toBe('Time to change not known, as the train before is delayed');
  });

  it('says when a train leaves early', () => {
    const [first] = show([train('SPT', 'SHF', '11:20', '12:02', { live: live({ delayMinutes: -3 }) })]);
    expect(first).toContain('Expected 11:17, 3 min early');
  });

  it('names a replacement bus', () => {
    const [first] = show([train('SPT', 'SHF', '11:20', '12:02', { serviceMode: 'replacementBus' })]);
    expect(first).toContain('42 minRail replacement bus');
  });

  it('says a walk between two platforms of one station is a change of platforms', () => {
    const [first, change] = show([
      train('SPT', 'SPL', '10:00', '12:02'),
      { kind: 'transfer', mode: 'WALK', originCrs: 'SPL', destinationCrs: 'STP', minutes: 5 },
      train('STP', 'LDS', '12:45', '15:00'),
    ]);
    expect(first).toContain('12:02London St Pancras International');
    expect(change).toBe('43 min to change, walk about 5 minChange platforms at London St Pancras International');
  });

  it('says a walk to or from the platforms at an end of the route', () => {
    const platforms: TripPlanLeg = {
      kind: 'transfer',
      mode: 'WALK',
      originCrs: 'SPL',
      destinationCrs: 'STP',
      minutes: 5,
    };
    const rows = show([platforms, train('STP', 'LDS', '12:45', '15:00'), platforms]);
    expect(rows[0]).toBe('Walk to the platforms at London St Pancras International, about 5 min');
    expect(rows[2]).toBe('Walk from the platforms at London St Pancras International, about 5 min');
  });

  it('says when a station has no name', () => {
    const [toFirst, first, change] = show([
      { kind: 'transfer', mode: 'WALK', originCrs: 'SPT', destinationCrs: 'ZZU', minutes: 14 },
      train('ZZU', 'SHF', '11:20', '12:02'),
      { kind: 'transfer', mode: 'WALK', originCrs: 'SHF', destinationCrs: null, minutes: 5 },
      train(null, 'LDS', '12:45', '15:00'),
    ]);
    expect(toFirst).toBe('Walk to an unnamed station (ZZU), about 14 min');
    expect(first).toBe('11:20ZZU · Unnamed station42 min12:02Sheffield');
    expect(change).toBe('43 min to change, walk about 5 minWalk to an unnamed station');
  });

  it('marks the times after midnight', () => {
    const [first, change, second] = show([
      train('SPT', 'SHF', '23:20', '00:02', { arrivalDayOffset: 1 }),
      train('SHF', 'LDS', '00:15', '01:14', { serviceDate: '2026-10-25' }),
    ]);
    expect(first).toBe('23:20Stockport42 min00:02+1 (next day)Sheffield');
    expect(change).toBe('13 min to change');
    expect(second).toBe('00:15+1 (next day)Sheffield59 min01:14+1 (next day)Leeds');
  });

  it('says what a change by Tube is made of', () => {
    const stop = (name: string) => ({ id: name, name, modes: ['tube'], lines: [] });
    const [, change] = show([
      train('SPT', 'EUS', '10:00', '12:02'),
      {
        kind: 'transfer',
        mode: 'TUBE',
        line: 'Victoria',
        originCrs: 'EUS',
        destinationCrs: 'KGX',
        minutes: 17,
        originStop: stop('Euston'),
        destinationStop: stop("King's Cross St. Pancras"),
        stationWalks: { originMinutes: 4, destinationMinutes: 5 },
      },
      train('KGX', 'LDS', '12:45', '15:00'),
    ]);
    expect(change).toBe(
      '43 min to change, Tube about 17 min' +
        'Walk to Euston (Tube), about 4 min' +
        "Tube (Victoria line) to King's Cross St. Pancras (Tube), about 8 min" +
        'Walk to London Kings Cross, about 5 min',
    );
  });

  it('lists a tram with its line and where it goes, and the walks either side', () => {
    expect(show(RAIL_TRAM_RAIL.legs)).toEqual([
      '07:45Stockport15 min08:00Manchester Piccadilly',
      '14 min to change, walk about 4 minWalk to Piccadilly tram stop',
      '08:14Piccadilly8 minTramBlue Line towards BuryAbout every 6 min08:22Victoria',
      '18 min to change, walk about 3 minWalk to Manchester Victoria',
      '08:40Manchester Victoria50 min09:30Leeds',
    ]);
    const [, bus] = show([TRAIN_INTO_MAN, REPLACEMENT_BUS_LEG, TRAIN_FROM_MCV]).filter((words) =>
      /\d\d:\d\d/.test(words ?? ''),
    );
    expect(bus).toContain('Replacement busTowards Victoria');
  });

  it('lists the walk to the first train and the ride after the last', () => {
    const [first, , last] = show([
      { kind: 'transfer', mode: 'WALK', originCrs: 'SPT', destinationCrs: 'MAN', minutes: 14 },
      train('MAN', 'EUS', '08:14', '10:20'),
      { kind: 'transfer', mode: 'TUBE', line: 'Victoria', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 17 },
    ]);
    expect(first).toBe('Walk to Manchester Piccadilly, about 14 min');
    expect(last).toBe('Tube (Victoria line) to London Kings Cross, about 17 min');
  });

  it('says how an access ride is worked out, where it changes and which stops it uses', () => {
    const tube = (id: string, name: string) => ({
      id,
      name,
      modes: ['tube'],
      lines: [{ id: 'piccadilly', name: 'Piccadilly' }],
    });
    const heathrow = tube('940GZZLUHR4', 'Heathrow Terminal 4');
    const actonTown = tube('940GZZLUACT', 'Acton Town');
    const [, ride] = show(
      [
        train('SPT', 'KGX', '10:00', '12:02'),
        {
          kind: 'transfer',
          mode: 'TUBE',
          line: 'Piccadilly',
          originCrs: 'KGX',
          destinationCrs: null,
          minutes: 45,
          destinationStop: heathrow,
          access: {
            end: 'destination',
            basis: 'line',
            distanceMetres: 20_100,
            changeAt: actonTown,
            boardStop: tube('940GZZLUPAH', 'Paddington (H&C Line)'),
          },
        },
      ],
      {},
      {
        stopAccess: {
          origin: null,
          destination: {
            stop: heathrow,
            candidates: [
              {
                crs: 'KGX',
                mode: 'TUBE',
                minutes: 45,
                basis: 'line',
                line: 'Piccadilly',
                distanceMetres: 20_100,
                stopCount: 17,
                changeAt: actonTown,
              },
            ],
          },
        },
      },
    );
    expect(ride).toBe(
      'Tube (Piccadilly line) to Heathrow Terminal 4 (Tube), change at Acton Town, about 45 min' +
        'Estimated time for about 20.1 km along the line, 17 stops' +
        'Board at Paddington (H&C Line).',
    );
  });

  it('says that a walk is an estimate', () => {
    const [toStation, , instead] = show([
      {
        kind: 'transfer',
        mode: 'WALK',
        originCrs: null,
        destinationCrs: 'SPT',
        minutes: 12,
        originStop: { id: '940GZZLURSM', name: 'Ruislip', modes: ['tube'], lines: [] },
        access: { end: 'origin', basis: 'walk', distanceMetres: 650 },
      },
      train('SPT', 'EUS', '10:00', '12:02'),
      { kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 12, estimatedWalk: true },
    ]);
    expect(toStation).toBe('Walk to Stockport, about 12 minEstimated walk: the station is about 0.7 km away');
    expect(instead).toBe('Walk to London Kings Cross, about 12 minEstimated walk, instead of the Tube');
  });

  // DS-239: "Walk to Vauxhall" from Vauxhall would be a walk to where they are.
  it('says which kind of station a walk goes to', () => {
    const walk = (stop: { id: string; name: string; modes?: string[] }): TripPlanLeg => ({
      kind: 'transfer',
      mode: 'WALK',
      originCrs: 'KGX',
      destinationCrs: null,
      minutes: 4,
      transitWalk: { network: 'tfl', stop, towardsStop: true, walkMinutes: 2, estimated: true },
    });
    const to = (stop: { id: string; name: string; modes?: string[] }) =>
      show([train('SPT', 'KGX', '10:00', '12:02'), walk(stop)])[1];
    expect(to({ id: '940GZZLUVXL', name: 'Vauxhall', modes: ['tube'] })).toMatch(/^Walk to Vauxhall \(Tube\)/);
    // From its id, when the api sends no modes.
    expect(to({ id: '940GZZDLSTD', name: 'Stratford' })).toMatch(/^Walk to Stratford \(DLR\)/);
    expect(to({ id: '940GZZCRWMB', name: 'Wimbledon', modes: ['tram'] })).toMatch(/^Walk to Wimbledon \(tram\)/);
  });

  it('says how a group to pass through was met, under the leg that did', () => {
    const [first, , second] = show(
      [train('SPT', 'SHF', '11:20', '12:02'), train('SHF', 'LDS', '12:15', '13:14')],
      {},
      {
        viaPasses: [
          { crs: 'group:LON', matchedCrs: 'EUS', segment: 0, leg: 0, how: 'call' },
          { crs: 'KGX', matchedCrs: 'KGX', segment: 0, leg: 1, how: 'pass' },
        ],
        groups: [{ group: 'LON', code: 'group:LON', name: 'London Terminals', members: [] }],
      },
    );
    expect(first).toContain('Calls at London Euston (one of the London Terminals)');
    expect(second).toContain('Passes through London Kings Cross without stopping');
  });

  it("shows a disruption on a tram's line", () => {
    const [ride] = show([
      {
        ...TRAM_LEG,
        notices: [
          {
            kind: 'disruption',
            lineId: 'metrolink:blue',
            severity: 9,
            description: 'Minor Delays',
            message: 'Disruption reported on the Blue Line',
            reason: 'A fault with the overhead wires at Market Street',
          },
        ],
      },
    ]);
    expect(ride).toContain(
      'Minor delaysDisruption reported on the Blue LineA fault with the overhead wires at Market Street',
    );
  });
});
