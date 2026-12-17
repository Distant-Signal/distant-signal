import { connectionGapMinutes } from './journeyLegChaining';
import { isUntrackedLeg } from './untrackedLeg';
import { trainCancellation } from './cancellation';
import type { JourneyLegDetail, JourneyListItem, TrackingPhaseFields } from './types';

/** Where a pruned train's detail comes from, as a leg carries it. */
type LegTrainDetail = JourneyLegDetail['trainDetail'];

/** The fields of a journey leg (`GET /Journeys/{id}`) that only an untracked
 * or timetabled leg, or a replanned one, fills: blank on a leg built from a
 * train's own row (`loneTrainLeg`, the list adapters below). */
export const TRAIN_LEG_BLANKS = {
  arrivedAtDestination: false,
  arrivedAt: null,
  transitMode: null,
  lineName: null,
  plannedDeparture: null,
  plannedArrival: null,
  untrackedStatus: null,
  originStopId: null,
  destinationStopId: null,
  searchFilters: null,
  replacesLegIds: [],
  replacesLegPublicIds: [],
  transitNetwork: null,
  transitLineId: null,
  headsign: null,
  ticket: null,
  delayRepay: null,
} as const satisfies Partial<JourneyLegDetail>;

/** A journey leg's own status classification, independent of
 * `severity.ts`'s `SeverityGroup` -- a leg's status space (has this leg
 * even been matched to a real train yet? is it cancelled? delayed? just
 * waiting for its first movement report?) is not TfL/National Rail's
 * `statusSeverity` integer code and has no case in `SEVERITY_TABLE` to
 * reuse. This is the same rank-and-reduce IDIOM `severity.ts`'s
 * `worstStatus`/`GROUP_RANK` already establishes, ported to a new domain
 * rather than importing that file's (module-private) machinery directly. */
export type LegStatusGroup =
  | 'untrackedDone'
  | 'untrackedPlanned'
  | 'untrackedInProgress'
  | 'good'
  | 'noRecord'
  | 'planned'
  | 'awaiting'
  | 'unmatched'
  | 'noTimetable'
  | 'delayed'
  | 'skipped'
  | 'severe';

/** Higher rank = worse. Mirrors `severity.ts`'s `GROUP_RANK` shape and
 * ordering convention exactly (good=0 ... worst last), but over this
 * module's own `LegStatusGroup`, not `SeverityGroup`. Per spec §3: an
 * unmatched leg ("needs a train picked") outranks a merely-delayed leg, a
 * leg whose own origin or destination is being SKIPPED outranks both (the
 * traveller cannot use this train at all, and unlike an unmatched leg
 * nothing on screen is even asking them to act), and a cancelled leg
 * outranks everything. */
const LEG_STATUS_RANK: Record<LegStatusGroup, number> = {
  // Spec 2026-10-20 §2.3: an untracked leg (Tube, bus, walk) ranks below
  // every train state, so a journey with any train leg is summarised by
  // its trains; one of untracked legs only, by the worst of those.
  untrackedDone: -3,
  untrackedPlanned: -2,
  untrackedInProgress: -1,
  good: 0,
  // A pruned train the leg kept no outcome for (DS-648): nothing says it
  // was on time or late. Neutral, above "on time" so a journey is not
  // called on time on no evidence, below everything that needs attention.
  noRecord: 0.5,
  // A timetabled train whose first Network Rail report isn't due yet
  // (spec §4): nothing is wrong, but it isn't confirmed running either.
  planned: 1,
  awaiting: 2,
  delayed: 3,
  // Not in the timetable (spec §3): the traveller should check the UID or
  // date, a step short of a leg that still needs a train picked.
  noTimetable: 4,
  unmatched: 5,
  skipped: 6,
  severe: 7,
};

/** Whether this leg's matched train has stopped calling at one of the two
 * stations the leg actually needs -- its own origin or its own destination
 * (`crates/api/src/data/station_skip.rs`'s `LegSkipStatus`, surfaced as
 * `JourneyLegDetail.legSkip`). `null` means "nothing to report", NOT
 * "checked and clean" -- see `LegSkipStatus`'s own doc comment -- so it is
 * deliberately treated as no signal rather than as a negative one. */
function legIsSkipped(leg: JourneyLegDetail): boolean {
  return leg.legSkip?.originSkipped === true || leg.legSkip?.destinationSkipped === true;
}

/** Classifies one leg. Delay threshold is `delayMinutes > 0`, matching
 * `TrainJourney.tsx`'s own existing per-leg delay badge exactly (not the
 * notifier's separate 15-minute escalation threshold).
 *
 * The `legIsSkipped` arm sits directly under the cancellation arm and
 * ABOVE the delay/awaiting/good arms, so its `LEG_STATUS_RANK` position
 * and its position in this branch chain agree: a running, punctual train
 * that is no longer calling at the traveller's own station used to fall
 * straight through to `'good'` and roll the whole journey up as "On
 * track". A CANCELLED train still wins --
 * "this train isn't running" subsumes "this train isn't stopping". */
export function legStatusGroup(leg: JourneyLegDetail): LegStatusGroup {
  if (isUntrackedLeg(leg)) {
    if (leg.untrackedStatus === 'inProgress') return 'untrackedInProgress';
    if (leg.untrackedStatus === 'done') return 'untrackedDone';
    return 'untrackedPlanned';
  }
  // The passenger got off at this leg's own destination (DS-952): the leg
  // is judged on its final delay there. The whole train's status (still
  // running, cancelled later, a pruned detail) says nothing more about it.
  if (legArrived(leg)) {
    const delay = leg.trackedTrainState?.delayMinutes ?? null;
    if (delay !== null) return delay > 0 ? 'delayed' : 'good';
    // Arrived, but nothing is known of how: a pruned leg with no recorded
    // outcome keeps reading "No live record" rather than "on time".
    if (!legArrivalKnown(leg) && legDetailKept(leg)) return 'noRecord';
    return 'good';
  }
  if (!leg.trackedTrainState) {
    return 'unmatched';
  }
  const state = leg.trackedTrainState;
  if (state.status === 'cancelled') return 'severe';
  if (legIsSkipped(leg)) return 'skipped';
  // `trackingPhase` (spec 2026-10-20 §3, §4) before the waiting arm: a
  // train with no timetable and no report, or one whose first report
  // isn't due yet, used to read "Awaiting first report" too.
  // A leg whose train has been pruned (`trainDetail` snapshot or
  // unavailable) is over: it was never "awaiting" or "planned" now, so it
  // skips those arms and reads from its recorded delay, if it has one.
  const detailKept = legDetailKept(leg);
  if (!detailKept) {
    if (state.trackingPhase === 'noTimetable') return 'noTimetable';
    if (state.trackingPhase === 'planned') return 'planned';
    if (state.status === 'awaiting_activation' || state.status === null) return 'awaiting';
  }
  if (detailKept && state.status !== 'completed') return 'noRecord';
  if (state.delayMinutes !== null && state.delayMinutes > 0) return 'delayed';
  return 'good'; // 'en_route' with no reported delay, or 'completed'.
}

/** The api says the passenger has got to this leg's own destination
 * (`arrivedAtDestination`, DS-952), whatever the whole train is doing. It
 * wins over the train's `status`. Absent (an older api) reads as not
 * arrived; an untracked leg never is. */
export function legArrived(leg: JourneyLegDetail): boolean {
  return !isUntrackedLeg(leg) && (leg.arrivedAtDestination as boolean | undefined) === true;
}

/** An arrived leg the page can say something about: a delay, an arrival
 * time, or a train that completed. An old leg the api calls arrived because
 * its data is settled, with none of those, is not "arrived on time". */
export function legArrivalKnown(leg: JourneyLegDetail): boolean {
  if (!legArrived(leg)) return false;
  const state = leg.trackedTrainState;
  return (state?.delayMinutes ?? null) !== null || (leg.arrivedAt ?? null) !== null || state?.status === 'completed';
}

/** The leg's train was pruned: its detail is a copy or gone (DS-643). */
function legDetailKept(leg: JourneyLegDetail): boolean {
  return leg.trainDetail === 'snapshot' || leg.trainDetail === 'unavailable';
}

/** The same classification applied to one row of `GET /Journeys/mine`
 * (`JourneyListItem`), which flattens a single "current leg"'s fields
 * instead of nesting a `TrackedTrainState` -- see
 * `crates/api/src/data/journeys.rs::JourneyListItem`. Deliberately reuses
 * `legStatusGroup` by adapting the flat row onto the shape it already
 * classifies, rather than restating the branch chain: two copies of this
 * decision would be free to disagree about what "On track" means on a
 * list page versus a detail page.
 *
 * ONE honest gap, and it is the wire format's, not this function's: the
 * list row carries no `legSkip`, so a skipped leg reads here as whatever
 * its delay/status says (typically "On track") and only shows its real
 * status once opened. Widening `GET /Journeys/mine` to run
 * `station_skip::leg_skip_status` per row means one or two extra Darwin
 * sample reads per journey on a list endpoint -- deferred deliberately,
 * not overlooked. */
export function journeyListItemStatusGroup(item: JourneyListItem): LegStatusGroup {
  return legStatusGroup({
    ...TRAIN_LEG_BLANKS,
    id: item.legId,
    publicId: item.legPublicId,
    originCrs: item.originCrs,
    // `JourneyListItem` resolves the same two station names the detail
    // leg does, so the adapter passes them straight through rather than
    // nulling them -- they play no part in the classification below, but
    // an adapter that silently drops a field it HAS is a trap for the
    // next person who reads one of them in `legStatusGroup`.
    originName: item.originName,
    destinationCrs: item.destinationCrs,
    destinationName: item.destinationName,
    serviceDate: item.serviceDate,
    departAfter: null,
    departBefore: null,
    arriveAfter: null,
    arriveBefore: null,
    matchMode: item.matchMode,
    // `JourneyListItem` carries no windowSearched field (same flattened-row
    // gap as `legSkip` below) -- legStatusGroup never reads it, so the
    // adapter just needs a valid placeholder, not the real value.
    windowSearched: false,
    kind: item.kind,
    untrackedStatus: item.untrackedStatus,
    // Whether a train is picked is the leg's own fact, read from the
    // train's resolution: the api blanks `trainSubscriptionId` (the
    // owner's subscription) on a followed or group-shared row, which
    // still carries the train the owner picked (DS-199). A picked train's
    // subscription always has a `resolutionStatus`.
    trackedTrainState:
      item.resolutionStatus === null
        ? null
        : ({
            status: item.status,
            delayMinutes: item.delayMinutes,
            resolutionStatus: item.resolutionStatus,
            trackingPhase: item.trackingPhase ?? null,
          } as JourneyLegDetail['trackedTrainState']),
    legSkip: null,
    // Where the leg's detail comes from (DS-638): a train pruned from the
    // shared table keeps its outcome (`status`, `delayMinutes`) on the row,
    // and says so, so it is not read as one that was never reported.
    trainDetail: item.trainDetail,
    snapshotAt: item.snapshotAt,
  });
}

/** The same classification for a train tracked on its own (`GET
 * /Train/mine`'s `TrackedTrainListItem`, or a group-shared train), so a
 * lone train and a journey whose current leg is that train read the same
 * on `/journeys`. Adapts the row onto `journeyListItemStatusGroup`'s own
 * input rather than restating the branch chain. A tracked train always
 * has a subscription, so it never reads as "Needs a train picked". */
export function trackedTrainListStatusGroup(
  train: {
    serviceDate: string;
    status: string | null;
    delayMinutes: number | null;
    resolutionStatus: string;
    /** Where the train's detail comes from (DS-684): a row whose train was
     * pruned keeps its outcome in `status` and `delayMinutes`. Absent for a
     * row that has no such field (a lone tracked train). */
    trainDetail?: LegTrainDetail;
    snapshotAt?: string | null;
  } & TrackingPhaseFields,
): LegStatusGroup {
  return legStatusGroup({
    ...TRAIN_LEG_BLANKS,
    id: 0,
    publicId: '',
    originCrs: null,
    originName: null,
    destinationCrs: null,
    destinationName: null,
    serviceDate: train.serviceDate,
    departAfter: null,
    departBefore: null,
    arriveAfter: null,
    arriveBefore: null,
    matchMode: 'manual',
    windowSearched: false,
    kind: 'train',
    untrackedStatus: null,
    trackedTrainState: {
      status: train.status,
      delayMinutes: train.delayMinutes,
      resolutionStatus: train.resolutionStatus,
      trackingPhase: train.trackingPhase ?? null,
    } as JourneyLegDetail['trackedTrainState'],
    legSkip: null,
    trainDetail: train.trainDetail ?? null,
    snapshotAt: train.snapshotAt ?? null,
  });
}

/** Higher rank = worse, same convention as `severity.ts`'s `severityRank`. */
export function legStatusRank(leg: JourneyLegDetail): number {
  return LEG_STATUS_RANK[legStatusGroup(leg)];
}

/** Picks the single worst-status leg across a journey's legs, by
 * `legStatusRank`. Returns `null` for a journey with no legs at all
 * (should not occur in practice, but avoids a runtime crash on `reduce`
 * over an empty array if it ever does). */
export function worstLegStatus(legs: JourneyLegDetail[]): LegStatusGroup | null {
  const [firstLeg, ...laterLegs] = legs;
  if (firstLeg === undefined) return null;
  return laterLegs.reduce(
    (worst, leg) => (legStatusRank(leg) > LEG_STATUS_RANK[worst] ? legStatusGroup(leg) : worst),
    legStatusGroup(firstLeg),
  );
}

/** A journey's headline status: a leg's group, or one of three that only a
 * whole journey has. `partCancelled`: some train legs are cancelled, not
 * all. `connectionAtRisk`/`connectionTight`/`connectionMissed`: a late leg
 * leaves little or no time to make the next one (`connectionTight`: less
 * than the usual change time, but the next train hasn't left) (from a journey read in full -- the
 * journey page and the home page's current journeys; the list row has no
 * stop times). */
export type JourneySummaryGroup =
  LegStatusGroup | 'partCancelled' | 'connectionAtRisk' | 'connectionTight' | 'connectionMissed';

/** Where the journey is as a whole: no leg started yet, under way, or
 * every leg arrived (a completed train, an untracked leg past its planned
 * arrival) or cancelled. */
export type JourneyPhase = 'upcoming' | 'inProgress' | 'completed';

/** `LEG_STATUS_RANK` with the three journey-only groups slotted in: a tight
 * connection beside a delay, a missed one beside "Needs a train picked"
 * (both stop the journey running as planned), part cancelled just below
 * cancelled. */
const SUMMARY_RANK: Record<JourneySummaryGroup, number> = {
  ...LEG_STATUS_RANK,
  connectionAtRisk: 3.5,
  // Just above a thin margin: the usual change time is short, the train is still there.
  connectionTight: 4.5,
  connectionMissed: 5.5,
  partCancelled: 6.5,
};

/** A late arrival with less than this many minutes to change is "at risk"
 * in the fallback check, used only when the api sent no `connection` (it
 * knows each station's own minimum change time; this doesn't): a plain
 * margin, applied only when the arriving leg is running late. */
export const CONNECTION_AT_RISK_MINUTES = 5;

export interface JourneySummary {
  group: JourneySummaryGroup;
  phase: JourneyPhase;
  cancelledLegCount: number;
  /** The delay at the final destination (the last train leg's arrival),
   * which is what decides whether the journey is on time. */
  finalArrivalDelayMinutes: number | null;
  finalArrivalDelayProvisional: boolean;
}

/** What `summariseJourney` reads, the same for the journey page (built from
 * every leg) and a `GET /Journeys/mine` row (built from its counts). */
export interface JourneySummaryInput {
  /** The current leg's group: the earliest leg not yet completed (or done),
   * else the last, as `GET /Journeys/mine` picks it. */
  currentLegGroup: LegStatusGroup;
  /** The other legs' groups. Only problems head the journey from here: a
   * leg not in the timetable, not stopping at the traveller's station, or
   * still needing a train. */
  otherLegGroups: readonly LegStatusGroup[];
  legCount: number;
  trainLegCount: number;
  cancelledLegCount: number;
  /** Of the train legs, those whose train is only part cancelled (DS-181:
   * terminated short, started short or cancelled between two stations),
   * whatever its status. Absent (0) where the caller can't tell, as on a
   * `GET /Journeys/mine` row. */
  partCancelledLegCount?: number;
  /** Train legs cancelled outright; defaults to `cancelledLegCount`. */
  fullyCancelledLegCount?: number;
  unmatchedLegCount: number;
  finishedLegCount: number;
  startedLegCount: number;
  finalArrivalDelayMinutes: number | null;
  finalArrivalDelayProvisional: boolean;
  connection: ConnectionSummary | null;
}

/** A change's standing in the journey summary, worst last. */
type ConnectionSummary = 'atRisk' | 'tight' | 'missed';

const OTHER_LEG_FLAGS: ReadonlySet<LegStatusGroup> = new Set(['noTimetable', 'skipped', 'unmatched']);

/** The one journey-level rule (2026-10-21), for the Track list, the journey
 * page header and the home page alike.
 *
 *  - On time or late is judged at the final destination: the last train
 *    leg's arrival delay. An earlier leg's delay counts only through a
 *    missed or tight connection; the journey page's per-leg line still
 *    shows it. A leg's own "Delayed" never heads the journey.
 *  - Any cancelled train leg flags the journey: "Cancelled" when every
 *    train leg is, "Part cancelled" otherwise, even if the traveller still
 *    got there on time (the badge then sits beside the final delay).
 *  - Otherwise the worst of: the current leg's own state, any leg still
 *    needing a train, problems on other legs, the connection and the final
 *    delay, by `SUMMARY_RANK`.
 *  - A leg with no timetable or an untracked leg never blanks the summary:
 *    the phase counts it like any other leg, and the final delay comes
 *    from the last train leg. */
export function summariseJourney(input: JourneySummaryInput): JourneySummary {
  const current = input.currentLegGroup;
  const candidates: JourneySummaryGroup[] = [
    current === 'delayed' || current === 'severe' ? 'good' : current,
    ...input.otherLegGroups.filter((group) => OTHER_LEG_FLAGS.has(group)),
  ];
  if (input.unmatchedLegCount > 0) candidates.push('unmatched');
  if (input.finalArrivalDelayMinutes !== null && input.finalArrivalDelayMinutes > 0) candidates.push('delayed');
  if (input.connection === 'missed') candidates.push('connectionMissed');
  if (input.connection === 'atRisk') candidates.push('connectionAtRisk');
  if (input.connection === 'tight') candidates.push('connectionTight');
  const fullyCancelled = input.fullyCancelledLegCount ?? input.cancelledLegCount;
  if (fullyCancelled > 0 || (input.partCancelledLegCount ?? 0) > 0) {
    candidates.push(fullyCancelled >= input.trainLegCount ? 'severe' : 'partCancelled');
  }
  const group = candidates.reduce((worst, next) => (SUMMARY_RANK[next] > SUMMARY_RANK[worst] ? next : worst));

  // Completed once every leg has arrived or been cancelled, and at least
  // one arrived: a wholly cancelled journey stays active (and red) until
  // its day is over, a part-cancelled one that got there is finished.
  let phase: JourneyPhase = 'inProgress';
  if (input.finishedLegCount > 0 && input.finishedLegCount + input.cancelledLegCount >= input.legCount) {
    phase = 'completed';
  } else if (input.startedLegCount === 0) {
    phase = 'upcoming';
  }

  return {
    group,
    phase,
    cancelledLegCount: input.cancelledLegCount,
    finalArrivalDelayMinutes: input.finalArrivalDelayMinutes,
    finalArrivalDelayProvisional: input.finalArrivalDelayProvisional,
  };
}

/** Whether a train leg's train is cancelled outright, only in part
 * (`lib/cancellation.ts`), or not at all. */
function legCancellationKind(leg: JourneyLegDetail): 'full' | 'partial' | null {
  // A train cancelled after the passenger got off is not a cancelled leg.
  if (legArrived(leg)) return null;
  const state = isUntrackedLeg(leg) ? null : (leg.trackedTrainState ?? null);
  return state ? (trainCancellation(state)?.kind ?? null) : null;
}

function trainStatus(leg: JourneyLegDetail): string | null {
  return isUntrackedLeg(leg) ? null : (leg.trackedTrainState?.status ?? null);
}

/** The leg's train is cancelled and the passenger had not got off first. */
function legCancelled(leg: JourneyLegDetail): boolean {
  return trainStatus(leg) === 'cancelled' && !legArrived(leg);
}

/** Over, for the journey's phase: arrived (a completed train, or an
 * untracked leg that is done), or a train that was pruned, which is long
 * past whatever happened to it. A pruned leg that kept no outcome still
 * reads "No live record" (`legStatusGroup`), never "on time". */
function legFinished(leg: JourneyLegDetail): boolean {
  if (isUntrackedLeg(leg)) return leg.untrackedStatus === 'done';
  return (
    legArrived(leg) || trainStatus(leg) === 'completed' || (legDetailKept(leg) && trainStatus(leg) !== 'cancelled')
  );
}

function legStarted(leg: JourneyLegDetail): boolean {
  if (isUntrackedLeg(leg)) return leg.untrackedStatus === 'inProgress' || leg.untrackedStatus === 'done';
  if (legArrived(leg)) return true;
  const status = trainStatus(leg);
  return status === 'en_route' || status === 'completed' || legDetailKept(leg);
}

/** One change, from `leg` onto `next`: the api's judgement
 * (`next.connection`, live times and the station's minimum change time)
 * when it sent one, else the journey page's own gap
 * (`connectionGapMinutes`, no minimum change time) as before. */
function connectionState(leg: JourneyLegDetail, next: JourneyLegDetail): ConnectionSummary | null {
  if (next.connection !== undefined) {
    const state = next.connection?.state;
    switch (state) {
      case 'missed':
      case 'tight':
      case 'atRisk':
        return state;
      case undefined:
      case 'ok':
      case 'unknown':
        return null;
      // A state this build doesn't know (the api adds them additively)
      // reads as `atRisk`: never as missed, never as fine.
      default:
        return 'atRisk';
    }
  }
  const gap = connectionGapMinutes(leg, next);
  if (gap === null) return null;
  if (gap < 0) return 'missed';
  const late = (leg.trackedTrainState?.delayMinutes ?? 0) > 0;
  return late && gap < CONNECTION_AT_RISK_MINUTES ? 'atRisk' : null;
}

/** The connection the journey is most at risk on: between a leg that is
 * running (not cancelled) and a next leg that hasn't started, so a
 * connection already made, or one no longer on offer, isn't judged. */
function worstConnection(legs: readonly JourneyLegDetail[]): ConnectionSummary | null {
  let worst: 'atRisk' | 'tight' | null = null;
  for (const [index, leg] of legs.entries()) {
    const next = legs[index + 1];
    if (next === undefined) break;
    if (legCancelled(leg) || legCancelled(next) || legStarted(next)) continue;
    const state = connectionState(leg, next);
    if (state === 'missed') return 'missed';
    if (state === 'tight') worst = 'tight';
    if (state === 'atRisk' && worst === null) worst = 'atRisk';
  }
  return worst;
}

/** The summary from a journey's full legs (`GET /Journeys/{id}`). `null`
 * for a journey with no legs. */
export function journeyDetailSummary(legs: readonly JourneyLegDetail[]): JourneySummary | null {
  const notCompleted = legs.findIndex((leg) => !legFinished(leg));
  const currentIndex = notCompleted === -1 ? legs.length - 1 : notCompleted;
  const currentLeg = legs[currentIndex];
  if (currentLeg === undefined) return null;
  const trainLegs = legs.filter((leg) => !isUntrackedLeg(leg));
  const finalState = trainLegs[trainLegs.length - 1]?.trackedTrainState ?? null;
  const finalLeg = trainLegs[trainLegs.length - 1];
  // An arrived final leg's delay is final, whatever happened to the train.
  const finalArrived = finalLeg !== undefined && legArrived(finalLeg);
  const finalArrives = finalState !== null && (finalArrived || finalState.status !== 'cancelled');
  return summariseJourney({
    currentLegGroup: legStatusGroup(currentLeg),
    otherLegGroups: legs.filter((_, index) => index !== currentIndex).map(legStatusGroup),
    legCount: legs.length,
    trainLegCount: trainLegs.length,
    cancelledLegCount: trainLegs.filter(legCancelled).length,
    partCancelledLegCount: trainLegs.filter((leg) => legCancellationKind(leg) === 'partial').length,
    fullyCancelledLegCount: trainLegs.filter((leg) => legCancellationKind(leg) === 'full').length,
    unmatchedLegCount: trainLegs.filter((leg) => leg.trackedTrainState === null).length,
    finishedLegCount: legs.filter(legFinished).length,
    startedLegCount: legs.filter(legStarted).length,
    finalArrivalDelayMinutes: finalArrives ? finalState.delayMinutes : null,
    finalArrivalDelayProvisional: finalArrives && !finalArrived ? finalState.delayProvisional : false,
    connection: worstConnection(legs),
  });
}

/** The summary from one `GET /Journeys/mine` row. With the journey-wide
 * counts the row carries, this is the journey page's rule, less the
 * connection (no stop times on the list) and problems on legs other than
 * the current one. */
export function journeyListItemSummary(item: JourneyListItem): JourneySummary {
  const current = journeyListItemStatusGroup(item);
  // The current leg's train cancelled only in part (DS-181): a train
  // TRUST marked cancelled en route is counted in `cancelledLegCount`, but
  // isn't wholly cancelled; one that starts short may not be marked at all.
  const currentPartial = item.cancellation?.kind === 'partial';
  const partialCountedCancelled = currentPartial && item.status === 'cancelled' ? 1 : 0;
  return summariseJourney({
    currentLegGroup: current,
    otherLegGroups: [],
    legCount: item.legCount,
    trainLegCount: item.trainLegCount,
    cancelledLegCount: item.cancelledLegCount,
    partCancelledLegCount: currentPartial ? 1 : 0,
    fullyCancelledLegCount: Math.max(0, item.cancelledLegCount - partialCountedCancelled),
    unmatchedLegCount: item.unmatchedLegCount,
    finishedLegCount: item.finishedLegCount,
    startedLegCount: item.startedLegCount,
    finalArrivalDelayMinutes: item.finalArrivalDelayMinutes,
    finalArrivalDelayProvisional: item.finalArrivalDelayProvisional,
    connection: null,
  });
}
