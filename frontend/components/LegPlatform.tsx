import type { TimedLeg } from '@/lib/departureSummary';
import { PlatformBadge } from './PlatformBadge';

/** The platform a planned train leaves from or arrives at: the one a live
 * board shows, which the api has only where the train is boarded, else the
 * timetable's. None for a cancelled train, not even struck through: the api
 * also calls one cancelled that still calls here but not where the traveller
 * gets off, and doesn't say which it is. */
export function LegPlatform({ leg, end }: { leg: TimedLeg; end: 'departure' | 'arrival' }) {
  if (leg.kind !== 'train' || leg.live?.cancelled) return null;
  const booked = end === 'departure' ? leg.bookedDeparturePlatform : leg.bookedArrivalPlatform;
  const live = end === 'departure' ? (leg.live?.platform ?? null) : null;
  return (
    <PlatformBadge
      platform={live}
      plannedPlatform={booked}
      platformChanged={live !== null && booked !== null && live !== booked}
      bookedPlatform={booked}
      platformBasis={live === null ? 'booked' : null}
    />
  );
}
