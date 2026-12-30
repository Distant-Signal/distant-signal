import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canPlanAgain,
  laterOptionsText,
  noServiceText,
  pendingText,
  planWithoutLimitHref,
  repeatPath,
  repeatReasonText,
  unsupportedText,
} from './journeyRepeat';
import { JOURNEY_LEG_DEFAULTS } from '@/test/apiDefaults';
import type { JourneyLegDetail, MissingTimetable } from './types';

function leg(overrides: Partial<JourneyLegDetail> = {}): JourneyLegDetail {
  return {
    ...JOURNEY_LEG_DEFAULTS,
    id: 1,
    kind: 'train',
    originCrs: 'WOK',
    originName: null,
    destinationCrs: 'WAT',
    destinationName: null,
    serviceDate: '2026-11-07',
    trackedTrainState: { trainUid: 'W12345' } as JourneyLegDetail['trackedTrainState'],
    ...overrides,
  };
}

describe('canPlanAgain', () => {
  it('plans a journey with no train again when a ride has its timetable', () => {
    const ride = (overrides: Partial<JourneyLegDetail> = {}) =>
      leg({
        kind: 'untracked',
        transitMode: 'tube',
        trackedTrainState: null,
        transitNetwork: 'tfl',
        originStopId: '940GZZLUWLO',
        destinationStopId: '940GZZLUBND',
        ...overrides,
      });
    const walk = ride({ transitMode: 'walk', transitNetwork: null, originStopId: null, destinationStopId: null });
    expect(canPlanAgain({ legs: [ride()] })).toBe(true);
    expect(canPlanAgain({ legs: [walk, ride(), walk] })).toBe(true);
    // Saved without its timetable, or a walk alone: nothing to plan from.
    expect(canPlanAgain({ legs: [ride({ transitNetwork: null })] })).toBe(false);
    expect(canPlanAgain({ legs: [ride({ destinationStopId: null })] })).toBe(false);
    expect(canPlanAgain({ legs: [walk] })).toBe(false);
    expect(canPlanAgain({ legs: [] })).toBe(false);
    // Out and back: the api can't plan from a place to itself.
    const back = ride({ originStopId: '940GZZLUBND', destinationStopId: '940GZZLUWLO' });
    expect(canPlanAgain({ legs: [ride(), back] })).toBe(false);
    expect(canPlanAgain({ legs: [walk, ride(), walk, back, walk] })).toBe(false);
    expect(canPlanAgain({ legs: [ride(), back, ride()] })).toBe(true);
    // A train leg still needs its train.
    expect(canPlanAgain({ legs: [ride(), leg({ trackedTrainState: null })] })).toBe(false);
  });

  it('plans GB trains and the rides with them again, but not an Irish train', () => {
    expect(canPlanAgain({ legs: [leg()] })).toBe(true);
    expect(
      canPlanAgain({
        legs: [leg({ trackedTrainState: { trainUid: 'IE:A120' } as JourneyLegDetail['trackedTrainState'] })],
      }),
    ).toBe(false);
    expect(
      canPlanAgain({ legs: [leg(), leg({ kind: 'untracked', transitNetwork: 'metrolink', trackedTrainState: null })] }),
    ).toBe(true);
    // A train leg with no train picked yet has nothing to repeat.
    expect(canPlanAgain({ legs: [leg({ trackedTrainState: null })] })).toBe(false);
    expect(canPlanAgain({ legs: [leg({ kind: 'untracked', trackedTrainState: null }), leg()] })).toBe(true);
  });
});

describe('repeatPath', () => {
  it('asks for the booked plan, or the current one to move, with a date and a valid time', () => {
    expect(repeatPath('j_7', 'repeat')).toBe('/api/Journeys/j_7/repeat');
    expect(repeatPath('j_7', 'move', '2026-11-08', '08:20')).toBe(
      '/api/Journeys/j_7/repeat?basis=current&date=2026-11-08&time=08%3A20',
    );
    expect(repeatPath('j_7', 'repeat', null, '8:2')).toBe('/api/Journeys/j_7/repeat');
  });
});

/** 08:30 in London on 9 November 2026. */
function atHalfPastEight() {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-11-09T08:30:00Z') });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

describe('planWithoutLimitHref', () => {
  atHalfPastEight();
  const at = { date: '2026-11-10', time: '07:50' };

  it('has what was searched, without the limit', () => {
    const planOptions = {
      via: 'CLJ,VXH',
      avoid: 'RDG',
      avoidStop: 'SUR',
      avoidChange: 'BSK',
      avoidOperator: 'GW',
      maxChanges: 1,
    };
    const href = planWithoutLimitHref(at, { origin: 'WOK', destination: 'WAT', planOptions });
    const [path, search] = href.split('?');
    expect(path).toBe('/plan');
    expect(Object.fromEntries(new URLSearchParams(search))).toEqual({
      origin: 'WOK',
      destination: 'WAT',
      date: '2026-11-10',
      departAfter: '07:50',
      via: 'CLJ,VXH',
      avoid: 'RDG',
      avoidStop: 'SUR',
      avoidChange: 'BSK',
      avoidOperator: 'GW',
    });
  });

  it('has the ends alone for someone it is shared with', () => {
    expect(planWithoutLimitHref(at, { origin: '9400ZZMAECC', destination: 'WAT', planOptions: null })).toBe(
      '/plan?origin=9400ZZMAECC&destination=WAT&date=2026-11-10&departAfter=07%3A50',
    );
  });

  it('starts now when the time asked for has passed today', () => {
    const from = (time: string) =>
      new URLSearchParams(
        planWithoutLimitHref(
          { date: '2026-11-09', time },
          { origin: 'WOK', destination: 'WAT', planOptions: null },
        ).split('?')[1],
      );
    expect(from('07:50').get('date')).toBe('2026-11-09');
    expect(from('07:50').get('departAfter')).toBe('08:30');
    expect(from('08:45').get('departAfter')).toBe('08:45');
  });
});

describe('a limit on changes', () => {
  atHalfPastEight();
  it('is in why the quickest way was picked, and only that', () => {
    const best = (changeLimit?: number | null) =>
      repeatReasonText({ reason: 'best', ...(changeLimit === undefined ? {} : { changeLimit }) });
    expect(best()).toBe('The quickest way from your time.');
    expect(best(null)).toBe('The quickest way from your time.');
    expect(best(0)).toBe('The quickest way from your time with no train changes.');
    expect(best(2)).toBe('The quickest way from your time with at most 2 train changes.');
    expect(repeatReasonText({ reason: 'usual', changeLimit: 1 })).toBe('The same trains as before.');
  });

  it('is why nothing is offered', () => {
    const text = (changeLimit: number | undefined, date = '2026-11-10') =>
      noServiceText({ date, time: '07:50', ...(changeLimit === undefined ? {} : { changeLimit }) });
    expect(text(undefined)).toBe("There's no way to make this journey that day. Try another date or time.");
    expect(text(0)).toBe(
      'Every route found for this time needs a train change, and we only look for ones without on this journey. Try an earlier time or another date.',
    );
    expect(text(2)).toBe(
      'Every route found for this time needs more than 2 train changes, the most we look for on this journey. Try an earlier time or another date.',
    );
    // Today, when that time has passed.
    expect(text(0, '2026-11-09')).toBe(
      'Every route you can still catch needs a train change, and we only look for ones without on this journey. Try another date.',
    );
    expect(text(1, '2026-11-09')).toBe(
      'Every route you can still catch needs more than 1 train change, the most we look for on this journey. Try another date.',
    );
    expect(text(undefined, '2026-11-09')).toBe(text(undefined));
  });

  it('is in what is said over the ways that leave later', () => {
    const later = (status: 'no_service' | 'pending', changeLimit: number) =>
      laterOptionsText({ status, time: '23:30', alternatives: [{} as never], missing: [], changeLimit }, true);
    expect(later('no_service', 1)).toBe(
      'Nothing with at most 1 train change leaves soon enough after 23:30. This leaves later.',
    );
    expect(later('no_service', 0)).toBe(
      'Nothing without a train change leaves soon enough after 23:30. This leaves later.',
    );
    expect(later('pending', 2)).toContain(
      'We found nothing with at most 2 train changes that leaves soon enough after 23:30.',
    );
  });
});

describe('pendingText', () => {
  const trains = (reason: MissingTimetable['reason']): MissingTimetable => ({ network: null, reason });
  const metrolink = (reason: MissingTimetable['reason']): MissingTimetable => ({ network: 'metrolink', reason });
  const tfl = (reason: MissingTimetable['reason']): MissingTimetable => ({ network: 'tfl', reason });

  it.each<[string, MissingTimetable[], string]>([
    [
      'the trains not out',
      [trains('not_out_yet')],
      "We don't have the train timetable for that day yet. Try an earlier date.",
    ],
    [
      'two not out',
      [trains('not_out_yet'), tfl('not_out_yet')],
      "We don't have the train and TfL timetables for that day yet. Try an earlier date.",
    ],
    [
      'three not out',
      [trains('not_out_yet'), metrolink('not_out_yet'), tfl('not_out_yet')],
      "We don't have the train, Metrolink and TfL timetables for that day yet. Try an earlier date.",
    ],
    [
      'one ended',
      [metrolink('ended')],
      "Our Metrolink timetable has ended, and we don't have the next one yet. Another date won't help.",
    ],
    [
      'two ended',
      [metrolink('ended'), tfl('ended')],
      "Our Metrolink and TfL timetables have ended, and we don't have the next ones yet. Another date won't help.",
    ],
    ['one absent', [tfl('absent')], "We don't have a TfL timetable for that day."],
    ['two absent', [trains('absent'), tfl('absent')], "We don't have train or TfL timetables for that day."],
    [
      'one ended and one not out',
      [trains('not_out_yet'), tfl('ended')],
      "Our TfL timetable has ended, and we don't have the next one yet. We don't have the train timetable for that day yet. Try another date.",
    ],
    [
      'one not out and one absent',
      [trains('not_out_yet'), tfl('absent')],
      "We don't have the train timetable for that day yet. We don't have a TfL timetable for that day. Try another date.",
    ],
    ['none named', [], "We don't have all of that day's timetable. Try another date."],
  ])('says what a journey with a train waits for: %s', (_name, missing, text) => {
    expect(pendingText(missing, true)).toBe(text);
  });

  it.each<[string, MissingTimetable[], string]>([
    ['not out', [trains('not_out_yet')], "We don't have the timetable for that day yet. Try an earlier date."],
    [
      'ended',
      [trains('ended')],
      "Our timetable has ended, and we don't have the next one yet. Another date won't help.",
    ],
    ['absent', [trains('absent')], "We don't have a timetable for that day."],
    [
      "not out, as the ride's own",
      [trains('not_out_yet'), tfl('not_out_yet')],
      "We don't have the TfL timetable for that day yet. Try an earlier date.",
    ],
  ])("doesn't name the trains' timetable for a journey without one: %s", (_name, missing, text) => {
    expect(pendingText(missing, false)).toBe(text);
  });

  it("names it beside a ride's that is missing for another reason", () => {
    expect(pendingText([trains('not_out_yet'), tfl('absent')], false)).toBe(
      "We don't have the train timetable for that day yet. We don't have a TfL timetable for that day. Try another date.",
    );
  });

  it("says that another date won't help a journey without a train when any has ended", () => {
    expect(pendingText([trains('not_out_yet'), tfl('ended')], false)).toMatch(/ Another date won't help\.$/);
    expect(pendingText([trains('ended'), tfl('ended')], true)).toMatch(/ Another date won't help\.$/);
  });

  it('takes an answer without the list, from an older api, as an empty one', () => {
    const { missing, ...older } = {
      status: 'pending',
      time: '23:30',
      alternatives: [{} as never],
      missing: undefined,
    } as const;
    expect(pendingText(missing, true)).toBe("We don't have all of that day's timetable. Try another date.");
    expect(laterOptionsText({ ...older, alternatives: [...older.alternatives] }, true)).toMatch(
      /^We don't have all of that day's timetable\. /,
    );
  });

  it('says it over the ways that leave later too, without the advice', () => {
    const later = (missing: MissingTimetable[]) =>
      laterOptionsText({ status: 'pending', time: '23:30', alternatives: [{} as never], missing }, true);
    const rest = 'We found nothing suitable that leaves soon enough after 23:30. This leaves later.';
    expect(later([tfl('ended')])).toBe(`Our TfL timetable has ended, and we don't have the next one yet. ${rest}`);
    expect(later([])).toBe(`We don't have all of that day's timetable. ${rest}`);
  });
});

describe('unsupportedText', () => {
  it('says why in plain words', () => {
    expect(unsupportedText('irish')).toBe("We can't plan trains in Ireland again yet.");
    expect(unsupportedText('transit')).toBe("We can't plan this journey's Tube, DLR or tram rides again.");
    expect(unsupportedText('incomplete')).toBe("We can't plan this journey again.");
  });
});
