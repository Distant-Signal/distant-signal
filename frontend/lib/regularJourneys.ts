import dayjs from 'dayjs';
import { LONDON_TZ, londonToday } from './londonWallClock';
import { optionalTemplateRef, templateRef } from './publicId';
import { weekdayPlural } from './templateRecurrence';
import { operatorFilterParam, setListParams, trainLegsForTracking, type TripPlanQuery } from './tripPlan';
import { itineraryLegsForSaving } from './tripPlanSave';
import type {
  PlanOptions,
  JourneyLegDetail,
  JourneyTemplateListItem,
  TemplateTarget,
  TripPlanItinerary,
  UsualItinerary,
  UsualItineraryLeg,
} from './types';

/** Regular journeys (docs/superpowers/specs/2026-11-06-regular-journeys-design.md):
 * a journey template with a target time, its plan options and the usual
 * train. The UI says "regular journey"; the API keeps `JourneyTemplate`. */

/** Where the pages live (§4.4). `/journeys/templates` redirects here. */
export const REGULAR_JOURNEYS_HREF = '/journeys/regular';
export const NEW_REGULAR_JOURNEY_HREF = '/journeys/regular/new';

/** A regular journey's page, by its `r_` id (or the numeric id an api
 * with none yet returns: see `templateRef`). */
export function regularJourneyHref(ref: string): string {
  return `${REGULAR_JOURNEYS_HREF}/${ref}`;
}

/** A regular journey's different times on some days (R3), as its card and
 * page read them: "Fridays: leave after 06:45, Sundays: arrive by 13:00";
 * `null` for none. */
export function dayOverridesSummary(overrides: readonly { weekday: number; target: TemplateTarget }[]): string | null {
  if (overrides.length === 0) return null;
  return overrides.map((item) => `${weekdayPlural(item.weekday)}: ${targetLabel(item.target)}`).join(', ');
}

/** "leave after 07:45" or "arrive by 08:30" (a target's own words, lower
 * case, to follow a route). The day after is "arrive by 00:30 the next
 * day". */
export function targetLabel(target: TemplateTarget): string {
  const time = target.time.slice(0, 5);
  const words = target.kind === 'arrive_by' ? `arrive by ${time}` : `leave after ${time}`;
  return target.dayOffset === 1 ? `${words} the next day` : words;
}

/** A London instant as a clock time and the days after `date` it falls. */
function clockOn(instant: dayjs.Dayjs, date: string): { time: string; dayOffset: number } {
  const local = instant.tz(LONDON_TZ);
  const offset = Math.max(0, Math.round(local.startOf('day').diff(dayjs.tz(date, LONDON_TZ), 'day', true)));
  return { time: local.format('HH:mm'), dayOffset: Math.min(offset, 1) };
}

/** `HH:MM` from a planner time (`HH:MM` or `HH:MM:SS`). */
function hhmm(time: string): string {
  return time.slice(0, 5);
}

const ATOC_CODE = /^[A-Z0-9]{2}$/;

/** The chosen itineraries as a usual itinerary (§4.1): each train leg's
 * UID, stations, operator code and booked clock times (the public time,
 * else the working one), with the date it was planned on so the api can
 * check its calls; each Tube, walk, bus or tram leg's mode, places and
 * minutes. The legs are the ones "Track this journey" saves
 * (`itineraryLegsForSaving`), in the same order. */
export function usualItineraryFromPlan(
  itineraries: TripPlanItinerary[],
  nameFor: (code: string) => string | undefined,
): UsualItinerary {
  const bodies = itineraryLegsForSaving(itineraries, nameFor);
  const trains = trainLegsForTracking(itineraries);
  let trainIndex = 0;
  const legs: UsualItineraryLeg[] = [];
  for (const body of bodies) {
    if ('trainUid' in body) {
      const train = trains[trainIndex];
      trainIndex += 1;
      if (!train) continue;
      const departs = train.publicDeparture ?? train.scheduledDeparture;
      const departsOffset = train.publicDeparture ? (train.publicDepartureDayOffset ?? 0) : train.departureDayOffset;
      legs.push({
        kind: 'train',
        trainUid: body.trainUid,
        serviceDate: body.serviceDate,
        atocCode: train.operator && ATOC_CODE.test(train.operator) ? train.operator : null,
        originCrs: body.originCrs ?? null,
        destinationCrs: body.destinationCrs ?? null,
        departs: hhmm(departs),
        departsDayOffset: Math.min(departsOffset, 1),
        arrives: hhmm(train.scheduledArrival),
        arrivesDayOffset: Math.min(train.arrivalDayOffset, 1),
        transitMode: null,
        originName: null,
        destinationName: null,
        lineName: null,
        minutes: null,
      });
      continue;
    }
    const start = dayjs(body.plannedDeparture);
    const end = dayjs(body.plannedArrival);
    const date = start.tz(LONDON_TZ).format('YYYY-MM-DD');
    const departs = clockOn(start, date);
    const arrives = clockOn(end, date);
    legs.push({
      kind: 'untracked',
      trainUid: null,
      serviceDate: null,
      atocCode: null,
      originCrs: null,
      destinationCrs: null,
      departs: departs.time,
      departsDayOffset: departs.dayOffset,
      arrives: arrives.time,
      arrivesDayOffset: arrives.dayOffset,
      transitMode: body.transitMode,
      originName: body.originName ?? null,
      destinationName: body.destinationName ?? null,
      lineName: body.lineName ?? null,
      minutes: Math.max(0, Math.round(end.diff(start, 'minute', true))),
    });
  }
  return { legs };
}

/** The usual itinerary's train legs, in order. */
export function usualTrainLegs(itinerary: UsualItinerary | null | undefined): UsualItineraryLeg[] {
  return (itinerary?.legs ?? []).filter((leg) => leg.kind === 'train');
}

/** Whether `option` (from "Find trains") rides the usual itinerary's
 * trains: the same train UIDs, in order, each leaving at the same booked
 * time. Not the service date, so a usual train picked on another day is
 * still found. */
export function isUsualOption(option: TripPlanItinerary, usual: UsualItinerary | null | undefined): boolean {
  const wanted = usualTrainLegs(usual);
  if (wanted.length === 0) return false;
  const found = usualTrainLegs(usualItineraryFromPlan([option], () => undefined));
  return (
    found.length === wanted.length &&
    found.every((leg, index) => {
      const other = wanted[index];
      return (
        other !== undefined &&
        (leg.trainUid ?? '').toUpperCase() === (other.trainUid ?? '').toUpperCase() &&
        Boolean(leg.departs) &&
        hhmm(leg.departs ?? '') === hhmm(other.departs ?? '') &&
        leg.departsDayOffset === other.departsDayOffset
      );
    })
  );
}

/** How many trains "Find trains" asks for (`/Trips/plan`'s `count`). */
export const TRAIN_CHOICES_COUNT = 5;

/** One "Find trains" search: leave after, or arrive by, `time` (`HH:MM`)
 * on the search date's clock, `dayOffset` days on. */
export interface TrainSearchBound {
  kind: TemplateTarget['kind'];
  time: string;
  dayOffset: 0 | 1;
}

/** `minutes` from the service date's midnight as a bound of `kind`, or
 * `null` outside the planner's two days. */
function boundAt(kind: TemplateTarget['kind'], minutes: number): TrainSearchBound | null {
  if (minutes < 0 || minutes >= 2 * 1440) return null;
  const clock = minutes % 1440;
  const time = `${String(Math.floor(clock / 60)).padStart(2, '0')}:${String(clock % 60).padStart(2, '0')}`;
  return { kind, time, dayOffset: minutes >= 1440 ? 1 : 0 };
}

function planMinutes(at: { time: string; dayOffset: number }): number {
  const [hours = 0, minutes = 0] = at.time.split(':').map(Number);
  return at.dayOffset * 1440 + hours * 60 + minutes;
}

/** "Later trains": leave a minute after the last train shown left
 * (`journeys` are in departure order), or `null` with none. */
export function laterTrainsBound(
  journeys: readonly { departure: { time: string; dayOffset: number } }[],
): TrainSearchBound | null {
  const last = journeys.at(-1);
  return last ? boundAt('depart_after', planMinutes(last.departure) + 1) : null;
}

/** "Earlier trains": arrive a minute before the first train shown
 * arrived, or `null` with none. */
export function earlierTrainsBound(
  journeys: readonly { arrival: { time: string; dayOffset: number } }[],
): TrainSearchBound | null {
  const first = journeys[0];
  return first ? boundAt('arrive_by', planMinutes(first.arrival) - 1) : null;
}

/** The `/Trips/plan` search behind "Find trains" for `bound`: up to
 * [`TRAIN_CHOICES_COUNT`] trains in departure order (`direct=all`: every
 * direct train, a stopping one overtaken by a faster one too, with the
 * connecting journeys between), on the date's own trains and clock, as
 * the plan sweep searches them. A route
 * with stops to call at can't be searched that way, so it keeps its
 * options search (and is picked on Plan a journey). `preferOperator`
 * only labels an option there, so it is left out. */
export function trainChoicesQuery(
  route: { originCrs: string; destinationCrs: string; date: string },
  bound: TrainSearchBound,
  options: Partial<TripPlanQuery>,
): TripPlanQuery {
  const { operatorMode, operators, ...rest } = options;
  const operator = operatorMode && operatorMode !== 'prefer' ? { operatorMode, operators } : {};
  const timing = bound.kind === 'arrive_by' ? { arriveBy: bound.time } : { departAfter: bound.time };
  const waypoints = rest.waypointCrs ?? [];
  return {
    ...rest,
    ...operator,
    originCrs: route.originCrs,
    destinationCrs: route.destinationCrs,
    waypointCrs: waypoints,
    date: route.date,
    ...timing,
    ...(bound.dayOffset === 1 ? { dayOffset: 1 as const } : {}),
    ...(waypoints.length > 0
      ? { results: 'options' as const }
      : { results: 'fastest' as const, count: TRAIN_CHOICES_COUNT, direct: 'all' as const }),
  };
}

/** "07:48 Woking to London Waterloo" for the usual itinerary's first
 * train (`lib/trainName.ts`'s naming), or `null` without one. */
export function usualTrainSummary(
  itinerary: UsualItinerary | null | undefined,
  nameFor: (code: string) => string | undefined,
): string | null {
  const first = usualTrainLegs(itinerary)[0];
  if (!first?.departs) return null;
  const place = (code: string | null | undefined) => (code ? (nameFor(code) ?? code) : null);
  const from = place(first.originCrs);
  const to = place(usualTrainLegs(itinerary).at(-1)?.destinationCrs ?? null);
  return [first.departs.slice(0, 5), from && to ? `${from} to ${to}` : (from ?? to)].filter(Boolean).join(' ');
}

/** What "Make this a regular journey" on /plan hands the form: the route,
 * the time bound, the plan options and the picked itinerary. Kept in
 * this tab's session storage for the one navigation (no account data). */
export interface RegularJourneyDraft {
  originCrs: string;
  destinationCrs: string;
  target: TemplateTarget;
  planOptions: PlanOptions | null;
  usualItinerary: UsualItinerary;
  /** The usual train as the form shows it. */
  usualSummary: string | null;
}

export const REGULAR_JOURNEY_DRAFT_KEY = 'ds:regular-journey-draft';

/** The form opens at once. An older draft was left by a page that never did,
 * and whoever has the tab now isn't expecting it. */
const DRAFT_FOR_MS = 5 * 60_000;

export function saveRegularJourneyDraft(draft: RegularJourneyDraft): boolean {
  try {
    window.sessionStorage.setItem(REGULAR_JOURNEY_DRAFT_KEY, JSON.stringify({ ...draft, at: Date.now() }));
    return true;
  } catch {
    return false;
  }
}

/** The draft, once: reading it removes it. `null` when there is none, it
 * is too old or storage is unavailable. */
export function takeRegularJourneyDraft(): RegularJourneyDraft | null {
  try {
    const raw = window.sessionStorage.getItem(REGULAR_JOURNEY_DRAFT_KEY);
    if (raw === null) return null;
    window.sessionStorage.removeItem(REGULAR_JOURNEY_DRAFT_KEY);
    const { at, ...draft } = JSON.parse(raw) as RegularJourneyDraft & { at: number };
    if (!(Date.now() - at < DRAFT_FOR_MS)) return null;
    return typeof draft.originCrs === 'string' && Array.isArray(draft.usualItinerary.legs) ? draft : null;
  } catch {
    return null;
  }
}

export function forgetRegularJourneyDraft(): void {
  try {
    window.sessionStorage.removeItem(REGULAR_JOURNEY_DRAFT_KEY);
  } catch {
    // Storage blocked: there is no draft.
  }
}

/** The list's cards, in the list's order: a pair once, where its earlier
 * template comes, as `[outbound, return]` (the outbound is the one made
 * first); anything else alone. */
export function regularJourneyCards(
  templates: JourneyTemplateListItem[],
): ([JourneyTemplateListItem] | [JourneyTemplateListItem, JourneyTemplateListItem])[] {
  const byRef = new Map(templates.map((template) => [templateRef(template), template]));
  const placed = new Set<string>();
  const cards: ([JourneyTemplateListItem] | [JourneyTemplateListItem, JourneyTemplateListItem])[] = [];
  for (const template of templates) {
    const ref = templateRef(template);
    if (placed.has(ref)) continue;
    const pairRef = optionalTemplateRef(template.pairedTemplatePublicId, template.pairedTemplateId);
    const pair = pairRef === null ? undefined : byRef.get(pairRef);
    placed.add(ref);
    if (
      pair &&
      optionalTemplateRef(pair.pairedTemplatePublicId, pair.pairedTemplateId) === ref &&
      !placed.has(templateRef(pair))
    ) {
      placed.add(templateRef(pair));
      // The outbound is the one made first: by `createdAt`, and on a tie
      // (a pair is made together) by the list's order, newest first, so the
      // later of the two. A numeric id can't say, which an api may serve as 0.
      cards.push(Date.parse(template.createdAt) < Date.parse(pair.createdAt) ? [template, pair] : [pair, template]);
    } else {
      cards.push([template]);
    }
  }
  return cards;
}

/** A search's options as a regular journey keeps them (`planOptions`,
 * `/Trips/plan`'s own parameters, via `setListParams` and
 * `operatorFilterParam`), or `null` when it has none. */
export function planOptionsFromQuery(query: TripPlanQuery): PlanOptions | null {
  const params = new URLSearchParams();
  setListParams(params, query);
  const operator = operatorFilterParam(query);
  const options: PlanOptions = {
    ...(params.get('waypoints') ? { waypoints: params.get('waypoints') } : {}),
    ...(params.get('via') ? { via: params.get('via') } : {}),
    ...(params.get('avoid') ? { avoid: params.get('avoid') } : {}),
    ...(params.get('avoidStop') ? { avoidStop: params.get('avoidStop') } : {}),
    ...(params.get('avoidChange') ? { avoidChange: params.get('avoidChange') } : {}),
    ...(query.maxChanges !== undefined ? { maxChanges: query.maxChanges } : {}),
    ...(operator ? { [operator[0]]: operator[1] } : {}),
  };
  return Object.keys(options).length > 0 ? options : null;
}

/** A regular journey's options back as a search's (the inverse of
 * [`planOptionsFromQuery`]), for "Find trains". */
export function queryOptionsFromPlan(options: PlanOptions | null | undefined): Partial<TripPlanQuery> {
  if (!options) return {};
  const list = (value: string | null | undefined) => (value ? value.split(',').filter(Boolean) : undefined);
  const operator =
    options.operator != null
      ? (['only', options.operator] as const)
      : options.avoidOperator != null
        ? (['avoid', options.avoidOperator] as const)
        : options.preferOperator != null
          ? (['prefer', options.preferOperator] as const)
          : null;
  const query: Partial<TripPlanQuery> = {};
  const waypoints = list(options.waypoints);
  if (waypoints) query.waypointCrs = waypoints;
  const via = list(options.via);
  if (via) query.viaCrs = via;
  const avoid = list(options.avoid);
  if (avoid) query.avoidCrs = avoid;
  const avoidStop = list(options.avoidStop);
  if (avoidStop) query.avoidStopCrs = avoidStop;
  const avoidChange = list(options.avoidChange);
  if (avoidChange) query.avoidChangeCrs = avoidChange;
  if (options.maxChanges != null) query.maxChanges = options.maxChanges;
  if (operator) {
    query.operatorMode = operator[0];
    query.operators = operator[1].split(',').filter(Boolean);
  }
  return query;
}

/** The most train changes a day's plan has, as the api keeps to it: the search's
 * own limit, or more when one of the `usuals` has (Fastest may pick one that
 * does). `null` with no limit set. */
export function mostChanges(
  options: PlanOptions | null,
  usuals: readonly (UsualItinerary | undefined)[],
): number | null {
  if (options?.maxChanges == null) return null;
  const taken = usuals.map((usual) => (usual?.legs.filter((leg) => leg.kind === 'train').length ?? 0) - 1);
  return Math.max(options.maxChanges, ...taken);
}

/** What [`mostChanges`] means for each day's plan, and why it isn't what was
 * `asked` for, when it isn't. `otherDays`: some days say their own
 * ([`dayMostChangesText`]); `wayThere`: the way back has no limit. */
export function mostChangesText(
  most: number,
  asked: number,
  { otherDays = false, wayThere = false }: { otherDays?: boolean; wayThere?: boolean } = {},
): string {
  const plans = `${otherDays ? "The other days' plans" : "Each day's plan"}${wayThere ? ' for the way there' : ''}`;
  if (most === 0) return `${plans} ${otherDays ? 'have' : 'has'} no train changes.`;
  const limit = `${plans} can have up to ${most} train ${most === 1 ? 'change' : 'changes'}`;
  if (most <= asked) return `${limit}.`;
  return `${limit}, because your usual train has ${most}. You asked for ${asked === 0 ? 'none' : `at most ${asked}`}.`;
}

/** [`mostChangesText`] for the days `on` (such as "Fridays") whose own usual
 * train has `most`, more than the plans of the other days can have. */
export function dayMostChangesText(on: string, most: number): string {
  return `The plan on ${on} can have up to ${most} train ${most === 1 ? 'change' : 'changes'}, because your usual train that day has ${most}.`;
}

/** Whether a journey has set off, as far as its page can tell: a leg
 * dated before London's today, a train on its way or arrived, or an
 * untracked leg whose planned departure has passed. The api decides for
 * certain ("Skip" answers 409 once it has started). */
export function regularOccurrenceStarted(
  legs: readonly Pick<JourneyLegDetail, 'serviceDate' | 'plannedDeparture' | 'trackedTrainState'>[],
  now: Date,
): boolean {
  const today = londonToday();
  return legs.some(
    (leg) =>
      leg.serviceDate < today ||
      leg.trackedTrainState?.status === 'en_route' ||
      leg.trackedTrainState?.status === 'completed' ||
      (leg.plannedDeparture !== null && Date.parse(leg.plannedDeparture) <= now.getTime()),
  );
}
