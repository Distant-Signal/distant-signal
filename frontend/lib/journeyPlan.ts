import type { ItineraryLegBody } from './tripPlanSave';
import type { JourneyDetail, TransitMode } from './types';

type Legs = JourneyDetail['legs'];

const instant = (time: string | null | undefined) => (time ? Date.parse(time) : null);

const trainPart = (uid: string, date: string, origin: string | null | undefined, destination: string | null) => [
  uid,
  date,
  origin ?? null,
  destination,
];

/** A ride or walk. Not its stop ids, network, line id or headsign: the api
 * leaves them out of a ride it can't find in the timetable as it saves it, and
 * keeps the names as sent. */
const ridePart = (ride: {
  transitMode: TransitMode | null;
  originName?: string | null;
  destinationName?: string | null;
  lineName?: string | null;
  plannedDeparture: string | null;
  plannedArrival: string | null;
}) => [
  ride.transitMode,
  ...[ride.originName, ride.destinationName, ride.lineName].map((name) => name?.trim() || null),
  instant(ride.plannedDeparture),
  instant(ride.plannedArrival),
];

/** What a journey's legs are, as text to compare: its trains with their days
 * and stations, a search's times and filters, and the rides and walks. Not how
 * a train is running, which each refresh changes. */
export function journeyPlan(legs: Legs): string {
  return JSON.stringify(
    legs.map((leg) => {
      if (leg.kind !== 'train') return ridePart(leg);
      const uid = leg.trackedTrainState?.trainUid;
      if (uid) return trainPart(uid, leg.serviceDate, leg.originCrs, leg.destinationCrs);
      const { serviceDate, originCrs, destinationCrs, departAfter, departBefore, arriveAfter, arriveBefore } = leg;
      const times = [departAfter, departBefore, arriveAfter, arriveBefore];
      return [serviceDate, originCrs, destinationCrs, times, leg.searchFilters];
    }),
  );
}

/** [`journeyPlan`] of the journey that a move to `legs` leaves. */
export function movedPlan(legs: readonly ItineraryLegBody[]): string {
  return JSON.stringify(
    legs.map((leg) =>
      'kind' in leg
        ? ridePart(leg)
        : trainPart(leg.trainUid, leg.serviceDate, leg.originCrs, leg.destinationCrs ?? null),
    ),
  );
}

/** Whether the journey still has the legs that a change to it made. A change
 * sent again gets its first answer, even when the journey was changed since.
 * Throws when it can't tell. */
export async function journeyHasLegs(journeyId: string, legPublicIds: readonly string[]): Promise<boolean> {
  const response = await fetch(`/api/Journeys/${journeyId}`);
  if (!response.ok) throw new Error(`the journey answered ${response.status}`);
  const { legs } = (await response.json()) as Pick<JourneyDetail, 'legs'>;
  const now = new Set(legs.map((leg) => leg.publicId));
  return legPublicIds.every((id) => now.has(id));
}
