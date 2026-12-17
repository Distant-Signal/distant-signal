import { describe, it, expect } from 'vitest';
import {
  journeyDetailSummary,
  journeyListItemStatusGroup,
  legArrivalKnown,
  legArrived,
  legStatusGroup,
  legStatusRank,
  worstLegStatus,
} from './journeyStatus';
import type { JourneyLegDetail, JourneyListItem, TrackedTrainState } from './types';
import { JOURNEY_LEG_DEFAULTS, JOURNEY_LIST_ITEM_DEFAULTS, TRACKED_TRAIN_STATE_DEFAULTS } from '@/test/apiDefaults';

function baseTrackedTrainState(overrides: Partial<TrackedTrainState> = {}): TrackedTrainState {
  return {
    ...TRACKED_TRAIN_STATE_DEFAULTS,
    id: 1,
    serviceDate: '2026-08-28',
    pinOriginCrs: 'WAT',
    pinDestinationCrs: 'WOK',
    pinOriginName: null,
    pinDestinationName: null,
    resolutionStatus: 'resolved',
    trainUid: 'C21373',
    trainId: null,
    status: 'en_route',
    lastReportedLocation: null,
    lastEventType: null,
    delayMinutes: null,
    nextCallingPoint: null,
    etaNext: null,
    etaSource: null,
    scheduleDestinationCrs: null,
    scheduleDestinationName: null,
    scheduleCallingPoints: null,
    journeyStops: null,
    mayHaveArrived: false,
    sharedGroupCount: 0,
    customName: null,
    ...overrides,
  };
}

function baseLeg(overrides: Partial<JourneyLegDetail> = {}): JourneyLegDetail {
  return {
    kind: 'train',
    ...JOURNEY_LEG_DEFAULTS,
    id: 1,
    originCrs: 'WAT',
    originName: null,
    destinationCrs: 'WOK',
    destinationName: null,
    serviceDate: '2026-08-28',
    departAfter: null,
    departBefore: null,
    arriveAfter: null,
    arriveBefore: null,
    windowSearched: false,
    matchMode: 'auto',
    trackedTrainState: baseTrackedTrainState(),
    // Integration (2026-09-22): journey Phase 3 made `legSkip` a REQUIRED
    // field on `JourneyLegDetail` -- the API always emits it, `null` for a
    // leg with no matched train yet and an object once one is bound. These
    // Phase 2 factories predate that field; `null` is the right default
    // here because nothing in these suites exercises skip detection.
    legSkip: null,
    ...overrides,
  };
}

describe('legStatusGroup', () => {
  it('classifies a leg with no tracked train state as unmatched', () => {
    const leg = baseLeg({ trackedTrainState: null, matchMode: 'unmatched' });
    expect(legStatusGroup(leg)).toBe('unmatched');
  });

  it('classifies a cancelled tracked train as severe', () => {
    const leg = baseLeg({ trackedTrainState: baseTrackedTrainState({ status: 'cancelled' }) });
    expect(legStatusGroup(leg)).toBe('severe');
  });

  it('classifies an awaiting_activation tracked train as awaiting', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'awaiting_activation' }),
    });
    expect(legStatusGroup(leg)).toBe('awaiting');
  });

  it('does not call a pruned leg awaiting or planned', () => {
    for (const trainDetail of ['snapshot', 'unavailable'] as const) {
      const leg = baseLeg({ trainDetail, trackedTrainState: baseTrackedTrainState({ status: null }) });
      expect(legStatusGroup(leg)).toBe('noRecord');
    }
    const delayed = baseLeg({
      trainDetail: 'snapshot',
      trackedTrainState: baseTrackedTrainState({ status: 'completed', delayMinutes: 9 }),
    });
    expect(legStatusGroup(delayed)).toBe('delayed');
  });

  it('classifies a tracked train with a null status as awaiting (not yet resolved)', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: null, resolutionStatus: 'pending' }),
    });
    expect(legStatusGroup(leg)).toBe('awaiting');
  });

  it('classifies an en_route train with a positive delay as delayed', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: 5 }),
    });
    expect(legStatusGroup(leg)).toBe('delayed');
  });

  it('classifies an en_route train with no reported delay as good', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: null }),
    });
    expect(legStatusGroup(leg)).toBe('good');
  });

  it('classifies an en_route train with a zero delay as good (threshold is > 0, not >= 0)', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: 0 }),
    });
    expect(legStatusGroup(leg)).toBe('good');
  });

  it('classifies a completed train with no reported delay as good', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'completed', delayMinutes: null }),
    });
    expect(legStatusGroup(leg)).toBe('good');
  });

  it('classifies a completed train with a stale positive delay figure as delayed (the function does not special-case status when delayMinutes is positive)', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'completed', delayMinutes: 12 }),
    });
    expect(legStatusGroup(leg)).toBe('delayed');
  });

  // `legStatusGroup` read only `status` and
  // `delayMinutes`, so a punctual train that had stopped calling at the
  // traveller's own station rolled the whole journey up as "On track".
  it('classifies an on-time en_route train whose leg DESTINATION is skipped as skipped, not good', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: 0 }),
      legSkip: { originSkipped: false, destinationSkipped: true },
    });
    expect(legStatusGroup(leg)).toBe('skipped');
  });

  it('classifies an on-time en_route train whose leg ORIGIN is skipped as skipped', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: null }),
      legSkip: { originSkipped: true, destinationSkipped: false },
    });
    expect(legStatusGroup(leg)).toBe('skipped');
  });

  it('lets a skip outrank a delay on the same leg', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: 22 }),
      legSkip: { originSkipped: false, destinationSkipped: true },
    });
    expect(legStatusGroup(leg)).toBe('skipped');
  });

  it('still reports a CANCELLED train as severe even when a skip is also flagged', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'cancelled' }),
      legSkip: { originSkipped: true, destinationSkipped: true },
    });
    expect(legStatusGroup(leg)).toBe('severe');
  });

  it('treats a legSkip with both flags false as no signal at all', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: null }),
      legSkip: { originSkipped: false, destinationSkipped: false },
    });
    expect(legStatusGroup(leg)).toBe('good');
  });
});

describe('legStatusRank', () => {
  it('orders the six groups good < awaiting < delayed < unmatched < skipped < severe', () => {
    const good = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: null }),
    });
    const awaiting = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'awaiting_activation' }),
    });
    const delayed = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: 10 }),
    });
    const unmatched = baseLeg({ trackedTrainState: null, matchMode: 'unmatched' });
    const skipped = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: null }),
      legSkip: { originSkipped: false, destinationSkipped: true },
    });
    const severe = baseLeg({ trackedTrainState: baseTrackedTrainState({ status: 'cancelled' }) });

    expect(legStatusRank(good)).toBeLessThan(legStatusRank(awaiting));
    expect(legStatusRank(awaiting)).toBeLessThan(legStatusRank(delayed));
    expect(legStatusRank(delayed)).toBeLessThan(legStatusRank(unmatched));
    expect(legStatusRank(unmatched)).toBeLessThan(legStatusRank(skipped));
    expect(legStatusRank(skipped)).toBeLessThan(legStatusRank(severe));
  });
});

describe('worstLegStatus', () => {
  it('returns null for a journey with no legs', () => {
    expect(worstLegStatus([])).toBeNull();
  });

  it('rolls up to good when every leg is good', () => {
    const legs = [
      baseLeg({ id: 1, trackedTrainState: baseTrackedTrainState({ status: 'en_route' }) }),
      baseLeg({ id: 2, trackedTrainState: baseTrackedTrainState({ status: 'completed' }) }),
    ];
    expect(worstLegStatus(legs)).toBe('good');
  });

  it('an unmatched leg outranks a merely-delayed leg (spec §3: "needs a train picked" is worse than a known-late train)', () => {
    const legs = [
      baseLeg({
        id: 1,
        trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: 20 }),
      }),
      baseLeg({ id: 2, trackedTrainState: null, matchMode: 'unmatched' }),
    ];
    expect(worstLegStatus(legs)).toBe('unmatched');
  });

  it('a cancelled leg outranks both an unmatched leg and a delayed leg', () => {
    const legs = [
      baseLeg({
        id: 1,
        trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: 20 }),
      }),
      baseLeg({ id: 2, trackedTrainState: null, matchMode: 'unmatched' }),
      baseLeg({ id: 3, trackedTrainState: baseTrackedTrainState({ status: 'cancelled' }) }),
    ];
    expect(worstLegStatus(legs)).toBe('severe');
  });

  it('picks the single worst leg regardless of its position in the array', () => {
    const legs = [
      baseLeg({ id: 1, trackedTrainState: baseTrackedTrainState({ status: 'cancelled' }) }),
      baseLeg({ id: 2, trackedTrainState: baseTrackedTrainState({ status: 'en_route' }) }),
    ];
    expect(worstLegStatus(legs)).toBe('severe');
  });
});

/** Spec 2026-10-20: untracked legs and the planned / not-in-the-timetable
 * phases in the journey rollup. */
describe('legStatusGroup: untracked legs and tracking phases', () => {
  const untracked = (untrackedStatus: 'planned' | 'inProgress' | 'done', id = 9) =>
    baseLeg({
      id,
      kind: 'untracked',
      originCrs: null,
      destinationCrs: null,
      trackedTrainState: null,
      transitMode: 'tube',
      untrackedStatus,
    });

  it('an untracked leg is never "needs a train picked"', () => {
    expect(legStatusGroup(untracked('planned'))).toBe('untrackedPlanned');
    expect(legStatusGroup(untracked('inProgress'))).toBe('untrackedInProgress');
    expect(legStatusGroup(untracked('done'))).toBe('untrackedDone');
  });

  it('a train leg reads its trackingPhase before the waiting arm', () => {
    const phase = (trackingPhase: 'planned' | 'noTimetable', status: TrackedTrainState['status'] = null) =>
      legStatusGroup(baseLeg({ trackedTrainState: baseTrackedTrainState({ status, trackingPhase }) }));
    expect(phase('planned')).toBe('planned');
    expect(phase('planned', 'awaiting_activation')).toBe('planned');
    expect(phase('noTimetable')).toBe('noTimetable');
    expect(
      legStatusGroup(
        baseLeg({ trackedTrainState: baseTrackedTrainState({ status: null, trackingPhase: 'awaitingReport' }) }),
      ),
    ).toBe('awaiting');
    expect(
      legStatusGroup(
        baseLeg({ trackedTrainState: baseTrackedTrainState({ status: 'cancelled', trackingPhase: 'live' }) }),
      ),
    ).toBe('severe');
  });

  it('ranks untracked below every train state, then planned between good and awaiting', () => {
    const train = (overrides: Partial<TrackedTrainState>) =>
      baseLeg({ trackedTrainState: baseTrackedTrainState(overrides) });
    const order = [
      untracked('done'),
      untracked('planned'),
      untracked('inProgress'),
      train({ status: 'en_route', delayMinutes: 0 }),
      train({ status: null, trackingPhase: 'planned' }),
      train({ status: null }),
      train({ status: 'en_route', delayMinutes: 5 }),
      train({ status: null, trackingPhase: 'noTimetable' }),
      baseLeg({ trackedTrainState: null }),
    ];
    const ranks = order.map(legStatusRank);
    expect([...ranks].sort((a, b) => a - b)).toEqual(ranks);
    expect(new Set(ranks).size).toBe(ranks.length);
  });

  it('a journey with a train leg is summarised by its trains, one of untracked legs by those', () => {
    const onTime = baseLeg({ trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: 0 }) });
    expect(worstLegStatus([untracked('inProgress'), onTime])).toBe('good');
    expect(worstLegStatus([untracked('done'), untracked('inProgress', 10)])).toBe('untrackedInProgress');
  });

  it('a /Journeys/mine row adapts its kind and phase', () => {
    const row = (overrides: Partial<JourneyListItem>): JourneyListItem => ({
      ...JOURNEY_LIST_ITEM_DEFAULTS,
      id: 1,
      publicId: 'j_1',
      customName: null,
      createdAt: '2026-10-20T00:00:00Z',
      legId: 1,
      originCrs: null,
      destinationCrs: null,
      serviceDate: '2026-10-21',
      firstServiceDate: '2026-10-21',
      originName: null,
      destinationName: null,
      matchMode: 'manual',
      trainSubscriptionId: null,
      resolutionStatus: null,
      status: null,
      delayMinutes: null,
      ...overrides,
    });
    expect(journeyListItemStatusGroup(row({ kind: 'untracked', untrackedStatus: 'inProgress' }))).toBe(
      'untrackedInProgress',
    );
    expect(
      journeyListItemStatusGroup(
        row({ kind: 'train', trainSubscriptionId: 4, resolutionStatus: 'pending', trackingPhase: 'planned' }),
      ),
    ).toBe('planned');
    expect(
      journeyListItemStatusGroup(
        row({ kind: 'train', trainSubscriptionId: 4, resolutionStatus: 'pending', trackingPhase: 'noTimetable' }),
      ),
    ).toBe('noTimetable');
    expect(journeyListItemStatusGroup(row({ kind: 'train' }))).toBe('unmatched');
  });

  // DS-199: a shared or followed row has the owner's subscription id
  // blanked, but still carries the train the owner picked.
  it('a shared row with no subscription id but a picked train reads by that train', () => {
    const row: JourneyListItem = {
      ...JOURNEY_LIST_ITEM_DEFAULTS,
      id: 1,
      publicId: 'j_1',
      customName: null,
      createdAt: '2026-10-20T00:00:00Z',
      legId: 1,
      originCrs: 'KGX',
      destinationCrs: 'EDB',
      serviceDate: '2026-10-21',
      firstServiceDate: '2026-10-21',
      originName: null,
      destinationName: null,
      matchMode: 'manual',
      trainSubscriptionId: null,
      resolutionStatus: 'resolved',
      status: 'en_route',
      delayMinutes: 7,
      kind: 'train',
      sharedVia: [],
    };
    expect(journeyListItemStatusGroup(row)).toBe('delayed');
    expect(journeyListItemStatusGroup({ ...row, resolutionStatus: null, status: null })).toBe('unmatched');
  });
});

describe('a pruned leg with no recorded outcome (DS-648)', () => {
  const pruned = (trainDetail: 'snapshot' | 'unavailable', status: TrackedTrainState['status']) =>
    baseLeg({ trainDetail, trackedTrainState: baseTrackedTrainState({ status, delayMinutes: null }) });

  it('is "no live record", never on time, when it kept no outcome', () => {
    expect(legStatusGroup(pruned('unavailable', null))).toBe('noRecord');
    expect(legStatusGroup(pruned('snapshot', null))).toBe('noRecord');
    expect(legStatusGroup(pruned('snapshot', 'en_route'))).toBe('noRecord');
  });

  it('a snapshot with a recorded arrival is still on time, and a cancellation is still cancelled', () => {
    expect(legStatusGroup(pruned('snapshot', 'completed'))).toBe('good');
    expect(legStatusGroup(pruned('snapshot', 'cancelled'))).toBe('severe');
  });

  it('ranks above good and below a delay', () => {
    expect(legStatusRank(pruned('unavailable', null))).toBeGreaterThan(legStatusRank(baseLeg({})));
    expect(legStatusRank(pruned('unavailable', null))).toBeLessThan(
      legStatusRank(baseLeg({ trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: 4 }) })),
    );
  });

  it('heads a journey whose only leg has no record, and counts as past rather than upcoming', () => {
    const summary = journeyDetailSummary([pruned('unavailable', null)]);
    expect(summary?.group).toBe('noRecord');
    expect(summary?.phase).toBe('completed');
  });

  it('does not roll a journey of one recorded arrival and one unrecorded leg up as on time', () => {
    const summary = journeyDetailSummary([pruned('snapshot', 'completed'), pruned('unavailable', null)]);
    expect(summary?.group).toBe('noRecord');
  });
});

describe('arrived legs (DS-952)', () => {
  function arrivedLeg(
    delay: number | null,
    status: 'en_route' | 'cancelled' | 'completed',
    overrides: Partial<JourneyLegDetail> = {},
  ) {
    return baseLeg({
      arrivedAtDestination: true,
      arrivedAt: '2026-08-28T10:00:00Z',
      trackedTrainState: baseTrackedTrainState({ status, delayMinutes: delay, delayProvisional: false }),
      ...overrides,
    });
  }

  it('reads an alighting leg on a train still en route as finished, with its final delay', () => {
    const leg = arrivedLeg(-3, 'en_route');
    expect(legArrived(leg)).toBe(true);
    expect(legStatusGroup(leg)).toBe('good');
    const summary = journeyDetailSummary([leg]);
    expect(summary?.phase).toBe('completed');
    expect(summary?.finalArrivalDelayMinutes).toBe(-3);
    expect(summary?.finalArrivalDelayProvisional).toBe(false);
  });

  it('does not call an arrived leg cancelled because the train was cancelled later', () => {
    const leg = arrivedLeg(2, 'cancelled');
    expect(legStatusGroup(leg)).toBe('delayed');
    const summary = journeyDetailSummary([leg]);
    expect(summary?.cancelledLegCount).toBe(0);
    expect(summary?.group).toBe('delayed');
    expect(summary?.finalArrivalDelayMinutes).toBe(2);
  });

  it('keeps a leg not yet arrived current, with its provisional forecast', () => {
    const leg = baseLeg({
      trackedTrainState: baseTrackedTrainState({ status: 'en_route', delayMinutes: 50, delayProvisional: true }),
    });
    expect(legArrived(leg)).toBe(false);
    expect(legStatusGroup(leg)).toBe('delayed');
    const summary = journeyDetailSummary([leg]);
    expect(summary?.phase).toBe('inProgress');
    expect(summary?.finalArrivalDelayMinutes).toBe(50);
    expect(summary?.finalArrivalDelayProvisional).toBe(true);
  });

  it('makes the second leg current when the first has arrived on a train still running', () => {
    const first = arrivedLeg(-3, 'en_route', { id: 1 });
    const second = baseLeg({
      id: 2,
      trackedTrainState: baseTrackedTrainState({ id: 2, status: 'en_route', delayMinutes: 8, delayProvisional: true }),
    });
    const summary = journeyDetailSummary([first, second]);
    expect(summary?.phase).toBe('inProgress');
    expect(summary?.group).toBe('delayed');
    expect(summary?.finalArrivalDelayMinutes).toBe(8);
    expect(summary?.finalArrivalDelayProvisional).toBe(true);
  });

  it('takes the final delay from an arrived last leg, not the live pin forecast', () => {
    const first = arrivedLeg(0, 'completed', { id: 1 });
    const last = arrivedLeg(-3, 'en_route', { id: 2 });
    const summary = journeyDetailSummary([first, last]);
    expect(summary?.phase).toBe('completed');
    expect(summary?.finalArrivalDelayMinutes).toBe(-3);
  });

  it('never treats an untracked leg as arrived, and reads an older response as not arrived', () => {
    const untracked = baseLeg({
      kind: 'untracked',
      trackedTrainState: null,
      untrackedStatus: 'planned',
      arrivedAtDestination: true,
    });
    expect(legArrived(untracked)).toBe(false);
    expect(legStatusGroup(untracked)).toBe('untrackedPlanned');
    const older = baseLeg({ trackedTrainState: baseTrackedTrainState({ status: 'cancelled' }) });
    // @ts-expect-error an api older than the pin omits the field
    delete older.arrivedAtDestination;
    expect(legArrived(older)).toBe(false);
    expect(legStatusGroup(older)).toBe('severe');
  });

  it('counts a pruned arrived leg with no delay as good, not as no record', () => {
    const leg = arrivedLeg(null, 'completed', { trainDetail: 'unavailable', arrivedAt: null });
    expect(legStatusGroup(leg)).toBe('good');
  });

  it('reads an arrived leg that is not pruned, with nothing known, as no record', () => {
    const leg = arrivedLeg(null, 'en_route', { arrivedAt: null });
    expect(legArrivalKnown(leg)).toBe(false);
    expect(legStatusGroup(leg)).toBe('noRecord');
  });

  it('lets an arrived first leg on a cancelled train leave the connection to leg 2 judged', () => {
    const first = arrivedLeg(0, 'cancelled', { id: 1 });
    const second = baseLeg({
      id: 2,
      trackedTrainState: baseTrackedTrainState({ id: 2, status: 'awaiting_activation' }),
      connection: { gapMinutes: 3, minimumChangeMinutes: 5, state: 'atRisk' },
    });
    expect(journeyDetailSummary([first, second])?.group).toBe('connectionAtRisk');
    // The same train not arrived: its cancellation skips the connection.
    const notArrived = { ...first, arrivedAtDestination: false };
    expect(journeyDetailSummary([notArrived, second])?.group).not.toBe('connectionAtRisk');
  });

  it('keeps a pruned arrived leg with nothing known reading no record, not on time', () => {
    const leg = arrivedLeg(null, 'completed', { trainDetail: 'snapshot', arrivedAt: null });
    leg.trackedTrainState = baseTrackedTrainState({ status: null, delayMinutes: null });
    expect(legArrived(leg)).toBe(true);
    expect(legArrivalKnown(leg)).toBe(false);
    expect(legStatusGroup(leg)).toBe('noRecord');
    expect(journeyDetailSummary([leg])?.phase).toBe('completed');
  });
});
