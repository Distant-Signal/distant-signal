import {
  journeyDetailSummary,
  journeyListItemSummary,
  summariseJourney,
  trackedTrainListStatusGroup,
  type JourneySummary,
  type JourneySummaryGroup,
  type LegStatusGroup,
} from './journeyStatus';
import { addCalendarDays } from './londonWallClock';
import { isTimetableOnly } from './serviceMode';
import { isUntrackedLeg } from './untrackedLeg';
import type {
  GroupJourney,
  JourneyLegDetail,
  JourneyListItem,
  ListCancellation,
  ServiceMode,
  ServiceModeFields,
  TrackingPhaseFields,
  UntrackedStatus,
} from './types';

/** What a journey's or a tracked train's status badge says, wherever it is
 * shown (the Track list, the journey page header, the home page). A
 * `JourneySummaryGroup` reads as `JourneyStatusGroupBadge` words it; the
 * others say how a finished row ended, or that it is a bus or ferry:
 *  - `completed`: arrived (every leg, for a journey);
 *  - `noReport`: its day has passed and it never arrived (no report, or
 *    reports that stopped short of the arrival);
 *  - `noTrainPicked`: its day has passed and no train was ever picked;
 *  - `noTrainPickedYet`: a train leg still has no train, on a journey
 *    shared with the viewer that they don't follow, so picking one is not
 *    theirs to do (`viewerCanPickTrain`);
 *  - `timetableOnly`: a bus or ferry, which Network Rail never reports. */
export type TrackedRowStatusKind =
  JourneySummaryGroup | 'completed' | 'noReport' | 'noTrainPicked' | 'noTrainPickedYet' | 'timetableOnly';

export interface TrackedRowStatus {
  kind: TrackedRowStatusKind;
  /** Arrived, done, or its day is over. Finished rows sit under their own
   * heading; a cancelled one keeps its red badge there. */
  finished: boolean;
  /** The delay at the final destination (a lone train's: at the
   * traveller's stop), for the delay badge. */
  delayMinutes: number | null;
  delayProvisional: boolean;
  /** For `timetableOnly`: which kind of service it is. */
  serviceMode: ServiceMode | null;
  /** For `severe` ("Cancelled") and `partCancelled`: the row's own train's
   * cancellation (DS-181), when it is the whole story (a lone train, or a
   * journey with one train leg), so the badge can say "Terminates at
   * York" and give the reason. Absent or `null` otherwise. */
  cancellation?: ListCancellation | null;
}

/** The fields a tracked-train row needs: `TrackedTrainListItem`,
 * `GroupTrain` and `SharedGroupTrain` all satisfy it. */
export type TrackedTrainRowInput = {
  serviceDate: string;
  resolutionStatus: string;
  status: string | null;
  delayMinutes: number | null;
  delayProvisional?: boolean;
  cancellation?: ListCancellation | null;
  /** Where the train's detail comes from (DS-684): a group journey row
   * whose train was pruned keeps its outcome in `status` and
   * `delayMinutes`. */
  trainDetail?: GroupJourney['trainDetail'];
  snapshotAt?: string | null;
  /** The api's own verdict that the trip is over, on the caller's own
   * trains (`GET /Train/mine`). */
  travelled?: boolean;
  /** Whether the passenger has got to the leg's destination, on a group
   * journey row. */
  arrivedAtDestination?: boolean;
} & ServiceModeFields &
  TrackingPhaseFields;

/** What `dayIsOver` reads from a row. */
type DayRow = Pick<TrackedTrainRowInput, 'serviceDate' | 'status' | 'travelled' | 'arrivedAtDestination'> & {
  resolutionStatus: string | null;
  /** On a journey row: whether its current leg is a train at all, and how
   * many legs there are. */
  kind?: JourneyListItem['kind'];
  legCount?: number;
  /** On a journey row whose leg is untracked: its state by the clock. */
  untrackedStatus?: UntrackedStatus | null;
};

/** Whether a row's day is over. Its date having passed is not enough: a
 * train keeps the date it was due to start on, so one still running past
 * midnight, or due at 23:55 and not away yet, is dated yesterday (DS-989).
 *
 * - The traveller's own rows go by the api's `travelled`, except a cancelled
 *   train or a leg nobody picked a train for, which are over with their day.
 *   A row with one leg closes after a day whatever the api says. With more,
 *   the date is the current leg's while `travelled` is the whole journey's:
 *   a first leg whose reports stopped yesterday doesn't close a journey with
 *   a train still to come, and the api ends it by its last leg's date.
 * - A shared row has no `travelled`. Yesterday's stays open while its train
 *   is reported running and its passenger has not arrived; one that has not
 *   reported yet can't be told from one that never will, and is over.
 *   Yesterday's untracked leg goes by its own clock state, so a walk past
 *   midnight stays open until it is done. */
function dayIsOver(row: DayRow, today: string): boolean {
  if (row.serviceDate >= today) return false;
  const yesterdays = row.serviceDate === addCalendarDays(today, -1);
  if (row.travelled === undefined) {
    const running = row.status === 'en_route' && !row.arrivedAtDestination;
    const untrackedOpen = row.untrackedStatus === 'planned' || row.untrackedStatus === 'inProgress';
    return !(yesterdays && (running || untrackedOpen));
  }
  const unpicked = row.kind !== 'untracked' && row.resolutionStatus === null;
  if (row.travelled || row.status === 'cancelled' || unpicked) return true;
  return !yesterdays && (row.legCount ?? 1) === 1;
}

/** Problems that stay on a finished row: it didn't simply arrive. */
const STILL_FLAGGED: ReadonlySet<JourneySummaryGroup> = new Set([
  'severe',
  'partCancelled',
  'noTimetable',
  'skipped',
  'noRecord',
]);

/** A journey summary as a badge. A finished journey says "Completed"
 * unless something still flags it; one from a past day that never
 * finished stops asking for anything ("No report received", "No train
 * picked") but keeps a problem it had. */
export function journeySummaryRowStatus(
  summary: JourneySummary,
  pastDay: boolean,
  cancellation: ListCancellation | null = null,
): TrackedRowStatus {
  const { group } = summary;
  let kind: TrackedRowStatusKind = group;
  const finished = pastDay || summary.phase === 'completed';
  if (summary.phase === 'completed' && !STILL_FLAGGED.has(group)) {
    kind = 'completed';
  } else if (pastDay) {
    // Its day is over and it never arrived: whatever we last heard (a
    // forecast delay, "On time", "Awaiting") is stale, so say no report
    // came rather than show it.
    if (group === 'awaiting' || group === 'planned' || group === 'good' || group === 'delayed') kind = 'noReport';
    if (group === 'unmatched') kind = 'noTrainPicked';
    if (group === 'untrackedPlanned' || group === 'untrackedInProgress' || group === 'untrackedDone') {
      kind = 'completed';
    }
  }
  // A forecast for a row that will never arrive is not shown.
  const staleForecast = pastDay && summary.phase !== 'completed' && summary.finalArrivalDelayProvisional;
  return {
    kind,
    finished,
    delayMinutes: staleForecast ? null : summary.finalArrivalDelayMinutes,
    delayProvisional: staleForecast ? false : summary.finalArrivalDelayProvisional,
    serviceMode: null,
    cancellation: kind === 'severe' || kind === 'partCancelled' ? cancellation : null,
  };
}

/** A train tracked on its own, read as a one-leg journey by the same rule
 * (`summariseJourney`), so it and a journey on that train say the same.
 * `today` is the London day ("2026-10-21", `londonDayKey`). */
export function trackedTrainRowStatus(train: TrackedTrainRowInput, today: string): TrackedRowStatus {
  const pastDay = dayIsOver(train, today);
  if (isTimetableOnly(train)) {
    return {
      kind: 'timetableOnly',
      finished: pastDay,
      delayMinutes: train.delayMinutes,
      delayProvisional: train.delayProvisional ?? false,
      serviceMode: train.serviceMode ?? null,
    };
  }
  const cancelled = train.status === 'cancelled';
  // The passenger's own trip is done once they arrive, however far the train
  // still runs. The api's `finishedLegCount` for a Journeys row also counts a
  // train cancelled after they got off; here that still reads as cancelled. A
  // completed train that was cut short before their stop reads as completed
  // (both #423).
  const arrived = train.status === 'completed' || (!cancelled && (train.arrivedAtDestination ?? false));
  // Wholly or partly cancelled by the api's own `cancellation` (DS-181),
  // else by the status alone, as before.
  const kind = train.cancellation?.kind ?? (cancelled ? 'full' : null);
  const summary = summariseJourney({
    currentLegGroup: trackedTrainListStatusGroup(train),
    otherLegGroups: [],
    legCount: 1,
    trainLegCount: 1,
    cancelledLegCount: cancelled ? 1 : 0,
    fullyCancelledLegCount: kind === 'full' ? 1 : 0,
    partCancelledLegCount: kind === 'partial' ? 1 : 0,
    unmatchedLegCount: 0,
    finishedLegCount: arrived ? 1 : 0,
    startedLegCount: arrived || train.status === 'en_route' ? 1 : 0,
    finalArrivalDelayMinutes: cancelled ? null : train.delayMinutes,
    finalArrivalDelayProvisional: train.delayProvisional ?? false,
    connection: null,
  });
  return journeySummaryRowStatus(summary, pastDay, train.cancellation ?? null);
}

/** The cancellation a `GET /Journeys/mine` row's badge words (DS-181): its
 * current leg's train's, when that train is the journey's only train leg.
 * A journey with several train legs keeps its rollup ("Part cancelled",
 * "Cancelled") without one train's detail, which would read as the whole
 * journey's. */
export function journeyListItemCancellation(journey: JourneyListItem): ListCancellation | null {
  return journey.trainLegCount === 1 ? journey.cancellation : null;
}

/** Whether the viewer is the one to pick a train for this journey's
 * open legs, and so should be asked to: their own journey, or one they
 * follow. A journey shared into one of their groups that they don't follow
 * is the owner's to fill in (DS-199). */
export function viewerCanPickTrain(journey: Pick<JourneyListItem, 'followedFrom' | 'sharedVia'>): boolean {
  return journey.followedFrom !== undefined || (journey.sharedVia ?? []).length === 0;
}

/** One row of `GET /Journeys/mine`, by its whole-journey summary
 * (`journeyListItemSummary`). Past means the current leg's day is over
 * (`dayIsOver`).
 * "Needs a train picked" asks only a viewer who can act on it
 * (`viewerCanPickTrain`); anyone else reads "No train picked yet". */
export function journeyRowStatus(journey: JourneyListItem, today: string): TrackedRowStatus {
  const status = journeySummaryRowStatus(
    journeyListItemSummary(journey),
    dayIsOver(journey, today),
    journeyListItemCancellation(journey),
  );
  return status.kind === 'unmatched' && !viewerCanPickTrain(journey) ? { ...status, kind: 'noTrainPickedYet' } : status;
}

/** The journey page header's status, from every leg. `null` with no legs. */
export function journeyDetailRowStatus(legs: readonly JourneyLegDetail[]): TrackedRowStatus | null {
  const summary = journeyDetailSummary(legs);
  return summary === null ? null : journeySummaryRowStatus(summary, false);
}

const UNTRACKED_GROUP: Record<UntrackedStatus, LegStatusGroup> = {
  planned: 'untrackedPlanned',
  inProgress: 'untrackedInProgress',
  done: 'untrackedDone',
};

/** A one-leg summary for a leg that isn't a picked train. */
function singleLegStatus(group: LegStatusGroup, pastDay: boolean): TrackedRowStatus {
  const summary = summariseJourney({
    currentLegGroup: group,
    otherLegGroups: [],
    legCount: 1,
    trainLegCount: group === 'unmatched' ? 1 : 0,
    cancelledLegCount: 0,
    unmatchedLegCount: group === 'unmatched' ? 1 : 0,
    finishedLegCount: group === 'untrackedDone' ? 1 : 0,
    startedLegCount: group === 'untrackedInProgress' || group === 'untrackedDone' ? 1 : 0,
    finalArrivalDelayMinutes: null,
    finalArrivalDelayProvisional: false,
    connection: null,
  });
  return journeySummaryRowStatus(summary, pastDay);
}

/** Whether the viewer of a group page is the one to pick a train for a
 * shared journey: its owner (who shared it) or a member following it. The
 * same rule as `viewerCanPickTrain` on the Journeys and home lists (DS-199). */
export function viewerCanPickGroupJourneyTrain(journey: Pick<GroupJourney, 'addedByIsMe' | 'following'>): boolean {
  return journey.addedByIsMe || journey.following;
}

/** A journey shared into a group (`GroupJourney`), which carries one leg:
 * the leg the traveller is on now (the api picks it: the earliest leg that
 * isn't over, else the last), so a walk between two trains reads as a walk.
 * On a walk before their first train it is already that train's leg, unlike
 * on their own Journeys list. Read by the same rule as a lone
 * train (that leg as a one-leg journey), so a group row says what the
 * owner's own Track list says for the same state. "Needs a train picked"
 * asks only the owner or a follower (`viewerCanPickGroupJourneyTrain`);
 * any other member reads "No train picked yet". Past means that leg's own
 * day is over (`legServiceDate`): `serviceDate` is the journey's first
 * leg's, which a walk the evening before the train makes a day early. */
export function groupJourneyRowStatus(journey: GroupJourney, today: string): TrackedRowStatus {
  const leg = { ...journey, serviceDate: journey.legServiceDate };
  const pastDay = dayIsOver(leg, today);
  if (isUntrackedLeg(journey)) return singleLegStatus(UNTRACKED_GROUP[journey.untrackedStatus ?? 'planned'], pastDay);
  if (journey.resolutionStatus === null) {
    const status = singleLegStatus('unmatched', pastDay);
    return status.kind === 'unmatched' && !viewerCanPickGroupJourneyTrain(journey)
      ? { ...status, kind: 'noTrainPickedYet' }
      : status;
  }
  return trackedTrainRowStatus(
    {
      serviceDate: leg.serviceDate,
      resolutionStatus: journey.resolutionStatus,
      status: journey.status,
      delayMinutes: journey.delayMinutes,
      delayProvisional: journey.delayProvisional,
      serviceMode: journey.serviceMode,
      liveTracking: journey.liveTracking,
      trackingPhase: journey.trackingPhase,
      trainDetail: journey.trainDetail,
      snapshotAt: journey.snapshotAt,
      arrivedAtDestination: journey.arrivedAtDestination,
    },
    today,
  );
}
