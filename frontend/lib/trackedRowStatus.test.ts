import { describe, it, expect } from 'vitest';
import {
  groupJourneyRowStatus,
  viewerCanPickGroupJourneyTrain,
  journeyListItemCancellation,
  journeyRowStatus,
  trackedTrainRowStatus,
  type TrackedTrainRowInput,
  viewerCanPickTrain,
} from './trackedRowStatus';
import type { GroupJourney, JourneyListItem, ListCancellation } from './types';
import { GROUP_JOURNEY_DEFAULTS, JOURNEY_LIST_ITEM_DEFAULTS } from '@/test/apiDefaults';

const TODAY = '2026-10-21';
const PAST = '2026-10-20';

function train(overrides: Partial<TrackedTrainRowInput> = {}): TrackedTrainRowInput {
  return {
    serviceDate: TODAY,
    resolutionStatus: 'resolved',
    status: 'en_route',
    delayMinutes: 0,
    trackingPhase: 'live',
    ...overrides,
  };
}

/** A journey whose current leg is the same train as `train()`. Unless a
 * test sets them, its journey-wide counts are what the api sends when every
 * other leg is a train behind the current one: all arrived once it has, else
 * none started. The final arrival delay is the current train's. */
function journey(overrides: Partial<JourneyListItem> = {}): JourneyListItem {
  const row: JourneyListItem = {
    ...JOURNEY_LIST_ITEM_DEFAULTS,
    id: 1,
    publicId: 'j_1',
    customName: null,
    createdAt: '2026-10-01T09:00:00Z',
    legId: 10,
    originCrs: 'KGX',
    destinationCrs: 'EDB',
    serviceDate: TODAY,
    firstServiceDate: TODAY,
    originName: null,
    destinationName: null,
    legCount: 1,
    matchMode: 'auto',
    trainSubscriptionId: 5,
    resolutionStatus: 'resolved',
    status: 'en_route',
    delayMinutes: 0,
    trackingPhase: 'live',
    ...overrides,
  };
  const train = row.kind === 'train';
  const completed = row.status === 'completed';
  return {
    ...row,
    trainLegCount: train ? row.legCount : row.legCount - 1,
    cancelledLegCount: row.status === 'cancelled' ? 1 : 0,
    unmatchedLegCount: train && row.resolutionStatus === null ? 1 : 0,
    finishedLegCount: completed || row.untrackedStatus === 'done' ? row.legCount : 0,
    startedLegCount: completed
      ? row.legCount
      : row.status === 'en_route' || row.untrackedStatus === 'inProgress'
        ? 1
        : 0,
    finalArrivalDelayMinutes: row.delayMinutes,
    finalArrivalDelayProvisional: row.delayProvisional,
    // As the api has it for a leg that was due by the end of its day.
    travelled: row.serviceDate < TODAY,
    ...overrides,
  };
}

/** The same state as a lone train, a one-leg journey and a three-leg one. */
function allThree(fields: Partial<TrackedTrainRowInput & JourneyListItem>) {
  const { kind: _kind, ...trainFields } = fields;
  return {
    lone: trackedTrainRowStatus(train(trainFields), TODAY),
    oneLeg: journeyRowStatus(journey(fields), TODAY),
    multiLeg: journeyRowStatus(journey({ ...fields, legCount: 3 }), TODAY),
  };
}

describe('tracked row status: a lone train and a journey read the same', () => {
  it('active, on time: the delay badge, not finished', () => {
    for (const status of Object.values(allThree({ status: 'en_route', delayMinutes: 0 }))) {
      expect(status).toMatchObject({ kind: 'good', finished: false, delayMinutes: 0 });
    }
  });

  it('active, late', () => {
    for (const status of Object.values(allThree({ status: 'en_route', delayMinutes: 12 }))) {
      expect(status).toMatchObject({ kind: 'delayed', finished: false, delayMinutes: 12 });
    }
  });

  it('upcoming: planned, then awaiting its first report', () => {
    for (const status of Object.values(allThree({ status: null, delayMinutes: null, trackingPhase: 'planned' }))) {
      expect(status).toMatchObject({ kind: 'planned', finished: false });
    }
    for (const status of Object.values(
      allThree({ status: 'awaiting_activation', delayMinutes: null, trackingPhase: 'awaitingReport' }),
    )) {
      expect(status).toMatchObject({ kind: 'awaiting', finished: false });
    }
  });

  it('completed: finished, keeping its final delay', () => {
    for (const status of Object.values(allThree({ status: 'completed', delayMinutes: 7 }))) {
      expect(status).toMatchObject({ kind: 'completed', finished: true, delayMinutes: 7 });
    }
  });

  it('cancelled: red while active and still red once its day is over', () => {
    const today = allThree({ status: 'cancelled' });
    expect(today.lone).toMatchObject({ kind: 'severe', finished: false });
    expect(today.oneLeg).toMatchObject({ kind: 'severe', finished: false });
    expect(today.multiLeg).toMatchObject({ kind: 'partCancelled', finished: false });

    expect(trackedTrainRowStatus(train({ status: 'cancelled', serviceDate: PAST }), TODAY)).toMatchObject({
      kind: 'severe',
      finished: true,
    });
    expect(journeyRowStatus(journey({ status: 'cancelled', serviceDate: PAST }), TODAY)).toMatchObject({
      kind: 'severe',
      finished: true,
    });
  });

  it('part-cancelled and arrived: finished, still red, with the final arrival delay', () => {
    const arrived = journey({
      status: 'completed',
      legCount: 2,
      trainLegCount: 2,
      cancelledLegCount: 1,
      finishedLegCount: 1,
      startedLegCount: 1,
      finalArrivalDelayMinutes: 0,
    });
    expect(journeyRowStatus(arrived, TODAY)).toMatchObject({ kind: 'partCancelled', finished: true, delayMinutes: 0 });
  });

  it('part-cancelled: a multi-leg journey with a cancelled leg says so, finished or not', () => {
    expect(journeyRowStatus(journey({ status: 'cancelled', legCount: 2 }), TODAY)).toMatchObject({
      kind: 'partCancelled',
      finished: false,
    });
    expect(journeyRowStatus(journey({ status: 'cancelled', legCount: 2, serviceDate: PAST }), TODAY)).toMatchObject({
      kind: 'partCancelled',
      finished: true,
    });
  });

  it('no timetable: flagged today, and still flagged once past', () => {
    for (const status of Object.values(allThree({ status: null, delayMinutes: null, trackingPhase: 'noTimetable' }))) {
      expect(status).toMatchObject({ kind: 'noTimetable', finished: false });
    }
    expect(
      trackedTrainRowStatus(train({ status: null, trackingPhase: 'noTimetable', serviceDate: PAST }), TODAY),
    ).toMatchObject({ kind: 'noTimetable', finished: true });
    expect(
      journeyRowStatus(journey({ status: null, trackingPhase: 'noTimetable', serviceDate: PAST }), TODAY),
    ).toMatchObject({ kind: 'noTimetable', finished: true });
  });

  it('a past day that never reported reads "no report", for both', () => {
    const past = { status: null, delayMinutes: null, trackingPhase: 'awaitingReport' as const, serviceDate: PAST };
    expect(trackedTrainRowStatus(train(past), TODAY)).toMatchObject({ kind: 'noReport', finished: true });
    expect(journeyRowStatus(journey(past), TODAY)).toMatchObject({ kind: 'noReport', finished: true });
  });

  it('a past day whose reports stopped short of arriving reads "no report", without its stale forecast', () => {
    const running = { status: 'en_route' as const, delayMinutes: 4, delayProvisional: true };
    const expected = { kind: 'noReport', finished: true, delayMinutes: null, delayProvisional: false };
    // Yesterday's, due by now; and an older one, whatever else it says.
    for (const stuck of [
      { ...running, serviceDate: PAST, travelled: true },
      { ...running, serviceDate: '2026-10-19', travelled: false },
    ]) {
      expect(trackedTrainRowStatus(train(stuck), TODAY)).toMatchObject(expected);
      expect(journeyRowStatus(journey(stuck), TODAY)).toMatchObject(expected);
    }
  });

  // DS-989: a 23:40 train is still yesterday's at 00:10.
  it('a train still running past midnight is not a past day', () => {
    const overnight = {
      status: 'en_route' as const,
      delayMinutes: 6,
      delayProvisional: true,
      serviceDate: PAST,
      travelled: false,
    };
    const expected = { kind: 'delayed', finished: false, delayMinutes: 6, delayProvisional: true };
    const rows = allThree(overnight);
    expect(rows.lone).toMatchObject(expected);
    expect(rows.oneLeg).toMatchObject(expected);
    expect(rows.multiLeg).toMatchObject(expected);
    // A train shared into a group has no `travelled`.
    const { travelled: _travelled, ...sharedTrain } = overnight;
    expect(trackedTrainRowStatus(train(sharedTrain), TODAY)).toMatchObject(expected);
  });

  it('a 23:55 train not away yet at 00:05 still waits, on the own rows the api calls not travelled', () => {
    const late = {
      status: null,
      delayMinutes: null,
      trackingPhase: 'awaitingReport' as const,
      serviceDate: PAST,
      travelled: false,
    };
    const rows = allThree(late);
    expect(rows.lone).toMatchObject({ kind: 'awaiting', finished: false });
    expect(rows.oneLeg).toMatchObject({ kind: 'awaiting', finished: false });
    expect(rows.multiLeg).toMatchObject({ kind: 'awaiting', finished: false });
    // It can't stay open: a day later it is over whatever the api says.
    const older = { ...late, serviceDate: '2026-10-19' };
    expect(trackedTrainRowStatus(train(older), TODAY)).toMatchObject({ kind: 'noReport', finished: true });
    expect(journeyRowStatus(journey(older), TODAY)).toMatchObject({ kind: 'noReport', finished: true });
    // A shared row has no `travelled`, so it is over with its day.
    const { travelled: _travelled, ...sharedTrain } = late;
    expect(trackedTrainRowStatus(train(sharedTrain), TODAY)).toMatchObject({ kind: 'noReport', finished: true });
    // A cancelled one is over with its day too.
    const cancelled = { ...late, status: 'cancelled' as const };
    expect(trackedTrainRowStatus(train(cancelled), TODAY)).toMatchObject({ kind: 'severe', finished: true });
  });

  it('a first leg whose reports stopped does not close a journey with a train still to come', () => {
    // The final arrival is the last train's, today; the first leg's own
    // stale forecast is never the row's.
    const stuckFirst = {
      status: 'en_route' as const,
      delayMinutes: 9,
      delayProvisional: true,
      serviceDate: PAST,
      legCount: 2,
      finalArrivalDelayMinutes: 0,
      finalArrivalDelayProvisional: true,
    };
    const open = { kind: 'good', finished: false, delayMinutes: 0 };
    expect(journeyRowStatus(journey({ ...stuckFirst, travelled: false }), TODAY)).toMatchObject(open);
    // Still so two days on, until the api says the last leg is over.
    const older = { ...stuckFirst, serviceDate: '2026-10-19' };
    expect(journeyRowStatus(journey({ ...older, travelled: false }), TODAY)).toMatchObject(open);
    expect(journeyRowStatus(journey({ ...older, travelled: true }), TODAY).finished).toBe(true);
  });
});

describe('groupJourneyRowStatus: a group row says what the owner sees', () => {
  function shared(overrides: Partial<GroupJourney> = {}): GroupJourney {
    return {
      ...GROUP_JOURNEY_DEFAULTS,
      journeyId: 1,
      journeyPublicId: 'j_1',
      customName: null,
      legCount: 2,
      pinOriginCrs: 'KGX',
      pinDestinationCrs: 'EDB',
      pinOriginName: null,
      pinDestinationName: null,
      pinScheduledDeparture: null,
      serviceDate: TODAY,
      resolutionStatus: 'resolved',
      trainUid: 'C1',
      status: 'en_route',
      delayMinutes: 6,
      addedBy: null,
      addedByMemberId: 'member-2',
      addedByIsMe: false,
      addedByName: null,
      addedByTag: null,
      // A one-day journey unless a test says otherwise.
      legServiceDate: overrides.serviceDate ?? TODAY,
      ...overrides,
    };
  }

  it('a running train reads like a lone train', () => {
    expect(groupJourneyRowStatus(shared(), TODAY)).toEqual(
      trackedTrainRowStatus(train({ status: 'en_route', delayMinutes: 6, trackingPhase: null }), TODAY),
    );
  });

  // DS-989: the journey's first leg can be a walk the evening before.
  it("judges the day by the summarised leg's date, not the journey's first leg's", () => {
    const eveningWalk = { serviceDate: PAST, legServiceDate: TODAY };
    expect(groupJourneyRowStatus(shared(eveningWalk), TODAY)).toMatchObject({
      kind: 'delayed',
      finished: false,
      delayMinutes: 6,
    });
    const planned = { ...eveningWalk, status: null, delayMinutes: null, trackingPhase: 'planned' as const };
    expect(groupJourneyRowStatus(shared(planned), TODAY)).toMatchObject({ kind: 'planned', finished: false });
    const open = { ...eveningWalk, resolutionStatus: null, status: null, following: true };
    expect(groupJourneyRowStatus(shared(open), TODAY)).toMatchObject({ kind: 'unmatched', finished: false });
    // The day after, it is over like any other.
    expect(groupJourneyRowStatus(shared({ ...planned, legServiceDate: PAST }), TODAY)).toMatchObject({
      kind: 'noReport',
      finished: true,
    });
  });

  it('a train still running past midnight is not a past day, until its passenger has arrived', () => {
    const overnight = { serviceDate: PAST, legServiceDate: PAST };
    expect(groupJourneyRowStatus(shared(overnight), TODAY)).toMatchObject({
      kind: 'delayed',
      finished: false,
      delayMinutes: 6,
    });
    const arrived = { ...overnight, arrivedAtDestination: true };
    expect(groupJourneyRowStatus(shared(arrived), TODAY)).toMatchObject({
      kind: 'completed',
      finished: true,
      delayMinutes: 6,
    });
    const older = { serviceDate: '2026-10-19', legServiceDate: '2026-10-19' };
    expect(groupJourneyRowStatus(shared(older), TODAY)).toMatchObject({ kind: 'noReport', finished: true });
  });

  // #471: the row moves on with the traveller, so its leg can be a walk
  // between two trains.
  it('a walk between two trains reads as the walk, not as a finished or missing train', () => {
    const walk = {
      kind: 'untracked' as const,
      transitMode: 'walk' as const,
      legCount: 3,
      resolutionStatus: null,
      trainUid: null,
      status: null,
      delayMinutes: null,
      trackingPhase: null,
    };
    expect(groupJourneyRowStatus(shared({ ...walk, untrackedStatus: 'inProgress' }), TODAY)).toMatchObject({
      kind: 'untrackedInProgress',
      finished: false,
    });
    expect(groupJourneyRowStatus(shared({ ...walk, untrackedStatus: 'planned' }), TODAY)).toMatchObject({
      finished: false,
    });
    // Only the last leg is shown once it is over.
    expect(groupJourneyRowStatus(shared({ ...walk, untrackedStatus: 'done' }), TODAY)).toMatchObject({
      finished: true,
    });
  });

  it("yesterday's walk stays open past midnight until it is done", () => {
    const walk = {
      kind: 'untracked' as const,
      transitMode: 'walk' as const,
      resolutionStatus: null,
      trainUid: null,
      status: null,
      delayMinutes: null,
      trackingPhase: null,
      serviceDate: PAST,
      legServiceDate: PAST,
    };
    const status = (overrides: Partial<GroupJourney>) =>
      groupJourneyRowStatus(shared({ ...walk, ...overrides }), TODAY);
    expect(status({ untrackedStatus: 'planned' })).toMatchObject({ kind: 'untrackedPlanned', finished: false });
    expect(status({ untrackedStatus: 'inProgress' })).toMatchObject({ kind: 'untrackedInProgress', finished: false });
    expect(status({ untrackedStatus: 'done' })).toMatchObject({ kind: 'completed', finished: true });
    // A leg from before yesterday is over, whatever its clock says.
    const older = { serviceDate: '2026-10-19', legServiceDate: '2026-10-19' };
    expect(status({ ...older, untrackedStatus: 'inProgress' })).toMatchObject({ kind: 'completed', finished: true });
  });

  // DS-199's rule, as on the Journeys and home lists.
  it('a leg with no train picked asks only the owner or a follower for one', () => {
    const open = { resolutionStatus: null, status: null };
    expect(groupJourneyRowStatus(shared({ ...open, addedByIsMe: true }), TODAY)).toMatchObject({ kind: 'unmatched' });
    expect(groupJourneyRowStatus(shared({ ...open, following: true }), TODAY)).toMatchObject({
      kind: 'unmatched',
    });
    expect(groupJourneyRowStatus(shared(open), TODAY)).toMatchObject({
      kind: 'noTrainPickedYet',
      finished: false,
    });
    expect(groupJourneyRowStatus(shared({ ...open, following: false }), TODAY).kind).toBe('noTrainPickedYet');
    // Past, it says what anyone would: none was picked.
    expect(groupJourneyRowStatus(shared({ ...open, serviceDate: PAST }), TODAY).kind).toBe('noTrainPicked');
  });

  // DS-684: the api fills a pruned, matched leg's outcome on the row and
  // says where its detail comes from, as on the owner's list (DS-638).
  it('a recovered arrival reads Completed with its final delay, not "no report"', () => {
    const row = shared({
      serviceDate: PAST,
      trainDetail: 'snapshot',
      snapshotAt: '2026-11-20T10:00:00Z',
      status: 'completed',
      delayMinutes: 7,
    });
    expect(groupJourneyRowStatus(row, TODAY)).toMatchObject({ kind: 'completed', finished: true, delayMinutes: 7 });
  });

  it('a recovered cancellation is still Cancelled', () => {
    const row = shared({ serviceDate: PAST, trainDetail: 'snapshot', status: 'cancelled', delayMinutes: null });
    expect(groupJourneyRowStatus(row, TODAY)).toMatchObject({ kind: 'severe', finished: true });
  });

  it('a pruned leg with no outcome reads No live record, not "no report"', () => {
    for (const trainDetail of ['snapshot', 'unavailable'] as const) {
      const row = shared({ serviceDate: PAST, trainDetail, status: null, delayMinutes: null });
      expect(groupJourneyRowStatus(row, TODAY)).toMatchObject({ kind: 'noRecord', finished: true });
    }
  });

  it('a live or unknown leg that really got no report still says so', () => {
    for (const trainDetail of ['live', null] as const) {
      const row = shared({ serviceDate: PAST, trainDetail, status: 'awaiting_activation', delayMinutes: null });
      expect(groupJourneyRowStatus(row, TODAY)).toMatchObject({ kind: 'noReport', finished: true });
    }
  });

  it('viewerCanPickGroupJourneyTrain: the sharer or a follower', () => {
    expect(viewerCanPickGroupJourneyTrain({ addedByIsMe: true, following: false })).toBe(true);
    expect(viewerCanPickGroupJourneyTrain({ addedByIsMe: false, following: true })).toBe(true);
    expect(viewerCanPickGroupJourneyTrain({ addedByIsMe: false, following: false })).toBe(false);
  });

  it('an untracked-only journey shows its clock state, and completed once done', () => {
    expect(
      groupJourneyRowStatus(
        shared({ kind: 'untracked', untrackedStatus: 'inProgress', resolutionStatus: null }),
        TODAY,
      ),
    ).toMatchObject({ kind: 'untrackedInProgress', finished: false });
    expect(
      groupJourneyRowStatus(shared({ kind: 'untracked', untrackedStatus: 'done', resolutionStatus: null }), TODAY),
    ).toMatchObject({ kind: 'completed', finished: true });
  });
});

describe('journey-only and train-only states', () => {
  it('a journey still needing a train asks for one today, and stops asking once past', () => {
    const open = { matchMode: 'unmatched' as const, trainSubscriptionId: null, status: null, resolutionStatus: null };
    expect(journeyRowStatus(journey(open), TODAY)).toMatchObject({ kind: 'unmatched', finished: false });
    expect(journeyRowStatus(journey({ ...open, serviceDate: PAST }), TODAY)).toMatchObject({
      kind: 'noTrainPicked',
      finished: true,
    });
  });

  // DS-199: picking a train is the owner's, or a follower's, to do.
  it('asks only the owner or a follower to pick a train; anyone else reads "No train picked yet"', () => {
    const open = { matchMode: 'unmatched' as const, trainSubscriptionId: null, status: null, resolutionStatus: null };
    const sharedVia = [
      { groupId: 'g1', groupName: 'Family', addedByName: 'Sam', addedByTag: null, addedAt: '2026-10-01T00:00:00Z' },
    ];
    const followedFrom = {
      via: 'group' as const,
      ownerName: 'Sam',
      ownerTag: null,
      groupId: 'g1',
      groupName: 'Family',
      followedAt: '2026-10-01T00:00:00Z',
    };
    expect(viewerCanPickTrain(journey(open))).toBe(true);
    expect(viewerCanPickTrain(journey({ ...open, sharedVia }))).toBe(false);
    expect(viewerCanPickTrain(journey({ ...open, sharedVia, followedFrom }))).toBe(true);
    expect(journeyRowStatus(journey(open), TODAY).kind).toBe('unmatched');
    expect(journeyRowStatus(journey({ ...open, followedFrom }), TODAY).kind).toBe('unmatched');
    expect(journeyRowStatus(journey({ ...open, sharedVia }), TODAY)).toMatchObject({
      kind: 'noTrainPickedYet',
      finished: false,
    });
    // Past, it says what anyone would: none was picked.
    expect(journeyRowStatus(journey({ ...open, sharedVia, serviceDate: PAST }), TODAY).kind).toBe('noTrainPicked');
    // A shared journey whose owner picked a train reads by that train.
    expect(journeyRowStatus(journey({ sharedVia, trainSubscriptionId: null }), TODAY).kind).toBe('good');
  });

  it('a journey of untracked legs only is finished once they are done', () => {
    const untracked = {
      kind: 'untracked' as const,
      trainSubscriptionId: null,
      status: null,
      matchMode: 'manual' as const,
    };
    expect(journeyRowStatus(journey({ ...untracked, untrackedStatus: 'inProgress' }), TODAY)).toMatchObject({
      kind: 'untrackedInProgress',
      finished: false,
    });
    expect(journeyRowStatus(journey({ ...untracked, untrackedStatus: 'done' }), TODAY)).toMatchObject({
      kind: 'completed',
      finished: true,
    });
  });

  it('a bus or ferry is timetabled only, and finished by its date', () => {
    const bus = { serviceMode: 'bus' as const, status: null, resolutionStatus: 'schedule_matched' };
    expect(trackedTrainRowStatus(train(bus), TODAY)).toMatchObject({ kind: 'timetableOnly', finished: false });
    expect(trackedTrainRowStatus(train({ ...bus, serviceDate: PAST }), TODAY)).toMatchObject({
      kind: 'timetableOnly',
      finished: true,
      serviceMode: 'bus',
    });
  });

  it('a train still pending its match waits like a journey leg does', () => {
    expect(
      trackedTrainRowStatus(train({ resolutionStatus: 'pending', status: null, trackingPhase: null }), TODAY),
    ).toMatchObject({ kind: 'awaiting', finished: false });
  });
});

describe("tracked row status: the train's own cancellation (DS-181)", () => {
  const york = { crs: 'YRK', name: 'York' };
  const reason = { code: 'JP', text: 'Failure to maintain vegetation', source: 'trust' } as const;
  const terminates: ListCancellation = { kind: 'partial', startsFrom: null, terminatesAt: york, reason };
  const startsFrom: ListCancellation = { kind: 'partial', startsFrom: york, terminatesAt: null, reason: null };
  const middle: ListCancellation = { kind: 'partial', startsFrom: null, terminatesAt: null, reason: null };
  const full: ListCancellation = { kind: 'full', startsFrom: null, terminatesAt: null, reason };

  it('a train TRUST marked cancelled en route that terminates short is part cancelled, not cancelled', () => {
    const { lone, oneLeg } = allThree({ status: 'cancelled', delayMinutes: null, cancellation: terminates });
    for (const status of [lone, oneLeg]) {
      expect(status).toMatchObject({ kind: 'partCancelled', cancellation: terminates });
    }
  });

  it('a change of origin flags a train whose status is still running', () => {
    const { lone, oneLeg } = allThree({ status: 'en_route', delayMinutes: 3, cancellation: startsFrom });
    for (const status of [lone, oneLeg]) {
      expect(status).toMatchObject({ kind: 'partCancelled', delayMinutes: 3, cancellation: startsFrom });
    }
  });

  it('a cancelled middle section is part cancelled too', () => {
    const { lone, oneLeg } = allThree({ status: 'en_route', delayMinutes: 0, cancellation: middle });
    for (const status of [lone, oneLeg]) {
      expect(status).toMatchObject({ kind: 'partCancelled', cancellation: middle });
    }
  });

  it('a wholly cancelled train stays cancelled and carries its reason', () => {
    const { lone, oneLeg } = allThree({ status: 'cancelled', delayMinutes: null, cancellation: full });
    for (const status of [lone, oneLeg]) {
      expect(status).toMatchObject({ kind: 'severe', cancellation: full });
    }
  });

  it('a part-cancelled train that arrived stays flagged once finished', () => {
    const { lone } = allThree({ status: 'completed', delayMinutes: 0, cancellation: terminates });
    expect(lone).toMatchObject({ kind: 'partCancelled', finished: true, cancellation: terminates });
  });

  it('no cancellation reads as before', () => {
    for (const status of Object.values(allThree({ status: 'cancelled', delayMinutes: null, cancellation: null }))) {
      expect(status.kind === 'severe' || status.kind === 'partCancelled').toBe(true);
      expect(status.cancellation ?? null).toBeNull();
    }
    expect(allThree({ status: 'en_route', delayMinutes: 0, cancellation: null }).lone).toMatchObject({
      kind: 'good',
      cancellation: null,
    });
  });

  it("keeps a multi-leg journey's rollup without one train's detail", () => {
    const row = journey({
      legCount: 2,
      trainLegCount: 2,
      cancelledLegCount: 1,
      finishedLegCount: 0,
      startedLegCount: 0,
      unmatchedLegCount: 0,
      status: 'cancelled',
      cancellation: full,
    });
    expect(journeyListItemCancellation(row)).toBeNull();
    expect(journeyRowStatus(row, TODAY)).toMatchObject({ kind: 'partCancelled', cancellation: null });
  });

  it("a multi-leg journey whose current train is part cancelled says so, without that train's detail", () => {
    const row = journey({
      legCount: 2,
      trainLegCount: 2,
      cancelledLegCount: 0,
      finishedLegCount: 0,
      startedLegCount: 1,
      unmatchedLegCount: 0,
      cancellation: terminates,
    });
    expect(journeyRowStatus(row, TODAY)).toMatchObject({ kind: 'partCancelled', cancellation: null });
  });

  it('a journey with one train leg and a walk carries the train detail', () => {
    const row = journey({
      legCount: 2,
      trainLegCount: 1,
      cancelledLegCount: 1,
      finishedLegCount: 0,
      startedLegCount: 0,
      unmatchedLegCount: 0,
      status: 'cancelled',
      cancellation: full,
    });
    expect(journeyListItemCancellation(row)).toBe(full);
    expect(journeyRowStatus(row, TODAY)).toMatchObject({ kind: 'severe', cancellation: full });
  });
});

describe('a journey row whose train was pruned (DS-638)', () => {
  // The api fills a pruned, matched leg's outcome on the row and says where
  // its detail comes from; its counts then read it as finished.
  const pruned = (overrides: Partial<JourneyListItem>) =>
    journey({
      serviceDate: PAST,
      firstServiceDate: PAST,
      trackingPhase: null,
      status: null,
      delayMinutes: null,
      finalArrivalDelayMinutes: null,
      ...overrides,
    });

  it('a recovered arrival reads Completed with its final delay, not "no report"', () => {
    const row = pruned({
      trainDetail: 'snapshot',
      snapshotAt: '2026-11-20T10:00:00Z',
      status: 'completed',
      delayMinutes: 7,
      finalArrivalDelayMinutes: 7,
      finishedLegCount: 1,
      startedLegCount: 1,
    });
    expect(journeyRowStatus(row, TODAY)).toMatchObject({ kind: 'completed', finished: true, delayMinutes: 7 });
  });

  it('a recovered cancellation is still Cancelled', () => {
    const row = pruned({ trainDetail: 'snapshot', status: 'cancelled', cancelledLegCount: 1 });
    expect(journeyRowStatus(row, TODAY)).toMatchObject({ kind: 'severe', finished: true });
  });

  it('a pruned leg with no outcome reads No live record, not "no report"', () => {
    for (const trainDetail of ['snapshot', 'unavailable'] as const) {
      expect(journeyRowStatus(pruned({ trainDetail }), TODAY)).toMatchObject({ kind: 'noRecord', finished: true });
    }
  });

  it('a live or unknown leg that really got no report still says so', () => {
    for (const trainDetail of ['live', null] as const) {
      expect(journeyRowStatus(pruned({ trainDetail, status: 'awaiting_activation' }), TODAY)).toMatchObject({
        kind: 'noReport',
        finished: true,
      });
    }
  });
});
