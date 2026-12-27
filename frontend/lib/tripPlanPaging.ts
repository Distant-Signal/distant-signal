import type { TripPlanQuery } from './tripPlan';
import {
  OVERNIGHT_CUTOFF,
  calendarAt,
  serviceMinutes,
  timingMode,
  withTiming,
  type TimingMode,
} from './tripPlanTiming';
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
  /** Nothing more on this day: an empty page, or with `count` one with no
   * `resumeFrom`. See [`isDone`]. */
  earlierDone: boolean;
  laterDone: boolean;
  /** The service date the last page in that direction was asked for, when it
   * had `count` and the next stays on it: see [`goesOnFrom`]. */
  earlierOn: string | null;
  laterOn: string | null;
  /** Some page had `count`. The list is then kept in departure order. */
  byDeparture: boolean;
  /** Direct trains leaving from here on are listed, or on an earlier page to
   * come. `null` with a via, where the api lists none. See [`Sweep`]. */
  swept: number | null;
  sweep: Sweep | null;
  /** Any page's timetable is provisional. */
  provisional: boolean;
}

/** A search under way for slow direct trains, which earlier pages miss. They
 * list trains by when they arrive, so not one that leaves before the time
 * asked for and arrives after the first page does. Nor one that leaves
 * before the last eight to arrive in time, and arrives among them: the api
 * looks at no more than eight. So each earlier page is followed by a search
 * by departure time, from its own trains to where the last one began. It can
 * take several requests, over several clicks. */
export interface Sweep {
  serviceDate: string;
  /** Where it began, where the next request departs after, and where it
   * ends. */
  from: number;
  next: number;
  until: number;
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

export function daysBetween(from: string, to: string): number {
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

/** No direct train takes longer than this between places near enough to
 * walk, or to go by Tube alone. */
const SLOWEST_BESIDE_A_WALK_MINUTES = 120;

const MINUTES_PER_DAY = 1440;

/** How far a search with `count` pages on one service date, in minutes from
 * its midnight. The api lists only that date's own trains, and past midnight
 * the next date has some as well. So later pages go on from midnight, and
 * earlier ones from [`OVERNIGHT_CUTOFF`], with both dates' trains
 * (`apiQuery`'s `acrossMidnight`, which takes no `count`). */
export function countedReach(mode: TimingMode, minutes: number): boolean {
  return mode === 'departAfter' ? minutes < MINUTES_PER_DAY : minutes >= OVERNIGHT_MINUTES;
}
const OVERNIGHT_MINUTES = serviceMinutes({ time: OVERNIGHT_CUTOFF, dayOffset: 0 });

/** Where the next page goes on from after an answer to `count`: `at`, or
 * `null` when there is nothing more, on the trains of `on`'s service date
 * alone, or with `null` as a search without `count`.
 *
 * That is the answer's own `resumeFrom`, unless it or a train listed is past
 * [`countedReach`]: then where both dates' trains take over. Where a walk or a
 * Tube ride will do, only a train counts: every page has something, so paging
 * would go from day to day without end.
 *
 * `page` is timed from the list's midnight, and `midnight` is that of
 * `serviceDate`. */
function goesOnFrom(
  mode: TimingMode,
  resume: number | null,
  page: readonly PlanEntry[],
  walkable: boolean,
  serviceDate: string,
  midnight: number,
): { at: number | null; on: string | null } {
  const times = page.filter(isTimed).map((entry) => (mode === 'departAfter' ? entry.departure : entry.arrival));
  if (resume !== null && !walkable) times.push(resume);
  if (times.every((at) => countedReach(mode, at - midnight))) return { at: resume, on: serviceDate };
  const handover = midnight + (mode === 'departAfter' ? MINUTES_PER_DAY : OVERNIGHT_MINUTES - 1);
  if (resume === null) return { at: handover, on: null };
  const at = mode === 'departAfter' ? Math.min(resume, handover) : Math.max(resume, handover);
  return { at, on: at === handover ? null : serviceDate };
}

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

/** [`cursorOf`] for the side of a `count` answer that wasn't asked about:
 * the page is complete, so past all its trains. Not past one that live times
 * have broken, unless none works: a journey it beat may not be listed. */
function countedCursor(page: readonly PlanEntry[]): Cursor | null {
  const timed = page.filter(isTimed);
  const working = timed.filter((entry) => entry.journey.liveFeasible !== false);
  const from = working.length > 0 ? working : timed;
  if (from.length === 0) return null;
  return {
    laterFrom: Math.max(...from.map((entry) => entry.departure)),
    earlierBefore: Math.min(...from.map((entry) => entry.arrival)),
    earlierLeaving: Math.min(...from.map((entry) => entry.departure)),
  };
}

function firstToArrive(page: readonly PlanEntry[]): PlanEntry | undefined {
  return page.filter(isTimed).sort((a, b) => a.arrival - b.arrival)[0];
}

/** `plan`'s `resumeFrom` in minutes from `listDate`'s midnight. */
function resumeMinutes(plan: TripPlanResponse, serviceDate: string, listDate: string): number | null {
  if (!plan.resumeFrom) return null;
  return daysBetween(listDate, serviceDate) * MINUTES_PER_DAY + serviceMinutes(plan.resumeFrom);
}

/** The time `query` asked for, as minutes from `serviceDate`'s midnight, or
 * `null` without one. */
function askedMinutes(query: TripPlanQuery, serviceDate: string): number | null {
  const time = query.arriveBy ?? query.departAfter;
  return time ? serviceMinutes({ time, dayOffset: daysBetween(serviceDate, query.date) }) : null;
}

/** The list for a new search, or `null` when it found no journey and has
 * nowhere to look for one, or can't be paged. */
export function startList(query: TripPlanQuery, serviceDate: string, plan: TripPlanResponse): PlanList | null {
  const entries = pageEntries(plan, serviceDate, serviceDate);
  if (!entries) return null;
  const unique = entries.filter((entry, i) => entries.findIndex((other) => other.key === entry.key) === i);
  const first = unique[0];
  const mode = timingMode(query);
  const asked = askedMinutes(query, serviceDate);
  const resume = resumeMinutes(plan, serviceDate, serviceDate);
  const { at: next, on } = plan.count
    ? goesOnFrom(mode, resume, unique, !unique.every(isTimed), serviceDate, 0)
    : { at: null, on: null };
  const otherOn = plan.count ? serviceDate : null;
  if (!first && (next === null || asked === null)) return null;
  const cursor = (plan.count ? countedCursor(unique) : cursorOf(unique, mode)) ?? {
    laterFrom: first?.departure ?? asked ?? 0,
    earlierBefore: first?.arrival ?? asked ?? 0,
    earlierLeaving: first?.departure ?? asked ?? 0,
  };
  // A broken journey can leave before the time asked for, or arrive after it.
  // Nothing on that side was asked for, so paging starts from the time itself.
  if (asked !== null && mode === 'departAfter') cursor.laterFrom = Math.max(cursor.laterFrom, asked);
  if (asked !== null && mode === 'arriveBy') cursor.earlierBefore = Math.min(cursor.earlierBefore, asked);
  if (next !== null && mode === 'departAfter') cursor.laterFrom = next - 1;
  if (next !== null && mode === 'arriveBy') cursor.earlierBefore = next + 1;
  // Nothing found yet, so the other way starts from here too: a journey can
  // set off before the time asked for and arrive after it.
  if (!first && next !== null && mode === 'departAfter') cursor.earlierBefore = next;
  if (!first && next !== null && mode === 'arriveBy') cursor.laterFrom = next;
  const ended = Boolean(plan.count) && next === null;
  // The first one leaving from here on is listed or on a later page. Of an
  // answer without `count`, only from its own journey on.
  const listedFrom = plan.count ? asked : cursor.laterFrom + 1;
  return {
    base: plan,
    query,
    serviceDate,
    entries: unique,
    ...cursor,
    earlierDone: ended && mode === 'arriveBy',
    laterDone: ended && mode === 'departAfter',
    earlierOn: mode === 'arriveBy' ? on : otherOn,
    laterOn: mode === 'departAfter' ? on : otherOn,
    byDeparture: Boolean(plan.count),
    swept: query.viaCrs?.length
      ? null
      : mode === 'departAfter'
        ? listedFrom
        : (firstToArrive(unique)?.departure ?? asked),
    sweep: null,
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
 *   walk is stepped past ([`WALK_STEP_MINUTES`]): a later train can beat it.
 *
 * An answer to `count` says itself where to go on from: [`mergeCounted`]. */
export function mergePage(
  list: PlanList,
  direction: PageDirection,
  plan: TripPlanResponse,
  serviceDate: string,
): { list: PlanList; added: number } {
  const merged = plan.count
    ? mergeCounted(list, direction, plan, serviceDate)
    : mergeFastest(list, direction, plan, serviceDate);
  // The first routes of a search that began empty: the other way starts from
  // them, not from the time asked for (see `startList`).
  if (list.entries.length > 0) return merged;
  const found = merged.list.entries.filter(isTimed);
  if (direction === 'later') {
    merged.list.earlierBefore = Math.min(...found.map((entry) => entry.arrival), Infinity);
    if (found.length === 0) merged.list.earlierBefore = merged.list.laterFrom + 1;
    merged.list.earlierDone = false;
  } else {
    merged.list.laterFrom = Math.max(...found.map((entry) => entry.departure), -Infinity);
    if (found.length === 0) merged.list.laterFrom = merged.list.earlierBefore - 1;
    merged.list.laterDone = false;
  }
  return merged;
}

/** [`mergePage`] for an answer without `count`: the one best journey, or
 * "Compare options". */
function mergeFastest(
  list: PlanList,
  direction: PageDirection,
  plan: TripPlanResponse,
  serviceDate: string,
): { list: PlanList; added: number } {
  const page = pageEntries(plan, serviceDate, list.serviceDate) ?? [];
  const cursor = cursorOf(page, direction === 'later' ? 'departAfter' : 'arriveBy');
  const beyond = page.filter((entry) =>
    direction === 'later'
      ? entry.departure > list.laterFrom
      : // Pages with `count` can have listed a slow train that left sooner.
        list.byDeparture || entry.departure < list.earlierLeaving,
  );
  const fresh = newIn(list, beyond);
  const merged = { ...list, provisional: list.provisional || plan.provisional };
  if (direction === 'later') {
    merged.entries = list.byDeparture ? inOrder(list, fresh) : [...list.entries, ...fresh];
    merged.laterFrom = cursor ? Math.max(list.laterFrom + 1, cursor.laterFrom) : list.laterFrom + WALK_STEP_MINUTES;
    merged.laterDone = page.length === 0;
    merged.laterOn = null;
  } else {
    merged.entries = list.byDeparture ? inOrder(list, fresh) : [...fresh, ...list.entries];
    merged.earlierBefore = cursor
      ? Math.min(list.earlierBefore - 1, cursor.earlierBefore)
      : list.earlierBefore - WALK_STEP_MINUTES;
    merged.earlierLeaving = Math.min(list.earlierLeaving, cursor?.earlierLeaving ?? Infinity);
    merged.earlierDone = page.length === 0;
    merged.earlierOn = null;
  }
  return { list: merged, added: fresh.length };
}

/** [`mergePage`] for an answer to `count`. `resumeFrom` is past everything
 * it searched, so an empty page, or one that repeats a journey, can have
 * more after it, and only its absence marks the direction done.
 *
 * Earlier pages are complete by arrival, not departure: a slow direct train
 * can come before one that leaves sooner. So the list is kept in departure
 * order. */
function mergeCounted(
  list: PlanList,
  direction: PageDirection,
  plan: TripPlanResponse,
  serviceDate: string,
): { list: PlanList; added: number } {
  const page = pageEntries(plan, serviceDate, list.serviceDate) ?? [];
  const midnight = daysBetween(list.serviceDate, serviceDate) * MINUTES_PER_DAY;
  const mode = direction === 'later' ? 'departAfter' : 'arriveBy';
  const resume = resumeMinutes(plan, serviceDate, list.serviceDate);
  const walkable = ![...list.entries, ...page].every(isTimed);
  const { at: next, on } = goesOnFrom(mode, resume, page, walkable, serviceDate, midnight);
  // Later: one leaving before the time asked for is a late train the search
  // had later than it is.
  const fresh = newIn(
    list,
    page.filter((entry) => direction === 'earlier' || entry.departure > list.laterFrom),
  );
  const added = fresh.length;
  const merged = {
    ...list,
    entries: inOrder(list, fresh),
    byDeparture: true,
    provisional: list.provisional || plan.provisional,
  };
  // Where both dates' trains take over, exactly from there, even if that is a
  // step back: beside a walk, this date's pages can already be past it.
  const takesOver = next !== null && on === null;
  if (direction === 'later') {
    merged.laterFrom = takesOver ? next - 1 : Math.max(list.laterFrom + 1, (next ?? 0) - 1);
    merged.laterDone = next === null;
    merged.laterOn = on;
    return { list: merged, added };
  }
  merged.earlierBefore = takesOver ? next + 1 : Math.min(list.earlierBefore - 1, (next ?? midnight) + 1);
  merged.earlierLeaving = Math.min(list.earlierLeaving, ...page.filter(isTimed).map((entry) => entry.departure));
  merged.earlierDone = next === null;
  merged.earlierOn = on;
  // Back to the train that arrives first, where the next page starts; on the
  // last page for this date, to the start of the day.
  let back = firstToArrive(page)?.departure;
  if (next === null || on === null) {
    // Where a walk or a Tube ride will do, a page covers about an hour, and
    // this would go through the whole day a second time.
    const reach = walkable ? (list.swept ?? 0) - SLOWEST_BESIDE_A_WALK_MINUTES : midnight;
    back = Math.max(midnight, Math.min(back ?? Infinity, reach));
  }
  if (list.swept !== null && back !== undefined && back < list.swept) {
    merged.sweep = { serviceDate, from: back, next: back, until: list.swept };
    merged.swept = back;
  }
  return { list: merged, added };
}

/** `list` with the answer to its [`Sweep`]'s next request merged in: the
 * direct trains that no earlier page will list. Only those: the answer's
 * other journeys may set off sooner than they need to. */
export function mergeSweep(list: PlanList, plan: TripPlanResponse): { list: PlanList; added: number } {
  const sweep = list.sweep;
  if (!sweep) return { list, added: 0 };
  const page = pageEntries(plan, sweep.serviceDate, list.serviceDate) ?? [];
  const deadline = timingMode(list.query) === 'arriveBy' ? askedMinutes(list.query, list.serviceDate) : null;
  const fresh = newIn(
    list,
    page.filter((entry) => {
      const legs = entry.parts.flatMap((part) => part.legs);
      const direct = legs.length === 1 && legs[0]?.kind === 'train';
      const tooLateForPages = list.earlierDone || entry.arrival >= list.earlierBefore;
      return (
        direct && entry.departure < sweep.until && tooLateForPages && (deadline === null || entry.arrival <= deadline)
      );
    }),
  );
  const resume = resumeMinutes(plan, sweep.serviceDate, list.serviceDate);
  const next = resume === null ? sweep.until : Math.max(resume, sweep.next + 1);
  return {
    list: { ...list, entries: inOrder(list, fresh), sweep: next < sweep.until ? { ...sweep, next } : null },
    added: fresh.length,
  };
}

/** The entries of `page` that `list` doesn't have, each once. */
function newIn(list: PlanList, page: readonly PlanEntry[]): PlanEntry[] {
  const seen = new Set(list.entries.map((entry) => entry.key));
  return page.filter((entry) => !seen.has(entry.key) && seen.add(entry.key));
}

/** `list`'s entries with `fresh` among them, by departure. */
function inOrder(list: PlanList, fresh: readonly PlanEntry[]): PlanEntry[] {
  if (fresh.length === 0) return list.entries;
  return [...list.entries, ...fresh].sort((a, b) => a.departure - b.departure || a.arrival - b.arrival);
}

/** Whether there is nothing more to look for in `direction`. */
export function isDone(list: PlanList, direction: PageDirection): boolean {
  return direction === 'earlier' ? list.earlierDone && list.sweep === null : list.laterDone;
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
      noResultReason: list.entries.length > 0 ? null : segment.noResultReason,
    })),
    journeys: list.entries.map((entry) => entry.journey),
  };
}
