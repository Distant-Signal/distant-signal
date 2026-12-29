import type { Dayjs } from 'dayjs';
import { departureTimes } from './departureSummary';
import { timetableInstant } from './londonWallClock';
import { isCrossStationTransfer, transferLegMode, transferLineName, withStationWalks } from './displayLabels';
import { isTiplocCode, stationLabel } from './stationLabel';
import { canHaveStopId } from './untrackedLeg';
import { labelPlaceEnds, RAIL_PLACE, stopPlaceKind } from './placeKinds';
import type { ReplanResult, TransitMode, TripPlanItinerary, TripPlanLeg, TripPlanTransitLeg } from './types';

type TrainLeg = Extract<TripPlanLeg, { kind: 'train' }>;
type TransferLeg = Extract<TripPlanLeg, { kind: 'transfer' }>;
/** A leg with its own times: a train, or a tram (or its replacement bus). */
type TimedLeg = TrainLeg | TripPlanTransitLeg;

/** One leg of a `POST /Journeys/itinerary` body: a train leg, as before,
 * or (spec 2026-10-20 §2, follow-up) an untracked leg for a planner
 * transfer such as a cross-London Tube ride. Narrower than the api's flat
 * `ItineraryLegRequest`, which it must satisfy (`PlanTripFlow` checks the
 * body): a train leg must leave out the untracked fields, so a body hashes
 * as it did before untracked legs. */
export type ItineraryLegBody =
  | {
      trainUid: string;
      serviceDate: string;
      originCrs?: string;
      destinationCrs?: string;
      /** The timetabled times at both stations, so the api keeps the calls
       * planned on a train that calls at one of them twice. */
      bookedDeparture?: string;
      bookedArrival?: string;
    }
  | {
      kind: 'untracked';
      transitMode: TransitMode;
      originName?: string;
      destinationName?: string;
      lineName?: string;
      originStopId?: string;
      destinationStopId?: string;
      plannedDeparture: string;
      plannedArrival: string;
      /** A timetabled ride's network, line and headsign (DS-237), so the
       * journey page finds it in the network's timetable. */
      transitNetwork?: string;
      transitLineId?: string;
      headsign?: string;
    };

/** What an untracked leg takes from a transfer: its mode, place names,
 * line where the planner knows it and, for a Tube or metro transfer, the
 * TfL stops at each end. */
export interface TransferAsUntracked {
  transitMode: TransitMode;
  originName?: string;
  destinationName?: string;
  lineName?: string;
  originStopId?: string;
  destinationStopId?: string;
}

const TRANSFER_MODES: Record<string, TransitMode> = {
  WALK: 'walk',
  TUBE: 'tube',
  METRO: 'metro',
  BUS: 'bus',
  FERRY: 'ferry',
};

/** A `TRANSFER` link's mode: `tube` when it joins two different stations
 * and is a known Tube hop (`transferLegMode`), `transfer` for any other
 * between two stations, `undefined` for a change within one station (both
 * ends the same code, or neither known). */
function crossStationTransferMode(leg: TransferLeg): TransitMode | undefined {
  if (!isCrossStationTransfer(leg)) return undefined;
  return transferLegMode(leg) === 'TUBE' ? 'tube' : 'transfer';
}

/** The ONE place a planner transfer becomes an untracked leg's mode and
 * place names: the fixed-link mode (WALK, TUBE, ...) as a journey mode, and
 * each end's station name (else its code). Where `/Trips/plan` names the
 * TfL stop at an end (`originStop`/`destinationStop`, on TUBE and METRO
 * transfers; docs/superpowers/specs/2026-10-20-tfl-stop-lookup-design.md
 * §5), that end is the stop: its name and its id. The transfer's `line`
 * (2026-10-21) is the leg's line name, as people write it ("Victoria
 * line"). A `TRANSFER` link between two different stations (Euston to
 * Victoria, 19 minutes: often a Tube hop the link doesn't say is one) is a
 * `transfer` leg; `null` for a `TRANSFER` within one station (the same
 * code at both ends, its minutes only the interchange time), which isn't a
 * journey of its own. */
export function transferAsUntracked(
  leg: TransferLeg,
  nameFor: (code: string) => string | undefined,
): TransferAsUntracked | null {
  const transitMode = TRANSFER_MODES[leg.mode.toUpperCase()] ?? crossStationTransferMode(leg);
  if (transitMode === undefined) return null;
  // Two platforms of one station, which can have a code each, are told apart
  // by them: "London St Pancras International (SPL)" to "... (STP)".
  const place = (code: string | null) => {
    if (!code || isTiplocCode(code)) return undefined;
    const name = nameFor(code);
    const other = code === leg.originCrs ? leg.destinationCrs : leg.originCrs;
    return name && other && other !== code && nameFor(other) === name ? stationLabel(code, name) : (name ?? code);
  };
  // A walk to or from a tram stop (transit trip planning §8.1) names the
  // stop at its tram end, which has no station code.
  const walk = leg.transitWalk;
  const originTram = walk && !walk.towardsStop ? walk.stop : undefined;
  const destinationTram = walk?.towardsStop ? walk.stop : undefined;
  const end = (stop: { id: string; name: string; modes?: string[] } | undefined, code: string | null) => {
    if (stop) return { name: stop.name, kind: stopPlaceKind(stop) };
    const name = place(code);
    return name === undefined ? undefined : { name, kind: isTiplocCode(code) ? undefined : RAIL_PLACE };
  };
  const origin = end(leg.originStop ?? originTram, leg.originCrs);
  const destination = end(leg.destinationStop ?? destinationTram, leg.destinationCrs);
  // Each end says what kind of station it is where the two would otherwise
  // read alike, or, on a walk or transfer, are different kinds (DS-239): "Vauxhall (National Rail)
  // to Vauxhall (Tube)", "London Euston to Euston (Tube)". The names carry
  // it: a walk keeps no stop id to tell it later.
  const [originName, destinationName] =
    origin && destination
      ? labelPlaceEnds(origin, destination, { onlyWhenAlike: transitMode !== 'walk' && transitMode !== 'transfer' })
      : [origin?.name, destination?.name];
  // Each end's stop id only where the leg's mode can have one: a walk to a
  // Tube or tram stop is named after the stop, but the api refuses its id
  // on a walk ("Only a tube, dlr, tram, metro leg can have a stop id.").
  const stopId = (id: string | undefined) => (id && canHaveStopId(transitMode, id) ? id : undefined);
  const originStopId = stopId(leg.originStop?.id ?? originTram?.id);
  const destinationStopId = stopId(leg.destinationStop?.id ?? destinationTram?.id);
  const lineName = transferLineName(transferLegMode(leg), leg.line);
  return {
    transitMode,
    ...(originName ? { originName } : {}),
    ...(destinationName ? { destinationName } : {}),
    ...(lineName ? { lineName } : {}),
    ...(originStopId ? { originStopId } : {}),
    ...(destinationStopId ? { destinationStopId } : {}),
  };
}

/** A train leg's departure from its boarding call or arrival at its
 * alighting call, as a UTC instant: the PUBLIC time the planner planned on
 * (`schedule_query::Connection`'s times are public, falling back to
 * working), with its own day offset, falling back to the working time and
 * its offset only when the leg has no public time. On its service date. */
function trainInstant(leg: TrainLeg, end: 'departure' | 'arrival'): Dayjs | null {
  const publicTime = end === 'departure' ? leg.publicDeparture : leg.publicArrival;
  const publicOffset = end === 'departure' ? leg.publicDepartureDayOffset : leg.publicArrivalDayOffset;
  const [time, offset] = publicTime
    ? [publicTime, publicOffset ?? 0]
    : end === 'departure'
      ? [leg.scheduledDeparture, leg.departureDayOffset]
      : [leg.scheduledArrival, leg.arrivalDayOffset];
  return timetableInstant(leg.serviceDate, time, offset);
}

/** A transit leg's departure or arrival as a UTC instant: its own
 * scheduled time, with its day offset, on its service date. */
function transitInstant(leg: TripPlanTransitLeg, end: 'departure' | 'arrival'): Dayjs | null {
  const [time, offset] =
    end === 'departure'
      ? [leg.scheduledDeparture, leg.departureDayOffset]
      : [leg.scheduledArrival, leg.arrivalDayOffset];
  return timetableInstant(leg.serviceDate, time, offset);
}

function timedInstant(leg: TimedLeg, end: 'departure' | 'arrival'): Dayjs | null {
  return leg.kind === 'train' ? trainInstant(leg, end) : transitInstant(leg, end);
}

/** A transit leg's mode as an untracked leg's: a replacement bus is a bus,
 * the TfL network's Tube and DLR rides are themselves. */
const TRANSIT_LEG_MODES: Partial<Record<string, TransitMode>> = {
  replacementBus: 'bus',
  tube: 'tube',
  dlr: 'dlr',
  tram: 'tram',
};

/** A tram ride (transit trip planning §11.2) as an untracked leg: a tram,
 * or a bus for a replacement bus, its line, its stations by name and id,
 * and its own scheduled times. */
function transitAsUntracked(leg: TripPlanTransitLeg): ItineraryLegBody | null {
  const departure = transitInstant(leg, 'departure');
  const arrival = transitInstant(leg, 'arrival');
  if (departure === null || arrival === null) return null;
  const lineName = leg.line?.name;
  const transitMode = TRANSIT_LEG_MODES[leg.serviceMode] ?? 'tram';
  const originStopId = leg.originStop.id;
  const destinationStopId = leg.destinationStop.id;
  return {
    kind: 'untracked',
    transitMode,
    originName: leg.originStop.name,
    destinationName: leg.destinationStop.name,
    ...(lineName ? { lineName } : {}),
    // A replacement bus between TfL stations has no stop ids to send.
    ...(canHaveStopId(transitMode, originStopId) ? { originStopId } : {}),
    ...(canHaveStopId(transitMode, destinationStopId) ? { destinationStopId } : {}),
    plannedDeparture: departure.toISOString(),
    plannedArrival: arrival.toISOString(),
    ...timetabledRide(leg, transitMode),
  };
}

/** The network ride a transit leg is (DS-237): its network, its line's
 * local id (`tfl:victoria` to `victoria`) and its headsign, so the
 * journey page can find it in the network's timetable. None for a
 * replacement bus (no line) or a ride without both stop ids. */
function timetabledRide(
  leg: TripPlanTransitLeg,
  transitMode: TransitMode,
): { transitNetwork: string; transitLineId: string; headsign?: string } | Record<string, never> {
  const prefix = `${leg.network}:`;
  if (leg.serviceMode === 'replacementBus' || !leg.line?.id.startsWith(prefix)) return {};
  if (!canHaveStopId(transitMode, leg.originStop.id) || !canHaveStopId(transitMode, leg.destinationStop.id)) {
    return {};
  }
  return {
    transitNetwork: leg.network,
    transitLineId: leg.line.id.slice(prefix.length),
    ...(leg.headsign ? { headsign: leg.headsign } : {}),
  };
}

/** The rides that make a route worth saving without a train, as `POST
 * /Journeys/itinerary` checks it (DS-1195): walks, buses, ferries and the
 * planner's generic metro alone are a `400`. */
const RIDE_MODES: readonly TransitMode[] = ['tube', 'dlr', 'tram'];

/** Why the chosen itineraries (one card's, or a whole trip's) can't be
 * saved, in words for the visitor; `null` when they can. Read from the legs
 * that would be sent, so a Tube link with nothing to time it by, which
 * `itineraryLegsForSaving` leaves out, is refused too. Either can still be
 * added by hand, with its times. */
export function saveRefusal(itineraries: TripPlanItinerary[]): string | null {
  const isRide = (mode: TransitMode | undefined) => mode !== undefined && RIDE_MODES.includes(mode);
  const noNames = () => undefined;
  const saved = itineraryLegsForSaving(itineraries, noNames);
  if (saved.some((leg) => 'trainUid' in leg || isRide(leg.transitMode))) return null;
  const untimedRide = itineraries
    .flatMap((itinerary) => itinerary.legs)
    .some((leg) => leg.kind === 'transfer' && isRide(transferAsUntracked(leg, noNames)?.transitMode));
  return untimedRide
    ? 'This route has no set times, so it can\'t be saved from a plan. Add it under "Tube, bus or walk" instead.'
    : 'This route has no train, Tube, DLR or tram, so it can\'t be saved from a plan. Add it under "Tube, bus or walk" instead.';
}

/** A chosen route by its first ride with a time, whatever comes before it (a
 * walk, a Tube link) and whichever part of the trip it is in, and when the
 * whole trip arrives, as two routes can start on the same train: "the 10:15
 * from London Euston, arriving 12:05". A station with no known name is left
 * out. Every route that can be saved has such a ride ([`saveRefusal`]). */
export function chosenRouteName(
  itineraries: TripPlanItinerary[],
  nameFor: (code: string) => string | undefined,
): string {
  const [part] = itineraries;
  const legs = itineraries.flatMap((itinerary) => itinerary.legs);
  const first = legs.find((leg) => leg.kind !== 'transfer');
  if (!part || !first) return 'the route';
  const time = (first.kind === 'train' && first.publicDeparture) || first.scheduledDeparture;
  const from =
    first.kind === 'transit' ? first.originStop.name : first.originCrs ? nameFor(first.originCrs) : undefined;
  const { arrives } = departureTimes({ ...part, legs });
  return `the ${time.slice(0, 5)}${from ? ` from ${from}` : ''}${arrives ? `, arriving ${arrives}` : ''}`;
}

/** A ride by its line and where it starts: "Victoria line from King's Cross
 * St. Pancras", or, with `noun`, "Victoria line ride from ...". */
function rideName(leg: Extract<ItineraryLegBody, { kind: 'untracked' }>, noun = ''): string {
  const line = transferLineName(leg.transitMode, leg.lineName) ?? RIDE_WORDS[leg.transitMode] ?? leg.transitMode;
  return `${line}${noun}${leg.originName ? ` from ${leg.originName}` : ''}`;
}

const RIDE_WORDS: Partial<Record<TransitMode, string>> = { tube: 'Tube', dlr: 'DLR' };

/** What to say about rides saved without their timetable link
 * (`timetableNotSaved`), each named from the legs `sent`, whose order the
 * answer keeps; `null` when there are none. Named, not numbered: the journey
 * page folds walks away and leaves them out of its numbers. The reason is left
 * out: whichever it is, that page shows the same. */
export function timetableNotSavedNote(
  sent: readonly ItineraryLegBody[],
  saved: readonly { timetableNotSaved?: unknown }[],
): string | null {
  const rides = sent.flatMap((leg, index) => ('kind' in leg && saved[index]?.timetableNotSaved ? [leg] : []));
  const [first] = rides;
  if (!first) return null;
  if (rides.length === 1) {
    return `We couldn't find your ${rideName(first, ' ride')} in the timetable, so we can only show the times you planned for it.`;
  }
  const names = rides.map((ride) => rideName(ride));
  // A comma before "and" as well: a stop's name can have one in it.
  const list = `${names.slice(0, -1).join(', ')}, and ${names.at(-1)}`;
  return `We couldn't find these rides in the timetable, so we can only show the times you planned for them: ${list}.`;
}

/** [`timetableNotSavedNote`] for a move, whose answer names those legs by id. */
export function movedWithoutTimetableNote(
  sent: readonly ItineraryLegBody[],
  moved: Pick<ReplanResult, 'newLegPublicIds' | 'timetableNotSaved'>,
): string | null {
  const missing = new Map(moved.timetableNotSaved?.map((leg) => [leg.legPublicId, leg.reason]));
  return timetableNotSavedNote(
    sent,
    moved.newLegPublicIds.map((id) => ({ timetableNotSaved: missing.get(id) })),
  );
}

/** Every leg of the chosen itineraries to save, in order: the train legs
 * `trainLegsForTracking` (lib/tripPlan.ts) would pick (a train ridden
 * through a waypoint stays one leg), with each Tube, walk, bus or ferry transfer between them as an
 * untracked leg. A transfer starts when the train before it arrives (the
 * planner walks straight off it; public time, else working), or when the
 * transfer before it ends, and lasts its minutes; one with no train
 * before it ends when the next train leaves (less any transfers after it). A transfer with neither, or a
 * change within a station, is left out. A tram ride is an untracked leg
 * with its own scheduled times, and times the transfers next to it as a
 * train does. */
export function itineraryLegsForSaving(
  itineraries: TripPlanItinerary[],
  nameFor: (code: string) => string | undefined,
): ItineraryLegBody[] {
  // The same merge as `trainLegsForTracking`: a segment that rides on in
  // the previous segment's train extends that leg instead of adding one.
  const sequence: TripPlanLeg[] = [];
  for (const itinerary of itineraries) {
    itinerary.legs.forEach((leg, index) => {
      const previous = sequence.at(-1);
      if (
        leg.kind === 'train' &&
        index === 0 &&
        itinerary.continuesPreviousTrain &&
        previous?.kind === 'train' &&
        previous.trainUid === leg.trainUid &&
        previous.serviceDate === leg.serviceDate
      ) {
        sequence[sequence.length - 1] = {
          ...previous,
          destinationCrs: leg.destinationCrs,
          scheduledArrival: leg.scheduledArrival,
          arrivalDayOffset: leg.arrivalDayOffset,
          publicArrival: leg.publicArrival,
          publicArrivalDayOffset: leg.publicArrivalDayOffset,
          bookedArrivalPlatform: leg.bookedArrivalPlatform,
        };
        return;
      }
      // A Tube hop's walks to and from its Tube stations are legs of
      // their own (2026-11-02), timed in turn like any transfers in a row.
      if (leg.kind === 'transfer') sequence.push(...withStationWalks(leg));
      else sequence.push(leg);
    });
  }

  const legs: ItineraryLegBody[] = [];
  sequence.forEach((leg, index) => {
    if (leg.kind === 'train') {
      const originCrs = leg.originCrs && !isTiplocCode(leg.originCrs) ? leg.originCrs : null;
      const destinationCrs = leg.destinationCrs && !isTiplocCode(leg.destinationCrs) ? leg.destinationCrs : null;
      // The api takes the times only with both stations. Both are sent or
      // neither: one alone can't always tell two calls apart.
      const departs = originCrs && destinationCrs ? trainInstant(leg, 'departure') : null;
      const arrives = originCrs && destinationCrs ? trainInstant(leg, 'arrival') : null;
      legs.push({
        trainUid: leg.trainUid,
        serviceDate: leg.serviceDate,
        ...(originCrs ? { originCrs } : {}),
        ...(destinationCrs ? { destinationCrs } : {}),
        ...(departs && arrives ? { bookedDeparture: departs.toISOString(), bookedArrival: arrives.toISOString() } : {}),
      });
      return;
    }
    if (leg.kind === 'transit') {
      const untracked = transitAsUntracked(leg);
      if (untracked !== null) legs.push(untracked);
      return;
    }
    const untracked = transferAsUntracked(leg, nameFor);
    if (untracked === null) return;
    const timed = (l: TripPlanLeg) => l.kind !== 'transfer';
    const beforeIndex = sequence.findLastIndex((l, i) => i < index && timed(l));
    const afterIndex = sequence.findIndex((l, i) => i > index && timed(l));
    const before = beforeIndex >= 0 ? (sequence[beforeIndex] as TimedLeg) : undefined;
    const after = afterIndex >= 0 ? (sequence[afterIndex] as TimedLeg) : undefined;
    const minutes = Math.max(leg.minutes, 0);
    // Transfers in a row (the Northern line, then the Victoria line) follow
    // one another: each starts when the one before it ends.
    const transferMinutes = (from: number, to: number) =>
      sequence.slice(from, to).reduce((sum, l) => sum + (l.kind === 'transfer' ? Math.max(l.minutes, 0) : 0), 0);
    let departure: Dayjs | null = null;
    if (before)
      departure = timedInstant(before, 'arrival')?.add(transferMinutes(beforeIndex + 1, index), 'minute') ?? null;
    else if (after)
      departure = timedInstant(after, 'departure')?.subtract(transferMinutes(index, afterIndex), 'minute') ?? null;
    if (departure === null) return;
    legs.push({
      kind: 'untracked',
      ...untracked,
      plannedDeparture: departure.toISOString(),
      plannedArrival: departure.add(minutes, 'minute').toISOString(),
    });
  });
  return legs;
}
