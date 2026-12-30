'use client';

import { useOperatorNames } from './OperatorNamesContext';
import { operatorNameAndCode } from '@/lib/displayLabels';
import { fetchCandidates } from '@/lib/candidatesEarlier';
import { ownValue } from '@/lib/ownValue';
import { useEffect, useRef, useState } from 'react';
import { Alert, Badge, Button, Stack, Text, VisuallyHidden } from '@mantine/core';
import { LoadMoreControl, rowsLoaded } from './LoadMoreControl';
import { ServiceRow, ServiceRowList } from './ServiceRow';
import { TextLink } from './TextLink';
import { useNeedsLogin } from './useNeedsLogin';
import { useUsualTrainFor } from './UsualTrainContext';
import { LoginPromptModal } from './LoginPromptModal';
import { OperatorField } from './OperatorField';
import { formatTime, NO_TIME } from '@/lib/dateFormat';
import { searchRowDetails, searchRowSummary, searchRowTime } from '@/lib/searchRow';
import { serviceNoun } from '@/lib/serviceMode';
import { dayOffsetMarker } from '@/lib/serviceStatus';
import { AFTER_MIDNIGHT_NOTE } from '@/lib/legSearch';
import { timetableInstant } from '@/lib/londonWallClock';
import type { JourneyLegDetail, LegCandidate, LegCandidatesResponse } from '@/lib/types';
import { expectedTimesText, predictedStartHint } from '@/lib/legCandidateLive';
import { LoadingText } from '@/components/LoadingText';
import { describeFailure, failureFromResponse } from '@/lib/failure';
import { legSearchPickBody, legSearchQuery, type LegSearch } from '@/lib/legSearch';
import { legFiltersFromApi, legFiltersSummary } from '@/lib/legFilters';
import { useStopFilterLabels } from '@/lib/useStopFilterLabels';
import type { LegSearchFilters } from '@/lib/types';

// Mirrors `lib/useSuggestions.ts`'s own (non-exported) `DEBOUNCE_MS = 250`
// constant -- this is a SEPARATE debounce, for the committed filter value
// that drives the candidates re-fetch below, not the Operator field's own
// suggestion-dropdown debounce (which lives inside `useSuggestions` itself,
// applied to `operator` independently). Same 250ms, so a fast typist sees
// both the dropdown and the re-fetch settle together rather than one
// visibly lagging the other.
const FILTER_DEBOUNCE_MS = 250;

/** One row of `GET /Journeys/{id}/legs/{id}/candidates` -- the shared
 * calling-point row (`render::calling_point_departure_json`) PLUS the
 * leg-scoped fields `crates/api/src/routes/journeys.rs::leg_candidate_json`
 * adds on top of it.
 *
 * The distinction is the whole point. `originCrs`/`destinationCrs`/
 * `destinationArrival` describe the TRAIN's own route -- for a
 * York->Newcastle leg riding a London->Edinburgh service they say
 * "KGX -> EDB", which is why every candidate used to render identically as
 * "19:00 · KGX to EDB" and the one decision this list exists to support
 * could not be made from it. `stationCrs`/`legOriginCrs`,
 * `legDestinationCrs` and `legDestinationArrival` describe the
 * TRAVELLER's leg: where they get on, where they get off, and when. */
type CandidateRow = LegCandidate;
type CandidatesResponse = LegCandidatesResponse;

/** Exactly one of three mutually-exclusive states, mirroring
 * `lib/trainSearch.ts`'s `TrainSearchResults` type for the same reason: `hasRows`
 * below narrows to the success variant, and `nextCursor`/`loadMoreFailed`
 * live INSIDE it so a fresh fetch (a `journeyId`/`legId` change) or an error
 * discard them automatically rather than needing a separate `useState` each
 * that could survive a state transition it doesn't belong to. */
interface Loaded {
  rows: CandidateRow[];
  /** The trains just before the search, in departure order (`?earlier=`);
   * only the first page has them. */
  earlier: CandidateRow[];
  nextCursor: string | null;
  loadMoreFailed: boolean;
  /** How many rows the last "Load more" brought, or `null` before one. */
  loadedMore: number | null;
}
type Results = Loaded | 'loading' | 'error' | null;

/** Narrows `Results` to the "has rows" branch -- see `TrainSearchForm.tsx`'s
 * identical helper. `handleLoadMore`'s early-return guard plus each of its
 * functional `setResults` updaters need this exact check. */
function hasRows(results: Results): results is Loaded {
  return results !== null && results !== 'loading' && results !== 'error';
}

/** The open-leg candidate list + pick action -- design doc §2.2/§2.3/§4.
 * `onPicked` is called after a successful commit; the caller (a
 * `JourneyLegCard`, `frontend/components/JourneyLegCard.tsx`) decides what
 * to do next (typically `router.refresh()`). Paginates with `nextCursor`
 * exactly like `TrainSearchForm.tsx`'s own "Load more" does, against the
 * same `after=`-cursor query param the backend route already accepts
 * (`crates/api/src/routes/journeys.rs::get_leg_candidates`'s
 * `CandidatesParams::after`) -- this component used to leave `nextCursor`
 * on the floor entirely, which on a high-frequency corridor with more than
 * one operator's services interleaved by departure time (EUS-MKC is the
 * reported case) silently dropped whichever operator's trains happened to
 * sort past the default 50-row page, with no indication more results
 * existed. `LoadMoreControl` is shared with `TrainSearchForm.tsx` and
 * `IncidentSearchForm.tsx`, so this list gets the same three-state footer
 * (button / end-of-results line / failed-with-retry) for free.
 *
 * `search` is an edited search ("Edit search" on the leg's card,
 * `LegSearchForm`): the list is of ITS trains instead of the leg's stored
 * search, and the pick saves it as the leg's own along with the train, on
 * the same route as a plain pick or "Change train". Never `/track`, which
 * would start a new journey. */
export function JourneyLegCandidates({
  journeyId,
  legId,
  serviceDate: storedServiceDate,
  search = null,
  storedFilters = null,
  currentUid = null,
  currentCalls = null,
  earlier = 0,
  onEditSearch,
  onPicked,
}: {
  journeyId: string;
  legId: string;
  serviceDate: string;
  search?: LegSearch | null;
  /** The leg's saved Between stations filters (`searchFilters`, DS-215),
   * which the api applies unless `search` (with its own) is given. Named
   * above the list, so a train they leave out isn't a mystery. */
  storedFilters?: LegSearchFilters | null;
  /** The train the leg is on now ("Change train"): marked in the list
   * instead of offering to pick it again. Only for the leg's own service
   * date, never an edited search's other day. */
  currentUid?: string | null;
  /** The calls the leg is on, for a train that calls at one of its stations
   * twice and so is listed twice: only the row with those times is marked. */
  currentCalls?: JourneyLegDetail['calls'];
  /** How many trains from before the search to list above it (the api's
   * `?earlier=`): the ones still to leave, and reachable after the leg
   * before. `0` for none. */
  earlier?: number;
  /** Offered when no train matches, instead of a manual search that would
   * leave the journey. */
  onEditSearch?: () => void;
  onPicked: () => void;
}) {
  const serviceDate = search?.serviceDate ?? storedServiceDate;
  const current = serviceDate === storedServiceDate ? currentUid : null;
  function isCurrent(row: CandidateRow): boolean {
    if (row.uid !== current) return false;
    const same = (shown: string | null | undefined, call: string | null | undefined) =>
      !shown || !call || shown === formatTime(call);
    return same(searchRowTime(row), currentCalls?.departure) && same(legArrival(row), currentCalls?.arrival);
  }
  const searchQuery = search ? legSearchQuery(search).toString() : '';
  const filters = legFiltersFromApi(search ? search.filters : storedFilters);
  const { labels: filterNames } = useStopFilterLabels(filters.stops);
  const filterSummary = legFiltersSummary(filters, filterNames);
  const [results, setResults] = useState<Results>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  // Separate from the initial fetch's own 'loading' state on purpose, same
  // as TrainSearchForm.tsx's `loadingMore`/`searching` split: a "Load more"
  // in flight must not blank the rows already on screen.
  const [loadingMore, setLoadingMore] = useState(false);
  // Bug fix: a lapsed session (401 from the candidates fetch) used to fall
  // straight into the generic 'error' branch below ("Couldn't load
  // candidate trains right now. Try again.") with no login prompt -- and
  // since the session had actually expired, "Try again" could never
  // succeed. Mirrors `PinToggle.tsx`'s established `useNeedsLogin()` /
  // `LoginPromptModal` shape: reset at the start of every fresh attempt,
  // set on a real 401, surfaced as an unconditionally-rendered modal below
  // rather than folded into `body()`'s own state machine.
  const needsLoginState = useNeedsLogin();
  // Opened from a regular journey's pick reminder (`?pick=usual`): the
  // usual train, when it is among the trains found, goes first on its own.
  const usualUid = useUsualTrainFor(legId);

  // Operator/TOC filter. `operator` is the field's value: the picked code, or
  // the raw typed text (`OperatorField`);
  // `committedOperator` is the DEBOUNCED, trimmed-and-uppercased value that
  // actually drives the candidates fetch, so a fast typist doesn't fire one
  // request per keystroke. Reuses `TrackTrainForm.tsx`'s window-mode
  // Operator field verbatim (`OperatorField`) --
  // that field has no debounced-refetch of its own to mirror (it only
  // filters an already-fetched in-memory picker), so the debounce here is
  // new, specific to this component's server-side filtering.
  const [operator, setOperator] = useState('');
  const [committedOperator, setCommittedOperator] = useState('');

  // Debounces `operator` -> `committedOperator`, mirroring
  // `lib/useSuggestions.ts`'s own 250ms debounce (`FILTER_DEBOUNCE_MS`,
  // above) but kept separate from it: this fires the candidates re-fetch,
  // not a suggestions lookup. Uppercased here (not left to the caller) --
  // ATOC codes are always stored upper-case (CIF is upper-case ASCII), and
  // the backend's `operator_atoc = ANY($N)` match is a case-SENSITIVE plain
  // Postgres `TEXT` comparison, so a lower-case typed value would silently
  // match nothing. Matches `TrackTrainForm.tsx`'s own `matchesOperator`
  // precedent of normalizing with `.toUpperCase()` before comparing.
  useEffect(() => {
    const timer = setTimeout(() => {
      setCommittedOperator(operator.trim().toUpperCase());
    }, FILTER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [operator]);

  // Which search the list is of: goes up when the effect below starts another.
  const searchRun = useRef(0);

  useEffect(() => {
    let cancelled = false;
    searchRun.current += 1;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- shows the loading state for the fetch this effect starts
    setResults('loading');
    needsLoginState.reset();
    const params = new URLSearchParams(searchQuery);
    if (committedOperator) params.set('operator', committedOperator);
    fetchCandidates(`/api/Journeys/${journeyId}/legs/${legId}/candidates`, params, earlier)
      // The catch below tells a 401 apart by rejecting with the Response itself.
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- see above
      .then((res) => (res.ok ? res.json() : Promise.reject(res)))
      .then((body: CandidatesResponse) => {
        if (!cancelled) {
          setResults({
            rows: body.results,
            earlier: body.earlier ?? [],
            nextCursor: body.nextCursor,
            loadMoreFailed: false,
            loadedMore: null,
          });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        // A lapsed session, specifically -- distinguished from every other
        // failure (a 500, a network error, ...) so only THIS case gets the
        // login prompt instead of the plain "try again" message that can
        // never succeed for it.
        if (err instanceof Response && err.status === 401) {
          needsLoginState.markNeedsLogin();
        }
        setResults('error');
      });
    return () => {
      cancelled = true;
    };
    // `committedOperator` joins `journeyId`/`legId` as a full reset trigger,
    // so a changed filter drops any
    // existing rows/`nextCursor` and searches again from page 1, exactly
    // like a fresh `journeyId`/`legId` mount already does. `needsLoginState`
    // is deliberately excluded: it's a fresh object from `useNeedsLogin()`
    // every render (its `reset`/`markNeedsLogin` callbacks aren't
    // memoized), so listing it would re-run this fetch on every render
    // instead of only on a real prop/filter change.
    // An edited search (`searchQuery`, its query string) is a fresh search too.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- needsLoginState is a fresh object every render (see above)
  }, [journeyId, legId, committedOperator, searchQuery, earlier]);

  // Mirrors `TrainSearchForm.tsx`'s own `handleLoadMore` almost verbatim:
  // the `pagedFrom` identity check guards against a page 2 response landing
  // after `journeyId`/`legId` has already changed underneath it (this
  // component's fetch effect above has no analogue of a "fresh search"
  // button, but a caller can still re-mount this with new props while a
  // "Load more" is in flight), and a failed page keeps its cursor rather
  // than nulling it, so the footer's retry is a real one.
  async function handleLoadMore() {
    if (!hasRows(results)) return;
    if (results.nextCursor === null || loadingMore) return;
    const pagedFrom = results;
    setLoadingMore(true);
    try {
      const params = new URLSearchParams(searchQuery);
      params.set('after', results.nextCursor);
      if (committedOperator) params.set('operator', committedOperator);
      const response = await fetch(`/api/Journeys/${journeyId}/legs/${legId}/candidates?${params.toString()}`);
      if (!response.ok) {
        // Same 401-specific handling as the initial fetch above -- a
        // session that lapsed between page 1 and "Load more" gets the login
        // prompt too, not just a retry button that can never succeed.
        if (response.status === 401) {
          needsLoginState.markNeedsLogin();
        }
        setResults((current) => (current === pagedFrom ? { ...current, loadMoreFailed: true } : current));
        return;
      }
      const body = (await response.json()) as CandidatesResponse;
      setResults((current) =>
        current === pagedFrom
          ? {
              ...current,
              rows: [...current.rows, ...body.results],
              nextCursor: body.nextCursor,
              loadMoreFailed: false,
              loadedMore: body.results.length,
            }
          : current,
      );
    } catch {
      setResults((current) => (current === pagedFrom ? { ...current, loadMoreFailed: true } : current));
    } finally {
      setLoadingMore(false);
    }
  }

  /** Loads the list again after a refused pick, keeping the old one on screen
   * until then. False when it couldn't. A page "Load more" added meanwhile is
   * replaced too; another search since (`run`) loaded its own list. */
  async function reloadRows(run: number): Promise<boolean> {
    try {
      const params = new URLSearchParams(searchQuery);
      if (committedOperator) params.set('operator', committedOperator);
      const response = await fetchCandidates(`/api/Journeys/${journeyId}/legs/${legId}/candidates`, params, earlier);
      if (!response.ok) return false;
      const body = (await response.json()) as CandidatesResponse;
      if (searchRun.current === run) {
        setResults({
          rows: body.results,
          earlier: body.earlier ?? [],
          nextCursor: body.nextCursor,
          loadMoreFailed: false,
          loadedMore: null,
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  async function pick(row: CandidateRow) {
    const run = searchRun.current;
    setPicking(rowKey(row));
    setPickError(null);
    try {
      const response = await fetch(`/api/Journeys/${journeyId}/legs/${legId}/train`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trainUid: row.uid,
          serviceDate,
          ...bookedTimes(row, serviceDate),
          ...(search ? { search: legSearchPickBody(search) } : {}),
        }),
      });
      if (!response.ok) {
        // The API's own sentence when it refused the pick for a reason the
        // traveller can act on: the tracked-train cap, or a 422 when the
        // train doesn't stop at this leg's stations, or doesn't let people
        // on or off there, on that date (`leg_validation.rs`).
        const failure = await failureFromResponse('track', 'that train', response);
        // The list only offers trains that fit the leg, so a 422 means the
        // timetable was published again since it was loaded.
        if (response.status === 422) {
          const reloaded = await reloadRows(run);
          setPickError(
            `${failure} The timetable may have changed${reloaded ? ', so this list is now up to date.' : '. Reload the page and try again.'}`,
          );
          return;
        }
        setPickError(failure);
        return;
      }
      onPicked();
    } catch {
      setPickError(describeFailure('track', 'that train'));
    } finally {
      setPicking(null);
    }
  }

  // The body below this filter -- one of the same six mutually-exclusive
  // states `hasRows`/`Results` already model, just factored out of the
  // top-level return so the Operator filter (below) can wrap ALL of them
  // uniformly, rather than being duplicated into every early-return branch.
  const usualRow = hasRows(results) && usualUid ? (results.rows.find((row) => row.uid === usualUid) ?? null) : null;
  const otherRows = hasRows(results) ? results.rows.filter((row) => row !== usualRow) : [];
  // The list's name (and its heading when something comes before it).
  const mainHeading = usualRow
    ? 'Other trains'
    : hasRows(results) && results.earlier.length > 0
      ? 'Trains in your search'
      : 'Candidate trains';

  function body() {
    if (results === null || results === 'loading') {
      return <LoadingText>Searching for candidate trains</LoadingText>;
    }
    if (results === 'error') {
      // A lapsed session gets its own message -- "Try again" is honest
      // advice for a transient failure, but actively misleading for a 401,
      // since retrying with the same expired session can never succeed.
      // The actual login prompt is the `LoginPromptModal` rendered
      // unconditionally below, same as `PinToggle.tsx`.
      return (
        <Alert color="red" title="Search failed">
          {needsLoginState.needsLogin
            ? 'Your session has expired. Log in again to see candidate trains.'
            : "Couldn't load candidate trains right now. Try again."}
        </Alert>
      );
    }
    if (results.rows.length === 0 && results.earlier.length === 0) {
      return (
        <>
          {pickError && <Alert color="red">{pickError}</Alert>}
          <Text size="sm" c="dimmed">
            {committedOperator
              ? `No scheduled trains from operator ${committedOperator} match this window.`
              : 'No scheduled trains match this window.'}{' '}
            {onEditSearch ? (
              <>
                <Button variant="subtle" size="compact-sm" onClick={onEditSearch}>
                  Edit the search
                </Button>{' '}
                to try other times or stations.
              </>
            ) : (
              <>
                <TextLink href="/track" inline underline="always">
                  Search manually
                </TextLink>{' '}
                instead.
              </>
            )}
          </Text>
        </>
      );
    }
    return (
      <>
        {/* The intro line says the list is ready to pick from (not the "still
            working" tone of the loading state above) and answers "what happens
            when I click": a picked leg can still be changed later via "Change
            train" (`JourneyLegCard.tsx`). Counts rows LOADED so far, so on a
            window with more than one page this undercounts the true total until
            "Load more" is pressed, which reads as "at least this many", never as
            a wrong number, the same posture `TrainSearchForm.tsx` takes by simply
            not stating a total at all. */}
        <Text size="sm" c="dimmed">
          {results.rows.length === 0
            ? "No trains match your search, but these leave earlier. Pick the one you'll be on. You can change it later."
            : `${results.rows.length} train${results.rows.length === 1 ? '' : 's'} ${results.rows.length === 1 ? 'matches' : 'match'} your search. Pick the one you'll be on. You can change it later.`}
        </Text>
        <Text size="sm" c="dimmed">
          Times are when each train leaves the station you board at and reaches the one you get off at.
        </Text>
        {pickError && <Alert color="red">{pickError}</Alert>}
        {usualRow && (
          <Stack gap={4}>
            <Text size="sm" fw={600}>
              Your usual train
            </Text>
            <ServiceRowList aria-label="Your usual train">
              <CandidateRowView
                row={usualRow}
                serviceDate={serviceDate}
                picking={picking}
                current={isCurrent(usualRow)}
                onPick={() => pick(usualRow)}
              />
            </ServiceRowList>
          </Stack>
        )}
        {results.earlier.length > 0 && (
          <Stack gap={4}>
            <Text size="sm" fw={600} mt="xs">
              Earlier trains
            </Text>
            <Text size="xs" c="dimmed">
              These leave before your search starts. Trains that have gone, or that you couldn&apos;t reach in time, are
              left out.
            </Text>
            <ServiceRowList aria-label="Earlier trains">
              {results.earlier.map((row) => (
                <CandidateRowView
                  key={rowKey(row)}
                  row={row}
                  serviceDate={serviceDate}
                  picking={picking}
                  current={isCurrent(row)}
                  onPick={() => pick(row)}
                />
              ))}
            </ServiceRowList>
          </Stack>
        )}
        {results.rows.length > 0 && (
          <>
            {(usualRow !== null || results.earlier.length > 0) && (
              <Text size="sm" fw={600} mt="xs">
                {mainHeading}
              </Text>
            )}
            <ServiceRowList aria-label={mainHeading}>
              {otherRows.map((row) => (
                <CandidateRowView
                  key={rowKey(row)}
                  row={row}
                  serviceDate={serviceDate}
                  picking={picking}
                  current={isCurrent(row)}
                  onPick={() => pick(row)}
                />
              ))}
            </ServiceRowList>
            <LoadMoreControl
              hasMore={results.nextCursor !== null}
              loading={loadingMore}
              failed={results.loadMoreFailed}
              onLoadMore={handleLoadMore}
              loadedMessage={rowsLoaded(results.loadedMore, { one: 'train', other: 'trains' })}
              endMessage="You've reached the end. No more candidate trains match this window."
            />
          </>
        )}
      </>
    );
  }

  return (
    <Stack gap="xs">
      {/* Deliberately rendered BEFORE the loading/error/empty-state checks
          inside `body()`, not after them like a typical filter control that
          only makes sense once there's a list to filter: a traveller
          filtering by operator on a busy corridor likely wants to set it
          before the first page even loads, rather than watch an unfiltered
          page 1 render and then re-fetch a moment later. It stays mounted,
          visible and interactive through every one of `body()`'s states
          (including 'loading' and 'error'), which is also what lets the
          debounced `committedOperator` effect above keep working even while
          `body()` is showing something other than the rows list. */}
      {filterSummary && (
        <Text size="sm" c="dimmed">
          Search filters: {filterSummary}.
          {filters.operators.length > 0 && " An operator picked below replaces the search's own."}
        </Text>
      )}
      <OperatorField label="Operator (optional)" placeholder="e.g. SW" value={operator} onChange={setOperator} />
      {body()}
      <LoginPromptModal opened={needsLoginState.needsLogin} onClose={needsLoginState.reset}>
        Log in to see candidate trains for this leg.
      </LoginPromptModal>
    </Stack>
  );
}

/** The leg's arrival at the traveller's destination, `HH:MM`: the public
 * time, else the working one; `undefined` -- not "?", and never the
 * train's terminus arrival -- when the schedule has no time there. */
function legArrival(row: CandidateRow): string | undefined {
  return (row.legPublicDestinationArrival ?? row.legDestinationArrival)?.slice(0, 5);
}

/** One row of the list: a train that calls at the station twice has two. */
function rowKey(row: CandidateRow): string {
  return `${row.uid}-${row.scheduled ?? ''}`;
}

/** The row's own timetabled times, so the api keeps the calls picked on a
 * train that calls at one of the leg's stations twice. Both or neither: one
 * alone can't always tell two calls apart. Never live times. */
function bookedTimes(row: CandidateRow, serviceDate: string): { bookedDeparture?: string; bookedArrival?: string } {
  const departure = searchRowTime(row);
  const arrival = legArrival(row);
  const departs = departure ? timetableInstant(serviceDate, departure, row.dayOffset) : null;
  const arrives = arrival ? timetableInstant(serviceDate, arrival, row.legDestinationArrivalDayOffset) : null;
  return departs && arrives ? { bookedDeparture: departs.toISOString(), bookedArrival: arrives.toISOString() } : {};
}

/** One candidate as a `ServiceRow`: the leg's own departure (from the
 * station the traveller boards at) as the row's time, the train's
 * destination, the leg's arrival at the traveller's own destination (with
 * a "+1" for an overnight leg), live status, and the train's identity and
 * origin as the dimmed second line. The
 * destination links to the train's page; the pick button sits in the
 * row's actions slot, beside the link rather than inside it.
 *
 * The button commits the pick to a journey LEG (`POST
 * /Journeys/{id}/legs/{id}/train`), not a standalone subscription like
 * `/trains`' `TrackThisTrainButton`, so the row's action stays this
 * component's own.
 *
 * `aria-label` on the button: three or four buttons all named "Track this
 * train" is N indistinguishable items in a screen reader's control list
 * (I26/P3, WCAG 2.4.9). The label CONTAINS the visible text, so
 * Label-in-Name (2.5.3) still holds. */
function CandidateRowView({
  row,
  serviceDate,
  picking,
  current = false,
  onPick,
}: {
  row: CandidateRow;
  serviceDate: string;
  picking: string | null;
  /** The train the leg is on now: a "Current train" badge, not a pick. */
  current?: boolean;
  onPick: () => void;
}) {
  const train = searchRowSummary(row);
  const time = searchRowTime(row);
  const arrival = legArrival(row);
  const nextDay = dayOffsetMarker(row.legDestinationArrivalDayOffset);
  // After the service date's midnight, still the same train day (the api
  // runs the list in train-day order, so these come last).
  const afterMidnight = row.dayOffset >= 1;
  const destination = train.destination?.name ?? train.destination?.crs;
  const spoken = [
    destination ? `${time ?? NO_TIME} to ${destination}` : (time ?? NO_TIME),
    afterMidnight && AFTER_MIDNIGHT_NOTE.toLowerCase(),
    arrival && `arriving ${arrival}${nextDay ? ` (${nextDay.spoken})` : ''}`,
  ]
    .filter(Boolean)
    .join(', ');
  const noun = serviceNoun(train.serviceMode).toLowerCase();
  const operatorNames = useOperatorNames();
  const cancelled = row.live?.cancelled === true;
  const details = [
    afterMidnight && AFTER_MIDNIGHT_NOTE,
    expectedTimesText(row.live, time, arrival, row.legDestinationArrivalDayOffset),
    predictedStartHint(row.predictedStart, row.live),
    `${serviceNoun(train.serviceMode)} ${row.uid}`,
    searchRowDetails(row),
    row.operator ? operatorNameAndCode(ownValue(operatorNames, row.operator), row.operator) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <ServiceRow
      train={train}
      date={serviceDate}
      timeOverride={time}
      arrival={arrival}
      arrivalDayOffset={row.legDestinationArrivalDayOffset}
      details={details}
      actions={
        current ? (
          <Badge variant="light" size="lg">
            Current {noun}
            <VisuallyHidden>: {spoken}</VisuallyHidden>
          </Badge>
        ) : (
          <Button
            size="xs"
            loading={picking === rowKey(row)}
            disabled={picking !== null || cancelled}
            onClick={onPick}
            aria-label={`Track this ${noun}: ${spoken}`}
          >
            Track this {noun}
          </Button>
        )
      }
    />
  );
}
