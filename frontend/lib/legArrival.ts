import { formatTime } from './dateFormat';

/** What the journey page knows of a leg the passenger has got to the end of
 * (`arrivedAtDestination`, DS-952): the delay there, which is final, and
 * when the arrival was reported (`null` when it was inferred). */
export interface LegArrival {
  delayMinutes: number | null;
  arrivedAt: string | null;
}

/** "Arrived 3 min early at 14:02", "Arrived 12 min late", "Arrived on time"
 * or, with no delay recorded, "Arrived". The time is London's, formatted
 * from the api's timestamp, so server and browser render the same. */
export function legArrivalLabel({ delayMinutes, arrivedAt }: LegArrival): string {
  let text = 'Arrived';
  if (delayMinutes !== null) {
    if (delayMinutes > 0) text += ` ${delayMinutes} min late`;
    else if (delayMinutes < 0) text += ` ${-delayMinutes} min early`;
    else text += ' on time';
  }
  return arrivedAt ? `${text} at ${formatTime(arrivedAt)}` : text;
}
