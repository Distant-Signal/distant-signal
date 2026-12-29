'use client';

import type { RouteShortcuts } from '@/lib/routeShortcuts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Alert, Anchor, Button, Group, List, ListItem, Stack, Text, VisuallyHidden } from '@mantine/core';
import { GatedButton } from '@/components/GatedButton';
import { useRouter } from 'next/navigation';
import { PlanTripForm } from './PlanTripForm';
import { DepartureOption } from './DepartureOption';
import { ItineraryOption } from './ItineraryOption';
import { useNeedsLogin } from './useNeedsLogin';
import { LoginPromptModal } from './LoginPromptModal';
import {
  collectTripPlanStationCodes,
  optionLabelText,
  tripPlanStopNames,
  isTooLargeSearchError,
  noResultHint,
  noResultMessage,
  trainLegsForTracking,
  TripPlanError,
  type TripPlanQuery,
} from '@/lib/tripPlan';
import { planPageSearch, type PlanFormInitial } from '@/lib/tripPlanUrl';
import { listsDepartures, loadMore, PlanSession, searchPlan } from '@/lib/planSearch';
import { isDone, listPlan, shownEntries, startList, type PageDirection, type PlanList } from '@/lib/tripPlanPaging';
import { formatDate } from '@/lib/dateFormat';
import { calendarAt, timingMode, timingSummary } from '@/lib/tripPlanTiming';
import { captureScrollAnchor, restoreScrollAnchor, type ScrollAnchor } from '@/lib/scrollAnchor';
import { getStationNames } from '@/lib/suggestions';
import { chosenRouteName, itineraryLegsForSaving, saveRefusal, type ItineraryLegBody } from '@/lib/tripPlanSave';
import {
  NEW_REGULAR_JOURNEY_HREF,
  planOptionsFromQuery,
  saveRegularJourneyDraft,
  usualItineraryFromPlan,
  usualTrainSummary,
} from '@/lib/regularJourneys';
import { groupLabels, useStationGroups } from '@/lib/stationGroups';
import { codeRouteLabel, codeStationLabel, isGroupCode } from '@/lib/stationLabel';
import { ProvisionalTimetableNote } from './ProvisionalTimetableNote';
import { TextLink } from './TextLink';
import type {
  ItineraryRequest,
  ItineraryResponse,
  PlannerOperatorCatalogue,
  TrainSearchDates,
  TripPlanItinerary,
  TripPlanNoResultReason,
  TripPlanResponse,
} from '@/lib/types';
import {
  UNDERGROUND,
  joinNames,
  operatorFilterBanner,
  savedOperatorFilter,
  operatorName,
  operatorOnlyLabel,
  preferOutcomeNote,
  type OperatorMode,
} from '@/lib/plannerOperators';
import { apiRefusalMessage, describeFailure } from '@/lib/failure';
import { DELETED_SINCE, journeyIsGone, newSaveKey, savedNothing, type SaveKey } from '@/lib/saveAttempt';
import { trackFeature } from '@/lib/usageAnalytics';

/** Whether a "Compare options" result is an option other than the fastest
 * (labelled, but not "Fastest"), for the usage counts (DS-190). */
function isOtherOption(itinerary: TripPlanItinerary, query: TripPlanQuery | null): boolean {
  if (query?.results !== 'options') return false;
  const labels = itinerary.labels ?? [];
  return labels.length > 0 && !labels.some((label) => label.kind === 'fastest');
}

/** One route's save, kept whatever is chosen or searched for meanwhile. The
 * body is kept with the key: names that load between two presses would change
 * it, and the api refuses a key with another body. */
interface SaveAttempt extends SaveKey {
  legs: ItineraryLegBody[];
  body: string;
}

interface SaveFailure {
  /** The route it is about, as `routeId`; `null` for one about no save. */
  routeId: string | null;
  title: string;
  message: string;
  /** For when another route is chosen by then ([`LateSaveFailure`]); absent
   * when no save was sent. */
  late?: {
    title: string;
    /** The api's own sentence, or what else to say, before how to retry. */
    reason: string | null;
    /** Too many requests: ask for a wait before the retry. */
    wait: boolean;
    /** This request was refused; `mayBeSaved` is then an earlier one's. */
    refused: boolean;
    mayBeSaved: boolean;
    /** The search it was chosen from. */
    searched: TripPlanResponse | null;
  };
}

interface SegmentSelection {
  itinerary: TripPlanItinerary | null;
}

/** The heading of a failed search, unless its message says the same. */
const PLAN_FAILED = "Couldn't plan this journey";

/** The attribute each itinerary card's wrapper carries for scroll
 * anchoring: `<segment>:<itinerary key>`. */
const ENTRY_ATTRIBUTE = 'data-plan-entry';

/** "Plan a route for me" (design spec §5.3): the form → results
 * comparison (per segment) → one `POST /Journeys/itinerary` for
 * every leg of the chosen itineraries → hands off to
 * `JourneyCreationFlow`'s `handleCreated`-driven view via
 * `onCreated`, called exactly once, after the journey exists.
 *
 * The save is atomic: the journey and all its
 * legs are created in one transaction, so either everything is saved or
 * nothing is. This replaced a `POST /Journeys` followed by one
 * `POST /Journeys/{id}/legs` per later leg, whose partial failures needed
 * a "Continue to your journey" hand-off. */
export function PlanTripFlow({
  onCreated,
  onSavingChange,
  initialOriginCrs,
  initialQuery,
  syncUrl = false,
  searchDates,
  operatorCatalogue,
  routeShortcuts,
}: {
  /** `sent` is the legs as they were sent, in the answer's order. */
  onCreated: (result: ItineraryResponse, sent: ItineraryLegBody[]) => void;
  /** A save started or ended. Unmounted during one, this would lose its
   * failure and its key. */
  onSavingChange?: ((saving: boolean) => void) | undefined;
  /** Pre-fills the From field (`/plan?from=CRS`). */
  initialOriginCrs?: string | undefined;
  /** A search restored from `/plan`'s query string (`lib/tripPlanUrl.ts`). */
  initialQuery?: PlanFormInitial | undefined;
  /** `/plan`: write each search into the address bar
   * (`history.replaceState`, no navigation), so it can be shared and
   * reopens the same form. Off by default, for a caller whose query means
   * something else. */
  syncUrl?: boolean;
  /** The date picker's range -- see `PlanTripForm`. */
  searchDates?: TrainSearchDates | null | undefined;
  /** `GET /Trips/operators`, for the operator filter and the legs'
   * operator names; `null` when the read failed. */
  operatorCatalogue?: PlannerOperatorCatalogue | null | undefined;
  /** Saved and recent routes for the form's From and To. */
  routeShortcuts?: RouteShortcuts | undefined;
}) {
  const router = useRouter();
  const nameOfOperator = useMemo(() => (entry: string) => operatorName(entry, operatorCatalogue), [operatorCatalogue]);
  // The results' "Add London Underground" (a no-route hint), handed to the
  // form's fields as well as searched.
  const [operatorPatch, setOperatorPatch] = useState<
    { id: number; mode: OperatorMode; operators: string[] } | undefined
  >(undefined);
  // The banner's "Change": opens the form's Advanced options at the
  // operator field.
  const [advancedOpenRequest, setAdvancedOpenRequest] = useState(0);
  const openAdvancedOptions = () => setAdvancedOpenRequest((n) => n + 1);
  // The visitor's search's own response; `list` is it with every earlier
  // and later page merged in (`lib/tripPlanPaging.ts`), `null` when it has
  // no journey to page from. The results show `list` when there is one.
  const [searchedPlan, setSearchedPlan] = useState<TripPlanResponse | null>(null);
  const [list, setList] = useState<PlanList | null>(null);
  const plan = useMemo(() => (list ? listPlan(list) : searchedPlan), [list, searchedPlan]);
  const [planError, setPlanError] = useState<string | null>(null);
  // The options-mode search-size 400: shown as advice, not the raw message
  // (which is the formula the API checks).
  const [tooLarge, setTooLarge] = useState(false);
  // CRS -> full name, resolved client-side once `plan` loads -- unlike
  // every OTHER station-bearing response in this app, `GET /Trips/plan`
  // never sends a `*Name` sibling field of its own (see
  // `lib/tripPlan.ts`'s `collectTripPlanStationCodes` doc comment), so
  // this component resolves every code the plan mentions itself
  // (`lib/suggestions.ts`'s `getStationNames`) and hands the result to
  // both the segment/no-route summaries below and each `ItineraryOption`.
  // A code with no resolved name is simply absent from the map --
  // `codeRouteLabel` already falls back to the bare code for that case,
  // same "degraded lookup, not broken display" contract as every other
  // station label in this app.
  const [resolvedNames, setStationNames] = useState<Map<string, string>>(new Map());
  // Plus the station groups' labels: a segment may start or end at a
  // group "Call at" stop (`group:LON`, 2026-10-07).
  const groups = useStationGroups(
    plan !== null &&
      [...plan.segments.flatMap((segment) => [segment.originCrs, segment.destinationCrs]), ...plan.via].some(
        isGroupCode,
      ),
  );
  const stationNames = useMemo(() => new Map([...groupLabels(groups), ...resolvedNames]), [groups, resolvedNames]);
  const [selections, setSelections] = useState<SegmentSelection[]>([]);
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    onSavingChange?.(creating);
    return () => onSavingChange?.(false);
  }, [creating, onSavingChange]);
  const [saveFailure, setSaveFailure] = useState<SaveFailure | null>(null);
  // By `routeId`.
  const saveAttempts = useRef(new Map<string, SaveAttempt>());
  const [searching, setSearching] = useState(false);
  // The search the shown plan answers, for its summary line.
  const [answeredQuery, setAnsweredQuery] = useState<TripPlanQuery | null>(null);
  // "Earlier routes" / "Later routes" in flight, and its failure.
  const [session] = useState(() => new PlanSession());
  const [paging, setPaging] = useState<PageDirection | null>(null);
  const [pagingError, setPagingError] = useState<{ direction: PageDirection; message: string } | null>(null);
  // The direction whose last click used up its requests and added nothing.
  const [nothingYet, setNothingYet] = useState<PageDirection | null>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  // Where focus goes when a search finishes (DS-626): "Find routes" stays in
  // the Tab order while it runs, so focus is still on it, and moves to the
  // summary of the results, or to the failure notice, when they arrive.
  const summaryRef = useRef<HTMLParagraphElement>(null);
  const planErrorRef = useRef<HTMLDivElement>(null);
  const tooLargeRef = useRef<HTMLDivElement>(null);
  const focusAfterSearch = useRef(false);
  // The search's outcome, said in a polite live region (the visible results
  // are not one: the 30-second refresh must stay silent).
  const [announcement, setAnnouncement] = useState('');
  const pendingAnchor = useRef<ScrollAnchor | null>(null);
  const needsLoginState = useNeedsLogin();
  // The route a save asked for a login for, which may no longer be chosen.
  const [loginFor, setLoginFor] = useState<{ routeId: string; verb: string; name: string } | null>(null);
  // Monotonic guard against a stale `GET /Trips/plan` response landing
  // after a newer search was already issued (I2) -- `GET /Trips/plan` can
  // take several seconds (a full day of schedule connections, run through
  // pathfinding). Each call captures its own id; a response is only
  // applied if it's still the most recent one by the time it resolves, so
  // an older, slower response can never clobber a newer one that happened
  // to finish first. Kept as defense-in-depth even now that `handleSearch`
  // itself (below) and `PlanTripForm`'s own `disabled` (see its `searching`
  // doc comment) both refuse to START a second search while one is already
  // in flight: this is what still protects data correctness if either of
  // those guards is ever bypassed (e.g. a future caller invoking
  // `handleSearch` directly), exactly the layered-guard posture
  // `TrainSearchForm.tsx`'s `handleLoadMore` already uses (its own
  // `loadingMore` in-flight check PLUS its `pagedFrom` stale-response
  // identity check, together, not either alone).
  const searchRequestId = useRef(0);

  async function handleSearch(query: TripPlanQuery) {
    // Whole-branch final-review finding: data correctness was already
    // covered by the `searchRequestId` guard below (a stale response can
    // never overwrite a newer one), but nothing stopped a second click
    // while a search was already in flight from firing another real
    // `GET /Trips/plan` -- wasted backend pathfinding work on every extra
    // click, not a correctness bug, but real, redundant work all the same.
    // `PlanTripForm`'s submit button is now also disabled on `searching`
    // (see its own doc comment), which is what makes a rapid re-click a
    // no-op in practice; this early return mirrors `TrainSearchForm.tsx`'s
    // `handleLoadMore` guarding itself on `loadingMore` in addition to
    // `LoadMoreControl`'s own `disabled`/`loading` prop, so the no-op holds
    // even if `handleSearch` is ever reachable some other way than that
    // one button.
    if (searching) return;
    const requestId = (searchRequestId.current += 1);
    setSearching(true);
    focusAfterSearch.current = true;
    setAnnouncement('Searching for routes.');
    setPlanError(null);
    setTooLarge(false);
    setSaveFailure(null);
    if (syncUrl) {
      window.history.replaceState(null, '', `${window.location.pathname}?${planPageSearch(query)}`);
    }
    setSearchedPlan(null);
    setList(null);
    setAnsweredQuery(null);
    // A page still on its way belongs to the old search.
    setPaging(null);
    setPagingError(null);
    setNothingYet(null);
    // Clears out the PREVIOUS search's resolved names immediately (not
    // just once the new lookup resolves) -- otherwise a code the new plan
    // never mentions could keep rendering the old search's name for the
    // brief window before `getStationNames` below resolves.
    setStationNames(new Map());
    trackFeature('plan', 'searched');
    if (query.results === 'options') trackFeature('compare_options', 'searched');
    if (query.operatorMode && query.operators?.length) {
      trackFeature(
        'plan_filters',
        query.operatorMode === 'only'
          ? 'operator_only'
          : query.operatorMode === 'avoid'
            ? 'operator_avoid'
            : 'operator_prefer',
      );
    }
    try {
      const { plan: result, serviceDate } = await searchPlan(
        query,
        session,
        () => searchRequestId.current === requestId,
      );
      if (searchRequestId.current !== requestId) return; // superseded by a newer search
      trackFeature(
        'plan',
        result.segments.some((segment) => segment.itineraries.length === 0) ? 'no_route' : 'results',
      );
      setSearchedPlan(result);
      const started = startList(query, serviceDate, result);
      setAnnouncement(
        started && stillLooking(started)
          ? noRoutesYet(searchDirection(started), started)
          : [
              routesFoundAnnouncement(result, started),
              started ? shortPageNote(searchDirection(started), started) : null,
            ]
              .filter(Boolean)
              .join(' '),
      );
      setList(started);
      setAnsweredQuery(query);
      setSelections(result.segments.map(() => ({ itinerary: null })));
      // Best-effort, non-blocking: the plan itself is already fully
      // renderable with bare codes (`codeRouteLabel`'s own fallback), so
      // this resolves in the background rather than delaying `searching`
      // going back to `false` -- a slow/failed name lookup must never
      // hold up the actual route results.
      void getStationNames(collectTripPlanStationCodes(result)).then((names) => {
        if (searchRequestId.current !== requestId) return;
        // A name can wrap a card on to another line. Hold the reader's place
        // if they have scrolled into the results since.
        if ((resultsRef.current?.getBoundingClientRect().top ?? 0) < 0) holdPlace();
        setStationNames(new Map([...names, ...tripPlanStopNames(result)]));
      });
    } catch (error) {
      if (searchRequestId.current !== requestId) return;
      trackFeature('plan', 'failed');
      setAnnouncement("Couldn't plan this journey.");
      if (error instanceof TripPlanError && isTooLargeSearchError(error)) {
        setTooLarge(true);
        return;
      }
      setPlanError(error instanceof TripPlanError ? error.message : describeFailure('plan', 'this journey'));
    } finally {
      if (searchRequestId.current === requestId) setSearching(false);
    }
  }

  function selectItinerary(segmentIndex: number, itinerary: TripPlanItinerary) {
    // An error about the route being left goes with it. One that names an
    // earlier route stays.
    if (selections[segmentIndex]?.itinerary !== itinerary) {
      setSaveFailure((failure) => (failure?.late && failure.routeId !== routeId ? failure : null));
    }
    if (isOtherOption(itinerary, answeredQuery) && selections[segmentIndex]?.itinerary !== itinerary) {
      trackFeature('compare_options', 'alternative_selected');
      if (itinerary.labels?.some((label) => label.kind === 'operatorOnly')) {
        trackFeature('compare_options', 'operator_option_selected');
      }
    }
    // With waypoints, the segments' itineraries are parts of whole
    // journeys (`plan.journeys`): choosing one part chooses its journey.
    const index = plan?.segments[segmentIndex]?.itineraries.indexOf(itinerary) ?? -1;
    if (plan && plan.segments.length > 1 && index >= 0 && index < plan.journeys.length) {
      setSelections(plan.segments.map((segment) => ({ itinerary: segment.itineraries[index] ?? null })));
      return;
    }
    setSelections((current) => current.map((selection, i) => (i === segmentIndex ? { itinerary } : selection)));
  }

  const allSegmentsSelected =
    selections.length === plan?.segments.length && selections.every((s) => s.itinerary !== null);

  const chosen = selections.flatMap((selection) => (selection.itinerary ? [selection.itinerary] : []));
  // A Tube, DLR or tram trip is saved, not tracked: only a train is
  // followed live.
  const withoutTrain = allSegmentsSelected && chosen.length > 0 && trainLegsForTracking(chosen).length === 0;
  const saveVerb = withoutTrain ? 'save' : 'track';
  const saveFailed = `Couldn't ${saveVerb} this journey`;
  const saveLabel = withoutTrain ? 'Save this journey' : 'Track this journey';

  const chooseRouteReason =
    plan !== null && plan.segments.length > 1
      ? 'Choose a route for every part of the trip first.'
      : 'Choose a route first.';

  // What saving the choice sends. The operator filter is the one the plan
  // applied (its response echo, §6.9 of the operator filtering spec), so the
  // journey's replans honour it.
  function saveRequest(shownPlan: TripPlanResponse, nameFor: (code: string) => string | undefined) {
    const legs = itineraryLegsForSaving(chosen, nameFor);
    const operatorFilter = savedOperatorFilter(shownPlan, answeredQuery);
    return (operatorFilter ? { legs, operatorFilter } : { legs }) satisfies ItineraryRequest;
  }

  // Tells the chosen route from any other: what its save sends, without the
  // names, which load late. The same route found by another search is the
  // same.
  const routeId = plan && allSegmentsSelected ? JSON.stringify(saveRequest(plan, () => undefined)) : null;

  function saveAttemptFor(id: string, shownPlan: TripPlanResponse): SaveAttempt {
    const kept = saveAttempts.current.get(id);
    if (kept) return kept;
    const request = saveRequest(shownPlan, (code) => stationNames.get(code));
    const attempt = {
      ...newSaveKey(),
      legs: request.legs,
      body: JSON.stringify(request),
    };
    saveAttempts.current.set(id, attempt);
    return attempt;
  }

  async function handleTrackJourney() {
    if (!allSegmentsSelected || routeId === null) return;
    setCreating(true);
    setSaveFailure(null);
    needsLoginState.reset();

    // Every leg across every selected segment, in order: each train leg,
    // and each tram ride and Tube, walk, bus or ferry transfer between them
    // as an untracked leg with its planned times (spec 2026-10-20 §2, follow-up;
    // until then a transfer was dropped). At least one is a train, Tube, DLR
    // or tram.
    const refusal = saveRefusal(chosen);
    if (refusal !== null) {
      setSaveFailure({ routeId, title: saveFailed, message: refusal });
      setCreating(false);
      return;
    }
    const attempt = saveAttemptFor(routeId, plan);
    const retried = attempt.mayBeSaved;
    const name = chosenRouteName(chosen, (code) => stationNames.get(code));
    const failed = (message: string, { reason = null, status = 0 }: { reason?: string | null; status?: number } = {}) =>
      setSaveFailure({
        routeId,
        title: saveFailed,
        message,
        late: {
          title: `Couldn't ${saveVerb} the route you chose before, ${name}`,
          reason: reason ?? (status === 429 ? 'Too many requests.' : null),
          wait: status === 429,
          refused: savedNothing(status),
          mayBeSaved: attempt.mayBeSaved,
          searched: searchedPlan,
        },
      });
    // Refused, with no earlier request that may have been saved: the next
    // press starts afresh, with any station names that have loaded since.
    let refused = false;

    try {
      // One request for the whole itinerary (`POST /Journeys/itinerary`,
      // decision D-15 of the 2026-10-14 delegated-access spec): the
      // journey and every leg are created in one transaction, so a
      // failure can no longer leave a journey with only some of its legs.
      //
      // Each train leg's `originCrs`/`destinationCrs` (from `GET /Trips/plan`)
      // are its real boarding and alighting points, which can differ from
      // the matched train's own full route (boarding a Birmingham to
      // Glasgow service at Crewe and leaving it at Preston). A `null` end,
      // or a bus stop's `tiploc:` end (no CRS a journey leg can store),
      // means "no override", so the key is omitted rather than sent as
      // `null`.
      //
      // The Idempotency-Key makes a retried request (a dropped response,
      // then another press) return the journey the first one made instead
      // of a second copy.
      const response = await fetch('/api/Journeys/itinerary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.key },
        body: attempt.body,
      });
      refused = !attempt.mayBeSaved && savedNothing(response.status);
      if (!refused) attempt.mayBeSaved = true;
      // I1: `GET /Trips/plan` is deliberately unauthenticated, so an
      // anonymous visitor can plan a full route with no friction, but
      // saving needs a session, and the plain-text 401 would read badly in
      // an Alert. Show the login prompt instead.
      if (response.status === 401) {
        setLoginFor({ routeId, verb: saveVerb, name });
        needsLoginState.markNeedsLogin();
        return;
      }
      if (!response.ok) {
        const { status } = response;
        const reason = await apiRefusalMessage(response);
        // Only a refusal's reason is about the route: a 409's is about the key.
        failed(reason ?? describeFailure(saveVerb, 'this journey', status), {
          reason: savedNothing(status) ? reason : null,
          status,
        });
        return;
      }
      const result = (await response.json()) as ItineraryResponse;
      saveAttempts.current.delete(routeId);
      if (retried && (await journeyIsGone(result.journeyPublicId))) {
        // The next press has a new key, so it makes a new journey.
        attempt.mayBeSaved = false;
        failed(`${DELETED_SINCE} Press "${saveLabel}" to save it again.`, { reason: DELETED_SINCE });
        return;
      }
      trackFeature('plan', 'saved_journey');
      if (chosen.some((itinerary) => isOtherOption(itinerary, answeredQuery)))
        trackFeature('compare_options', 'alternative_saved');
      onCreated(result, attempt.legs);
    } catch {
      if (!refused) attempt.mayBeSaved = true;
      failed(describeFailure(saveVerb, 'this journey'));
    } finally {
      if (refused) saveAttempts.current.delete(routeId);
      setCreating(false);
    }
  }

  // "Make this a regular journey" (regular journeys design §4.4): the
  // form at /journeys/regular/new, filled with this search's route, time
  // and options and the chosen route as the usual train. Station to
  // station only: a regular journey's ends are station codes. Nor without a
  // train, which its usual train and its searches need.
  const canMakeRegular =
    !withoutTrain &&
    answeredQuery !== null &&
    /^[A-Z]{3}$/i.test(answeredQuery.originCrs) &&
    /^[A-Z]{3}$/i.test(answeredQuery.destinationCrs);

  function handleMakeRegular() {
    if (!allSegmentsSelected || !answeredQuery) return;
    const nameFor = (code: string) => stationNames.get(code);
    const usualItinerary = usualItineraryFromPlan(chosen, nameFor);
    const firstTrain = usualItinerary.legs.find((leg) => leg.kind === 'train');
    const time = answeredQuery.arriveBy ?? answeredQuery.departAfter ?? firstTrain?.departs ?? '';
    if (!firstTrain || time === '') {
      setSaveFailure({
        routeId: null,
        title: "Couldn't make this a regular journey",
        message: 'This route has no train, so there is nothing to repeat.',
      });
      return;
    }
    saveRegularJourneyDraft({
      originCrs: answeredQuery.originCrs.toUpperCase(),
      destinationCrs: answeredQuery.destinationCrs.toUpperCase(),
      target: { kind: answeredQuery.arriveBy ? 'arrive_by' : 'depart_after', time, dayOffset: 0 },
      planOptions: planOptionsFromQuery(answeredQuery),
      usualItinerary,
      usualSummary: usualTrainSummary(usualItinerary, nameFor),
    });
    router.push(NEW_REGULAR_JOURNEY_HREF);
  }

  // Earlier/later (spec 2026-10-19 §4.3): one page at a time, merged into
  // the list -- earlier above, later below -- so the whole span stays on
  // screen. Each page repeats the visitor's own search with only the time
  // changed (`pageQuery`).
  async function loadPage(direction: PageDirection) {
    if (!list || paging || searching) return;
    // A new search from the form while this runs wins: its id moves on.
    const requestId = searchRequestId.current;
    setPaging(direction);
    setPagingError(null);
    setNothingYet(null);
    setAnnouncement('');
    const isCurrent = () => searchRequestId.current === requestId;
    const more = await loadMore(list, direction, session, isCurrent);
    if (!isCurrent()) return;
    const { added, plans, error } = more;
    // Hold the card on screen still while others go in above it: earlier ones,
    // or past midnight the next day's among the last ones shown.
    holdPlace();
    setList(more.list);
    setPaging(null);
    const addedText = added > 0 ? `${added} ${direction} ${added === 1 ? 'route' : 'routes'} added.` : '';
    if (error !== undefined) {
      setAnnouncement(addedText);
      setPagingError({
        direction,
        message:
          error instanceof TripPlanError
            ? error.message
            : describeFailure('load', direction === 'earlier' ? 'earlier routes' : 'later routes'),
      });
    } else if (added === 0 && !isDone(more.list, direction)) {
      setNothingYet(direction);
      setAnnouncement(noRoutesYet(direction, more.list));
    } else {
      // The last page can bring routes and be the end as well.
      const end = isDone(more.list, direction)
        ? noMoreRoutes(direction, more.list)
        : (shortPageNote(direction, more.list) ?? '');
      setAnnouncement(`${addedText} ${end}`.trim());
    }
    void Promise.all(plans.map((page) => getStationNames(collectTripPlanStationCodes(page)))).then((found) => {
      if (!isCurrent()) return;
      const stops = plans.flatMap((page) => [...tripPlanStopNames(page)]);
      // The new cards' names come after them, and can make them taller.
      holdPlace();
      setStationNames((names) => new Map([...names, ...found.flatMap((names) => [...names]), ...stops]));
    });
  }

  /** Keeps the card on screen where it is through the next change to the
   * results. */
  function holdPlace() {
    pendingAnchor.current = captureScrollAnchor(resultsRef.current, ENTRY_ATTRIBUTE);
  }

  // A finished search takes focus from the button that ran it, but never
  // from a field the person has since moved on to.
  useEffect(() => {
    if (!focusAfterSearch.current || searching) return;
    const target = summaryRef.current ?? planErrorRef.current ?? tooLargeRef.current;
    if (!target) return;
    focusAfterSearch.current = false;
    const active = document.activeElement;
    if (active === null || active === document.body || active.closest('[data-plan-submit]')) target.focus();
  }, [searching, plan, planError, tooLarge]);

  useLayoutEffect(() => {
    restoreScrollAnchor(resultsRef.current, pendingAnchor.current);
    pendingAnchor.current = null;
  }, [list, stationNames]);

  const hintFor = (reason: Parameters<typeof noResultHint>[0]) =>
    noResultHint(reason, (code) => codeStationLabel(code, stationNames.get(code)), nameOfOperator);

  /** "Add London Underground" under a no-route that needs the Tube, for a
   * search with "Only these" that leaves it out. */
  const canAddUnderground = (reason: TripPlanNoResultReason): boolean =>
    reason.constraint === 'operator' &&
    (reason.linkOperators ?? []).includes(UNDERGROUND) &&
    answeredQuery?.operatorMode === 'only' &&
    !(answeredQuery.operators ?? []).includes(UNDERGROUND);

  function addUnderground() {
    if (!answeredQuery || searching) return;
    const operators = [...(answeredQuery.operators ?? []), UNDERGROUND];
    trackFeature('plan_filters', 'operator_add_underground');
    setOperatorPatch((current) => ({ id: (current?.id ?? 0) + 1, mode: 'only', operators }));
    void handleSearch({ ...answeredQuery, operatorMode: 'only', operators });
  }

  const banner = plan ? operatorFilterBanner(plan, nameOfOperator, answeredQuery?.operators) : null;
  // Prefer's entries as the visitor chose them (a group as a group).
  const preferEntries = answeredQuery?.operatorMode === 'prefer' ? answeredQuery.operators : undefined;
  const preferNote = plan
    ? preferOutcomeNote(
        plan.preferOperatorResult,
        joinNames((preferEntries?.length ? preferEntries : plan.preferOperator).map(nameOfOperator), 'or'),
      )
    : null;
  // A plain search from one place to another lists departures, to compare
  // at a glance. "Compare options", and the parts of a trip with stops to
  // call at, keep the card that opens on its legs.
  const showsDepartures = answeredQuery !== null && listsDepartures(answeredQuery) && plan?.segments.length === 1;

  function renderOption(segmentIndex: number, itinerary: TripPlanItinerary, index: number) {
    const journey = plan?.journeys[index];
    const props = {
      itinerary,
      selected: selections[segmentIndex]?.itinerary === itinerary,
      onSelect: () => selectItinerary(segmentIndex, itinerary),
      stationNames,
      viaPasses: journey?.viaSatisfiedBy?.filter((via) => via.segment === segmentIndex),
      waypointStops: journey?.waypointSatisfiedBy?.filter((stop) => stop.segment === segmentIndex),
      groups,
      stopAccess: plan?.access,
      operatorName: operatorCatalogue ? nameOfOperator : undefined,
    };
    const entry = list ? shownEntries(list)[index] : undefined;
    if (!showsDepartures) {
      // The save sends every part of the journey, so it is judged whole.
      const parts = plan?.segments.flatMap((segment) => segment.itineraries[index] ?? []) ?? [];
      return (
        <ItineraryOption
          {...props}
          operatorOnlyLabel={operatorOnly}
          tripRefusal={journey ? saveRefusal(parts) : undefined}
        />
      );
    }
    const isOtherRoute = list !== null && index >= list.entries.length;
    const alternative = isOtherRoute ? journey?.labels?.find((label) => label.kind === 'alternative') : undefined;
    return (
      <DepartureOption
        {...props}
        setOff={entry && { minutes: entry.departure, serviceDate: list?.serviceDate ?? answeredQuery.date }}
        extraChangeMinutes={plan.appliedExtraChangeMinutes}
        // Also one chosen among the other routes that a later page moved.
        initiallyOpen={props.selected || plan.segments[segmentIndex]?.itineraries.length === 1}
        via={alternative ? optionLabelText(alternative, (code) => stationNames.get(code) ?? code) : undefined}
      />
    );
  }

  function renderOptions(segmentIndex: number, itineraries: readonly TripPlanItinerary[], from: number) {
    return itineraries.map((itinerary, i) => {
      const index = from + i;
      const key = (list ? shownEntries(list)[index]?.key : undefined) ?? index;
      return (
        <div key={key} {...{ [ENTRY_ATTRIBUTE]: `${segmentIndex}:${key}` }}>
          {renderOption(segmentIndex, itinerary, index)}
        </div>
      );
    });
  }

  const operatorOnly = (operators: string[]) => operatorOnlyLabel(operators, nameOfOperator, preferEntries);

  return (
    <Stack gap="md">
      <PlanTripForm
        onSubmit={handleSearch}
        searching={searching}
        initialOriginCrs={initialOriginCrs}
        initial={initialQuery}
        searchDates={searchDates}
        operatorCatalogue={operatorCatalogue}
        operatorPatch={operatorPatch}
        advancedOpenRequest={advancedOpenRequest}
        routeShortcuts={routeShortcuts}
      />
      <VisuallyHidden role="status" aria-live="polite">
        {announcement}
      </VisuallyHidden>
      {planError && (
        <Alert
          color="red"
          title={planError.startsWith(PLAN_FAILED) ? undefined : PLAN_FAILED}
          ref={planErrorRef}
          tabIndex={-1}
        >
          {planError}
        </Alert>
      )}
      {tooLarge && (
        <Alert color="red" title="Couldn't plan this journey: the search is too large" ref={tooLargeRef} tabIndex={-1}>
          <Text size="sm">
            Comparing options over this many stops, vias and changes is more than the planner can do at once. Try one of
            these:
          </Text>
          <List size="sm" mt={4}>
            <ListItem>Switch Results to Fastest, which has no such limit.</ListItem>
            <ListItem>Remove some stops to call at, or some &quot;Pass through&quot; stations.</ListItem>
            <ListItem>Lower &quot;Most changes between trains&quot; in Advanced options.</ListItem>
          </List>
        </Alert>
      )}
      {plan && answeredQuery && (
        <Text fw={600} data-testid="plan-timing-summary" ref={summaryRef} tabIndex={-1}>
          {timingSummary(answeredQuery)}
        </Text>
      )}
      {plan && <ProvisionalTimetableNote provisional={plan.provisional} />}
      {/* The operator filter the plan applied, from the response, not the
          form (§4.4 of the operator filtering spec). */}
      {banner && (
        <Text size="sm" data-operator-filter-banner>
          {banner}{' '}
          {plan?.operatorsNotRunning.length
            ? `${plan.operatorsNotRunning.map(nameOfOperator).join(', ')} ${
                plan.operatorsNotRunning.length === 1 ? 'runs' : 'run'
              } nothing on this day. `
            : ''}
          {/* eslint-disable-next-line jsx-a11y/anchor-is-valid, jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- component="button" makes this a real button, which the rules (reading Anchor as an <a>) cannot see */}
          <Anchor component="button" type="button" size="sm" onClick={() => openAdvancedOptions()}>
            Change
          </Anchor>
        </Text>
      )}
      {preferNote && (
        <Text size="sm" data-prefer-note>
          {preferNote}
        </Text>
      )}
      {/* A network the plan could not use, such as no tram times for the
          date: said as the api words it, never as "no trams". */}
      {plan?.transitNotices?.map((notice) => (
        <Alert key={`${notice.network}:${notice.reason}`} color="grape" variant="light" data-transit-notice>
          <Text size="sm">{notice.message}</Text>
        </Alert>
      ))}
      {list && (
        <PageControl
          direction="earlier"
          done={isDone(list, 'earlier') ? noMoreRoutes('earlier', list) : null}
          short={shortPageNote('earlier', list)}
          error={pagingError?.direction === 'earlier' ? pagingError.message : null}
          nothingYet={
            nothingYet === 'earlier' || (stillLooking(list) && searchDirection(list) === 'earlier')
              ? noRoutesYet('earlier', list)
              : null
          }
          loading={paging === 'earlier'}
          otherLoading={paging !== null}
          onLoad={() => void loadPage('earlier')}
        />
      )}
      {/* `ds-no-scroll-anchor`: the scroll position is held by
          `restoreScrollAnchor` alone, never twice. Only with a plan: an
          empty Stack still takes the outer Stack's gap, which put 16px
          under the form before any search. */}
      {plan && (
        <Stack gap="md" ref={resultsRef} className="ds-no-scroll-anchor">
          {plan.segments.map((segment, segmentIndex) => {
            // Computed once per segment -- reused for both the heading and
            // the "no route found" alert below, so the two can never drift
            // out of sync with each other's formatting.
            const segmentLabel = codeRouteLabel(
              segment.originCrs,
              stationNames.get(segment.originCrs),
              segment.destinationCrs,
              stationNames.get(segment.destinationCrs),
            );
            return (
              <Stack key={segmentIndex} gap="xs">
                <Text component="h2" fw={600}>
                  {segmentLabel}
                </Text>
                {segment.itineraries.length === 0 && !(list && stillLooking(list)) && (
                  <Alert color="yellow">
                    No route found for {segmentLabel}.
                    {segment.noResultReason && (
                      <Text size="sm">{noResultMessage(segment.noResultReason, plan.maxChanges)}</Text>
                    )}
                    {segment.noResultReason && hintFor(segment.noResultReason) && (
                      <Text size="sm" mt={4}>
                        {hintFor(segment.noResultReason)}
                      </Text>
                    )}
                    {segment.noResultReason && canAddUnderground(segment.noResultReason) && (
                      <Button mt="xs" size="compact-sm" variant="default" disabled={searching} onClick={addUnderground}>
                        Add London Underground
                      </Button>
                    )}
                  </Alert>
                )}
                {segment.cappedByMaxChanges && (
                  <Text size="xs" c="orange">
                    A faster route exists with more train changes than shown below.
                  </Text>
                )}
                {renderOptions(segmentIndex, segment.itineraries.slice(0, list?.entries.length), 0)}
              </Stack>
            );
          })}
        </Stack>
      )}
      {list && (
        <PageControl
          direction="later"
          done={isDone(list, 'later') ? noMoreRoutes('later', list) : null}
          short={shortPageNote('later', list)}
          error={pagingError?.direction === 'later' ? pagingError.message : null}
          nothingYet={
            nothingYet === 'later' || (stillLooking(list) && searchDirection(list) === 'later')
              ? noRoutesYet('later', list)
              : null
          }
          loading={paging === 'later'}
          otherLoading={paging !== null}
          onLoad={() => void loadPage('later')}
        />
      )}
      {list && list.others.length > 0 && (
        <Stack gap="xs" className="ds-no-scroll-anchor" data-other-routes>
          <Text component="h3" fw={600}>
            Other routes
          </Text>
          {renderOptions(0, plan?.segments[0]?.itineraries.slice(list.entries.length) ?? [], list.entries.length)}
        </Stack>
      )}
      {saveFailure &&
        (saveFailure.late && saveFailure.routeId !== routeId ? (
          <LateSaveFailure failure={saveFailure.late} canChooseAgain={saveFailure.late.searched === searchedPlan} />
        ) : (
          <Alert color="red" title={saveFailure.message.startsWith(saveFailure.title) ? undefined : saveFailure.title}>
            {saveFailure.message}
          </Alert>
        ))}
      {plan && (
        <Group gap="sm" wrap="wrap">
          {/* Blocked, not `disabled`: still in the Tab order, saying what is
              missing, and still holding focus while the journey is made. */}
          <GatedButton
            blockedReason={allSegmentsSelected ? null : chooseRouteReason}
            busy={creating}
            onClick={() => void handleTrackJourney()}
          >
            {saveLabel}
          </GatedButton>
          {canMakeRegular && (
            <GatedButton
              variant="default"
              blockedReason={allSegmentsSelected ? null : chooseRouteReason}
              busy={creating}
              onClick={handleMakeRegular}
            >
              Make this a regular journey
            </GatedButton>
          )}
        </Group>
      )}
      <LoginPromptModal opened={needsLoginState.needsLogin} onClose={needsLoginState.reset}>
        {loginFor && loginFor.routeId !== routeId
          ? `Log in to ${loginFor.verb} the route you chose before, ${loginFor.name}.`
          : `Log in to ${saveVerb} this journey.`}
      </LoginPromptModal>
    </Stack>
  );
}

/** A save that failed after another route was chosen, or another search run:
 * it names the route it is about. An alert, so it is announced without taking
 * focus. */
function LateSaveFailure({
  failure,
  canChooseAgain,
}: {
  failure: NonNullable<SaveFailure['late']>;
  /** The route is still among the results. */
  canChooseAgain: boolean;
}) {
  const again = canChooseAgain ? 'choose it again to retry.' : 'search for it again to retry.';
  const retry = failure.wait ? `wait a minute, then ${again}` : again;
  return (
    <Alert color="red" title={failure.title}>
      {failure.reason && `${failure.reason} `}
      {failure.mayBeSaved ? (
        <>
          {failure.refused ? 'An earlier try may have saved it.' : 'It may have been saved anyway.'} Check{' '}
          {/* A new tab: leaving would lose the results this says to go back to. */}
          <TextLink href="/journeys" underline="always" tone="inherit" inline external>
            your journeys
          </TextLink>{' '}
          first. If it isn&apos;t there, {retry}
        </>
      ) : (
        `${retry.charAt(0).toUpperCase()}${retry.slice(1)}`
      )}
    </Alert>
  );
}

/** Names the timetable, not the day: after its last train, or before its
 * first, the next or the day before's can still run past midnight. A search
 * that can miss one only says that it found none. */
function noMoreRoutes(direction: PageDirection, list: PlanList): string {
  const { timetable, proven } = direction === 'later' ? list.laterPage : list.earlierPage;
  if (!proven) return `Found no ${direction} journeys.`;
  return `No ${direction} journeys in the timetable for ${formatDate(`${timetable}T12:00:00Z`)}.`;
}

/** Why the last page in `direction` has fewer trains than it could, when more
 * may follow. `null` for a full one. */
function shortPageNote(direction: PageDirection, list: PlanList): string | null {
  const later = direction === 'later';
  const { short } = later ? list.laterPage : list.earlierPage;
  if (short === null || list.entries.length === 0) return null;
  if (short === 'cut') return 'There may be more trains.';
  const { date, time } = calendarAt(list.serviceDate, later ? list.laterFrom : list.earlierBefore);
  const day = date === list.query.date ? '' : ` on ${formatDate(`${date}T12:00:00Z`)}`;
  return later ? `Showing trains that leave up to ${time}${day}.` : `Showing trains that arrive from ${time}${day}.`;
}

/** With how far it got, so that pressing again is seen to do something. */
function noRoutesYet(direction: PageDirection, list: PlanList): string {
  const later = direction === 'later';
  // Only once that search has begun: until then, how far the pages got.
  const sweep = later ? undefined : list.sweep?.[0];
  if (sweep && sweep.next > sweep.from) {
    const at = (minutes: number) => calendarAt(list.serviceDate, minutes).time;
    return `Looked for slower trains between ${at(sweep.from)} and ${at(sweep.next)} and found none. Try again to keep looking.`;
  }
  const { time } = calendarAt(list.serviceDate, later ? list.laterFrom + 1 : list.earlierBefore - 1);
  return `Looked ${later ? 'on' : 'back'} to ${time} and found no ${direction} routes. Try again to keep looking.`;
}

/** The way a search looks for its own first page. */
function searchDirection(list: PlanList): PageDirection {
  return timingMode(list.query) === 'arriveBy' ? 'earlier' : 'later';
}

/** Nothing found so far, with more of the day to search. */
function stillLooking(list: PlanList): boolean {
  return list.entries.length === 0 && !isDone(list, searchDirection(list));
}

/** "Earlier routes" above the results or "Later routes" below them, or,
 * once there is nothing more in that direction, a line saying so. The
 * button is never `disabled` while a page loads, which would drop focus to
 * the page, and the line takes focus from the button it replaces. */
function PageControl({
  direction,
  done,
  short,
  error,
  nothingYet,
  loading,
  otherLoading,
  onLoad,
}: {
  direction: PageDirection;
  /** The line for when there is nothing more. */
  done: string | null;
  /** [`shortPageNote`]. */
  short: string | null;
  error: string | null;
  /** What a click that added nothing says. */
  nothingYet: string | null;
  loading: boolean;
  /** A page is loading in either direction. */
  otherLoading: boolean;
  onLoad: () => void;
}) {
  const doneRef = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);
  useLayoutEffect(() => {
    // Focus is on the body only when the button took it away with it: not
    // when the person has moved on to something else.
    if (done !== null && pressed.current && document.activeElement === document.body) {
      doneRef.current?.focus({ preventScroll: true });
    }
  }, [done]);
  if (done !== null) {
    return (
      <Text size="sm" c="dimmed" ref={doneRef} tabIndex={-1}>
        {done}
      </Text>
    );
  }
  return (
    <Stack gap="xs" align="flex-start">
      {error && (
        <Alert color="red" w="100%">
          {error}
        </Alert>
      )}
      {(nothingYet ?? short) && (
        <Text size="sm" c="dimmed">
          {nothingYet ?? short}
        </Text>
      )}
      <GatedButton
        variant="default"
        busy={loading}
        blockedReason={otherLoading && !loading ? 'Wait for the other routes to load.' : null}
        onClick={() => {
          pressed.current = true;
          onLoad();
        }}
      >
        {direction === 'earlier' ? 'Earlier routes' : 'Later routes'}
      </GatedButton>
    </Stack>
  );
}

/** The search's outcome for the live region: how many routes it found. */
function routesFoundAnnouncement(plan: TripPlanResponse, list: PlanList | null): string {
  const others = list?.others.length ?? 0;
  const shown = list ? listPlan(list) : plan;
  const routes = shown.segments.reduce((total, segment) => total + segment.itineraries.length, 0) - others;
  if (routes + others === 0) return 'No routes found.';
  const found = routes === 1 ? '1 route found' : `${routes} routes found`;
  if (others === 0) return `${found}.`;
  return `${found}, and ${others === 1 ? '1 other route' : `${others} other routes`}.`;
}
