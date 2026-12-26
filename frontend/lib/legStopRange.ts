import { isPassingPoint, stopDisplayArrival } from './stopTimes';
import type { JourneyLegDetail, JourneyStop } from './types';

/** The stops of one journey leg within its train's calling pattern: the
 * indices (inclusive) of the stop the traveller boards at and the stop
 * they alight at. */
export interface LegStopRange {
  start: number;
  end: number;
}

/** Where the train is relative to a leg: not yet at the boarding stop,
 * somewhere on the leg, or at or past the alighting stop. */
export type LegPhase = 'before' | 'on' | 'after';

function crsMatch(stop: JourneyStop, crs: string): boolean {
  return stop.crs?.toUpperCase() === crs.toUpperCase();
}

/** The calls at a station. One the train only runs through is not a call. */
function indicesOf(stops: JourneyStop[], crs: string | null | undefined): number[] {
  if (!crs) return [];
  const found: number[] = [];
  stops.forEach((stop, index) => {
    if (!isPassingPoint(stop) && crsMatch(stop, crs)) found.push(index);
  });
  return found;
}

/** That the api says the passenger has got to the leg's destination
 * (`arrivedAtDestination`), and when the train reported arriving there
 * (`null` when it did not report an arrival). */
export interface ReportedLegArrival {
  arrivedAt: string | null;
}

/** One leg's `ReportedLegArrival`, or `null` until it has arrived. */
export function legReportedArrival(
  leg: Pick<JourneyLegDetail, 'arrivedAtDestination' | 'arrivedAt'>,
): ReportedLegArrival | null {
  return leg.arrivedAtDestination ? { arrivedAt: leg.arrivedAt ?? null } : null;
}

/** The calls the api says a leg boards and ends at (`calls`), as a range of
 * `stops`, the train's own unfiltered stop list. `null` when it says
 * nothing: the stations alone tell which calls they are. */
export function servedLegCalls(
  leg: Pick<JourneyLegDetail, 'calls'>,
  stops: readonly JourneyStop[] | null | undefined,
): LegStopRange | null {
  const calls = leg.calls;
  if (!calls || !stops) return null;
  const { boardStop: start, alightStop: end } = calls;
  return start >= 0 && start < end && end < stops.length ? { start, end } : null;
}

/** `range` renumbered for `shown`, `stops` with some left out. `null` when
 * either end is not shown. */
export function rangeAmong(
  range: LegStopRange | null,
  stops: readonly JourneyStop[],
  shown: readonly JourneyStop[],
): LegStopRange | null {
  const [first, last] = [range && stops[range.start], range && stops[range.end]];
  if (!first || !last) return null;
  const [start, end] = [shown.indexOf(first), shown.indexOf(last)];
  return start === -1 || end === -1 ? null : { start, end };
}

/** The call a leg ends at: an index into `stops`, or `-1` when the train
 * doesn't call at `alightCrs` after the leg's boarding (its first call at
 * `boardCrs`, else the start of the run).
 *
 * On a train that calls there twice it is the first such call passengers can
 * get off at (else the first), until the leg has arrived. Then it is the
 * call the api's `arrivedAt` and delay were taken from (ds-api's
 * `data::leg_visit`, or, for a train it holds no timetable for,
 * `data::leg_arrival`):
 * - the call whose own reported arrival is `arrivedAt`;
 * - when no call shows that report, the one timetabled nearest to it, of
 *   those the train still made (neither cancelled nor skipped) if any;
 * - with no `arrivedAt`, the first call to get off at that the train has
 *   reported leaving: the train coming back does not move the leg's end. */
export function legAlightIndex(
  stops: JourneyStop[],
  boardCrs: string | null | undefined,
  alightCrs: string | null | undefined,
  arrival?: ReportedLegArrival | null,
): number {
  const board = indicesOf(stops, boardCrs)[0] ?? -1;
  const calls = indicesOf(stops, alightCrs).filter((index) => index > board);
  const setDown = calls.filter((index) => stops[index]?.canAlight);
  const usable = setDown.length > 0 ? setDown : calls;
  const first = usable[0] ?? -1;
  if (!arrival || calls.length < 2) return first;

  if (arrival.arrivedAt === null) return usable.find((index) => stops[index]?.actualDeparture != null) ?? first;

  const arrivedAt = Date.parse(arrival.arrivedAt);
  // Compared as instants, so a visit after midnight is never confused with
  // one at a similar clock time before it.
  const gap = (time: string | null | undefined) => (time ? Math.abs(Date.parse(time) - arrivedAt) : Infinity);
  const reported = calls.find((index) => gap(stops[index]?.actualArrival) === 0);
  if (reported !== undefined) return reported;

  const made = calls.filter((index) => {
    const stop = stops[index];
    return stop !== undefined && !stop.cancelled && stop.stopStatus !== 'Skipped';
  });
  const candidates = made.length > 0 ? made : calls;
  let nearest = candidates[0] ?? first;
  let nearestGap = Infinity;
  for (const index of candidates) {
    const stop = stops[index];
    const callGap = stop ? gap(stopDisplayArrival(stop)) : Infinity;
    if (callGap < nearestGap) {
      nearest = index;
      nearestGap = callGap;
    }
  }
  return nearest;
}

/** The part of `stops` a journey leg travels over, from its board stop
 * (`boardCrs`) to its alight stop (`alightCrs`), or `null` to show the
 * whole calling pattern as before.
 *
 * - The api says which calls they are (`served`): those.
 * - A train that calls at a station twice (a loop): the alight stop is
 *   the first call there with a board call before it, or, once the leg has
 *   arrived (`arrival`), the call the api's arrival is from
 *   (`legAlightIndex`). The board stop is the last call before that, so the
 *   range is the shortest ride that fits the leg. A circular train boarded
 *   and left at its own origin covers the whole loop.
 * - A board or alight stop missing from the live calling pattern (a
 *   diversion, or a leg with no CRS): that end falls back to the train's
 *   own origin or terminus, so the range is never blank.
 * - Neither stop found, or only one stop left: `null`, the whole pattern.
 *
 * Cancelled stops stay in the range; the progress diagram already draws
 * them as cancelled. */
export function legStopRange(
  stops: JourneyStop[],
  boardCrs: string | null | undefined,
  alightCrs: string | null | undefined,
  arrival?: ReportedLegArrival | null,
  served?: LegStopRange | null,
): LegStopRange | null {
  if (stops.length === 0) return null;
  const boards = indicesOf(stops, boardCrs);
  const last = stops.length - 1;

  const end = legAlightIndex(stops, boardCrs, alightCrs, arrival);

  let range: LegStopRange | null = null;
  if (served) {
    range = served;
  } else if (boards.length > 0) {
    // No alight stop after the board stop: it isn't on this train after
    // boarding, so run to the terminus.
    range =
      end === -1 ? { start: boards[0] ?? 0, end: last } : { start: boards.findLast((index) => index < end) ?? 0, end };
  } else if (end !== -1) {
    range = { start: 0, end };
  }

  if (!range || range.end <= range.start) return null;
  if (range.start === 0 && range.end === last) return null;
  return range;
}

/** Maps the train's last confirmed stop (an index into the FULL calling
 * pattern, `-1` for none) onto a leg's range: before the board stop the
 * leg hasn't started (`-1`), at or past the alight stop it is complete
 * (the alight stop, the range's last index), and in between it is the
 * same stop, renumbered from the board stop. */
export function legProgressIndex(fullIndex: number, range: LegStopRange): { index: number; phase: LegPhase } {
  if (fullIndex < range.start) return { index: -1, phase: 'before' };
  if (fullIndex >= range.end) return { index: range.end - range.start, phase: 'after' };
  return { index: fullIndex - range.start, phase: 'on' };
}
