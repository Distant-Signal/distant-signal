import type { ReliabilityJourney, ReliabilityTrain } from './types';

/** "Your reliability" on `/journeys`, from `GET /Journeys/reliability`
 * (2026-11-06): the trains the caller actually took, one per train leg of
 * each journey's current plan, and each finished journey's Delay Repay
 * estimate. The api already limits both to what is over and to what it
 * knows something about, and counts a booked train the railway replaced
 * (a cancellation, a missed connection) as a cancellation of its own. A
 * train the caller chose to leave, or missed themselves, isn't in it. */

/** Whether a train's `delayMinutes` is a measured final delay. A
 * provisional delay is the running-delay forecast (a leg not recorded, or
 * recorded without the evidence of arrival), which can still change, so
 * no figure counts it. `delayProvisional` is always present from the api
 * build that added it; an older api's rows lack it, and then only a leg
 * with a recorded outcome (`recorded`) counts as measured. */
export function hasMeasuredDelay(train: ReliabilityTrain): boolean {
  if (train.delayMinutes === null) return false;
  // Safety net only: ds-deploy requires the deployed api to be at least the
  // frontend's pin, so the flag is always present in practice.
  const provisional = (train as { delayProvisional?: boolean }).delayProvisional ?? !train.recorded;
  return !provisional;
}

/** A train in the punctuality figures: a measured delay, or cancelled. */
export function isEligibleForPunctuality(train: ReliabilityTrain): boolean {
  return train.cancelled || hasMeasuredDelay(train);
}

export interface WorstTrain {
  key: string;
  journeyPublicId: string;
  trainUid: string | null;
  serviceDate: string;
  delayMinutes: number;
}

export interface PunctualitySummary {
  /** The trains the on-time and average figures are over (cancellations
   * excluded). */
  eligibleCount: number;
  onTimePct: number | null;
  avgDelayMinutes: number | null;
  cancelledCount: number;
  /** Of `cancelledCount`, the booked trains the railway replaced. */
  replacedCount: number;
  worstTrains: WorstTrain[];
}

/** The punctuality half. Cancellations are counted on their own, never
 * blended into the on-time and delay arithmetic ("delay rate and
 * cancellation rate are two independent axes"). "On time" is
 * `delayMinutes <= 0`, matching the badges on this page. Nothing eligible
 * gives `null`, never `NaN` dressed up as `0`. The most delayed list
 * holds only trains that were actually late. */
export function computePunctualitySummary(trains: ReliabilityTrain[]): PunctualitySummary {
  const eligible = trains.filter(isEligibleForPunctuality);
  const cancelled = eligible.filter((t) => t.cancelled);
  const forArithmetic = eligible.filter((t) => !t.cancelled && hasMeasuredDelay(t));
  const delays = forArithmetic.map((t) => t.delayMinutes as number);

  const onTimePct =
    delays.length === 0 ? null : Math.round((delays.filter((d) => d <= 0).length / delays.length) * 100);
  const avgDelayMinutes = delays.length === 0 ? null : delays.reduce((sum, d) => sum + d, 0) / delays.length;

  const worstTrains: WorstTrain[] = forArithmetic
    .filter((t) => (t.delayMinutes as number) > 0)
    .sort((a, b) => {
      const delayDiff = (b.delayMinutes as number) - (a.delayMinutes as number);
      if (delayDiff !== 0) return delayDiff;
      return b.serviceDate.localeCompare(a.serviceDate);
    })
    .slice(0, 5)
    .map((t) => ({
      key: `${t.journeyPublicId}-${t.legPublicId ?? 'booked'}-${t.trainUid ?? ''}`,
      journeyPublicId: t.journeyPublicId,
      trainUid: t.trainUid,
      serviceDate: t.serviceDate,
      delayMinutes: t.delayMinutes as number,
    }));

  return {
    eligibleCount: forArithmetic.length,
    onTimePct,
    avgDelayMinutes,
    cancelledCount: cancelled.length,
    replacedCount: cancelled.filter((t) => t.replacedBecause !== null).length,
    worstTrains,
  };
}

/** Whether a journey may have qualified: an estimate in a band, or a
 * train that never got there (eligibility then depends on how the
 * traveller carried on, so the operator decides). */
export function mayHaveQualified(journey: ReliabilityJourney): boolean {
  // A provisional estimate has no evidence of arrival yet (the api settles
  // it within about two days), so it isn't a claim yet.
  return (journey.estimate !== null && !journey.provisional) || journey.outcome === 'notReached';
}

/** A journey still awaiting its arrival evidence: its delay, and so its
 * Delay Repay result, is a forecast that may change (the api settles it
 * within about two days). It can't be counted as a settled "no" or "yes",
 * so it stays out of `finishedCount`. A `notReached` journey is decided
 * regardless, so it is never awaiting. */
export function isAwaitingArrival(journey: ReliabilityJourney): boolean {
  return journey.provisional && journey.outcome !== 'notReached';
}

/** A journey whose Delay Repay estimate (a band) is provisional: the
 * subset of the awaiting journeys that the Journeys page badges. One with
 * no band yet (`estimate` null) is awaiting but has nothing to label. */
export function hasProvisionalEstimate(journey: ReliabilityJourney): boolean {
  return isAwaitingArrival(journey) && journey.estimate !== null && !mayHaveQualified(journey);
}

/** The sentence that follows a provisional count, shared by the digest and
 * the Journeys notice. It says the figure may change, without saying the
 * traveller can't claim. `alongsideConfirmed` is whether a may-qualify
 * count is on screen for it to be kept out of: only then does it say so. */
export function provisionalFollowUp(count: number, alongsideConfirmed: boolean): string {
  const one = count === 1;
  const change = one
    ? "It may change once the train's arrival is confirmed"
    : "They may change once the trains' arrivals are confirmed";
  if (!alongsideConfirmed) return `${change}.`;
  return `${change}, and ${one ? "it's" : "they're"} not in the may-qualify count until then.`;
}

export interface DelayRepayRollup {
  /** Finished journeys with a known arrival (or a cancellation). */
  finishedCount: number;
  /** Of those, the ones that may have qualified. */
  qualifyingCount: number;
  /** `${scheme}-${bandMinutes}` (e.g. "DR15-30"): how many journeys in
   * each band actually observed. */
  bandCounts: Record<string, number>;
  /** Journeys still awaiting arrival confirmation, with or without a band
   * yet: not in `finishedCount` or `qualifyingCount`, reported on their
   * own. */
  provisionalCount: number;
  /** Up to five qualifying journeys, newest first. */
  qualifying: ReliabilityJourney[];
  /** A qualifying 120-minute band whose ticket isn't known to be a single
   * or a return: the ticket type would say which applies. */
  ticketTypeWouldHelp: boolean;
}

/** The Delay Repay half: once per journey, as the api measures it (the
 * last train's delay, or the end-to-end delay against the booked plan
 * after the railway changed it). Deliberately no average percentage and
 * no money total: this app never stores ticket prices, so a percentage of
 * an unknown fare can't be added up into anything anyone can act on. */
export function computeDelayRepayRollup(journeys: ReliabilityJourney[]): DelayRepayRollup {
  const qualifying = journeys.filter(mayHaveQualified);
  const bandCounts: Record<string, number> = {};
  for (const { estimate } of qualifying) {
    if (estimate === null) continue;
    const key = `${estimate.scheme}-${estimate.bandMinutes}`;
    bandCounts[key] = (bandCounts[key] ?? 0) + 1;
  }
  return {
    // A journey awaiting arrival confirmation isn't finished here, with or
    // without a band: it is reported on its own (`provisionalCount`),
    // never as a settled "no".
    finishedCount: journeys.filter((j) => !isAwaitingArrival(j)).length,
    qualifyingCount: qualifying.length,
    provisionalCount: journeys.filter(isAwaitingArrival).length,
    bandCounts,
    qualifying: qualifying.slice(0, 5),
    ticketTypeWouldHelp: qualifying.some(
      (j) => (j.estimate?.bandMinutes ?? 0) >= 120 && j.estimate?.ticketKind === 'unknown',
    ),
  };
}

/** Days after the journey most operators take a claim for (ds-api's
 * `delay_repay_rules::ClaimRule::window_days`, 28 for every scheme as of
 * 2026-11-09). Used only to stop marking old journeys, never shown as a
 * deadline. */
export const USUAL_CLAIM_WINDOW_DAYS = 28;

function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) / 86_400_000;
}

/** The journeys that may qualify and finished recently enough that a claim
 * is usually still possible: what the Journeys page marks. */
export function recentPossibleClaims(journeys: ReliabilityJourney[], today: string): ReliabilityJourney[] {
  const now = dayNumber(today);
  return journeys.filter(
    (journey) => mayHaveQualified(journey) && now - dayNumber(journey.serviceDate) <= USUAL_CLAIM_WINDOW_DAYS,
  );
}

/** The journeys with a provisional estimate, recent enough that a claim is
 * usually still possible: what the Journeys page labels "Provisional". */
export function recentProvisionalEstimates(journeys: ReliabilityJourney[], today: string): ReliabilityJourney[] {
  const now = dayNumber(today);
  return journeys.filter(
    (journey) => hasProvisionalEstimate(journey) && now - dayNumber(journey.serviceDate) <= USUAL_CLAIM_WINDOW_DAYS,
  );
}
