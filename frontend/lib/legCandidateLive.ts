/**
 * The expected times a journey-leg candidate row adds to its booked ones.
 *
 * The api gives a candidate the train's live state (`live`): its delay in
 * minutes as of its last report, not a forecast for this leg's stations. So
 * the expected times here are the booked ones moved by that delay, and the
 * row says "Expected". A cancelled train, one with no delay figure and one
 * on time add nothing: the row's status already says so.
 */
import type { ServiceLiveState } from './serviceStatus';

const DAY_MINUTES = 24 * 60;

/** `HH:MM` moved by `delayMinutes`, with the whole days it crossed
 * (negative for an early train before midnight). `null` for a time that
 * is not `HH:MM`. */
export function shiftClock(clock: string, delayMinutes: number): { clock: string; days: number } | null {
  const match = /^(\d{2}):(\d{2})/.exec(clock);
  if (!match) return null;
  const total = Number(match[1]) * 60 + Number(match[2]) + delayMinutes;
  const days = Math.floor(total / DAY_MINUTES);
  const minute = total - days * DAY_MINUTES;
  const pad = (n: number) => String(n).padStart(2, '0');
  return { clock: `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`, days };
}

/** The dimmed "Expected 12:05, arriving 12:50" text of a running late or
 * early candidate, or `undefined` when there is nothing to add. `arrival`
 * is the booked arrival at the leg's destination. A shifted arrival that
 * crosses midnight says "next day". */
export function expectedTimesText(
  live: Pick<ServiceLiveState, 'delayMinutes' | 'cancelled' | 'status'> | null | undefined,
  departure: string | null,
  arrival: string | undefined,
  arrivalDayOffset = 0,
): string | undefined {
  if (!live || live.cancelled || live.status === 'cancelled') return undefined;
  const delay = live.delayMinutes;
  if (delay === null || delay === 0) return undefined;
  const parts: string[] = [];
  const left = departure ? shiftClock(departure, delay) : null;
  if (left) parts.push(`Expected ${left.clock}`);
  const arrived = arrival ? shiftClock(arrival, delay) : null;
  if (arrived) {
    parts.push(
      `${left ? 'arriving' : 'Expected arrival'} ${arrived.clock}${arrivalDayOffset + arrived.days > 0 ? ' next day' : ''}`,
    );
  }
  return parts.length > 0 ? parts.join(', ') : undefined;
}

/** The least predicted lateness worth a note: below it the guess is no
 * more use than the booked time. */
const MIN_PREDICTED_LATE_MINUTES = 5;

/** The hedged note for a train that has not started yet but whose incoming
 * working is running behind (`predictedStart`, DS-127), or `undefined`.
 *
 * Only medium and high confidence with at least five minutes; the minutes
 * only at high. Worded as a possibility, never as "expected" or "delayed",
 * so it cannot be read as Darwin's forecast. Nothing for a row with a live
 * delay of its own, which already says how late it is. */
export function predictedStartHint(
  prediction: { lateMinutes: number | null; confidence: 'low' | 'medium' | 'high' } | null | undefined,
  live: Pick<ServiceLiveState, 'delayMinutes' | 'cancelled' | 'status'> | null | undefined,
): string | undefined {
  if (!prediction || prediction.confidence === 'low') return undefined;
  if (prediction.lateMinutes === null || prediction.lateMinutes < MIN_PREDICTED_LATE_MINUTES) return undefined;
  if (live && (live.cancelled || live.status === 'cancelled' || (live.delayMinutes ?? 0) !== 0)) return undefined;
  const how =
    prediction.confidence === 'high' ? `Might start about ${prediction.lateMinutes} min late` : 'Might start late';
  return `${how}: the train working this service is running behind`;
}
