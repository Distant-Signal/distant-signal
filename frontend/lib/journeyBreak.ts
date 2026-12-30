import { countLegChanges, directOrChanges } from './changeCount';
import { isTriggerLeg, legRef } from './publicId';
import { formatTime } from './dateFormat';
import { addCalendarDays, londonWallClockToUtc } from './londonWallClock';
import { legIsOver } from './homeJourneys';
import { operatorNameAndCode } from './displayLabels';
import { legDepartureInstant } from './journeyLegChaining';
import { ownValue } from './ownValue';
import { operatorName, operatorOnlyLabel } from './plannerOperators';
import type { ItineraryLegBody } from './tripPlanSave';
import type {
  BreakCause,
  JourneyLegDetail,
  OpenBreakSummary,
  Revision,
  RevisionLeg,
  RevisionLegFate,
  ReplanSuggestion,
  ReplanSuggestionLeg,
  SuggestionSet,
} from './types';
import { isUntrackedLeg, platformChangeStation, platformWalkText, transitModeLabel } from './untrackedLeg';

/** A badge's meaning, a subset of `StateBadge`'s `StateTone` (the same
 * names, so a value passes straight through). */
export type StateTone = 'neutral' | 'good' | 'caution' | 'late' | 'early' | 'planned' | 'critical';

/* The words of mid-journey changes (docs/superpowers/specs/2026-10-22-mid-journey-changes-design.md):
 * the break's title and one-line body, a suggestion's summary
 * and its delay against the booked arrival, the suggestion-to-itinerary
 * mapping `POST .../replace` takes, and the fates of the legs of an earlier
 * plan. Pure, so the banner, the sheet and the home card can't drift. */

/** What a break's title is made from. Any of it may be unknown. */
export interface BreakTitleFacts {
  cause: BreakCause | null;
  /** The trigger train's departure, an instant. */
  departure: string | null;
  /** Where the trigger train runs to ("Edinburgh"). */
  trainDestinationName: string | null;
  /** Where the traveller's own leg ends, the fallback for the above. */
  legDestinationName: string | null;
  /** The change or skipped stop. */
  stationName: string | null;
}

/** "09:52 to Edinburgh", "09:52 train", "Your train", from what is known. */
function trainPhrase(time: string | null, destination: string | null, capital: boolean): string {
  if (time && destination) return `${time} to ${destination}`;
  if (time) return `${time} train`;
  if (destination) return `${capital ? 'Your' : 'your'} train to ${destination}`;
  return capital ? 'Your train' : 'your train';
}

/** The break's headline, by cause:
 *
 * - `cancelled`: "09:52 to Edinburgh cancelled"
 * - `connection_missed`: "Connection at York missed"
 * - `user_missed`: "You missed the 09:52 to Edinburgh"
 * - `part_cancelled` / `skipped_stop`: "09:52 to Edinburgh no longer stops at Durham"
 *
 * Each falls back to fewer facts rather than inventing one. Without a
 * cause (a free choice of another train): "Other ways to Edinburgh". */
export function breakTitle(facts: BreakTitleFacts): string {
  const time = facts.departure ? formatTime(facts.departure) : null;
  const destination = facts.trainDestinationName ?? facts.legDestinationName;
  switch (facts.cause) {
    case 'cancelled':
      return `${trainPhrase(time, destination, true)} cancelled`;
    case 'connection_missed':
      return facts.stationName ? `Connection at ${facts.stationName} missed` : 'Connection missed';
    case 'user_missed':
      if (time && destination) return `You missed the ${time} to ${destination}`;
      if (time) return `You missed the ${time} train`;
      return 'You missed your train';
    case 'part_cancelled':
    case 'skipped_stop': {
      const train = trainPhrase(time, destination, true);
      return facts.stationName
        ? `${train} no longer stops at ${facts.stationName}`
        : `${train} no longer stops where you need it`;
    }
    default:
      return facts.legDestinationName ? `Other ways to ${facts.legDestinationName}` : 'Other trains';
  }
}

/** The title facts of an open break on a journey page, read from the
 * break and its trigger leg. */
export function openBreakTitleFacts(openBreak: OpenBreakSummary, legs: readonly JourneyLegDetail[]): BreakTitleFacts {
  const leg = legs.find((candidate) => isTriggerLeg(candidate, openBreak)) ?? null;
  return {
    cause: openBreak.cause,
    departure: leg ? legDepartureInstant(leg) : null,
    trainDestinationName: leg?.trackedTrainState?.scheduleDestinationName ?? null,
    legDestinationName: leg?.destinationName ?? null,
    stationName: openBreak.stationName,
  };
}

/** The title facts of a suggestion set (the sheet's own headline), with
 * the cause it was asked for and the break's station when there is one. */
export function suggestionSetTitleFacts(
  set: SuggestionSet,
  cause: BreakCause | null,
  stationName: string | null,
): BreakTitleFacts {
  return {
    cause,
    departure: set.trigger?.departure ?? null,
    trainDestinationName: set.trigger?.trainDestinationName ?? null,
    legDestinationName: cause === null ? set.destinationName : (set.trigger?.destinationName ?? set.destinationName),
    stationName: stationName ?? (cause === 'connection_missed' ? (set.trigger?.originName ?? set.originName) : null),
  };
}

/** The line under a break's title: "3 other ways to Edinburgh. First
 * arrives 11:12.", "No more trains to Edinburgh today." with none, or
 * "Looking for other trains." while none are planned yet. */
export function breakBody(
  count: number,
  destinationName: string | null,
  firstArrival: string | null,
  ready = true,
): string {
  if (!ready) return 'Looking for other trains.';
  const to = destinationName ? ` to ${destinationName}` : '';
  if (count === 0) return `No more trains${to} today.`;
  const ways = `${count} other ${count === 1 ? 'way' : 'ways'}${to}.`;
  return firstArrival ? `${ways} First arrives ${formatTime(firstArrival)}.` : ways;
}

/** `breakBody` for a suggestion set. */
export function suggestionSetBody(set: SuggestionSet): string {
  const arrivals = set.suggestions
    .map((suggestion) => suggestion.arrival)
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  return breakBody(set.suggestions.length, set.destinationName, arrivals[0] ?? null);
}

function legOriginName(leg: ReplanSuggestionLeg): string | null {
  return leg.kind === 'train' ? (leg.originName ?? leg.originCrs) : leg.originName;
}

function legDestinationName(leg: ReplanSuggestionLeg): string | null {
  return leg.kind === 'train' ? (leg.destinationName ?? leg.destinationCrs) : leg.destinationName;
}

function platformStation(leg: ReplanSuggestionLeg): string | null {
  return leg.kind === 'untracked' ? platformChangeStation(leg) : null;
}

/** A suggestion in one line: "10:04 York to Edinburgh, direct", "10:15
 * York to Edinburgh, 1 change". The ends are the first leg's origin and
 * the last leg's destination, else the set's own. A walk between two platforms
 * is named by its station alone, as in a journey's name. */
export function suggestionSummary(
  suggestion: ReplanSuggestion,
  set?: Pick<SuggestionSet, 'originName' | 'destinationName'>,
): string {
  const first = suggestion.legs[0];
  const last = suggestion.legs.at(-1);
  const origin = (first ? (platformStation(first) ?? legOriginName(first)) : null) ?? set?.originName ?? null;
  const destination =
    (last ? (platformStation(last) ?? legDestinationName(last)) : null) ?? set?.destinationName ?? null;
  const route =
    origin && destination ? `${origin} to ${destination}` : destination ? `to ${destination}` : (origin ?? 'train');
  return `${formatTime(suggestion.departure)} ${route}, ${directOrChanges(countLegChanges(suggestion.legs))}`;
}

/** The legs of a suggestion in words, one per leg: "10:04 York to
 * Newcastle, LNER (GR)", "Walk, Euston to King's Cross", "Change
 * platforms at London St Pancras International". */
export function suggestionLegLines(suggestion: ReplanSuggestion): string[] {
  return suggestion.legs.map((leg, index, legs) => {
    const origin = legOriginName(leg);
    const destination = legDestinationName(leg);
    const route = origin && destination ? `${origin} to ${destination}` : (origin ?? destination ?? '');
    if (leg.kind === 'train') {
      const operator = operatorNameAndCode(leg.operatorName, leg.operator);
      return [`${formatTime(leg.departure)} ${route}`.trim(), operator, leg.cancelled ? 'cancelled' : null]
        .filter(Boolean)
        .join(', ');
    }
    const platforms = platformWalkText(leg, { previous: legs[index - 1], next: legs[index + 1] });
    if (platforms) return platforms;
    const mode = transitModeLabel(leg.transitMode);
    const what = leg.lineName ? `${mode}: ${leg.lineName}` : mode;
    return route ? `${what}, ${route}` : what;
  });
}

/** A suggestion's arrival against the booked one. */
export interface SuggestionDelay {
  /** On screen: "+12 min", "On time", "−3 min". */
  text: string;
  /** For a screen reader: "Arrives 12 min after your booked time". */
  spoken: string;
  tone: StateTone;
}

/** The delay against the booked arrival (spec §8.3): "+12 min" orange,
 * red from 60 minutes, "On time" green, earlier teal. `null` when not
 * known. */
export function suggestionDelay(delayMinutes: number | null): SuggestionDelay | null {
  if (delayMinutes === null) return null;
  if (delayMinutes > 0) {
    return {
      text: `+${delayMinutes} min`,
      spoken: `Arrives ${delayMinutes} min after your booked time`,
      tone: delayMinutes >= 60 ? 'critical' : 'late',
    };
  }
  if (delayMinutes < 0) {
    return {
      text: `−${-delayMinutes} min`,
      spoken: `Arrives ${-delayMinutes} min before your booked time`,
      tone: 'early',
    };
  }
  return { text: 'On time', spoken: 'Arrives at your booked time', tone: 'good' };
}

/** One badge on a suggestion card. */
export interface SuggestionBadge {
  label: string;
  tone: StateTone;
  /** The fit's explanation, shown on tap. */
  reason: string | null;
}

/** At most this many badges in a row (docs/style-guide.md, Typography). */
const MAX_BADGES = 3;

/** A suggestion's operator filter badges (2026-10-31): "Uses other
 * operators" (yellow) when the journey's filter left no route, and "LNER
 * only" for its "prefer" filter's own route, named from its legs. */
function operatorBadges(suggestion: ReplanSuggestion): SuggestionBadge[] {
  const badges: SuggestionBadge[] = [];
  if (suggestion.outsideOperatorFilter) {
    badges.push({
      label: 'Uses other operators',
      tone: 'caution',
      reason: "No route kept to this journey's operator filter, so this one uses other operators.",
    });
  }
  if (suggestion.operatorOnly?.length) {
    const nameOf = (code: string): string => {
      for (const leg of suggestion.legs) {
        if (leg.kind === 'train' && leg.operator === code && leg.operatorName) return leg.operatorName;
      }
      return operatorName(code, null);
    };
    badges.push({ label: operatorOnlyLabel(suggestion.operatorOnly, nameOf), tone: 'neutral', reason: null });
  }
  return badges;
}

/** A card's badges: its pick labels (gray), its operator filter badges,
 * then its ticket fit ("Check your ticket" and "May need a new ticket"
 * yellow, the rest gray), at most three, the fit and operator badges kept
 * when there are too many picks. */
export function suggestionBadges(suggestion: ReplanSuggestion): SuggestionBadge[] {
  const operators = operatorBadges(suggestion);
  const fit: SuggestionBadge | null = suggestion.fitLabel
    ? {
        label: suggestion.fitLabel,
        tone: suggestion.fit === 'check' || suggestion.fit === 'likelyNewTicket' ? 'caution' : 'neutral',
        reason: suggestion.fitReason,
      }
    : null;
  // The api picks "Fewest changes" by its own count, which leaves out Tube and
  // DLR rides ([`countLegChanges`]).
  const picks = suggestion.pickLabels
    .map((label, index) => (suggestion.picks[index] === 'fewestChanges' ? 'Fewest train changes' : label))
    .slice(0, Math.max(0, MAX_BADGES - operators.length - (fit ? 1 : 0)))
    .map((label): SuggestionBadge => ({ label, tone: 'neutral', reason: null }));
  return fit ? [...picks, ...operators, fit] : [...picks, ...operators];
}

/** A suggestion's leg as a `POST /Journeys/itinerary` leg, which `POST
 * .../legs/{id}/replace` takes too, leaving out what is unknown. A train's
 * times are the timetabled ones, never the live ones. */
export function suggestionLegBody(leg: ReplanSuggestionLeg): ItineraryLegBody {
  if (leg.kind === 'train') {
    return {
      trainUid: leg.trainUid,
      serviceDate: leg.serviceDate,
      ...(leg.originCrs ? { originCrs: leg.originCrs } : {}),
      ...(leg.destinationCrs ? { destinationCrs: leg.destinationCrs } : {}),
      // The api takes the times only with both stations.
      ...(leg.originCrs && leg.destinationCrs
        ? { bookedDeparture: leg.scheduledDeparture, bookedArrival: leg.scheduledArrival }
        : {}),
    };
  }
  return {
    kind: 'untracked',
    transitMode: leg.transitMode,
    ...(leg.originName ? { originName: leg.originName } : {}),
    ...(leg.destinationName ? { destinationName: leg.destinationName } : {}),
    ...(leg.lineName ? { lineName: leg.lineName } : {}),
    ...(leg.originStopId ? { originStopId: leg.originStopId } : {}),
    ...(leg.destinationStopId ? { destinationStopId: leg.destinationStopId } : {}),
    plannedDeparture: leg.plannedDeparture,
    plannedArrival: leg.plannedArrival,
  };
}

/** A fate's badge: what became of a leg of an earlier plan. `null` for a leg
 * still planned, which needs no badge. */
export function fateBadge(fate: RevisionLegFate): { label: string; tone: StateTone } | null {
  switch (fate) {
    case 'cancelled':
      return { label: 'Cancelled', tone: 'critical' };
    case 'part_cancelled':
      return { label: 'Part cancelled', tone: 'critical' };
    case 'missed':
      return { label: 'Missed', tone: 'late' };
    case 'not_used':
      return { label: 'Not used', tone: 'neutral' };
    case 'travelled':
      return { label: 'Travelled', tone: 'neutral' };
    default:
      return null;
  }
}

/** The badge on the booked plan (blue: an arrangement, not a fault). */
export const BOOKED_BADGE = { label: 'Booked', tone: 'planned' } as const satisfies {
  label: string;
  tone: StateTone;
};

/** The heading for a plan: "Booked plan", "Changed plan", "Updated plan" (moved
 * on its own) or "Earlier plan restored". */
export function revisionTitle(revision: Pick<Revision, 'reason'>): string {
  switch (revision.reason) {
    case 'booked':
      return 'Booked plan';
    case 'replace':
      return 'Changed plan';
    case 'auto_shift':
      return 'Updated plan';
    case 'revert':
      return 'Earlier plan restored';
  }
}

/** A leg of an earlier plan in one line: "09:52 York to Edinburgh", or an
 * untracked leg's mode and places ("Walk, Euston to King's Cross"). A
 * train's operator follows when known: "09:52 York to Edinburgh, London
 * North Eastern Railway (GR)". `neighbours` are the legs either side. */
export function revisionLegLine(
  leg: RevisionLeg,
  operatorNames: Readonly<Record<string, string>> = {},
  neighbours: { previous?: RevisionLeg | undefined; next?: RevisionLeg | undefined } = {},
): string {
  if (leg.kind === 'untracked') {
    const mode = transitModeLabel(leg.transitMode ?? 'other');
    const what = leg.lineName ? `${mode}: ${leg.lineName}` : mode;
    const origin = leg.originPlace ?? leg.originName;
    const destination = leg.destinationPlace ?? leg.destinationName;
    const places = origin && destination ? `${origin} to ${destination}` : (origin ?? destination);
    const time = leg.plannedDeparture ? `${formatTime(leg.plannedDeparture)} ` : '';
    const platforms = platformWalkText(
      { originName: origin, destinationName: destination, transitMode: leg.transitMode },
      neighbours,
    );
    if (platforms) return `${time}${platforms}`;
    return places ? `${time}${what}, ${places}` : `${time}${what}`;
  }
  const origin = leg.originName ?? leg.originCrs;
  const destination = leg.destinationName ?? leg.destinationCrs;
  const route = origin && destination ? `${origin} to ${destination}` : (origin ?? destination ?? 'Train');
  const line = leg.bookedDeparture ? `${formatTime(leg.bookedDeparture)} ${route}` : route;
  // The operator's name from the reference list, with its code; the code
  // alone when the list has no name for it.
  const operator = leg.atocCode ? operatorNameAndCode(ownValue(operatorNames, leg.atocCode), leg.atocCode) : null;
  return operator ? `${line}, ${operator}` : line;
}

/** The one line for "I missed this train" when the train before it was too
 * late to make the change: the api's `faultNote` for such a break, said
 * before anything is recorded. */
export const LATE_INBOUND_NOTE = 'Your earlier train was late, so this counts as a missed connection.';

/** Said under every list: the booked plan stays saved, and with it the
 * Delay Repay baseline (the railway's fault, or a free choice of train). */
export const BOOKED_PLAN_SAVED_NOTE = 'Your booked plan stays saved for Delay Repay.';

/** Said instead when the traveller missed the train themselves: the booked
 * plan is still saved (under Earlier plans), but the api moves the Delay
 * Repay baseline to the new plan for a passenger-fault change. */
export const USER_MISS_PLAN_NOTE =
  'Your booked plan stays saved under Earlier plans. Because you missed this train, Delay Repay now compares your delay with the new plan, not the one you booked.';

/** Shown after a 409 `suggestion_stale` swaps in the latest options. */
export const STALE_SUGGESTION_MESSAGE = 'That train no longer works. Here are the latest options.';

/** How long Undo lasts after an accept of any cause but a miss: the api's
 * `UNDO_WINDOW` (2 minutes). */
export const UNDO_WINDOW_MS = 120_000;

/** The longest Undo lasts after "I missed this train": the api's
 * `MISSED_UNDO_CAP` (1 hour). */
export const MISSED_UNDO_CAP_MS = 3_600_000;

/** How long to offer Undo for after an accept, in ms. After "I missed this
 * train" the api keeps it until the replacement's first new train leaves,
 * at most `MISSED_UNDO_CAP_MS` after the change, and never less than the
 * usual 2 minutes (`revert_allowed`); any other change keeps the 2
 * minutes. `canRevert` (Earlier plans) is the truth: this only says when
 * the sheet stops showing its own button. */
export function undoWindowMs(missed: boolean, firstNewDeparture: string | null, now: Date): number {
  if (!missed) return UNDO_WINDOW_MS;
  const departs = firstNewDeparture === null ? Number.NaN : Date.parse(firstNewDeparture);
  const untilDeparture = Number.isNaN(departs) ? MISSED_UNDO_CAP_MS : departs - now.getTime();
  return Math.max(UNDO_WINDOW_MS, Math.min(MISSED_UNDO_CAP_MS, untilDeparture));
}

/** The api's refusal when the window to change a leg has closed
 * (`409 miss_window_closed`). The browser sees the message, delegated
 * clients the code too. */
export const MISS_WINDOW_CLOSED_MESSAGE = "It's too late to change this journey.";

/** The api's refusal of "Choose another train" once the train has arrived
 * (`409 leg_travelled`). */
export const LEG_TRAVELLED_MESSAGE = 'This leg is already travelled.';

/** When the window to say a leg went wrong (missed, cancelled, a
 * connection missed) closes: 04:00 London the morning after the leg's
 * service date, in ms. The client copy of the api's
 * `journey_breaks::miss_window_closes_at`, the rule that expires breaks.
 * Change both together. */
export function missWindowClosesMs(serviceDate: string): number {
  return londonWallClockToUtc(`${addCalendarDays(serviceDate, 1)} 04:00:00`).getTime();
}

/** Whether the traveller may still say this train leg went wrong: its
 * window is open (`missWindowClosesMs`), whatever the train did. A train
 * that ran on without them is the usual case, so its arrival does not
 * matter; `legIsOver` is for ordering and "past", not for this. An
 * untracked leg, or one with no train picked, has nothing to miss. */
export function legMissWindowOpen(leg: JourneyLegDetail, now: Date): boolean {
  if (isUntrackedLeg(leg) || leg.trackedTrainState === null) return false;
  return now.getTime() < missWindowClosesMs(leg.serviceDate);
}

/** The leg "I missed this train" is the main button on: the first train
 * leg with a train that is not yet over (`legIsOver`), if its window is
 * open; `null` with none. By its reference (`legRef`), not its numeric id,
 * which an api may serve as 0. */
export function missableLegRef(legs: readonly JourneyLegDetail[], now: Date): string | null {
  const leg = legs.find(
    (candidate, index) =>
      !isUntrackedLeg(candidate) &&
      candidate.trackedTrainState !== null &&
      !legIsOver(candidate, now, index === legs.length - 1),
  );
  return leg !== undefined && legMissWindowOpen(leg, now) ? legRef(leg) : null;
}

/** How a leg offers "I missed this train": `main` on the first train not
 * yet over, `small` ("I missed this one") on any other train leg whose
 * window is open, as the traveller, not DS, knows which train they missed;
 * `null` when it can't be (an untracked leg, a closed window). */
export type MissedOffer = 'main' | 'small' | null;

export function missedOffer(legs: readonly JourneyLegDetail[], leg: JourneyLegDetail, now: Date): MissedOffer {
  if (!legMissWindowOpen(leg, now)) return null;
  return missableLegRef(legs, now) === legRef(leg) ? 'main' : 'small';
}
