import { formatTime } from './dateFormat';
import type { DelayBasis, JourneyStop } from './types';

/** What the journey page knows of a leg the passenger has got to the end of
 * (`arrivedAtDestination`, DS-952): the delay there, which is final, and
 * when the arrival was reported (`null` when it was inferred). */
export interface LegArrival {
  delayMinutes: number | null;
  arrivedAt: string | null;
  /** The leg's destination, named, so the arrival is not read as the
   * train's (it may run on, or have been pinned further on). */
  placeName?: string | null | undefined;
  /** The public arrival time the delay is against, when known. */
  dueAt?: string | null | undefined;
  /** What `delayMinutes` was measured against (`TrackedTrainState.delayBasis`). */
  delayBasis?: DelayBasis | null | undefined;
}

/** The booked arrival to name beside the arrival, or `null` when it cannot
 * honestly be shown: the delay is not against a public time (so "due" would
 * be a time the delay was not measured from), or the two do not agree to
 * the shown minutes (the api's delay and this page's clock times come from
 * different sources and round differently). A line that read "arrived 13:53,
 * due 13:56, 2 min early" would be wrong by one. The page takes the due time
 * from the first visit of a stop a train calls at twice, while the api's
 * delay may come from the latest arrival there (api-side follow-up). */
export function consistentDueAt(
  { delayMinutes, arrivedAt, delayBasis }: Pick<LegArrival, 'delayMinutes' | 'arrivedAt' | 'delayBasis'>,
  dueAt: string | null | undefined,
): string | null {
  if (!dueAt || !arrivedAt || delayMinutes === null) return null;
  if (delayBasis !== 'public' && delayBasis !== 'publicSchedule') return null;
  // The minutes the line shows (`formatTime` drops the seconds), exactly: a
  // line that reads 13:53 and 13:56 may only say 3 min early.
  const shown = Math.floor(new Date(arrivedAt).getTime() / 60000) - Math.floor(new Date(dueAt).getTime() / 60000);
  return shown === delayMinutes ? dueAt : null;
}

/** "Arrived 3 min early at 14:02", "Arrived 12 min late", "Arrived on time"
 * or, with no delay recorded, "Arrived". The time is London's, formatted
 * from the api's timestamp, so server and browser render the same.
 *
 * With the leg's destination named and the arrival reported it says which
 * time it means, an arrival, and against which one: "Arrived 13:53, due
 * 13:56, 3 min early at Milton Keynes Central". A station list shows a
 * stop's departure, so an arrival time alone reads as a different figure
 * from it. With no reported arrival (the leg is known from a departure, or
 * settled data) it keeps the generic wording and names no stop: there is no
 * arrival to be explicit about. */
export function legArrivalLabel({ delayMinutes, arrivedAt, placeName, dueAt }: LegArrival): string {
  let how = '';
  if (delayMinutes !== null) {
    if (delayMinutes > 0) how = `${delayMinutes} min late`;
    else if (delayMinutes < 0) how = `${-delayMinutes} min early`;
    else how = 'on time';
  }
  if (placeName && arrivedAt) {
    const parts = [`Arrived ${formatTime(arrivedAt)}`];
    if (dueAt) parts.push(`due ${formatTime(dueAt)}`);
    if (how) parts.push(how);
    return `${parts.join(', ')} at ${placeName}`;
  }
  const text = how ? `Arrived ${how}` : 'Arrived';
  return arrivedAt ? `${text} at ${formatTime(arrivedAt)}` : text;
}

/** What the train did after the passenger got off, as muted context: it
 * went on to its last stop, somewhere other than the leg's destination,
 * and reported arriving there off the timetable ("The train then reached
 * Stafford 29 min late."). `null` when the train has not reported its last
 * stop yet (a forecast is not said), arrived on time, ended where the leg
 * did, or has no stops. */
export function trainRanOnNote(
  stops: readonly JourneyStop[] | null | undefined,
  legDestinationCrs: string | null | undefined,
): string | null {
  const last = stops?.at(-1);
  if (!last || !legDestinationCrs || !last.crs) return null;
  if (last.crs.toUpperCase() === legDestinationCrs.toUpperCase()) return null;
  if (last.actualArrival === null || last.delayMinutes === null || last.delayMinutes === 0) return null;
  const by = last.delayMinutes > 0 ? `${last.delayMinutes} min late` : `${-last.delayMinutes} min early`;
  return `The train then reached ${last.name ?? last.crs} ${by}.`;
}

/** The same stop's departure, as muted context under the arrival: the stop
 * list shows a through stop by its departure, so this says it ("The train
 * left Milton Keynes Central at 14:04, 1 min late."). `null` when the train
 * has not reported leaving, the stop has no delay, or its delay is against
 * the working timetable (a set-down-only stop's departure has no public
 * time, so the figure would not be the one a passenger can see). */
export function trainLeftNote(stop: JourneyStop | null | undefined): string | null {
  if (stop?.actualDeparture == null || stop.delayMinutes === null || stop.delayBasis === 'working') return null;
  const how =
    stop.delayMinutes > 0
      ? `${stop.delayMinutes} min late`
      : stop.delayMinutes < 0
        ? `${-stop.delayMinutes} min early`
        : 'on time';
  return `The train left ${stop.name ?? stop.crs ?? 'there'} at ${formatTime(stop.actualDeparture)}, ${how}.`;
}
