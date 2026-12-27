import type { TripPlanQuery } from './tripPlan';
import { calendarAt, serviceMinutes, timingMode, withTiming, type TimingMode } from './tripPlanTiming';
import type { TripPlanItinerary, TripPlanJourney, TripPlanLeg, TripPlanResponse } from './types';

/** "Earlier routes" or "Later routes". */
export type PageDirection = 'earlier' | 'later';

/** One whole journey in the accumulated list: its part of each segment
 * (`segments[s].itineraries[j]`), its `journeys[j]` summary, and its times
 * as minutes from the FIRST search's service date's midnight, so journeys
 * from pages on other service dates (an overnight search, a later page
 * after midnight) compare directly. */
export interface PlanEntry {
  key: string;
  parts: TripPlanItinerary[];
  journey: TripPlanJourney;
  departure: number;
  arrival: number;
}

/** The planner's results as the visitor sees them: the first search's
 * page, with each earlier page prepended and each later page appended.
 * See docs/superpowers/specs/2026-10-19-trips-plan-arrive-by-design.md §4.3. */
export interface PlanList {
  /** The response the visitor's own search returned: segment headings,
   * `cappedByMaxChanges` and the rest of the plan-level fields. */
  base: TripPlanResponse;
  /** The visitor's search, which every page repeats with only its time changed. */
  query: TripPlanQuery;
  /** The service date `query` was sent as (`apiQuery`), which every
   * entry's minutes count from. */
  serviceDate: string;
  entries: PlanEntry[];
  /** "Later" departs after this: see [`cursorOf`]. */
  laterFrom: number;
  /** "Earlier" arrives before this, and leaves before `earlierLeaving`. */
  earlierBefore: number;
  earlierLeaving: number;
  /** A page in that direction came back empty: nothing more on this day. */
  earlierDone: boolean;
  laterDone: boolean;
  /** Any page's timetable is provisional. */
  provisional: boolean;
}

function legKey(leg: TripPlanLeg): string {
  if (leg.kind === 'transfer') {
    return `${leg.mode}:${leg.originCrs ?? ''}>${leg.destinationCrs ?? ''}`;
  }
  if (leg.kind === 'transit') {
    // A tram has no UID: its line, stops and timetabled departure.
    const departure = `${leg.scheduledDeparture}+${leg.departureDayOffset}`;
    return `${leg.network}:${leg.line?.id ?? leg.serviceMode}@${leg.serviceDate}:${leg.originStop.id}>${leg.destinationStop.id}@${departure}`;
  }
  // The timetabled departure, never the live one: a delay that changes
  // between two pages must not make the same train look new.
  const departure = `${leg.scheduledDeparture}+${leg.departureDayOffset}`;
  return `${leg.trainUid}@${leg.serviceDate}:${leg.originCrs ?? ''}>${leg.destinationCrs ?? ''}@${departure}`;
}

/** A stable identity for one whole journey: every train's UID, service
 * date, boarding and alighting point and timetabled departure, and every
 * transfer, in order, segment by segment. Two pages' copies of the same
 * journey have the same key whatever their live times say. */
export function itineraryKey(parts: readonly TripPlanItinerary[]): string {
  return parts.map((part) => part.legs.map(legKey).join(' ')).join(' | ');
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** `plan`'s whole journeys as entries, timed from `listDate`'s midnight
 * (`serviceDate` is the date `plan` was asked for). `null` when the
 * segments and `journeys` don't line up (an older backend): such a plan
 * can't be paged. */
export function pageEntries(plan: TripPlanResponse, serviceDate: string, listDate: string): PlanEntry[] | null {
  const journeys = plan.journeys;
  if (plan.segments.length === 0 || plan.segments.some((segment) => segment.itineraries.length !== journeys.length)) {
    return null;
  }
  const shift = daysBetween(listDate, serviceDate) * 1440;
  return journeys.map((journey, j) => {
    const parts = plan.segments.flatMap((segment) => segment.itineraries.slice(j, j + 1));
    return {
      key: itineraryKey(parts),
      parts,
      journey,
      departure: shift + serviceMinutes(journey.departure),
      arrival: shift + serviceMinutes(journey.arrival),
    };
  });
}

/** Whether a journey has a train or tram: one with none is a walk (or a
 * Tube ride) that can start at any time, so it is no place to page from. */
function isTimed(entry: PlanEntry): boolean {
  return entry.parts.some((part) => part.legs.some((leg) => leg.kind !== 'transfer'));
}

/** How far to step on from a page that only has a walk. It can start at any
 * time, so it comes back until a train beats it. Any journey stepped over
 * would save less than this on walking. */
const WALK_STEP_MINUTES = 5;

/** Where the next page steps on from: see [`PlanList`]'s fields. */
type Cursor = Pick<PlanList, 'laterFrom' | 'earlierBefore' | 'earlierLeaving'>;

/** The journey of a page that the next page steps on from, or `null` when
 * the page has none with a train. It is the best answer to the page's own
 * search: the first to arrive, or for an arrive-by search the last to leave.
 *
 * Not the last to leave of a depart-after page. "Compare options" gives the
 * best journey for each number of changes, so a direct train can leave hours
 * after the best one (when the direct trains before it are cancelled, say),
 * and the search that found it says nothing of the journeys in between.
 *
 * Live times can break it (a cancelled train, a missed change). The page then
 * also counts the best one that still works, and steps on from whichever
 * passes over less: later from the first to leave, earlier from the last to
 * arrive. */
function cursorOf(page: readonly PlanEntry[], mode: TimingMode): Cursor | null {
  const better = (a: PlanEntry, b: PlanEntry) =>
    mode === 'arriveBy'
      ? b.departure - a.departure || a.arrival - b.arrival
      : a.arrival - b.arrival || b.departure - a.departure;
  const timed = page.filter(isTimed).sort(better);
  const best = timed[0];
  if (!best) return null;
  const working = timed.find((entry) => entry.journey.liveFeasible !== false) ?? best;
  return {
    laterFrom: Math.min(best.departure, working.departure),
    earlierBefore: Math.max(best.arrival, working.arrival),
    earlierLeaving: Math.max(best.departure, working.departure),
  };
}

/** The time `query` asked for, as minutes from `serviceDate`'s midnight, or
 * `null` without one. */
function askedMinutes(query: TripPlanQuery, serviceDate: string): number | null {
  const time = query.arriveBy ?? query.departAfter;
  return time ? serviceMinutes({ time, dayOffset: daysBetween(serviceDate, query.date) }) : null;
}

/** The list for a new search, or `null` when it found no journey (nothing
 * to page from) or can't be paged. */
export function startList(query: TripPlanQuery, serviceDate: string, plan: TripPlanResponse): PlanList | null {
  const entries = pageEntries(plan, serviceDate, serviceDate);
  if (!entries) return null;
  const unique = entries.filter((entry, i) => entries.findIndex((other) => other.key === entry.key) === i);
  const first = unique[0];
  if (!first) return null;
  const cursor = cursorOf(unique, timingMode(query)) ?? {
    laterFrom: first.departure,
    earlierBefore: first.arrival,
    earlierLeaving: first.departure,
  };
  // A broken journey can leave before the time asked for, or arrive after it.
  // Nothing on that side was asked for, so paging starts from the time itself.
  const asked = askedMinutes(query, serviceDate);
  if (asked !== null && timingMode(query) === 'departAfter') cursor.laterFrom = Math.max(cursor.laterFrom, asked);
  if (asked !== null && timingMode(query) === 'arriveBy') cursor.earlierBefore = Math.min(cursor.earlierBefore, asked);
  return {
    base: plan,
    query,
    serviceDate,
    entries: unique,
    ...cursor,
    earlierDone: false,
    laterDone: false,
    provisional: plan.provisional,
  };
}

/** The next page's search: the visitor's search with only its time
 * changed. Sent through `apiQuery` like a typed time, so a time after
 * midnight searches the previous day's late trains too.
 *
 * - Later: depart after the journey the last page stepped to
 *   ([`cursorOf`]), plus a minute.
 * - Earlier: arrive before that journey does, less a minute. The latest
 *   departures that make it; [`mergePage`] keeps those leaving before it.
 *
 * So no journey that is the best from its own time is passed over. A page
 * can repeat one already shown, which [`mergePage`] drops.
 *
 * The times are the response's `journeys[]` times: the ones the planner
 * searched on, live where it applied live data (DS-140), so the API's own
 * `departAfter`/`arriveBy` bound and the cursor agree and a late train
 * can't be found again from its timetabled minute. */
export function pageQuery(list: PlanList, direction: PageDirection): TripPlanQuery {
  return direction === 'later'
    ? withTiming(list.query, 'departAfter', calendarAt(list.serviceDate, list.laterFrom + 1))
    : withTiming(list.query, 'arriveBy', calendarAt(list.serviceDate, list.earlierBefore - 1));
}

/** `list` with a page in `direction` merged in, and how many journeys it
 * added. `plan` is the page, `serviceDate` the date it was asked for.
 *
 * - An earlier page is prepended, a later one appended, each in the API's
 *   order.
 * - A journey already in the list (by [`itineraryKey`]) is dropped.
 * - So is one on the wrong side of the cursor: a later page's leaving before
 *   the time asked for (a late train the search had later than it is), an
 *   earlier page's leaving no sooner than the journey it steps from.
 * - The cursor always moves at least a minute, whatever the page holds, so
 *   the next request is never the same one again. It moves only a minute past
 *   a broken journey on the wrong side of it: the API gave that as its best
 *   answer, so it says nothing of the ones it beat.
 * - Only a page with no journey marks that direction done. One with only a
 *   walk is stepped past ([`WALK_STEP_MINUTES`]): a later train can beat it. */
export function mergePage(
  list: PlanList,
  direction: PageDirection,
  plan: TripPlanResponse,
  serviceDate: string,
): { list: PlanList; added: number } {
  const page = pageEntries(plan, serviceDate, list.serviceDate) ?? [];
  const cursor = cursorOf(page, direction === 'later' ? 'departAfter' : 'arriveBy');
  const seen = new Set(list.entries.map((entry) => entry.key));
  const fresh = page.filter((entry) => {
    const beyond = direction === 'later' ? entry.departure > list.laterFrom : entry.departure < list.earlierLeaving;
    if (!beyond || seen.has(entry.key)) return false;
    seen.add(entry.key);
    return true;
  });
  const merged = { ...list, provisional: list.provisional || plan.provisional };
  if (direction === 'later') {
    merged.entries = [...list.entries, ...fresh];
    merged.laterFrom = cursor ? Math.max(list.laterFrom + 1, cursor.laterFrom) : list.laterFrom + WALK_STEP_MINUTES;
    merged.laterDone = page.length === 0;
  } else {
    merged.entries = [...fresh, ...list.entries];
    merged.earlierBefore = cursor
      ? Math.min(list.earlierBefore - 1, cursor.earlierBefore)
      : list.earlierBefore - WALK_STEP_MINUTES;
    merged.earlierLeaving = Math.min(list.earlierLeaving, cursor?.earlierLeaving ?? Infinity);
    merged.earlierDone = page.length === 0;
  }
  return { list: merged, added: fresh.length };
}

/** The list as one `TripPlanResponse`, shaped as the results view reads a
 * single page: `segments[s].itineraries[j]` and `journeys[j]` aligned. */
export function listPlan(list: PlanList): TripPlanResponse {
  return {
    ...list.base,
    provisional: list.provisional,
    segments: list.base.segments.map((segment, s) => ({
      ...segment,
      itineraries: list.entries.flatMap((entry) => entry.parts.slice(s, s + 1)),
      noResultReason: null,
    })),
    journeys: list.entries.map((entry) => entry.journey),
  };
}
