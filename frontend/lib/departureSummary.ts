import { isTimetableOnly, serviceModeLabel, transitServiceModeLabel } from './serviceMode';
import { severityRank } from './severity';
import type { TripPlanItinerary, TripPlanLeg } from './types';

/* What a departure card says before it is opened: when the whole journey
 * leaves and arrives, how long it takes, where it changes, who runs it and
 * the worst thing known about it. */

type TimedLeg = Exclude<TripPlanLeg, { kind: 'transfer' }>;

const MINUTES_PER_DAY = 1440;

function isTimedLeg(leg: TripPlanLeg): leg is TimedLeg {
  return leg.kind !== 'transfer';
}

function clockMinutes(time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function clock(minutes: number): string {
  const rest = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A leg's timetabled time, the public one where there is one, in minutes
 * from `date`'s midnight. */
function timetabled(leg: TimedLeg, end: 'departure' | 'arrival', date: string): number {
  const days = daysBetween(date, leg.serviceDate);
  const publicTime = leg.kind === 'train' ? (end === 'departure' ? leg.publicDeparture : leg.publicArrival) : null;
  const [time, offset] =
    leg.kind === 'train' && publicTime
      ? [publicTime, (end === 'departure' ? leg.publicDepartureDayOffset : leg.publicArrivalDayOffset) ?? 0]
      : end === 'departure'
        ? [leg.scheduledDeparture, leg.departureDayOffset]
        : [leg.scheduledArrival, leg.arrivalDayOffset];
  return (days + offset) * MINUTES_PER_DAY + clockMinutes(time);
}

function transferMinutes(legs: readonly TripPlanLeg[]): number {
  return legs.reduce((sum, leg) => sum + (leg.kind === 'transfer' ? Math.max(leg.minutes, 0) : 0), 0);
}

export interface DepartureTimes {
  /** `HH:MM`, or `null` for a walk or Tube ride alone, which can start at
   * any time. */
  departs: string | null;
  arrives: string | null;
  /** When the first train or tram leaves, for a journey that starts with a
   * walk or a Tube ride: `departs` is then when to set off. */
  boards: string | null;
  minutes: number;
}

/** The change times a station can ask for before a train, in minutes. The
 * api doesn't say which one it used. 5 is what most stations ask. */
const SHORTEST_CHANGE = 5;
const LONGEST_CHANGE = 15;
/** And what the api adds before a bus or a ferry. */
const ROAD_OR_WATER_CHANGE = 5;

/** How long before its first train the traveller sets off, for a journey
 * that starts with `walk` minutes of walking or Tube.
 *
 * `gap` is how long before the timetabled train the api says to leave, less
 * than 0 when that is after it: a late train moves it on by the delay the
 * search used. That is usually the leg's `delay`, so added back it leaves
 * the walk and a real change time. When it doesn't, either a report came
 * between the search and the legs, or the last Tube says when to leave,
 * hours before a train whose delay has no part in it. Both take the gap as
 * it is, and never less than the walk and the usual change time. */
function leadMinutes(gap: number, delay: number, walk: number, extra: number): number {
  const least = walk + SHORTEST_CHANGE + extra;
  const most = walk + LONGEST_CHANGE + extra;
  const lead = gap + delay;
  return lead >= least && lead <= most ? lead : Math.max(least, gap);
}

/** When the api says a journey leaves, in minutes from `serviceDate`'s
 * midnight. */
export interface SetOff {
  minutes: number;
  serviceDate: string;
}

/** The whole journey's timetabled times, as the legs show theirs; a delay is
 * said beside them ([`journeyState`]). `setOff` is its `journeys[]` time
 * and `extraChangeMinutes` the answer's `appliedExtraChangeMinutes`: they say
 * when to set off when it starts with a walk or a Tube ride
 * ([`leadMinutes`]). */
export function departureTimes(itinerary: TripPlanItinerary, setOff?: SetOff, extraChangeMinutes = 0): DepartureTimes {
  const legs = itinerary.legs;
  const firstIndex = legs.findIndex(isTimedLeg);
  const first = legs[firstIndex];
  const last = legs.findLast(isTimedLeg);
  if (!first || !isTimedLeg(first) || !last) {
    return { departs: null, arrives: null, boards: null, minutes: itinerary.totalDurationMinutes };
  }
  const boards = timetabled(first, 'departure', first.serviceDate);
  const walk = transferMinutes(legs.slice(0, firstIndex));
  const delay = (first.kind === 'train' ? first.live?.delayMinutes : null) ?? 0;
  const byRoadOrWater = first.kind === 'train' && isTimetableOnly(first);
  const extra = extraChangeMinutes + (byRoadOrWater ? ROAD_OR_WATER_CHANGE : 0);
  const gap = setOff
    ? boards - setOff.minutes - daysBetween(first.serviceDate, setOff.serviceDate) * MINUTES_PER_DAY
    : walk;
  const leaves = firstIndex > 0 ? boards - leadMinutes(gap, delay, walk, extra) : boards;
  const arrives =
    timetabled(last, 'arrival', first.serviceDate) + transferMinutes(legs.slice(legs.lastIndexOf(last) + 1));
  return {
    departs: clock(leaves),
    arrives: clock(arrives),
    boards: firstIndex > 0 ? clock(boards) : null,
    minutes: arrives - leaves,
  };
}

/** "42 min", "1 h" or "1 h 42 min". */
export function durationLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export type JourneyState =
  { kind: 'cancelled' } | { kind: 'broken' } | { kind: 'delayed' } | { kind: 'delay'; minutes: number };

/** The worst thing live data says about the journey's trains, or `null`
 * when it says nothing: a cancelled train, then a change that no longer
 * works, then the most minutes late at any station boarded or left at, then
 * late by an unknown time. "On time" (0) only when every train is known to be. */
export function journeyState(itinerary: TripPlanItinerary): JourneyState | null {
  const trains = itinerary.legs.flatMap((leg) => (leg.kind === 'train' ? [leg.live ?? null] : []));
  if (trains.some((live) => live?.cancelled)) return { kind: 'cancelled' };
  if (itinerary.liveFeasible === false) return { kind: 'broken' };
  const delays = trains.flatMap((live) => [live?.delayMinutes ?? null, live?.arrivalDelayMinutes ?? null]);
  const worst = Math.max(0, ...delays.map((delay) => delay ?? 0));
  if (worst > 0) return { kind: 'delay', minutes: worst };
  if (trains.some((live) => live?.status === 'Delayed')) return { kind: 'delayed' };
  const known = trains.length > 0 && trains.every((live) => live !== null && live.delayMinutes !== null);
  return known ? { kind: 'delay', minutes: 0 } : null;
}

/** The worst disruption reported on a tram or Tube line the journey rides
 * (a `common::Severity` number), or `null`. */
export function worstLineSeverity(itinerary: TripPlanItinerary): number | null {
  const severities = itinerary.legs.flatMap((leg) =>
    leg.kind === 'transit' ? leg.notices.map((notice) => notice.severity) : [],
  );
  return severities.reduce<number | null>(
    (worst, next) => (worst === null || severityRank(next) > severityRank(worst) ? next : worst),
    null,
  );
}

/** Where the traveller leaves one train or tram for the next, in order. */
export function changePlaces(itinerary: TripPlanItinerary, nameOf: (code: string) => string): string[] {
  return itinerary.legs
    .filter(isTimedLeg)
    .slice(0, -1)
    .flatMap((leg) => {
      if (leg.kind === 'transit') return [leg.destinationStop.name];
      return leg.destinationCrs ? [nameOf(leg.destinationCrs)] : [];
    });
}

/** The operators of the journey's trains, each once, in order. */
export function journeyOperators(itinerary: TripPlanItinerary, nameOf: (code: string) => string): string[] {
  return [
    ...new Set(itinerary.legs.flatMap((leg) => (leg.kind === 'train' && leg.operator ? [nameOf(leg.operator)] : []))),
  ];
}

/** What the journey rides that isn't a train, each once: "Rail replacement
 * bus", "Ferry", "Tram". */
export function otherModes(itinerary: TripPlanItinerary): string[] {
  const labels = itinerary.legs.map((leg) => {
    if (leg.kind === 'train') return serviceModeLabel(leg.serviceMode);
    return leg.kind === 'transit' ? transitServiceModeLabel(leg.serviceMode) : null;
  });
  return [...new Set(labels.filter((label) => label !== null))];
}
