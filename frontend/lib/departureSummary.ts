import { changesLabel, countChanges } from './changeCount';
import { isCrossStationTransfer, transferLegMode } from './displayLabels';
import { isPlatformChange } from './planStationNames';
import { isTimetableOnly, serviceModeLabel, transitServiceModeLabel } from './serviceMode';
import { severityRank } from './severity';
import { liveArrivalNote } from './tripPlan';
import type { TripPlanItinerary, TripPlanLeg } from './types';

/* What a departure card says before it is opened: when the whole journey
 * leaves and arrives, how long it takes, where it changes, what it walks or
 * rides besides trains, who runs it and the worst thing known about it. */

export type TimedLeg = Exclude<TripPlanLeg, { kind: 'transfer' }>;
type TrainLeg = Extract<TripPlanLeg, { kind: 'train' }>;
type TrainLive = NonNullable<TrainLeg['live']>;

const MINUTES_PER_DAY = 1440;

export function isTimedLeg(leg: TripPlanLeg): leg is TimedLeg {
  return leg.kind !== 'transfer';
}

function clockMinutes(time: string): number {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Minutes from a midnight as `HH:MM`, whatever the day. */
export function clock(minutes: number): string {
  const rest = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}`;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A leg's timetabled time, the public one where there is one, in minutes
 * from `date`'s midnight. */
export function timetabled(leg: TimedLeg, end: 'departure' | 'arrival', date: string): number {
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

/** Whether a train is late by an unknown time. Its delay is then the last one
 * reported, from an earlier station, unless it has arrived. */
function delayNotKnown(live: TrainLive): boolean {
  return live.status === 'Delayed' && live.arrivalIsActual !== true;
}

/** Whether live data says that the journey may no longer work: the api does,
 * or a change comes out as broken ([`changeTimes`]), as the api judges no
 * train that is hours away. */
export function mayNotWork(itinerary: TripPlanItinerary, extraChangeMinutes = 0): boolean {
  return (
    itinerary.liveFeasible === false ||
    changeTimes(itinerary, extraChangeMinutes).some(({ time }) => time.kind === 'broken')
  );
}

/** The worst thing live data says about the journey's trains, or `null`
 * when it says nothing: a cancelled train, then a change that no longer
 * works, then late by an unknown time, then the most minutes late at any
 * station boarded or left at. "On time" (0) only when every train is known to
 * be. */
export function journeyState(itinerary: TripPlanItinerary, extraChangeMinutes = 0): JourneyState | null {
  const trains = itinerary.legs.flatMap((leg) => (leg.kind === 'train' ? [leg.live ?? null] : []));
  if (trains.some((live) => live?.cancelled)) return { kind: 'cancelled' };
  if (mayNotWork(itinerary, extraChangeMinutes)) return { kind: 'broken' };
  if (trains.some((live) => live && delayNotKnown(live))) return { kind: 'delayed' };
  const delays = trains.flatMap((live) => [live?.delayMinutes ?? 0, live?.arrivalDelayMinutes ?? 0]);
  const worst = Math.max(0, ...delays);
  if (worst > 0) return { kind: 'delay', minutes: worst };
  if (trains.some((live) => live?.status === 'Delayed')) return { kind: 'delayed' };
  const known = trains.length > 0 && trains.every((live) => live !== null && live.delayMinutes !== null);
  return known ? { kind: 'delay', minutes: 0 } : null;
}

/** When a train leaves by live data: "Expected 11:22, 2 min late", "Left
 * 11:20, on time" or, late by an unknown time, "Delayed". `null` when nothing
 * is known, or the train is cancelled. */
export function liveDepartureNote(leg: TrainLeg): string | null {
  const live = leg.live;
  if (!live || live.cancelled) return null;
  if (live.status === 'Delayed') return 'Delayed';
  const delay = live.delayMinutes;
  if (delay === null) return null;
  const time = clock(timetabled(leg, 'departure', leg.serviceDate) + delay);
  const lateness = delay > 0 ? `${delay} min late` : delay < 0 ? `${-delay} min early` : 'on time';
  return `${live.status === 'Departed' ? 'Left' : 'Expected'} ${time}, ${lateness}`;
}

/** `liveArrivalNote`, but nothing for a train late by an unknown time. */
export function arrivalNote(leg: TrainLeg): string | null {
  return leg.live && delayNotKnown(leg.live) ? null : liveArrivalNote(leg);
}

/** What the card of one train says of when it leaves and arrives, away from
 * the times: "Expected departure 11:22, 2 min late", "Expected arrival 12:11,
 * 9 min late". The badge has only the worst delay, so a train that leaves on
 * time but arrives late says both. */
export function directTrainNotes(itinerary: TripPlanItinerary, leg: TrainLeg): string[] {
  const live = leg.live;
  if (!live || live.cancelled) return [];
  const arrival = arrivalNote(leg)?.replace(/^Expected /, 'Expected arrival ');
  const running = live.status === 'Delayed' || Boolean(live.delayMinutes) || Boolean(live.arrivalDelayMinutes);
  // "May no longer work" takes the delay badge's place.
  if (!running && !mayNotWork(itinerary)) return [];
  const departure = liveDepartureNote(leg);
  const leaves =
    departure === 'Delayed'
      ? 'Departure delayed, new time not known'
      : (departure?.replace(/^Expected /, 'Expected departure ') ??
        `Booked departure ${clock(timetabled(leg, 'departure', leg.serviceDate))}`);
  return [leaves, ...(arrival ? [arrival] : [])];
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

export type TransferLeg = Extract<TripPlanLeg, { kind: 'transfer' }>;

/** A transfer's mode in a word. The feed's `METRO` is whichever of these runs
 * it, and the open legs name the line. */
function transferWord(leg: TransferLeg): string {
  switch (transferLegMode(leg).toUpperCase()) {
    case 'WALK':
      return 'walk';
    case 'TUBE':
      return 'Tube';
    case 'METRO':
      if (leg.operator === 'ds:DLR') return 'DLR';
      return leg.operator === 'ds:LONDON_TRAMS' || leg.operator === 'ds:METROLINK' ? 'tram' : 'metro';
    case 'BUS':
      return 'bus';
    case 'FERRY':
      return 'ferry';
    default:
      return 'transfer';
  }
}

/** A change within one station, which takes the traveller nowhere. */
export function staysPut(leg: TransferLeg): boolean {
  if (leg.originCrs !== null && leg.originCrs === leg.destinationCrs) return true;
  return leg.mode.toUpperCase() === 'TRANSFER' && !isCrossStationTransfer(leg);
}

/** "Tube to London Marylebone", or "Tube from" it. */
function transferPhrase(leg: TransferLeg, end: 'to' | 'from', nameOf: (code: string) => string): string {
  const [code, stop] = end === 'to' ? [leg.destinationCrs, leg.destinationStop] : [leg.originCrs, leg.originStop];
  if (code && isPlatformChange(leg, nameOf)) return `walk ${end} the platforms at ${nameOf(code)}`;
  const walk = leg.transitWalk;
  const walkStop = walk && (walk.network === 'tfl' ? walk.stop.name : `${walk.stop.name} tram stop`);
  const place = code ? nameOf(code) : (stop?.name ?? walkStop);
  return place ? `${transferWord(leg)} ${end} ${place}` : transferWord(leg);
}

/** How long a walk, Tube ride or other transfer takes. The api's `minutes`
 * for a walk to or from a tram stop hold the time to change trams too. */
export function moveMinutes(leg: TransferLeg): number {
  return leg.transitWalk?.walkMinutes ?? leg.minutes;
}

/** The time between getting off one train or tram and the next one leaving. */
export type ChangeTime =
  /** `was` is the timetable's, when a late train has cut it. */
  | { kind: 'time'; minutes: number; was: number | null }
  /** Only there because the next train is late too. */
  | { kind: 'ifNextLate'; minutes: number }
  /** Live data says there is too little or none. */
  | { kind: 'broken' }
  /** The train before is late by an unknown time. */
  | { kind: 'unknown' }
  /** Not worth giving: one of the two trains is cancelled, the journey
   * doesn't get this far as planned, or the two times don't add up. */
  | { kind: 'none' };

/** How long there is to change from `from` to `to`, by way of `moves`.
 *
 * It is never more than live data allows: a late arrival takes its minutes
 * off. What could still go away isn't counted, so neither an early arrival
 * nor a late departure adds any, and a change that works only because the
 * next train is late (`reliesOnLateDeparture`) says so.
 *
 * `unexplained` is the api's `liveFeasible: false` for a route on which it
 * doesn't say what is off. It names a change only on a next train that it has
 * live data for, so one onto any other, or onto a tram, is off when a late
 * train has cut its time. Not when plenty is left, whatever the station and
 * the traveller's `extraChangeMinutes` ask for: the api also answers `false`
 * for arriving after the time asked for, which breaks no change. */
export function changeTime(
  from: TimedLeg,
  to: TimedLeg,
  moves: readonly TransferLeg[],
  unexplained = false,
  extraChangeMinutes = 0,
): ChangeTime {
  const arriving = from.kind === 'train' ? from.live : null;
  const leaving = to.kind === 'train' ? to.live : null;
  if (arriving?.cancelled || leaving?.cancelled) return { kind: 'none' };
  const judged = leaving?.interchangeFeasible ?? null;
  if (judged === false) return { kind: 'broken' };
  const planned = timetabled(to, 'departure', from.serviceDate) - timetabled(from, 'arrival', from.serviceDate);
  const delay = Math.max(0, arriving?.arrivalDelayMinutes ?? arriving?.delayMinutes ?? 0);
  // The night the clocks go back can have the next train leave "before" this
  // one arrives.
  if (planned < 0) return { kind: 'none' };
  const minutes = planned - delay;
  const reliance = leaving?.reliesOnLateDeparture;
  const needed = moves.reduce((sum, leg) => sum + (staysPut(leg) ? 0 : moveMinutes(leg)), 0);
  const broken = reliance ? minutes + reliance.delayMinutes < 0 : minutes < 0 || (delay > 0 && minutes < needed);
  if (broken) return { kind: 'broken' };
  const byRoadOrWater = [from, to].filter((leg) => leg.kind === 'train' && isTimetableOnly(leg)).length;
  const most = needed + LONGEST_CHANGE + extraChangeMinutes + byRoadOrWater * ROAD_OR_WATER_CHANGE;
  if (unexplained && judged === null && delay > 0 && minutes <= most) return { kind: 'broken' };
  if (arriving && delayNotKnown(arriving)) return { kind: 'unknown' };
  if (reliance) return { kind: 'ifNextLate', minutes: minutes + reliance.delayMinutes };
  return { kind: 'time', minutes, was: delay > 0 ? planned : null };
}

/** Each change of the journey, from one timed leg to the next, with the
 * transfers between them. After a broken change or a cancelled train the
 * traveller isn't on the trains planned, so a later one has no time.
 * `extraChangeMinutes` is the answer's `appliedExtraChangeMinutes`. */
export function changeTimes(
  itinerary: TripPlanItinerary,
  extraChangeMinutes = 0,
): { time: ChangeTime; moves: TransferLeg[] }[] {
  const { legs } = itinerary;
  const explained = legs.some(
    (leg) => leg.kind === 'train' && (leg.live?.cancelled === true || leg.live?.interchangeFeasible === false),
  );
  const unexplained = itinerary.liveFeasible === false && !explained;
  const rides = legs.flatMap((leg, index) => (isTimedLeg(leg) ? [{ leg, index }] : []));
  let off = false;
  return rides.slice(0, -1).flatMap(({ leg, index }, ride) => {
    const next = rides[ride + 1];
    if (!next) return [];
    const moves = legs.slice(index + 1, next.index).filter((move): move is TransferLeg => !isTimedLeg(move));
    const time = changeTime(leg, next.leg, moves, unexplained, extraChangeMinutes);
    const given: ChangeTime = off && time.kind !== 'broken' ? { kind: 'none' } : time;
    off ||= time.kind === 'broken' || time.kind === 'none';
    return [{ time: given, moves }];
  });
}

/** A change's time after its place on the closed card: ", 13 min". Nothing
 * when it isn't known or the change is off: a badge says what is wrong. */
function changeTimeNote(time: ChangeTime): string {
  switch (time.kind) {
    case 'time':
      return `, ${durationLabel(time.minutes)}`;
    case 'ifNextLate':
      return `, ${durationLabel(time.minutes)} if the next train stays late`;
    case 'broken':
    case 'unknown':
    case 'none':
      return '';
  }
}

/** A change's time in the open legs, with what fills it: "43 min to change,
 * Tube about 17 min". */
export function changeTimeLabel(time: ChangeTime, moves: readonly TransferLeg[]): string {
  const ways = moves
    .filter((leg) => !staysPut(leg))
    .map((leg) => `, ${transferWord(leg)} about ${durationLabel(moveMinutes(leg))}`)
    .join('');
  switch (time.kind) {
    case 'time':
      return `${durationLabel(time.minutes)} to change${time.was === null ? '' : ` (was ${durationLabel(time.was)})`}${ways}`;
    case 'ifNextLate':
      return `${durationLabel(time.minutes)} to change if the next train stays late${ways}`;
    case 'broken':
      return `This change may no longer work${ways}`;
    case 'none':
      return `Change here${ways}`;
    case 'unknown':
      return `Time to change not known, as the train before is delayed${ways}`;
  }
}

/** Whether two names are of one place, one of them maybe without its town:
 * "Piccadilly" and "Manchester Piccadilly". */
function sameName(a: string, b: string): boolean {
  const spaced = (name: string) =>
    ` ${name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()}`;
  return spaced(a).endsWith(spaced(b)) || spaced(b).endsWith(spaced(a));
}

/** How to get from one train or tram to the next: "Tube to London Kings
 * Cross", or "walk" alone between a station and a tram stop of its name. */
function changePhrase(leg: TransferLeg, nameOf: (code: string) => string): string {
  const station = leg.originCrs ?? leg.destinationCrs;
  return leg.transitWalk && station && sameName(leg.transitWalk.stop.name, nameOf(station))
    ? transferWord(leg)
    : transferPhrase(leg, 'to', nameOf);
}

function sentence(phrases: string[]): string | null {
  const text = phrases.join(', ');
  return text === '' ? null : text.charAt(0).toUpperCase() + text.slice(1);
}

const RIDES: Partial<Record<string, string>> = {
  bus: 'bus',
  replacementBus: 'bus',
  ferry: 'ferry',
  tram: 'tram',
  tube: 'Tube',
  dlr: 'DLR',
};

/** What each leg rides, in a word: "walk" for a change within a station, and
 * "transfer" when it doesn't say. A ride that says no mode is a train. */
function legWord(leg: TripPlanLeg): string {
  if (leg.kind === 'transfer') return staysPut(leg) ? 'walk' : transferWord(leg);
  return RIDES[leg.serviceMode] ?? 'train';
}

const VEHICLES: Partial<Record<string, [one: string, more: string]>> = {
  bus: ['bus', 'buses'],
  ferry: ['ferry', 'ferries'],
  Tube: ['Tube train', 'Tube trains'],
  DLR: ['DLR train', 'DLR trains'],
  metro: ['metro train', 'metro trains'],
};

export interface ChangesBadge {
  /** "1 change", or "Direct" for one train or tram and nothing else. */
  label: string;
  /** One vehicle from end to end, walks aside. */
  single: boolean;
  /** "2 trains, 1 Tube train", when they aren't all trains. */
  vehicles?: string;
}

/** An itinerary's changes for its badge ([`countChanges`]). */
export function changesBadge(itinerary: TripPlanItinerary): ChangesBadge {
  // A Tube ride to or from a TfL stop can change trains on the way.
  const words = itinerary.legs.flatMap((leg) => {
    const word = legWord(leg);
    return leg.kind === 'transfer' && leg.access?.changeAt ? [word, word] : [word];
  });
  const { changes, single } = countChanges(words);
  const direct = itinerary.legs.length === 1 && itinerary.legs[0]?.kind !== 'transfer';
  const counts = new Map<string, number>();
  for (const word of words) {
    if (word !== 'walk' && word !== 'transfer') counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  const vehicles = [...counts].map(([word, n]) => {
    const [one, more] = VEHICLES[word] ?? [word, `${word}s`];
    return `${n} ${n === 1 ? one : more}`;
  });
  return {
    label: direct ? 'Direct' : changesLabel(changes),
    single,
    ...((counts.size > 1 || (changes > 0 && !counts.has('train'))) && { vehicles: vehicles.join(', ') }),
  };
}

export interface RouteNotes {
  /** "Tube to London Euston": how to reach the first train or tram, or the
   * whole route when it has neither. */
  start: string | null;
  /** "Change at Crewe, 8 min, then London Euston (Tube to London Kings
   * Cross), 43 min": where the traveller leaves one train or tram for the
   * next, how they get to it when it goes from somewhere else, and how long
   * they have ([`changeTimes`]). */
  changes: string | null;
  /** "Tube from London Marylebone": what is left after the last one. */
  end: string | null;
}

/** Where the journey changes and every walk, Tube ride and other transfer
 * between two places, in a few words. */
export function routeNotes(
  itinerary: TripPlanItinerary,
  nameOf: (code: string) => string,
  extraChangeMinutes = 0,
): RouteNotes {
  const { legs } = itinerary;
  const moves = (from: number, to?: number) =>
    legs.slice(from, to).filter((leg): leg is TransferLeg => leg.kind === 'transfer' && !staysPut(leg));
  const rides = legs.flatMap((leg, index) => (isTimedLeg(leg) ? [{ leg, index }] : []));
  const last = rides.at(-1);
  const times = changeTimes(itinerary, extraChangeMinutes);
  const changes = rides.slice(0, -1).flatMap(({ leg, index }, ride) => {
    const next = rides[ride + 1];
    if (!next) return [];
    const transfers = moves(index + 1, next.index);
    const change = times[ride];
    const time = change ? changeTimeNote(change.time) : '';
    // A train with no station code ends where the transfer after it starts.
    const code = leg.destinationCrs ?? transfers[0]?.originCrs;
    const place = leg.kind === 'transit' ? leg.destinationStop.name : code && nameOf(code);
    // Two platforms of one station are one place to change at.
    const ways = transfers
      .filter((transfer) => !isPlatformChange(transfer, nameOf))
      .map((transfer) => changePhrase(transfer, nameOf));
    if (ways.length === 0) return place ? [`${place}${time}`] : [];
    return [`${place || 'another station'} (${ways.join(', ')})${time}`];
  });
  return {
    start: sentence(moves(0, rides[0]?.index).map((leg) => transferPhrase(leg, 'to', nameOf))),
    changes: changes.length > 0 ? `Change at ${changes.join(', then ')}` : null,
    end: last ? sentence(moves(last.index + 1).map((leg) => transferPhrase(leg, 'from', nameOf))) : null,
  };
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
