import {
  fetchTripPlan,
  operatorFilterParam,
  TripPlanError,
  type TripPlanQuery,
  type TripPlanRequest,
} from './tripPlan';
import {
  countedReach,
  daysBetween,
  departuresAsked,
  isDone,
  mergePage,
  mergeSweep,
  pageQuery,
  type PageDirection,
  type PlanList,
  type Sweep,
} from './tripPlanPaging';
import { apiQuery, calendarAt, serviceMinutes, timingMode, withTiming, type TimingMode } from './tripPlanTiming';
import type { TripPlanResponse } from './types';

/* How /plan asks for its results: the one place that knows which
 * `GET /Trips/plan` request answers a search, and how a page is put
 * together. The list (`tripPlanPaging.ts`) and the cards
 * (`DepartureOption`) only see the pages. */

/** How many departures a plain search lists, and each page adds. */
export const DEPARTURES_PER_PAGE = 3;
/** How many options "Compare options" asks for, the most the api takes. */
export const OPTIONS_TO_COMPARE = 5;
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

/** Whether a search lists departures: from one place to another, for a time,
 * without "Compare options". */
export function listsDepartures(
  query: Pick<TripPlanQuery, 'results' | 'departAfter' | 'arriveBy' | 'waypointCrs'>,
): boolean {
  return (
    query.results === 'fastest' &&
    Boolean(query.arriveBy || query.departAfter) &&
    query.waypointCrs.every((code) => code.trim() === '')
  );
}

/** `sent` (from [`apiQuery`]) as `results=departures`: the api's own list of
 * the next departures, without the other routes it can add. `null` for a search
 * that lists none, one the api refuses it for ("Prefer these" operators), or
 * one with a cap on changes: `departures` leaves out every route over it, where
 * a plain search shows the route and says so. */
export function departuresRequest(sent: TripPlanQuery): TripPlanRequest | null {
  if (!listsDepartures(sent)) return null;
  if (operatorFilterParam(sent)?.[0] === 'preferOperator' || sent.maxChanges !== undefined) return null;
  return { ...sent, results: 'departures', count: DEPARTURES_PER_PAGE, alternatives: false };
}

/** `sent` (from [`apiQuery`]) asking for the next `count` departures with
 * `results=fastest`, every direct train among them: what a search falls back
 * to. Unchanged where the api refuses `count`: with "Compare options", stops
 * to call at, no time, or a time before 03:00 (`acrossMidnight`). Those find
 * one route. */
export function fallbackRequest(sent: TripPlanQuery, count: number = DEPARTURES_PER_PAGE): TripPlanQuery {
  return listsDepartures(sent) && !sent.acrossMidnight ? { ...sent, count, direct: 'all' } : sent;
}

/** What the api lets one visitor ask for: ten plans at once, refilled at 20 a
 * minute (`API_RATE_LIMIT_TRIP_PLAN_*`). A page that adds nothing is followed
 * by another by itself, and those stop while there is still enough left for the
 * visitor's next click, so clicking again and again is not refused. */
export class RequestBudget {
  private left = 10;
  private at = performance.now();

  spend(): void {
    this.refill();
    this.left -= 1;
  }

  /** Whether `cost` requests the visitor didn't ask for can be made, with
   * `keep` left for the next click. */
  canGoOn(cost: number, keep: number): boolean {
    this.refill();
    return this.left >= cost + keep;
  }

  private refill(): void {
    const now = performance.now();
    this.left = Math.min(10, this.left + (now - this.at) / 3000);
    this.at = now;
  }
}

/** Which searches the api has refused one kind of request for
 * (`results=departures`, or a `count` with "Compare options"), for as long as
 * the planner stays open, so that none is asked twice. */
export class RequestSupport {
  private off = false;
  private readonly refused = new Set<string>();

  has(query: TripPlanQuery): boolean {
    return !this.off && !this.refused.has(optionsKey(query));
  }

  /** `query` was refused, and answered without it. With no options of its own
   * to blame, the api has it switched off, or is older. */
  refuse(query: TripPlanQuery): void {
    if (hasOptions(query)) this.refused.add(optionsKey(query));
    else this.off = true;
  }
}

function searchOptions(query: TripPlanQuery): string[][] {
  return [
    query.viaCrs ?? [],
    query.avoidCrs ?? [],
    query.avoidStopCrs ?? [],
    query.avoidChangeCrs ?? [],
    operatorFilterParam(query) ?? [],
  ];
}

const optionsKey = (query: TripPlanQuery) => JSON.stringify(searchOptions(query));
const hasOptions = (query: TripPlanQuery) => searchOptions(query).some((option) => option.length > 0);

/** What the requests of one planner share. */
export class PlanSession {
  readonly budget = new RequestBudget();
  readonly departures = new RequestSupport();
  readonly compareCount = new RequestSupport();
}

/** A newer search has taken this one's place: its answer is nobody's. */
class Superseded extends Error {}

/** The requests of one search or click, five at most. */
class Asker {
  /** The api was too busy for `results=departures`: the rest of the click
   * doesn't ask for it. */
  private busy = false;
  private spent = 0;
  private readonly session: PlanSession;
  private readonly isCurrent: () => boolean;

  constructor(session: PlanSession, isCurrent: () => boolean) {
    this.session = session;
    this.isCurrent = isCurrent;
  }

  /** How many requests the next page can take: two when `results=departures`
   * can turn out to be busy. */
  private pageCost(sent: TripPlanQuery): number {
    return !this.busy && departuresRequest(sent) !== null && this.session.departures.has(sent) ? 2 : 1;
  }

  /** Whether to go on by itself with the page for `sent`, or with a search for
   * slow trains (`null`). */
  canGoOn(sent: TripPlanQuery | null, query: TripPlanQuery): boolean {
    return this.canSpend(sent ? this.pageCost(sent) : 1, query);
  }

  private canSpend(cost: number, query: TripPlanQuery): boolean {
    const keep = departuresRequest(apiQuery(query)) !== null && this.session.departures.has(query) ? 2 : 1;
    return this.spent + cost <= MAX_REQUESTS_PER_PAGE && this.session.budget.canGoOn(cost, keep);
  }

  /** The answer to `sent`, as `results=departures` or, when that is refused or
   * busy, as [`fallbackRequest`]. Both say where the next page starts
   * (`resumeFrom`) and mean the same by it, so either can follow the other. */
  async ask(sent: TripPlanQuery): Promise<TripPlanResponse> {
    const { departures } = this.session;
    const request = departuresRequest(sent);
    if (request === null || !departures.has(sent)) return this.fetch(fallbackRequest(sent));
    let refused = false;
    if (!this.busy) {
      try {
        return await this.fetch(request);
      } catch (error) {
        if (!(error instanceof TripPlanError) || (error.status !== 400 && error.status !== 503)) throw error;
        refused = error.status === 400;
        this.busy = !refused;
      }
    }
    if (!this.isCurrent()) throw new Superseded();
    const plan = await this.fetch(fallbackRequest(sent));
    if (refused) departures.refuse(sent);
    if (refused || !isLastPage(plan)) return plan;
    // Only `results=departures` waits for a walk or a Tube ride that isn't
    // running yet, so it can know of more. It may not be busy any longer.
    if (!this.isCurrent() || !this.canSpend(1, sent)) return plan;
    try {
      return await this.fetch(request);
    } catch {
      return plan;
    }
  }

  /** The first answer for "Compare options": up to [`OPTIONS_TO_COMPARE`],
   * the last of them later (or earlier) trains, or the few that differ from an
   * api that refuses the `count`, or is too busy for it: it runs few such
   * searches at once. A further page asks for those few alone. */
  async compare(sent: TripPlanQuery): Promise<TripPlanResponse> {
    const { compareCount } = this.session;
    if (!compareCount.has(sent)) return this.fetch(sent);
    let refused = false;
    try {
      return await this.fetch({ ...sent, count: OPTIONS_TO_COMPARE });
    } catch (error) {
      if (!(error instanceof TripPlanError) || (error.status !== 400 && error.status !== 503)) throw error;
      refused = error.status === 400;
    }
    if (!this.isCurrent()) throw new Superseded();
    const plan = await this.fetch(sent);
    if (refused) compareCount.refuse(sent);
    return plan;
  }

  /** The slow direct trains of one date, `null` when it has no timetable
   * (404), or the api doesn't know a stop on it (400): the day before the
   * first one published, say. The pages beside it are still whole. */
  async sweep(sent: TripPlanQuery): Promise<TripPlanResponse | null> {
    try {
      return await this.fetch(sent);
    } catch (error) {
      if (error instanceof TripPlanError && (error.status === 404 || error.status === 400)) return null;
      throw error;
    }
  }

  fetch(request: TripPlanRequest): Promise<TripPlanResponse> {
    this.spent += 1;
    this.session.budget.spend();
    return fetchTripPlan(request);
  }
}

const isEmpty = (plan: TripPlanResponse) => plan.segments.every((segment) => segment.itineraries.length === 0);

/** Whether an answer says that nothing is left after it. */
const isLastPage = (plan: TripPlanResponse) => (departuresAsked(plan) ? !plan.resumeFrom : isEmpty(plan));

/** The visitor's own search. Its first page can be empty with more after it
 * (`resumeFrom`), so it looks a little further before saying so. */
export async function searchPlan(
  query: TripPlanQuery,
  session = new PlanSession(),
  isCurrent: () => boolean = () => true,
): Promise<PlanPage> {
  const asker = new Asker(session, isCurrent);
  let sent = apiQuery(query);
  for (let request = 1; ; request += 1) {
    const plan = await (query.results === 'options' ? asker.compare(sent) : asker.ask(sent));
    const page = { plan, serviceDate: sent.date };
    if (!isEmpty(plan) || !plan.resumeFrom || request >= MAX_REQUESTS_PER_SEARCH || !isCurrent()) return page;
    if (!asker.canGoOn(sent, query)) return page;
    const mode = timingMode(query);
    const next = serviceMinutes(plan.resumeFrom);
    if (sent.acrossMidnight) {
      const on = apiQuery(withTiming(sent, mode, calendarAt(sent.date, next)));
      // Past the hours both dates are searched for, the list goes on by itself.
      if (!on.acrossMidnight || on.date !== sent.date) return page;
      sent = on;
    } else {
      // Past `countedReach` too (`startList`).
      if (!countedReach(mode, next)) return page;
      sent = onOneDate(sent, sent.date, mode, next);
    }
  }
}

/** `query` at `minutes` from `serviceDate`'s midnight, on that date's trains
 * alone. */
function onOneDate(query: TripPlanQuery, serviceDate: string, mode: TimingMode, minutes: number): TripPlanQuery {
  const at = { date: serviceDate, time: calendarAt(serviceDate, minutes).time };
  return { ...withTiming(query, mode, at), ...(minutes >= 1440 && { dayOffset: 1 }) };
}

/** The next page's search in `direction`, from where the last said to go on. */
function nextPage(list: PlanList, direction: PageDirection): TripPlanQuery {
  const [on, mode, at] =
    direction === 'later'
      ? ([list.laterOn, 'departAfter', list.laterFrom + 1] as const)
      : ([list.earlierOn, 'arriveBy', list.earlierBefore - 1] as const);
  if (on === null) return apiQuery(pageQuery(list, direction));
  return onOneDate(list.query, on, mode, at - daysBetween(list.serviceDate, on) * 1440);
}

/** The next search for slow direct trains ([`Sweep`]). */
function nextSweep(list: PlanList, [{ serviceDate, next }]: Sweep): TripPlanQuery {
  const at = next - daysBetween(list.serviceDate, serviceDate) * 1440;
  return fallbackRequest(onOneDate(list.query, serviceDate, 'departAfter', at), MAX_DEPARTURES);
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
 * so it takes two requests as a rule, and never more than five: what is left
 * waits for the next click. `isCurrent` says whether the visitor
 * still wants it. */
export async function loadMore(
  list: PlanList,
  direction: PageDirection,
  session: PlanSession,
  isCurrent: () => boolean = () => true,
): Promise<MoreRoutes> {
  const more: MoreRoutes = { list, added: 0, plans: [] };
  const asker = new Asker(session, isCurrent);
  for (let request = 1; ; request += 1) {
    const sweep = direction === 'earlier' ? more.list.sweep : null;
    const sent = sweep ? nextSweep(more.list, sweep) : nextPage(more.list, direction);
    if (request > 1 && !asker.canGoOn(sweep ? null : sent, list.query)) break;
    let plan: TripPlanResponse | null;
    let merged: { list: PlanList; added: number };
    try {
      if (sweep) {
        plan = await asker.sweep(sent);
        merged = mergeSweep(more.list, plan);
      } else {
        plan = await asker.ask(sent);
        merged = mergePage(more.list, direction, plan, sent.date, sent.acrossMidnight);
      }
    } catch (error) {
      if (error instanceof Superseded) break;
      return { ...more, error };
    }
    if (!isCurrent()) break;
    more.list = merged.list;
    more.added += merged.added;
    if (plan) more.plans.push(plan);
    if (isDone(more.list, direction)) break;
    if (more.added > 0 && !(direction === 'earlier' && more.list.sweep)) break;
    if (more.added === 0 && plan && departuresAsked(plan) && request >= MAX_REQUESTS_WITH_NOTHING_NEW) break;
  }
  return more;
}
