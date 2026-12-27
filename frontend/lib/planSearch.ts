import { fetchTripPlan, type TripPlanQuery } from './tripPlan';
import {
  countedReach,
  daysBetween,
  isDone,
  mergePage,
  mergeSweep,
  pageQuery,
  type PageDirection,
  type PlanList,
} from './tripPlanPaging';
import {
  OVERNIGHT_CUTOFF,
  apiQuery,
  calendarAt,
  serviceMinutes,
  timingMode,
  withTiming,
  type TimingMode,
} from './tripPlanTiming';
import type { TripPlanResponse } from './types';

/* How /plan asks for its results: the one place that knows which
 * `GET /Trips/plan` request answers a search, and how a page is put
 * together. The list (`tripPlanPaging.ts`) and the cards
 * (`DepartureOption`) only see the pages. */

/** How many departures a plain search lists, and each page adds. */
export const DEPARTURES_PER_PAGE = 5;
/** The most `count` takes (`crates/api/src/routes/trips.rs`: `MAX_COUNT`). */
const MAX_DEPARTURES = 8;

/** The most requests one "Earlier routes" or "Later routes" click makes,
 * and the most a search makes for its first page. */
export const MAX_REQUESTS_PER_PAGE = 5;
const MAX_REQUESTS_PER_SEARCH = 3;
/** After this many answers to `count` with nothing new, a click stops and
 * says how far it looked. Where a walk or a Tube ride beats the trains, each
 * covers about an hour, can take the api 4 seconds, and holds only the same
 * walk: up to 48 of them in a row. */
const MAX_REQUESTS_WITH_NOTHING_NEW = 3;

/** One answer, and the service date it was asked for: what its times
 * count from. */
export interface PlanPage {
  plan: TripPlanResponse;
  serviceDate: string;
}

/** `sent` (from [`apiQuery`]) asking for the next `count` departures, every
 * direct train among them, or unchanged where the api refuses `count`: with
 * "Compare options", stops to call at, no time, or a time before 03:00
 * (`acrossMidnight`). Those searches answer as they did before. */
export function departuresQuery(sent: TripPlanQuery, count: number = DEPARTURES_PER_PAGE): TripPlanQuery {
  return listsDepartures(sent) ? { ...sent, count, direct: 'all' } : sent;
}

/** Whether a search lists departures: [`departuresQuery`]'s rule. */
export function listsDepartures(
  query: Pick<TripPlanQuery, 'results' | 'departAfter' | 'arriveBy' | 'waypointCrs'>,
): boolean {
  const time = query.arriveBy || query.departAfter;
  return (
    query.results === 'fastest' &&
    time !== undefined &&
    // Searched as the day before's trains, `acrossMidnight` (`apiQuery`).
    time >= OVERNIGHT_CUTOFF &&
    query.waypointCrs.every((code) => code.trim() === '')
  );
}

/** What the api lets one visitor ask for: ten plans at once, refilled at 20 a
 * minute (`API_RATE_LIMIT_TRIP_PLAN_*`). A page that adds nothing is followed
 * by another by itself, and those stop while there is still one left for the
 * visitor's next click, so clicking again and again is not refused. */
export class RequestBudget {
  private left = 10;
  private at = performance.now();

  spend(): void {
    this.refill();
    this.left -= 1;
  }

  /** Whether a request the visitor didn't ask for can be made. */
  canGoOn(): boolean {
    this.refill();
    return this.left >= 2;
  }

  private refill(): void {
    const now = performance.now();
    this.left = Math.min(10, this.left + (now - this.at) / 3000);
    this.at = now;
  }
}

/** The visitor's own search. Its first page can be empty with more after it
 * (`resumeFrom`), so it looks a little further before saying so. */
export async function searchPlan(query: TripPlanQuery, budget = new RequestBudget()): Promise<PlanPage> {
  let sent = departuresQuery(apiQuery(query));
  for (let request = 1; ; request += 1) {
    budget.spend();
    const plan: TripPlanResponse = await fetchTripPlan(sent);
    const empty = plan.segments.every((segment) => segment.itineraries.length === 0);
    if (!empty || !plan.resumeFrom || request >= MAX_REQUESTS_PER_SEARCH || !budget.canGoOn()) {
      return { plan, serviceDate: sent.date };
    }
    const mode = timingMode(query);
    const next = serviceMinutes(plan.resumeFrom);
    // Past `countedReach` the list goes on by itself (`startList`).
    if (!countedReach(mode, next)) return { plan, serviceDate: sent.date };
    sent = countedQuery(sent, sent.date, mode, next, DEPARTURES_PER_PAGE);
  }
}

/** `query` asking for departures at `minutes` from `serviceDate`'s midnight,
 * on that date's trains alone. */
function countedQuery(
  query: TripPlanQuery,
  serviceDate: string,
  mode: TimingMode,
  minutes: number,
  count: number,
): TripPlanQuery {
  const at = { date: serviceDate, time: calendarAt(serviceDate, minutes).time };
  return { ...withTiming(query, mode, at), ...(minutes >= 1440 && { dayOffset: 1 }), count, direct: 'all' };
}

/** The next request in `direction`. After an answer to `count`, where that
 * said to go on from. */
function nextRequest(list: PlanList, direction: PageDirection): TripPlanQuery {
  const counted = (serviceDate: string, mode: TimingMode, at: number, count: number) => {
    return countedQuery(list.query, serviceDate, mode, at - daysBetween(list.serviceDate, serviceDate) * 1440, count);
  };
  if (direction === 'earlier' && list.sweep) {
    return counted(list.sweep.serviceDate, 'departAfter', list.sweep.next, MAX_DEPARTURES);
  }
  const [on, mode, at] =
    direction === 'later'
      ? ([list.laterOn, 'departAfter', list.laterFrom + 1] as const)
      : ([list.earlierOn, 'arriveBy', list.earlierBefore - 1] as const);
  if (on !== null) return counted(on, mode, at, DEPARTURES_PER_PAGE);
  return departuresQuery(apiQuery(pageQuery(list, direction)));
}

/** What a click on "Earlier routes" or "Later routes" found. */
export interface MoreRoutes {
  list: PlanList;
  added: number;
  /** The answers, for the station names in them. */
  plans: TripPlanResponse[];
  /** The request that failed. What the ones before it found still counts,
   * and the next click carries on from there. */
  error?: unknown;
}

/** Looks further in `direction` until it has something new to show, there is
 * nothing more, or it has asked enough for one click. An earlier page is not
 * finished until the slow direct trains beside it are looked for (`Sweep`),
 * so it takes two requests as a rule. `isCurrent` says whether the visitor
 * still wants it. */
export async function loadMore(
  list: PlanList,
  direction: PageDirection,
  budget: RequestBudget,
  isCurrent: () => boolean = () => true,
): Promise<MoreRoutes> {
  const more: MoreRoutes = { list, added: 0, plans: [] };
  for (let request = 1; request <= MAX_REQUESTS_PER_PAGE; request += 1) {
    if (request > 1 && !budget.canGoOn()) break;
    const sent = nextRequest(more.list, direction);
    const sweeping = direction === 'earlier' && more.list.sweep !== null;
    let plan: TripPlanResponse;
    try {
      budget.spend();
      plan = await fetchTripPlan(sent);
    } catch (error) {
      return { ...more, error };
    }
    if (!isCurrent()) break;
    const merged = sweeping ? mergeSweep(more.list, plan) : mergePage(more.list, direction, plan, sent.date);
    more.list = merged.list;
    more.added += merged.added;
    more.plans.push(plan);
    if (isDone(more.list, direction)) break;
    if (more.added > 0 && !(direction === 'earlier' && more.list.sweep)) break;
    if (more.added === 0 && plan.count && request >= MAX_REQUESTS_WITH_NOTHING_NEW) break;
  }
  return more;
}
