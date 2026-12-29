import { describe, expect, it } from 'vitest';
import {
  changesBadge,
  departureTimes,
  durationLabel,
  journeyOperators,
  journeyState,
  routeNotes,
  changeTime,
  changeTimeLabel,
  changeTimes,
  type SetOff,
} from './departureSummary';
import type { TripPlanItinerary, TripPlanLeg, TripPlanLegLive } from './types';
import { ITINERARY_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';
import { RAIL_TRAM_RAIL, TRAIN_INTO_MAN } from '@/test/transitPlanFixtures';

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

const train = (from: string, to: string, departs: string, arrives: string, fields: Partial<TripPlanLeg> = {}) =>
  plannedTrainLeg({
    trainUid: `${from}${to}`,
    serviceDate: '2026-10-24',
    originCrs: from,
    destinationCrs: to,
    scheduledDeparture: `${departs}:00`,
    scheduledArrival: `${arrives}:00`,
    ...(fields as object),
  });

const walk = (minutes: number): TripPlanLeg => ({
  kind: 'transfer',
  mode: 'WALK',
  originCrs: 'EUS',
  destinationCrs: 'KGX',
  minutes,
});

const itinerary = (legs: TripPlanLeg[], fields: Partial<TripPlanItinerary> = {}): TripPlanItinerary => ({
  ...ITINERARY_DEFAULTS,
  legs,
  changeCount: 0,
  totalDurationMinutes: 20,
  ...fields,
});

/** The api's departure, counted from the day the trains here run. */
const setOff = (time: string, dayOffset = 0): SetOff => ({
  minutes: dayOffset * 1440 + Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)),
  serviceDate: '2026-10-24',
});

describe('departureTimes', () => {
  it("spans the first train's departure and the last one's arrival", () => {
    const legs = [train('EUS', 'CRE', '09:17', '10:50'), train('CRE', 'PRE', '11:00', '11:42')];
    expect(departureTimes(itinerary(legs))).toEqual({ departs: '09:17', arrives: '11:42', boards: null, minutes: 145 });
  });

  it('keeps the public times where the working ones differ', () => {
    const leg = train('EUS', 'CRE', '09:17', '10:51', { publicDeparture: '09:16:00', publicArrival: '10:53:00' });
    expect(departureTimes(itinerary([leg]))).toEqual({ departs: '09:16', arrives: '10:53', boards: null, minutes: 97 });
  });

  it('counts past midnight', () => {
    const leg = train('EUS', 'CRE', '23:50', '00:40', { arrivalDayOffset: 1 });
    expect(departureTimes(itinerary([leg]))).toEqual({ departs: '23:50', arrives: '00:40', boards: null, minutes: 50 });
  });

  it("leaves when the api says to for a walk before the first train, less that train's delay", () => {
    const legs = [walk(12), train('KGX', 'PBO', '09:30', '10:20'), walk(5)];
    // 12 minutes' walk and 8 to change.
    expect(departureTimes(itinerary(legs), setOff('09:10'))).toEqual({
      departs: '09:10',
      arrives: '10:25',
      boards: '09:30',
      minutes: 75,
    });
    const late = train('KGX', 'PBO', '09:30', '10:20', { live: live({ status: 'Late', delayMinutes: 6 }) });
    expect(departureTimes(itinerary([walk(12), late]), setOff('09:16')).departs).toBe('09:10');
  });

  // 10 minutes' walk and 5 to change for the 09:30. The api's departure has
  // the delay its search used, which need not be the one the leg shows.
  it.each([
    ['the same delay', 15, 15],
    ['a smaller delay on the leg', 15, 3],
    ['a departure after the train', 20, 3],
    ['a delay only on the leg', 0, 12],
    ['a delay only in the search', 40, null],
    ['no delay', 0, 0],
  ])('leaves in time to walk and change with %s', (_name, searched, shown) => {
    const leg = train('KGX', 'PBO', '09:30', '10:20', {
      live: shown === null ? null : live({ delayMinutes: shown }),
    });
    expect(
      departureTimes(itinerary([walk(10), leg]), { minutes: 9 * 60 + 15 + searched, serviceDate: '2026-10-24' }),
    ).toEqual({
      departs: '09:15',
      arrives: '10:20',
      boards: '09:30',
      minutes: 65,
    });
  });

  it('allows the usual change after the walk when the departure is unknown', () => {
    const legs = [walk(10), train('KGX', 'PBO', '09:30', '10:20')];
    expect(departureTimes(itinerary(legs)).departs).toBe('09:15');
    // With the visitor's own extra change time.
    expect(departureTimes(itinerary(legs), undefined, 10).departs).toBe('09:05');
  });

  it('sets off for the last Tube when the first train is hours later', () => {
    const legs = [{ ...walk(10), mode: 'TUBE' }, train('KGX', 'PBO', '05:30', '06:20')];
    const times = departureTimes(itinerary(legs), setOff('00:20'));
    expect(times).toEqual({ departs: '00:20', arrives: '06:20', boards: '05:30', minutes: 360 });
  });

  it('counts the days to a train that leaves 12 hours or more after the last Tube', () => {
    const legs = [{ ...walk(10), mode: 'TUBE' }, train('KGX', 'PBO', '13:00', '13:50')];
    expect(departureTimes(itinerary(legs), setOff('00:20'))).toMatchObject({ departs: '00:20', minutes: 810 });
    // The same, asked for on the day before.
    const dayBefore = { minutes: 1440 + 20, serviceDate: '2026-10-23' };
    expect(departureTimes(itinerary(legs), dayBefore)).toMatchObject({ departs: '00:20', minutes: 810 });
  });

  it("leaves a late train's delay out of when the last Tube goes", () => {
    const late = train('KGX', 'PBO', '00:50', '01:40', {
      departureDayOffset: 1,
      arrivalDayOffset: 1,
      publicDepartureDayOffset: 1,
      publicArrivalDayOffset: 1,
      live: live({ status: 'Late', delayMinutes: 40 }),
    });
    const legs = [{ ...walk(10), mode: 'TUBE' }, late];
    expect(departureTimes(itinerary(legs), setOff('23:59'))).toMatchObject({ departs: '23:59', boards: '00:50' });
  });

  it("keeps a long change time and a bus's extra one", () => {
    const at = setOff('09:00');
    const bus = train('KGX', 'PBO', '09:30', '10:20', { serviceMode: 'replacementBus' });
    expect(departureTimes(itinerary([walk(10), bus]), at).departs).toBe('09:00');
    expect(departureTimes(itinerary([walk(10), bus])).departs).toBe('09:10');
  });

  it('counts the walk to a train just after midnight', () => {
    const leg = train('KGX', 'PBO', '00:05', '00:55', {
      departureDayOffset: 1,
      arrivalDayOffset: 1,
      publicDepartureDayOffset: 1,
      publicArrivalDayOffset: 1,
      workingDepartureDayOffset: 1,
      workingArrivalDayOffset: 1,
      live: live({ delayMinutes: 3 }),
    });
    const times = departureTimes(itinerary([walk(10), leg]), setOff('23:53'));
    expect(times).toEqual({ departs: '23:50', arrives: '00:55', boards: '00:05', minutes: 65 });
  });

  it('has no times for a walk alone', () => {
    expect(departureTimes(itinerary([walk(20)]))).toEqual({ departs: null, arrives: null, boards: null, minutes: 20 });
  });
});

describe('durationLabel', () => {
  it.each([
    [42, '42 min'],
    [60, '1 h'],
    [102, '1 h 42 min'],
  ])('%i minutes', (minutes, label) => expect(durationLabel(minutes)).toBe(label));
});

describe('journeyState', () => {
  const state = (...lives: (TripPlanLegLive | null)[]) =>
    journeyState(itinerary(lives.map((l) => train('A', 'B', '09:00', '10:00', { live: l }))));

  it('says the worst thing known about any train', () => {
    expect(state(live({}), live({ cancelled: true }))).toEqual({ kind: 'cancelled' });
    expect(state(live({ delayMinutes: 4 }), live({ arrivalDelayMinutes: 11 }))).toEqual({ kind: 'delay', minutes: 11 });
    expect(state(live({}), live({ status: 'Delayed', delayMinutes: null }))).toEqual({ kind: 'delayed' });
  });

  it('says a change no longer works before it says a delay', () => {
    const late = train('A', 'B', '09:00', '10:00', { live: live({ delayMinutes: 9 }) });
    expect(journeyState(itinerary([late], { liveFeasible: false }))).toEqual({ kind: 'broken' });
  });

  it("doesn't pass off a delayed train's last report as how late it is", () => {
    const stale = live({ status: 'Delayed', delayMinutes: 2, arrivalDelayMinutes: 2 });
    expect(state(stale)).toEqual({ kind: 'delayed' });
    expect(state(stale, live({ delayMinutes: 9 }))).toEqual({ kind: 'delayed' });
    expect(state(live({ delayMinutes: 9 }), stale)).toEqual({ kind: 'delayed' });
  });

  it('says a change it finds broken, whether or not the api judged it', () => {
    const late = train('LEE', 'SHF', '09:00', '10:00', { live: live({ arrivalDelayMinutes: 14 }) });
    const plan = itinerary([late, train('SHF', 'LDS', '10:13', '11:00')]);
    expect(journeyState(plan)).toEqual({ kind: 'broken' });
    expect(journeyState({ ...plan, liveFeasible: true })).toEqual({ kind: 'broken' });
  });

  it('says on time only when every train is known to be', () => {
    expect(state(live({}), live({}))).toEqual({ kind: 'delay', minutes: 0 });
    expect(state(live({}), null)).toBeNull();
    expect(state(live({ status: 'Scheduled', delayMinutes: null, arrivalDelayMinutes: null }))).toBeNull();
    expect(journeyState(itinerary([walk(5)]))).toBeNull();
  });
});

describe('changes and operators', () => {
  it('names each change and each operator once', () => {
    const plan = itinerary([
      train('EUS', 'CRE', '09:00', '10:00', { operator: 'VT' }),
      train('CRE', 'PRE', '10:10', '10:50', { operator: 'VT' }),
      train('PRE', 'LAN', '11:00', '11:20', { operator: 'NT' }),
    ]);
    expect(routeNotes(plan, (code) => (code === 'CRE' ? 'Crewe' : code))).toEqual({
      start: null,
      changes: 'Change at Crewe, 10 min, then PRE, 10 min',
      end: null,
    });
    expect(journeyOperators(plan, (code) => code)).toEqual(['VT', 'NT']);
  });
});

describe('routeNotes', () => {
  const NAMES: Record<string, string> = { EUS: 'London Euston', KGX: 'London Kings Cross', OXF: 'Oxford' };
  const notes = (...legs: TripPlanLeg[]) => routeNotes(itinerary(legs), (code) => NAMES[code] ?? code);
  const link = (mode: string, fields: object = {}): TripPlanLeg => ({ ...walk(10), mode, ...fields }) as TripPlanLeg;
  const toEuston = train('OXF', 'EUS', '09:00', '10:00');
  const fromKingsCross = train('KGX', 'PBO', '10:30', '11:20');

  // Every kind of transfer, wherever it comes.
  it.each([
    ['walk', link('WALK')],
    ['Tube', link('TUBE', { line: 'Victoria', operator: 'LT' })],
    ['Tube', link('TRANSFER', { operator: 'LT' })],
    ['DLR', link('METRO', { line: 'DLR', operator: 'ds:DLR' })],
    ['tram', link('METRO', { operator: 'ds:LONDON_TRAMS' })],
    ['tram', link('METRO', { operator: 'ds:METROLINK' })],
    ['metro', link('METRO')],
    ['bus', link('BUS')],
    ['ferry', link('FERRY')],
    ['transfer', link('TRANSFER')],
  ])('names a %s at the start, between trains and at the end', (word, leg) => {
    const opening = word.charAt(0).toUpperCase() + word.slice(1);
    expect(notes(leg, fromKingsCross)).toEqual({
      start: `${opening} to London Kings Cross`,
      changes: null,
      end: null,
    });
    expect(notes(toEuston, leg, fromKingsCross)).toEqual({
      start: null,
      changes: `Change at London Euston (${word} to London Kings Cross), 30 min`,
      end: null,
    });
    expect(notes(toEuston, leg)).toEqual({ start: null, changes: null, end: `${opening} from London Euston` });
  });

  it('names a transfer at every position of one journey, and each of two in a row', () => {
    const toOxford = train('RDG', 'OXF', '08:00', '08:30');
    expect(notes(link('BUS', { destinationCrs: 'RDG' }), toOxford, toEuston, link('TUBE'), fromKingsCross)).toEqual({
      start: 'Bus to RDG',
      changes: 'Change at Oxford, 30 min, then London Euston (Tube to London Kings Cross), 30 min',
      end: null,
    });
    expect(notes(toEuston, link('TUBE'), link('WALK', { originCrs: 'KGX', destinationCrs: 'STP' })).end).toBe(
      'Tube from London Euston, walk from London Kings Cross',
    );
  });

  it('is the whole route when there is no train', () => {
    expect(notes(link('TUBE'))).toEqual({ start: 'Tube to London Kings Cross', changes: null, end: null });
  });

  it('names a station once when its platforms have two codes', () => {
    const named = (code: string) => ({ SPL: 'London St Pancras', STP: 'London St Pancras' })[code] ?? code;
    const said = (...legs: TripPlanLeg[]) => routeNotes(itinerary(legs), named);
    const platforms = link('WALK', { originCrs: 'SPL', destinationCrs: 'STP' });
    const toPlatforms = train('BTN', 'SPL', '09:00', '10:00');
    const fromPlatforms = train('STP', 'LEI', '10:30', '11:20');
    expect(said(toPlatforms, platforms, fromPlatforms).changes).toBe('Change at London St Pancras, 30 min');
    expect(said(platforms, fromPlatforms).start).toBe('Walk to the platforms at London St Pancras');
    expect(said(toPlatforms, platforms).end).toBe('Walk from the platforms at London St Pancras');
    expect(said(toPlatforms, platforms, link('TUBE', { originCrs: 'STP' }), fromKingsCross).changes).toBe(
      'Change at London St Pancras (Tube to KGX), 30 min',
    );
  });

  it('leaves out a change within one station', () => {
    const within = { originCrs: 'OXF', destinationCrs: 'OXF' };
    const toOxford = train('RDG', 'OXF', '08:00', '08:30');
    for (const leg of [link('TRANSFER', within), link('WALK', within)]) {
      expect(notes(toOxford, leg, toEuston).changes).toBe('Change at Oxford, 30 min');
    }
    expect(notes(toOxford, link('TRANSFER', { originCrs: null, destinationCrs: null }), toEuston).changes).toBe(
      'Change at Oxford, 30 min',
    );
  });

  it('names a stop that has no station code', () => {
    const stop = { id: '940GZZLUUXB', name: 'Uxbridge', modes: ['tube'], lines: [] };
    expect(notes(toEuston, link('TUBE', { originCrs: null, originStop: stop })).end).toBe('Tube from Uxbridge');
    expect(notes(link('TUBE', { destinationCrs: null }), fromKingsCross).start).toBe('Tube');
  });

  it('keeps the transfer after a train with no station code where it ends', () => {
    const ends = { ...toEuston, destinationCrs: null } as unknown as TripPlanLeg;
    expect(notes(ends, link('TUBE'), fromKingsCross).changes).toBe(
      'Change at London Euston (Tube to London Kings Cross), 30 min',
    );
    expect(notes(ends, link('TUBE', { originCrs: null }), fromKingsCross).changes).toBe(
      'Change at another station (Tube to London Kings Cross), 30 min',
    );
    expect(notes(ends, fromKingsCross).changes).toBeNull();
  });

  describe('a walk between a station and a tram stop', () => {
    const NAMED: Record<string, string> = { MAN: 'Manchester Piccadilly', DGT: 'Deansgate', EUS: 'London Euston' };
    const said = (...legs: TripPlanLeg[]) => routeNotes(itinerary(legs), (code) => NAMED[code] ?? code);
    const tramWalk = (stop: string, towardsStop: boolean, crs: string) =>
      link('WALK', {
        originCrs: towardsStop ? crs : null,
        destinationCrs: towardsStop ? null : crs,
        transitWalk: {
          network: 'metrolink',
          stop: { id: '9400ZZMA', name: stop },
          towardsStop,
          walkMinutes: 4,
          estimated: true,
        },
      });
    const fromDeansgate = train('DGT', 'BON', '10:30', '11:00');

    it('names the stop at an end', () => {
      expect(said(tramWalk('Victoria', true, 'MCV'), fromDeansgate).start).toBe('Walk to Victoria tram stop');
      expect(said(toEuston, tramWalk('Victoria', false, 'MCV')).end).toBe('Walk from Victoria tram stop');
    });

    it('says only that it is a walk between two of one name', () => {
      const toPiccadilly = train('SPT', 'MAN', '09:00', '09:10');
      const walked = 'Change at Manchester Piccadilly (walk), 1 h 20 min';
      expect(said(toPiccadilly, tramWalk('Piccadilly', true, 'MAN'), fromDeansgate).changes).toBe(walked);
      expect(said(toPiccadilly, tramWalk('Deansgate', false, 'DGT'), fromDeansgate).changes).toBe(walked);
    });

    it('says where it goes when the names differ', () => {
      const tram = { ...toEuston, kind: 'transit', destinationStop: { name: 'Deansgate-Castlefield' } };
      expect(
        said(tram as unknown as TripPlanLeg, tramWalk('Deansgate-Castlefield', false, 'DGT'), fromDeansgate).changes,
      ).toBe('Change at Deansgate-Castlefield (walk to Deansgate), 30 min');
      expect(said(toEuston, tramWalk('Deansgate-Castlefield', false, 'DGT'), fromDeansgate).changes).toBe(
        'Change at London Euston (walk to Deansgate), 30 min',
      );
      expect(said(toEuston, tramWalk('Deansgate-Castlefield', true, 'DGT'), fromDeansgate).changes).toBe(
        'Change at London Euston (walk to Deansgate-Castlefield tram stop), 30 min',
      );
    });
  });
});

describe('changesBadge', () => {
  const badge = (...legs: TripPlanLeg[]) => changesBadge(itinerary(legs));
  const link = (mode: string, fields: object = {}): TripPlanLeg => ({ ...walk(10), mode, ...fields }) as TripPlanLeg;
  const transit = (serviceMode: string): TripPlanLeg => ({ kind: 'transit', serviceMode }) as unknown as TripPlanLeg;
  const one = train('EUS', 'CRE', '09:00', '10:00');
  const two = train('CRE', 'PRE', '10:10', '10:50');
  const tube = link('TUBE', { line: 'Victoria' });
  const dlr = link('METRO', { operator: 'ds:DLR' });
  const tubeWithAChange = link('TUBE', { access: { end: 'origin', changeAt: { id: 'A', name: 'Acton Town' } } });

  it.each([
    ['one train', [one], 'Direct', true, undefined],
    ['a train with a walk at each end', [walk(5), one, walk(5)], '0 changes', true, undefined],
    [
      'one train and a change within its last station',
      [one, link('TRANSFER', { originCrs: 'CRE', destinationCrs: 'CRE' })],
      '0 changes',
      true,
      undefined,
    ],
    ['two trains with a walk between them', [one, walk(5), two], '1 change', false, undefined],
    ['a train, then the Tube', [one, tube], '1 change', false, '1 train, 1 Tube train'],
    [
      'the DLR, two Tube rides, then a train',
      [dlr, tube, tube, one],
      '3 changes',
      false,
      '1 DLR train, 2 Tube trains, 1 train',
    ],
    ['a Tube ride that changes, then a train', [tubeWithAChange, one], '2 changes', false, '2 Tube trains, 1 train'],
    [
      'a train, a tram and a train',
      [one, walk(5), transit('tram'), walk(5), two],
      '2 changes',
      false,
      '2 trains, 1 tram',
    ],
    ['a timetabled Tube ride, then a train', [transit('tube'), one], '1 change', false, '1 Tube train, 1 train'],
    ['two buses', [transit('replacementBus'), link('BUS')], '1 change', false, '2 buses'],
    ['two ferries', [link('FERRY'), link('FERRY')], '1 change', false, '2 ferries'],
    ['a metro, then a train', [link('METRO'), one], '1 change', false, '1 metro train, 1 train'],
    [
      'a leg that says no mode, then the Tube',
      [{ ...one, serviceMode: undefined } as unknown as TripPlanLeg, tube],
      '1 change',
      false,
      '1 train, 1 Tube train',
    ],
    ['a Tube ride alone', [tube], '0 changes', true, undefined],
    ['a walk alone', [walk(20)], '0 changes', false, undefined],
    ['a train, then a transfer of some kind', [one, link('TRANSFER')], '0 changes', false, undefined],
    [
      'a change within a station',
      [one, link('TRANSFER', { originCrs: 'CRE', destinationCrs: 'CRE' }), two],
      '1 change',
      false,
      undefined,
    ],
  ])('counts %s', (_name, legs, label, single, vehicles) => {
    expect(badge(...legs)).toEqual({ label, single, ...(vehicles !== undefined && { vehicles }) });
  });
});

describe('the time to change', () => {
  const tube = { ...walk(17), mode: 'TUBE' } as Extract<TripPlanLeg, { kind: 'transfer' }>;
  /** Arrives 10:00, then leaves 10:13, with what live data says of each. */
  function change(
    arriving: Partial<TripPlanLegLive> | null,
    leaving: Partial<TripPlanLegLive> | null = null,
    moves: Parameters<typeof changeTime>[2] = [],
    liveFeasible?: boolean,
  ) {
    const from = train('LEE', 'SHF', '09:00', '10:00', arriving ? { live: live(arriving) } : {});
    const to = train('SHF', 'LDS', '10:13', '11:00', leaving ? { live: live(leaving) } : {});
    const time = changeTime(from, to, moves, liveFeasible === false);
    const plan = itinerary([from, ...moves, to], liveFeasible === undefined ? {} : { liveFeasible });
    return [routeNotes(plan, () => 'Sheffield').changes, changeTimeLabel(time, moves)];
  }

  it.each([
    ["is the timetable's with no live data", null, null, ', 13 min', '13 min to change'],
    ['loses what a late arrival takes', { arrivalDelayMinutes: 6 }, null, ', 7 min', '7 min to change (was 13 min)'],
    [
      'takes a late departure as a late arrival until the arrival is known',
      { delayMinutes: 6, arrivalDelayMinutes: null },
      null,
      ', 7 min',
      '7 min to change (was 13 min)',
    ],
    ['gains nothing from an early arrival', { arrivalDelayMinutes: -4 }, null, ', 13 min', '13 min to change'],
    ['gains nothing from a late next train', {}, { delayMinutes: 20 }, ', 13 min', '13 min to change'],
    [
      'is gone when the api says so',
      { arrivalDelayMinutes: 9 },
      { interchangeFeasible: false },
      '',
      'This change may no longer work',
    ],
    [
      'is gone when the first train arrives too late',
      { arrivalDelayMinutes: 14 },
      null,
      '',
      'This change may no longer work',
    ],
    [
      'is not known after a train delayed by an unknown time',
      { status: 'Delayed' as const, delayMinutes: null, arrivalDelayMinutes: null },
      null,
      '',
      'Time to change not known, as the train before is delayed',
    ],
    ['is not given from a cancelled train', { cancelled: true }, null, '', 'Change here'],
    ['is not given to a cancelled train', null, { cancelled: true }, '', 'Change here'],
  ])('%s', (_name, arriving, leaving, card, open) => {
    expect(change(arriving, leaving)).toEqual([`Change at Sheffield${card}`, open]);
  });

  describe('on a route that the api says may no longer work', () => {
    const BROKEN = ['Change at Sheffield', 'This change may no longer work'];

    it('is gone onto a train the api knows nothing about, when a late train cut it', () => {
      expect(change({ arrivalDelayMinutes: 9 }, null, [], false)).toEqual(BROKEN);
      expect(change({ arrivalDelayMinutes: 9 }, {}, [], false)).toEqual(BROKEN);
    });

    it('stays when nothing cut it, or the api says that it works', () => {
      expect(change(null, null, [], false)[1]).toBe('13 min to change');
      expect(change({ arrivalDelayMinutes: -2 }, null, [], false)[1]).toBe('13 min to change');
      expect(change({ arrivalDelayMinutes: 6 }, { interchangeFeasible: true }, [], false)[1]).toBe(
        '7 min to change (was 13 min)',
      );
    });

    it('is gone onto a tram, which never has an answer', () => {
      const late = { ...TRAIN_INTO_MAN, live: live({ arrivalDelayMinutes: 2 }) } as TripPlanLeg;
      const legs = RAIL_TRAM_RAIL.legs.map((leg) => (leg === TRAIN_INTO_MAN ? late : leg));
      const kinds = (liveFeasible: boolean) =>
        changeTimes({ ...RAIL_TRAM_RAIL, legs, liveFeasible }).map(({ time }) => time.kind);
      expect(kinds(true)).toEqual(['time', 'time']);
      expect(kinds(false)).toEqual(['broken', 'none']);
    });

    /** A train 1 min late, then these minutes to change, then 30 more. */
    const kinds = (minutes: number, last: Partial<TripPlanLegLive> | null, extra = 0, next: object = {}) => {
      const plan = itinerary(
        [
          train('LEE', 'SHF', '09:00', '10:00', { live: live({ arrivalDelayMinutes: 1 }) }),
          train(
            'SHF',
            'DBY',
            `${10 + Math.floor((minutes + 1) / 60)}:${String((minutes + 1) % 60).padStart(2, '0')}`,
            '12:00',
            next,
          ),
          train('DBY', 'BHM', '12:30', '13:00', { live: last && live(last) }),
        ],
        { liveFeasible: false },
      );
      return changeTimes(plan, extra).map(({ time }) => time.kind);
    };

    it('keeps a long change when the arrival is after the time asked for', () => {
      expect(kinds(73, null)).toEqual(['time', 'time']);
      expect(kinds(16, null)).toEqual(['time', 'time']);
      expect(kinds(15, null)).toEqual(['broken', 'none']);
    });

    it("counts the traveller's extra time to change, and a bus's, as time a change can need", () => {
      expect(kinds(25, null, 10)).toEqual(['broken', 'none']);
      expect(kinds(26, null, 10)).toEqual(['time', 'time']);
      expect(kinds(20, null, 0, { serviceMode: 'bus' })).toEqual(['broken', 'none']);
      expect(kinds(21, null, 0, { serviceMode: 'bus' })).toEqual(['time', 'time']);
    });

    it('keeps a change when something else on the route is what is off', () => {
      for (const minutes of [12, 73]) {
        expect(kinds(minutes, { cancelled: true })).toEqual(['time', 'none']);
        expect(kinds(minutes, { interchangeFeasible: false })).toEqual(['time', 'broken']);
      }
    });
  });

  it.each([
    [{ delayMinutes: 0, arrivalDelayMinutes: 0 }, 'Time to change not known, as the train before is delayed'],
    [{ delayMinutes: 5, arrivalDelayMinutes: 5 }, 'Time to change not known, as the train before is delayed'],
    [{ delayMinutes: 14, arrivalDelayMinutes: 14 }, 'This change may no longer work'],
    [{ arrivalDelayMinutes: 5, arrivalIsActual: true }, '8 min to change (was 13 min)'],
  ])("takes a delayed train's last report (%o) as no answer, unless that alone is too late", (fields, open) => {
    expect(change({ status: 'Delayed', ...fields })[1]).toBe(open);
  });

  describe('of a later change', () => {
    const kinds = (first: Partial<TripPlanLegLive>, second: Partial<TripPlanLegLive> = {}) => {
      const plan = itinerary([
        train('LEE', 'SHF', '09:00', '10:00', { live: live(first) }),
        train('SHF', 'DBY', '10:13', '11:00', { live: live(second) }),
        train('DBY', 'BHM', '11:20', '12:00'),
        train('BHM', 'BRI', '12:30', '13:00'),
      ]);
      return changeTimes(plan).map(({ time }) => time.kind);
    };

    it('is dropped after one that is broken, or a cancelled train', () => {
      expect(kinds({ arrivalDelayMinutes: 14 })).toEqual(['broken', 'none', 'none']);
      expect(kinds({ cancelled: true })).toEqual(['none', 'none', 'none']);
      expect(kinds({}, { cancelled: true })).toEqual(['none', 'none', 'none']);
    });

    it('is kept after one that works or is not known', () => {
      expect(kinds({ arrivalDelayMinutes: 6 })).toEqual(['time', 'time', 'time']);
      expect(kinds({ status: 'Delayed' })).toEqual(['unknown', 'time', 'time']);
    });

    it('is still said to be broken when it is', () => {
      expect(kinds({ arrivalDelayMinutes: 14 }, { arrivalDelayMinutes: 21 })).toEqual(['broken', 'broken', 'none']);
    });
  });

  it('says when it is only there because the next train is late', () => {
    const reliesOnLateDeparture = {
      scheduledDeparture: '10:13:00',
      expectedDeparture: '10:25:00',
      delayMinutes: 12,
      slackIfOnTimeMinutes: -6,
    };
    expect(change({ arrivalDelayMinutes: 15 }, { delayMinutes: 12, reliesOnLateDeparture })).toEqual([
      'Change at Sheffield, 10 min if the next train stays late',
      '10 min to change if the next train stays late',
    ]);
  });

  it('says what fills it, and is off when a late train leaves too little for that', () => {
    const moves = [{ ...tube, minutes: 11 }];
    expect(change(null, null, moves)[1]).toBe('13 min to change, Tube about 11 min');
    expect(change({ arrivalDelayMinutes: 3 }, null, moves)[1]).toBe(
      'This change may no longer work, Tube about 11 min',
    );
  });

  it("doesn't call a change broken because the clocks go back", () => {
    const plan = itinerary([train('LEE', 'SHF', '00:50', '01:50'), train('SHF', 'LDS', '01:10', '02:00')]);
    expect(changeTimes(plan).map(({ time }) => time.kind)).toEqual(['none']);
    expect(journeyState(plan)).toBeNull();
  });

  it('counts across midnight', () => {
    const late = train('LEE', 'SHF', '23:00', '23:50');
    const early = train('SHF', 'LDS', '00:05', '00:40', { departureDayOffset: 1, arrivalDayOffset: 1 });
    const nextDay = train('SHF', 'LDS', '00:05', '00:40', { serviceDate: '2026-10-25' });
    for (const next of [early, nextDay]) expect(changeTime(late, next, [])).toMatchObject({ minutes: 15 });
  });
});
