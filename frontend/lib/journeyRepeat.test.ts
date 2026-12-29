import { describe, expect, it } from 'vitest';
import { canPlanAgain, laterOptionsText, pendingText, repeatPath, unsupportedText } from './journeyRepeat';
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
