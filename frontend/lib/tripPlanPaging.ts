import { addCalendarDays } from './londonWallClock';
import type { TripPlanQuery } from './tripPlan';
import {
  OVERNIGHT_CUTOFF,
  apiQuery,
  calendarAt,
  serviceMinutes,
  timingMode,
  withTiming,
  type TimingMode,
} from './tripPlanTiming';
import type { TripPlanItinerary, TripPlanJourney, TripPlanLeg, TripPlanOptionLabel, TripPlanResponse } from './types';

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
  /** With [`apartWay`]: the later (or earlier) departures "Compare options" shows
   * under their own heading after `entries`, the nearest first. */
  apart: PlanEntry[];
  /** The way those go, which is the search's own: `later`, or `earlier` for a
   * time to arrive by. `null` for any other list, whose pages all go into
   * `entries`: Fastest, and "Compare options" from an api that doesn't know
   * its `count`. */
  apartWay: PageDirection | null;
  /** "Later" departs after this: see [`cursorOf`]. */
  laterFrom: number;
  /** "Earlier" arrives before this, and leaves before `earlierLeaving`. */
  earlierBefore: number;
  earlierLeaving: number;
  /** Nothing more: an empty page, or with `count` one with no `resumeFrom`.
   * See [`isDone`]. */
  earlierDone: boolean;
  laterDone: boolean;
  /** The last page in that direction. */
  earlierPage: PageReach;
  laterPage: PageReach;
  /** The service date the last page in that direction was asked for, when it
   * had `count` and the next stays on it: see [`goesOnFrom`]. */
  earlierOn: string | null;
  laterOn: string | null;
  /** Some page listed departures by `count`. The list is then kept in departure order. */
  byDeparture: boolean;
  /** Direct trains leaving from here on are listed, or on an earlier page to
   * come. `null` with a via, where the api lists none. See [`Sweep`]. */
  swept: number | null;
  /** The same for the day before's trains, while pages with none of those have
   * moved `swept` on without a [`Sweep`]. */
  sweptBefore: number | null;
  sweep: Sweep | null;
  /** An arrive-by search whose every page so far was `results=departures`, on
   * one date: none of those passes over a slow direct train of that date that
   * arrives in time, so there is nothing to sweep for yet. */
  sweepless: boolean;
  /** Any page's timetable is provisional. */
  provisional: boolean;
}

/** How far one page got, for what is said beside the button for the next. */
export interface PageReach {
  /** The date whose timetable it ended with, the later one of two. */
  timetable: string;
  /** Whether that timetable has nothing more, once the direction is done. Only
   * `results=departures` knows, and not after a page without `count`, nor back
   * from a time to leave at: an earlier one can arrive after the first shown. */
  proven: boolean;
  /** For a `results=departures` page with fewer than it could list and more
   * after it: `time` when the list has every train as far as [`PlanList`]'s
   * `laterFrom` or `earlierBefore`, else `cut`. */
  short: 'time' | 'cut' | null;
  /** The pages this way can have left out a train that an earlier `time` would
   * claim, so none does from here on. */
  partial: boolean;
  /** Every page this way had `count`. */
  counted: boolean;
}

/** A search under way for slow direct trains, which earlier pages miss. They
 * list trains by when they arrive, so not one that leaves before the time
 * asked for and arrives after the first page does. Nor one that leaves
 * before the last eight to arrive in time, and arrives among them: the api
 * looks at no more than eight. So each earlier page is followed by a search
 * by departure time, from its own trains to where the last one began. It can
 * take several requests, over several clicks.
 *
 * In the hours after midnight two dates have trains: a part for each. */
export type Sweep = [SweepPart, ...SweepPart[]];

interface SweepPart {
  serviceDate: string;
  /** Where it began, where the next request departs after, and where it
   * ends. */
  from: number;
  next: number;
  until: number;
}

/** The [`Sweep`] for direct trains leaving from `from` until `untilOn` says for
 * their date, and never past `until`. In minutes from `listDate`'s midnight. */
function sweepOf(
  listDate: string,
  from: number,
  until: number,
  untilOn: (serviceDate: string) => number,
): Sweep | null {
  const parts: SweepPart[] = [];
  const day = (minutes: number) => Math.floor(minutes / MINUTES_PER_DAY);
  // The latest first: nearest to what is shown.
  for (let d = day(until - 1); d >= day(from) - 1; d -= 1) {
    const midnight = d * MINUTES_PER_DAY;
    const start = Math.max(from, midnight);
    const serviceDate = addCalendarDays(listDate, d);
    const end = Math.min(untilOn(serviceDate), midnight + MINUTES_PER_DAY + OVERNIGHT_MINUTES);
    if (start < end) parts.push({ serviceDate, from: start, next: start, until: end });
  }
  const [first, ...rest] = parts;
  return first ? [first, ...rest] : null;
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

/** How many departures an answer was asked to list, or nothing when it is no
 * list of departures. "Compare options" has a `count` too, of options: not in
 * departure order, and with no `resumeFrom` though more trains follow. */
export function departuresAsked(plan: TripPlanResponse): number | undefined {
  return plan.results === 'options' ? undefined : plan.count;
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

/** By noon the last sleeper of the day before has arrived. */
const SLEEPERS_IN_MINUTES = 720;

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
 * [`countedReach`]: then where both dates' trains take over. In the older
 * search, where a walk or a Tube ride will do (`walkOnly`), only a train counts:
 * every page has something, and after midnight it goes a few minutes at a time.
 *
 * An answer with both dates' trains (`acrossMidnight`, `results=departures`
 * only) goes on from its `resumeFrom`, however [`pageQuery`] then asks.
 *
 * `page` is timed from the list's midnight, and `midnight` is that of
 * `serviceDate`. */
function goesOnFrom(
  mode: TimingMode,
  resume: number | null,
  page: readonly PlanEntry[],
  walkOnly: boolean,
  serviceDate: string,
  midnight: number,
  acrossMidnight: boolean,
): { at: number | null; on: string | null } {
  if (acrossMidnight) {
    if (resume !== null || mode === 'arriveBy' || !page.some(isTimed)) return { at: resume, on: null };
    // The api asks about no more than two days, so its last page can end before
    // the second date's trains do. That date's own pages have the rest, and from
    // the midnight after it, so do the next date's trains.
    const last = Math.max(...page.filter(isTimed).map((entry) => entry.departure));
    const at = Math.max(last + 1, midnight + MINUTES_PER_DAY + OVERNIGHT_MINUTES);
    return { at: Math.min(at, midnight + 2 * MINUTES_PER_DAY), on: null };
  }
  const times = page.filter(isTimed).map((entry) => (mode === 'departAfter' ? entry.departure : entry.arrival));
  if (resume !== null && !walkOnly) times.push(resume);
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

/** What a page's answer to `count` says about how far it got. `next` is where
 * the page after it starts, and `page` its departures. */
function pageReach(
  plan: TripPlanResponse,
  direction: PageDirection,
  page: readonly PlanEntry[],
  next: number | null,
  serviceDate: string,
  acrossMidnight: boolean,
  { asked, midnight, before }: { asked: TimingMode; midnight: number; before: PageReach | null },
): PageReach {
  const count = departuresAsked(plan);
  const timetable = acrossMidnight && direction === 'later' ? addCalendarDays(serviceDate, 1) : serviceDate;
  const timed = page.filter(isTimed);
  // Trains by when they leave are complete only from a time to leave at, and by
  // when they arrive only up to a time to arrive by.
  const ownWay = asked === (direction === 'later' ? 'departAfter' : 'arriveBy');
  // In the morning, the day before's sleepers are still arriving.
  const sleepers = next !== null && next + 1 - midnight < SLEEPERS_IN_MINUTES;
  const partial = (before?.partial ?? false) || !count || !ownWay || (direction === 'earlier' && sleepers);
  const counted = Boolean(count) && (before === null || before.counted);
  const proven = plan.results === 'departures' && counted && (direction === 'later' || ownWay);
  if (plan.results !== 'departures' || next === null || timed.length >= (count ?? 0)) {
    return { timetable, proven, counted, partial, short: null };
  }
  // Around midnight a page can list trains past where the next one starts.
  const past = timed.some((entry) => (direction === 'later' ? entry.departure >= next : entry.arrival <= next));
  return { timetable, proven, counted, partial, short: plan.searchCutShort || past || partial ? 'cut' : 'time' };
}

type LabelKind = TripPlanOptionLabel['kind'];

/** What an option is best at, of the options in the same answer. */
export const BEST_LABELS: ReadonlySet<LabelKind> = new Set(['fastest', 'leavesLatest', 'fewestChanges']);

/** An option that only leaves later, or earlier. */
export const NEXT_LABELS: ReadonlySet<LabelKind> = new Set(['laterTrain', 'earlierTrain']);

/** Whether an option is only a later (or earlier) departure, not another way to
 * go: the api adds those last, to fill the list. The best one is a route in its
 * own right, whenever it leaves. */
function isNextDeparture(entry: PlanEntry): boolean {
  const kinds = (entry.journey.labels ?? []).map((label) => label.kind);
  return kinds.some((kind) => NEXT_LABELS.has(kind)) && !kinds.includes('fastest') && !kinds.includes('leavesLatest');
}

/** The nearest first: by when they leave, or going back, from the last. */
function nearestFirst(entries: readonly PlanEntry[], way: PageDirection): PlanEntry[] {
  return [...entries].sort((a, b) => (way === 'later' ? byDeparture(a, b) : byDeparture(b, a)));
}

function relabelled(entry: PlanEntry, change: (labels: TripPlanOptionLabel[]) => TripPlanOptionLabel[]): PlanEntry {
  return {
    ...entry,
    parts: entry.parts.map((part) => ({ ...part, labels: change(part.labels ?? []) })),
    journey: { ...entry.journey, labels: change(entry.journey.labels ?? []) },
  };
}

/** A route from a further page, without what it was best at: that was of its
 * own page's routes, not of all those listed. */
function fromFurtherPage(entry: PlanEntry): PlanEntry {
  return relabelled(entry, (labels) => labels.filter(({ kind }) => !BEST_LABELS.has(kind)));
}

/** `entry` labelled as a later (or earlier) departure, beside how it differs. */
function asNextDeparture(entry: PlanEntry, way: PageDirection): PlanEntry {
  return relabelled(entry, (labels) =>
    labels.some(({ kind }) => NEXT_LABELS.has(kind))
      ? labels
      : [...labels, { kind: way === 'later' ? 'laterTrain' : 'earlierTrain' }],
  );
}

/** `cursor` moved on past the departures listed `apart`, each the best from a
 * minute after the one before. Not past one that live times have broken: a
 * journey it beat may not be listed. */
function pastApart(cursor: Cursor, apart: readonly PlanEntry[]): Cursor {
  const working = apart.filter((entry) => isTimed(entry) && entry.journey.liveFeasible !== false);
  return {
    laterFrom: Math.max(cursor.laterFrom, ...working.map((entry) => entry.departure)),
    earlierBefore: Math.min(cursor.earlierBefore, ...working.map((entry) => entry.arrival)),
    earlierLeaving: Math.min(cursor.earlierLeaving, ...working.map((entry) => entry.departure)),
  };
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
  const distinct = entries.filter((entry, i) => entries.findIndex((other) => other.key === entry.key) === i);
  const count = departuresAsked(plan);
  const mode = timingMode(query);
  const apartWay = plan.results !== 'options' || !plan.count ? null : mode === 'arriveBy' ? 'earlier' : 'later';
  const apart = apartWay ? nearestFirst(distinct.filter(isNextDeparture), apartWay) : [];
  const listed = apartWay ? distinct.filter((entry) => !isNextDeparture(entry)) : distinct;
  // A walk with no train comes first or last, whenever it sets off.
  const unique = count ? [...listed].sort(byDeparture) : listed;
  const acrossMidnight = apiQuery(query).acrossMidnight ?? false;
  const first = unique[0];
  const asked = askedMinutes(query, serviceDate);
  const resume = resumeMinutes(plan, serviceDate, serviceDate);
  const { at: next, on } = count
    ? goesOnFrom(
        mode,
        resume,
        unique,
        plan.results !== 'departures' && !unique.every(isTimed),
        serviceDate,
        0,
        acrossMidnight,
      )
    : { at: null, on: null };
  const otherOn = count && !acrossMidnight ? serviceDate : null;
  if (!first && (next === null || asked === null)) return null;
  const cursor = (count ? countedCursor(unique) : cursorOf(unique, mode)) ?? {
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
  const ended = Boolean(count) && next === null;
  // The first one leaving from here on is listed or on a later page. Of an
  // answer without `count`, only from its own journey on.
  const listedFrom = count ? asked : cursor.laterFrom + 1;
  const reach = (direction: PageDirection, at: number | null) =>
    pageReach(plan, direction, unique, at, serviceDate, acrossMidnight, { asked: mode, midnight: 0, before: null });
  const list: PlanList = {
    base: plan,
    query,
    serviceDate,
    entries: unique,
    apart,
    apartWay,
    ...pastApart(cursor, apart),
    earlierDone: ended && mode === 'arriveBy',
    laterDone: ended && mode === 'departAfter',
    earlierPage: reach('earlier', mode === 'arriveBy' ? next : null),
    laterPage: reach('later', mode === 'departAfter' ? next : null),
    earlierOn: mode === 'arriveBy' ? on : otherOn,
    laterOn: mode === 'departAfter' ? on : otherOn,
    byDeparture: Boolean(count),
    swept: query.viaCrs?.length
      ? null
      : mode === 'departAfter'
        ? listedFrom
        : (firstToArrive(unique)?.departure ?? asked),
    sweptBefore: mode === 'arriveBy' && count ? asked : null,
    sweep: null,
    sweepless: mode === 'arriveBy' && plan.results === 'departures',
    provisional: plan.provisional,
  };
  // Both dates' trains already take over after this page.
  if (mode === 'arriveBy' && next !== null && on === null && !acrossMidnight) {
    sweepBack(list, unique, { serviceDate, acrossMidnight, ended: false, takesOver: true });
    list.sweepless = false;
  }
  return list;
}

/** Marks what an earlier `page` of `serviceDate` leaves for a [`Sweep`], in
 * `list`: back to the train that arrives first, where the next page starts,
 * and after the last page for the date (`ended` or `takesOver`), to the start
 * of the day. */
function sweepBack(
  list: PlanList,
  page: readonly PlanEntry[],
  at: { serviceDate: string; acrossMidnight: boolean; ended: boolean; takesOver: boolean },
): void {
  if (list.swept === null) return;
  const midnight = daysBetween(list.serviceDate, at.serviceDate) * MINUTES_PER_DAY;
  let back = firstToArrive(page)?.departure;
  if (at.ended || at.takesOver) {
    // Where a walk or a Tube ride will do, a page covers about an hour, and
    // this would go through the whole day a second time.
    const walkable = ![...list.entries, ...page].every(isTimed);
    const reach = walkable ? list.swept - SLOWEST_BESIDE_A_WALK_MINUTES : midnight;
    back = Math.max(midnight, Math.min(back ?? Infinity, reach));
  }
  if (back === undefined) return;
  const swept = list.swept;
  const before = Math.max(swept, list.sweptBefore ?? swept);
  if (list.sweepless && !at.ended && !at.takesOver) {
    list.sweptBefore = before;
  } else if (back < before) {
    // Those pages had every train of the dates they asked for. The day before's
    // that arrive after the overnight hours are on none.
    const own = [at.serviceDate, ...(at.acrossMidnight ? [addCalendarDays(at.serviceDate, 1)] : [])];
    const known = list.sweepless ? back : swept;
    list.sweep = sweepOf(list.serviceDate, back, before, (date) => (own.includes(date) ? known : before));
    list.sweptBefore = null;
  }
  list.swept = Math.min(swept, back);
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
 * An answer to `count` says itself where to go on from: [`mergeCounted`].
 * `acrossMidnight` says whether both dates' trains were asked for. */
export function mergePage(
  list: PlanList,
  direction: PageDirection,
  plan: TripPlanResponse,
  serviceDate: string,
  acrossMidnight = false,
): { list: PlanList; added: number } {
  const merged = departuresAsked(plan)
    ? mergeCounted(list, direction, plan, serviceDate, acrossMidnight)
    : mergeFastest(list, direction, plan, serviceDate, acrossMidnight);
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

function reachBefore(list: PlanList, direction: PageDirection, midnight: number) {
  return {
    asked: timingMode(list.query),
    midnight,
    before: direction === 'later' ? list.laterPage : list.earlierPage,
  };
}

/** [`mergePage`] for an answer without `count`: the one best journey, or
 * "Compare options". */
function mergeFastest(
  list: PlanList,
  direction: PageDirection,
  plan: TripPlanResponse,
  serviceDate: string,
  acrossMidnight: boolean,
): { list: PlanList; added: number } {
  const page = pageEntries(plan, serviceDate, list.serviceDate) ?? [];
  const cursor = cursorOf(page, direction === 'later' ? 'departAfter' : 'arriveBy');
  const beyond = page.filter((entry) =>
    direction === 'later'
      ? entry.departure > list.laterFrom
      : // Pages with `count` can have listed a slow train that left sooner.
        list.byDeparture || entry.departure < list.earlierLeaving,
  );
  const fresh = newIn(list, beyond).map(fromFurtherPage);
  // A walk (or a Tube ride) can start at any time, so it is no later departure.
  const isApart = (entry: PlanEntry) => direction === list.apartWay && isTimed(entry);
  const listed = fresh.filter((entry) => !isApart(entry));
  const apart = fresh.filter(isApart);
  const merged = { ...list, sweepless: false, provisional: list.provisional || plan.provisional };
  const reach = pageReach(plan, direction, page, null, serviceDate, acrossMidnight, reachBefore(list, direction, 0));
  if (direction === 'later') {
    merged.laterPage = reach;
    merged.entries = list.byDeparture ? inOrder(list, listed) : [...list.entries, ...listed];
    merged.laterFrom = cursor ? Math.max(list.laterFrom + 1, cursor.laterFrom) : list.laterFrom + WALK_STEP_MINUTES;
    merged.laterDone = page.length === 0;
    merged.laterOn = null;
  } else {
    merged.earlierPage = reach;
    merged.entries = list.byDeparture ? inOrder(list, listed) : [...listed, ...list.entries];
    merged.earlierBefore = cursor
      ? Math.min(list.earlierBefore - 1, cursor.earlierBefore)
      : list.earlierBefore - WALK_STEP_MINUTES;
    merged.earlierLeaving = Math.min(list.earlierLeaving, cursor?.earlierLeaving ?? Infinity);
    merged.earlierDone = page.length === 0;
    merged.earlierOn = null;
  }
  if (apart.length > 0) {
    // One of these pages can list a slower route that leaves after the next
    // page's own, so the whole section is put in order.
    const next = apart.map((entry) => asNextDeparture(entry, direction));
    merged.apart = nearestFirst([...list.apart, ...next], direction);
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
  acrossMidnight: boolean,
): { list: PlanList; added: number } {
  const page = pageEntries(plan, serviceDate, list.serviceDate) ?? [];
  const midnight = daysBetween(list.serviceDate, serviceDate) * MINUTES_PER_DAY;
  const mode = direction === 'later' ? 'departAfter' : 'arriveBy';
  const resume = resumeMinutes(plan, serviceDate, list.serviceDate);
  const walkOnly = plan.results !== 'departures' && ![...list.entries, ...page].every(isTimed);
  const { at: next, on } = goesOnFrom(mode, resume, page, walkOnly, serviceDate, midnight, acrossMidnight);
  // `results=departures` has a walk or a Tube ride with no train on every page,
  // the best one from its own time: the one listed will do.
  const hasWalk = plan.results === 'departures' && !list.entries.every(isTimed);
  // Later: one leaving before the time asked for is a late train the search
  // had later than it is.
  const fresh = newIn(
    list,
    page.filter(
      (entry) => (direction === 'earlier' || entry.departure > list.laterFrom) && !(hasWalk && !isTimed(entry)),
    ),
  );
  const added = fresh.length;
  const merged: PlanList = {
    ...list,
    entries: inOrder(list, fresh),
    byDeparture: true,
    sweepless: list.sweepless && plan.results === 'departures',
    provisional: list.provisional || plan.provisional,
  };
  // Where both dates' trains take over, exactly from there, even if that is a
  // step back: beside a walk, this date's pages can already be past it.
  const takesOver = next !== null && on === null && !acrossMidnight;
  const reach = pageReach(
    plan,
    direction,
    page,
    next,
    serviceDate,
    acrossMidnight,
    reachBefore(list, direction, midnight),
  );
  if (direction === 'later') {
    merged.laterPage = reach;
    merged.laterFrom = takesOver ? next - 1 : Math.max(list.laterFrom + 1, (next ?? 0) - 1);
    merged.laterDone = next === null;
    merged.laterOn = on;
    return { list: merged, added };
  }
  merged.earlierBefore = takesOver ? next + 1 : Math.min(list.earlierBefore - 1, (next ?? midnight) + 1);
  merged.earlierLeaving = Math.min(list.earlierLeaving, ...page.filter(isTimed).map((entry) => entry.departure));
  merged.earlierPage = reach;
  merged.earlierDone = next === null;
  merged.earlierOn = on;
  sweepBack(merged, page, { serviceDate, acrossMidnight, ended: next === null, takesOver });
  if (takesOver) merged.sweepless = false;
  return { list: merged, added };
}

/** `list` with the answer to its [`Sweep`]'s next request merged in: the
 * direct trains that no earlier page will list. Only those: the answer's
 * other journeys may set off sooner than they need to. `null` for a date with
 * no trains to ask about. */
export function mergeSweep(list: PlanList, plan: TripPlanResponse | null): { list: PlanList; added: number } {
  if (!list.sweep) return { list, added: 0 };
  const [sweep, ...rest] = list.sweep;
  const page = (plan && pageEntries(plan, sweep.serviceDate, list.serviceDate)) ?? [];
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
  const resume = plan && resumeMinutes(plan, sweep.serviceDate, list.serviceDate);
  const next = resume === null ? sweep.until : Math.max(resume, sweep.next + 1);
  const [after, ...others] = next < sweep.until ? [{ ...sweep, next }, ...rest] : rest;
  const merged: PlanList = {
    ...list,
    entries: inOrder(list, fresh),
    sweep: after ? [after, ...others] : null,
  };
  return { list: merged, added: fresh.length };
}

/** The entries of `page` that `list` doesn't have, each once. */
function newIn(list: PlanList, page: readonly PlanEntry[]): PlanEntry[] {
  const seen = new Set(shownEntries(list).map((entry) => entry.key));
  return page.filter((entry) => !seen.has(entry.key) && seen.add(entry.key));
}

/** `list`'s entries with `fresh` among them, by departure. */
function inOrder(list: PlanList, fresh: readonly PlanEntry[]): PlanEntry[] {
  if (fresh.length === 0) return list.entries;
  return [...list.entries, ...fresh].sort(byDeparture);
}

function byDeparture(a: PlanEntry, b: PlanEntry): number {
  return a.departure - b.departure || a.arrival - b.arrival;
}

/** Whether there is nothing more to look for in `direction`. */
export function isDone(list: PlanList, direction: PageDirection): boolean {
  return direction === 'earlier' ? list.earlierDone && list.sweep === null : list.laterDone;
}

/** Every journey on the page: the list, then the departures shown apart. */
export function shownEntries(list: PlanList): PlanEntry[] {
  return [...list.entries, ...list.apart];
}

/** The list as one `TripPlanResponse`, shaped as the results view reads a
 * single page: `segments[s].itineraries[j]` and `journeys[j]` aligned with
 * [`shownEntries`]. */
export function listPlan(list: PlanList): TripPlanResponse {
  const shown = shownEntries(list);
  return {
    ...list.base,
    provisional: list.provisional,
    segments: list.base.segments.map((segment, s) => ({
      ...segment,
      itineraries: shown.flatMap((entry) => entry.parts.slice(s, s + 1)),
      noResultReason: shown.length > 0 ? null : segment.noResultReason,
    })),
    journeys: shown.map((entry) => entry.journey),
  };
}
