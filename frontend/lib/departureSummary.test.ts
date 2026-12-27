import { describe, expect, it } from 'vitest';
import {
  changePlaces,
  departureTimes,
  durationLabel,
  journeyOperators,
  journeyState,
  type SetOff,
} from './departureSummary';
import type { TripPlanItinerary, TripPlanLeg, TripPlanLegLive } from './types';
import { ITINERARY_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';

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
    expect(changePlaces(plan, (code) => (code === 'CRE' ? 'Crewe' : code))).toEqual(['Crewe', 'PRE']);
    expect(journeyOperators(plan, (code) => code)).toEqual(['VT', 'NT']);
  });
});
