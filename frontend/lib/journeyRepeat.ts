import { nowInLondon } from './londonWallClock';
import { queryOptionsFromPlan } from './regularJourneys';
import { transitNetworkName } from './transitStops';
import { planPageSearch } from './tripPlanUrl';
import type {
  JourneyDetail,
  JourneyRepeat,
  JourneyRepeatSearch,
  JourneyRepeatUnsupported,
  MissingTimetable,
  MissingTimetableReason,
} from './types';

/** "Track this journey again" plans the same route on another day
 * (`GET /Journeys/{id}/repeat`); "Move this journey" previews the same
 * plan for a journey that hasn't started (`basis=current`) and saves it
 * with `POST /Journeys/{id}/move`. */
export type RepeatMode = 'repeat' | 'move';

/** Whether a journey has a train among its legs. */
export function hasTrainLeg(legs: JourneyDetail['legs']): boolean {
  return legs.some((leg) => leg.kind === 'train');
}

/** What planning a journey again is called: with no train there is nothing to
 * track, only a journey to save. */
export function repeatActionName(hasTrain: boolean): string {
  return hasTrain ? 'Track this journey again' : 'Save this journey again';
}

/** Whether a leg is a Tube, DLR or tram ride that a timetable can be searched
 * for: one saved with its network and both stops. */
function hasTimetable(leg: JourneyDetail['legs'][number]): boolean {
  return leg.kind === 'untracked' && Boolean(leg.transitNetwork && leg.originStopId && leg.destinationStopId);
}

/** Whether the Tube, DLR and tram rides of a journey with no train end where
 * they started: the api can't plan a place to itself. */
function isRoundTrip(legs: JourneyDetail['legs']): boolean {
  const rides = legs.filter(hasTimetable);
  return rides.length > 0 && rides[0]?.originStopId === rides.at(-1)?.destinationStopId;
}

/** Whether the journey's route can be planned again: it has a train, or a
 * Tube, DLR or tram ride saved with its timetable (a bus or a walk has none to
 * plan from) and doesn't end where it started, every train leg has its train and none is Irish (there is no
 * Irish timetable). The api has the last word (`status: "unsupported"`).
 * These are the legs as they are now; tracking again plans the booked ones. */
export function canPlanAgain(journey: Pick<JourneyDetail, 'legs'>): boolean {
  const { legs } = journey;
  if (!hasTrainLeg(legs) && (!legs.some(hasTimetable) || isRoundTrip(legs))) return false;
  return legs.every((leg) => {
    if (leg.kind !== 'train') return true;
    const uid = leg.trackedTrainState?.trainUid;
    return typeof uid === 'string' && uid !== '' && !uid.toLowerCase().startsWith('ie:');
  });
}

/** The repeat route's path for `mode`, with the date and time asked for
 * (the api's defaults when absent). */
export function repeatPath(
  journeyId: string,
  mode: RepeatMode,
  date: string | null = null,
  time: string | null = null,
): string {
  const params = new URLSearchParams();
  if (mode === 'move') params.set('basis', 'current');
  if (date) params.set('date', date);
  if (time && /^\d{2}:\d{2}$/.test(time)) params.set('time', time);
  const query = params.toString();
  return `/api/Journeys/${journeyId}/repeat${query ? `?${query}` : ''}`;
}

/** Why the planned train was picked, for the line under it. With a
 * `changeLimit`, a quicker way has more changes than its regular journey
 * allows. */
export function repeatReasonText({
  reason,
  changeLimit,
}: Pick<JourneyRepeat, 'reason' | 'changeLimit'>): string | null {
  switch (reason) {
    case 'usual':
      return 'The same trains as before.';
    case 'same_operator':
      return 'The same operator, close to your time.';
    case 'best':
      if (changeLimit == null) return 'The quickest way from your time.';
      return `The quickest way from your time ${withinLimit(changeLimit)}.`;
    default:
      return null;
  }
}

/** A number of changes as the most a search allows: "with at most 1 train
 * change". */
function withinLimit(changeLimit: number): string {
  if (changeLimit === 0) return 'with no train changes';
  return `with at most ${changeLimit} train ${changeLimit === 1 ? 'change' : 'changes'}`;
}

/** The date and time to catch trains from: the ones asked for, or now
 * once they have `passed`. */
function catchableFrom({ date, time }: Pick<JourneyRepeat, 'date' | 'time'>) {
  const now = nowInLondon();
  const [today, clock] = [now.format('YYYY-MM-DD'), now.format('HH:mm')];
  const passed = `${date} ${time}` < `${today} ${clock}`;
  return passed ? { passed, date: today, time: clock } : { passed, date, time };
}

/** Plan a journey with what "Track this journey again" searched, from the same
 * time (or now, if later) but with no limit on changes: the booked route's ends
 * and, for its owner, the regular journey's vias, avoided stations and
 * operators. */
export function planWithoutLimitHref(asked: Pick<JourneyRepeat, 'date' | 'time'>, search: JourneyRepeatSearch): string {
  const { date, time } = catchableFrom(asked);
  const query = planPageSearch({
    waypointCrs: [],
    ...queryOptionsFromPlan(search.planOptions),
    maxChanges: undefined,
    originCrs: search.origin,
    destinationCrs: search.destination,
    date,
    departAfter: time,
    results: 'fastest',
  });
  return `/plan?${query}`;
}

/** A day with nothing to offer that has a timetable: no way there, or only
 * ones with more changes than we look for (`changeLimit`: the regular
 * journey's, or this journey's own when it has more). The search went on to the
 * end of the day, so a later time won't help, nor an earlier one that has
 * passed. */
export function noServiceText(plan: Pick<JourneyRepeat, 'changeLimit' | 'date' | 'time'>): string {
  const { changeLimit } = plan;
  if (changeLimit == null) return "There's no way to make this journey that day. Try another date or time.";
  const needs =
    changeLimit === 0
      ? 'needs a train change, and we only look for ones without on this journey'
      : `needs more than ${changeLimit} train ${changeLimit === 1 ? 'change' : 'changes'}, the most we look for on this journey`;
  return catchableFrom(plan).passed
    ? `Every route you can still catch ${needs}. Try another date.`
    : `Every route found for this time ${needs}. Try an earlier time or another date.`;
}

/** What to say over the ways there of a plan with no `choice`, `null` when it
 * has none to show. With a Tube, DLR or tram ride, `no_service` means that
 * nothing leaves soon enough after the time asked for (the rest is after the
 * night, or over 20 hours later), and `pending` that a ride has no timetable
 * for the day; the api then still lists the ways that leave later. With a
 * `changeLimit`, sooner ones may have too many changes. */
export function laterOptionsText(
  plan: Pick<JourneyRepeat, 'status' | 'time' | 'alternatives' | 'changeLimit'> & {
    missing?: JourneyRepeat['missing'] | undefined;
  },
  hasTrain: boolean,
): string | null {
  if (plan.alternatives.length === 0) return null;
  const later = plan.alternatives.length === 1 ? 'This leaves later.' : 'These leave later.';
  const suitable =
    plan.changeLimit == null
      ? 'suitable'
      : plan.changeLimit === 0
        ? 'without a train change'
        : withinLimit(plan.changeLimit);
  switch (plan.status) {
    case 'no_service':
      return `Nothing ${suitable} leaves soon enough after ${plan.time}. ${later}`;
    case 'pending':
      return `${missingTimetablesText(plan.missing ?? [], hasTrain)} We found nothing ${suitable} that leaves soon enough after ${plan.time}. ${later}`;
    default:
      return null;
  }
}

const MISSING_REASONS: readonly MissingTimetableReason[] = ['ended', 'not_out_yet', 'absent'];

/** Which of a `pending` day's timetables we don't have, and why: "We don't
 * have the Metrolink timetable for that day yet." It says what we have, not
 * what is published: `not_out_yet` only means that ours stops before the day.
 * The api can also wait for the trains' timetable (`network: null`) for a
 * journey with no train (`hasTrain`), which then goes unnamed: its owner never
 * chose a train. */
function missingTimetablesText(missing: readonly MissingTimetable[], hasTrain: boolean): string {
  // It names none when it couldn't read them.
  if (missing.length === 0) return "We don't have all of that day's timetable.";
  const reasons = MISSING_REASONS.filter((reason) => missing.some((entry) => entry.reason === reason));
  return reasons
    .map((reason) => {
      const entries = missing.filter((entry) => entry.reason === reason);
      // Named all the same beside a timetable missing for another reason, to
      // tell the two apart.
      const named = entries.filter((entry) => entry.network !== null || hasTrain || reasons.length > 1);
      const names = [
        ...new Set(named.map(({ network }) => (network === null ? 'train' : transitNetworkName(network)))),
      ];
      return missingText(reason, names);
    })
    .join(' ');
}

function missingText(reason: MissingTimetableReason, names: readonly string[]): string {
  const several = names.length > 1;
  const list = (word: string) => names.join(', ').replace(/, ([^,]*)$/, ` ${word} $1`);
  const which = (word: string) => (names.length > 0 ? `${list(word)} ` : '') + (several ? 'timetables' : 'timetable');
  switch (reason) {
    case 'ended':
      return several
        ? `Our ${which('and')} have ended, and we don't have the next ones yet.`
        : `Our ${which('and')} has ended, and we don't have the next one yet.`;
    case 'not_out_yet':
      return `We don't have the ${which('and')} for that day yet.`;
    case 'absent':
      return `We don't have ${several ? '' : 'a '}${which('or')} for that day.`;
  }
}

/** A `pending` day with nothing to offer: what it waits for, and whether
 * another day may do. A journey with no train needs every timetable listed, so
 * one that has ended rules out every date; one with trains may do without it.
 * An older api doesn't send the list (`missing`). */
export function pendingText(missing: readonly MissingTimetable[] | undefined, hasTrain: boolean): string {
  const list = missing ?? [];
  const every = (reason: MissingTimetableReason) => list.length > 0 && list.every((entry) => entry.reason === reason);
  const text = missingTimetablesText(list, hasTrain);
  if (every('ended') || (!hasTrain && list.some((entry) => entry.reason === 'ended'))) {
    return `${text} Another date won't help.`;
  }
  if (every('not_out_yet')) return `${text} Try an earlier date.`;
  // There may be none for any day, so nothing to suggest.
  if (every('absent')) return text;
  return `${text} Try another date.`;
}

/** Why a journey can't be planned again. */
export function unsupportedText(why: JourneyRepeatUnsupported | null): string {
  switch (why) {
    case 'irish':
      return "We can't plan trains in Ireland again yet.";
    case 'transit':
      return "We can't plan this journey's Tube, DLR or tram rides again.";
    case 'waypoints':
      return "We can't plan a journey with a stop on the way again yet.";
    default:
      return "We can't plan this journey again.";
  }
}
