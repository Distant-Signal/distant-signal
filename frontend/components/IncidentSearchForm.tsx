'use client';

import { useEffect, useId, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Chip, ChipGroup, Group, InputWrapper, MultiSelect, NumberInput, Select, Stack, Text } from '@mantine/core';
import { DatePickerInput } from '@/components/LazyDateFields';
import { PICKER_DATE_FORMAT } from '@/lib/dateFormat';
import { londonCalendarDay, londonDayEndIso, londonDayStartIso } from '@/lib/londonWallClock';
import { IncidentResults } from './IncidentResults';
import {
  CAUSE_OPTIONS,
  CAUSES_SHOWN,
  NO_CAUSE,
  parseCauses,
  withoutCauseNote,
  type CauseFilter,
} from '@/lib/incidentCause';
import { noOptionsFound } from './noOptionsFound';
import { countLabel, ListFilterBar, type ListNoun } from './ListFilterBar';
import { ListResultSummary } from './ListResultSummary';
import type { IncidentSearchResponse, LineSummary, Suggestion } from '@/lib/types';
import {
  activeIncidentFilterCount,
  calendarDaysAgo,
  INCIDENT_URL_PARAMS,
  incidentSearchParams,
  incidentsTitle,
  incidentUrlParams,
  initialIncidentPeriod,
  initialStateFilter,
  MAX_INCIDENT_QUERY_LENGTH,
  parsePriorityParam,
  PRESET_DAYS,
  type DatePreset,
  type IncidentFilters,
  type IncidentResults as IncidentResultsState,
  type StateFilter,
} from '@/lib/incidentSearch';
import { isUnavailableLine, lineFromParam, type SavedLine, type SavedLinesLoad } from '@/lib/savedLines';
import { useLiveSearch } from '@/lib/useLiveSearch';
import { paramValue, useInitialSearchParams } from '@/lib/useInitialSearchParams';
import { useUrlFilterSync } from '@/lib/useUrlFilterSync';
import { useFilteredDocumentTitle } from '@/lib/useFilteredDocumentTitle';

/** An open list or calendar sits in the filters' panel and scrolls with it.
 * Mantine would hide it once its field is out of sight, but with large text on a
 * small phone a list is taller than the panel: it vanished as people
 * scrolled to its end, and a tap landed on what was behind it. */
const IN_PANEL = { withinPortal: false, hideDetached: false };

const NO_LINES: LineSummary[] = [];
const NO_SAVED_LINES: SavedLinesLoad = { own: [], shared: [], loggedIn: null };

/** `value`, or the last one that wasn't `null`: the page's lists are fetched
 * again as it stays open, and one that couldn't be loaded that time is no
 * reason to forget it. */
function useLastLoaded<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}

const INCIDENT_NOUN: ListNoun = { one: 'incident', other: 'incidents' };

/** One labelled row of single-select chips: Period, Type and Status. Chips
 * rather than a segmented control because they wrap, so five periods fit
 * the filters popover and a phone's bottom sheet alike. */
function ChipRow<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (next: T) => void;
  options: readonly { value: T; label: string }[];
}) {
  const labelId = useId();
  return (
    <Stack gap={4}>
      <Text id={labelId} size="xs" fw={600} c="dimmed">
        {label}
      </Text>
      <ChipGroup value={value} onChange={onChange}>
        <Group gap="xs" role="radiogroup" aria-labelledby={labelId}>
          {options.map((option) => (
            <Chip
              key={option.value}
              value={option.value}
              size="sm"
              variant={value === option.value ? 'filled' : 'outline'}
            >
              {option.label}
            </Chip>
          ))}
        </Group>
      </ChipGroup>
    </Stack>
  );
}

/** The Line filter's options: the catalogue lines alone, or in a group of
 * their own under the visitor's custom lines and those shared with them. */
function lineOptions(catalogue: readonly LineSummary[], saved: readonly SavedLine[]) {
  const national = catalogue.map((line) => ({ value: line.id, label: line.name }));
  if (saved.length === 0) return national;
  const own = saved.filter((line) => line.isOwn);
  const shared = saved.filter((line) => !line.isOwn);
  return [
    { group: 'Your custom lines', items: own.map((line) => ({ value: line.id, label: line.name })) },
    {
      group: 'Custom lines shared with you',
      items: shared.map((line) => ({ value: line.id, label: `${line.name} (${line.sharedBy})` })),
    },
    { group: 'National Rail lines', items: national },
  ].filter((group) => group.items.length > 0);
}

/** Which custom line the results are for, and how they were matched. */
function savedLineNote(line: SavedLine): string {
  const which = line.isOwn
    ? `Incidents on your custom line ${line.name}`
    : `Incidents on ${line.name}, a custom line shared by ${line.sharedBy}`;
  const matched = `${which}, matched by its stations and operators as they are now.`;
  return line.hasNoOperators
    ? `${matched} It has no operators, so incidents that don't say where they are may be missing.`
    : matched;
}

/** What a failed search shows. "unknown line" for a custom line is one
 * deleted, or no longer shared, since the page loaded; the api's other 400s
 * say something else. */
async function failedSearch(response: Response, byCustomLine: boolean): Promise<'no-line' | 'busy' | 'error'> {
  if (response.status === 503) return 'busy';
  if (response.status !== 400 || !byCustomLine) return 'error';
  return (await response.text()).trim() === 'unknown line' ? 'no-line' : 'error';
}

/** What the page's live region says in place of the count. It says "Searching"
 * in between, so a retry that comes to the same end is heard again. */
function announcement(shown: IncidentResultsState, pending: boolean): string | undefined {
  if (pending) return shown === 'no-lines' ? 'Loading your custom lines' : 'Searching';
  if (shown === 'busy') return "Couldn't search incidents just now. Try again in a moment.";
  if (shown === 'no-lines') return "Couldn't load your custom lines. Try again.";
  return undefined;
}

/** `/incidents`' one interactive component: "Find an incident" and a
 * "Filters" panel (`ListFilterBar`, docs/style-guide.md "List search and
 * filters") over a cursor-paginated, "Load more" results list from
 * `GET /public/incidents`.
 *
 * Filters apply live: every change is fetched after a short pause
 * (`useLiveSearch`), with a spinner in the search box while it runs and the
 * rows on screen left until the new ones arrive. The filter state lives in
 * the URL (`useUrlFilterSync`, `history.replaceState`), so following a
 * result to `/incidents/[incidentId]` and pressing Back restores both the
 * filters and the search, and the page's server render (which fetches the
 * line and operator lists) never re-runs on a filter change.
 *
 * `lines`/`tocs` are fetched server-side by `app/incidents/page.tsx`, again
 * at each `AutoRefresh`. A list of lines that fails to load leaves the last
 * one in use; with none yet, a link to a custom line says it couldn't be
 * loaded, not that it couldn't be found.
 * The Line filter offers the catalogue lines among `lines`, and apart from
 * them the custom lines the visitor may use (`savedLines`): their own and
 * those shared with them. A link to any other custom line gets one answer,
 * whether it exists or not (`isUnavailableLine`).
 *
 * Defaults to the last 30 days: an unfiltered "every incident ever
 * ingested" first view would be the list-spamminess failure mode this
 * codebase's own research diagnosed for `/lines/[id]/history`, multiplied
 * across the whole network. "All time" stays one chip away.
 *
 * Known, accepted limitation: after "Load more", a reload or Back restores
 * page 1 of the same search only. `nextCursor` is server-issued paging
 * state with no place in the URL. */
export function IncidentSearchForm({
  lines: loadedLines,
  savedLines: loadedSavedLines = NO_SAVED_LINES,
  tocs,
  initialQuery: initialQueryProp,
  initialOperator: initialOperatorProp,
  initialLine: initialLineProp,
  initialFrom: initialFromProp,
  initialTo: initialToProp,
  initialPeriod: initialPeriodProp,
  initialPlanned: initialPlannedProp,
  initialState: initialStateProp,
  initialCleared: initialClearedProp,
  initialCause: initialCauseProp,
  initialPriorityMin: initialPriorityMinProp,
  initialPriorityMax: initialPriorityMaxProp,
}: {
  /** `null` when they couldn't be loaded. */
  lines: LineSummary[] | null;
  savedLines?: SavedLinesLoad;
  tocs: Suggestion[];
  /** `?q=`, "Find an incident". */
  initialQuery?: string | undefined;
  initialOperator?: string | undefined;
  initialLine?: string | undefined;
  initialFrom?: string | undefined;
  initialTo?: string | undefined;
  /** `?period=`: `7d`, `30d`, `90d`, `all` or `custom` (see
   * `initialIncidentPeriod`). */
  initialPeriod?: string | undefined;
  initialPlanned?: string | undefined;
  /** `?state=active|ended|cleared`, the Status filter's own URL form. */
  initialState?: string | undefined;
  /** Legacy `?cleared=true|false` (links shared before `state` existed):
   * read only when `initialState` is absent. */
  initialCleared?: string | undefined;
  /** `?cause=`: comma-separated causes, `none` for no known cause. */
  initialCause?: string | undefined;
  initialPriorityMin?: string | undefined;
  initialPriorityMax?: string | undefined;
}) {
  // Seeded from the address bar, not the server props: see
  // `useInitialSearchParams` (after Back, the props are stale).
  const urlParams = useInitialSearchParams();
  const seed = (key: string, prop: string | undefined) => (urlParams ? paramValue(urlParams, key) : prop);
  const initialQuery = seed('q', initialQueryProp) ?? '';
  const initialOperator = seed('operator', initialOperatorProp) ?? '';
  const initialLine = seed('line', initialLineProp) ?? '';
  const initialFrom = seed('from', initialFromProp);
  const initialTo = seed('to', initialToProp);
  const initialPeriod = seed('period', initialPeriodProp);
  const initialPlanned = seed('planned', initialPlannedProp);
  const initialState = seed('state', initialStateProp);
  const initialCleared = seed('cleared', initialClearedProp);
  const initialCause = seed('cause', initialCauseProp);
  const initialPriorityMin = seed('priority_min', initialPriorityMinProp);
  const initialPriorityMax = seed('priority_max', initialPriorityMaxProp);
  const lines = useLastLoaded(loadedLines) ?? NO_LINES;
  const ownLines = useLastLoaded(loadedSavedLines.own);
  const sharedLines = useLastLoaded(loadedSavedLines.shared);
  const loggedIn = useLastLoaded(loadedSavedLines.loggedIn);
  const savedLines = [...(ownLines ?? []), ...(sharedLines ?? [])];
  const catalogueLines = useMemo(() => lines.filter((line) => line.source === 'catalogue'), [lines]);
  /** Line id -> display name, so a result row's `affectedLines` renders as
   * "Elizabeth line" rather than "elizabeth-line". An id with no entry (a
   * line retired from the catalogue since the incident was ingested) falls
   * back to the raw id rather than disappearing. */
  const lineNamesById = useMemo(() => new Map(catalogueLines.map((line) => [line.id, line.name])), [catalogueLines]);
  const tocNamesByCode = useMemo(() => new Map(tocs.map((toc) => [toc.code, toc.name])), [tocs]);

  const [initialDates] = useState(() =>
    initialIncidentPeriod(initialPeriod, initialFrom, initialTo, londonCalendarDay),
  );
  const [query, setQuery] = useState(initialQuery.slice(0, MAX_INCIDENT_QUERY_LENGTH));
  const [operators, setOperators] = useState<string[]>(
    initialOperator ? initialOperator.split(',').filter(Boolean) : [],
  );
  // As the link has it until it is matched to a line, on every render: the
  // lines may only arrive later.
  const [line, setLine] = useState<string | null>(initialLine || null);
  const lineId = line === null ? null : lineFromParam(line, savedLines);
  const [fromDate, setFromDate] = useState<string | null>(initialDates.fromDate);
  const [toDate, setToDate] = useState<string | null>(initialDates.toDate);
  const [preset, setPreset] = useState<DatePreset | null>(initialDates.preset);
  const [plannedFilter, setPlannedFilter] = useState<IncidentFilters['planned']>(
    initialPlanned === 'true' ? 'planned' : initialPlanned === 'false' ? 'realtime' : 'all',
  );
  const [stateFilter, setStateFilter] = useState<StateFilter>(initialStateFilter(initialState, initialCleared));
  const [causes, setCauses] = useState<CauseFilter[]>(() => parseCauses(initialCause));
  const [priorityMin, setPriorityMin] = useState<number | ''>(parsePriorityParam(initialPriorityMin));
  const [priorityMax, setPriorityMax] = useState<number | ''>(parsePriorityParam(initialPriorityMax));
  const [results, setResults] = useState<IncidentResultsState>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const router = useRouter();
  const [loadingLines, startLoadingLines] = useTransition();
  const savedLine = savedLines.find((line) => line.id === lineId) ?? null;
  const lineUnavailable = isUnavailableLine(lineId, savedLines);
  // Not found in the lists we have, but one of them is still to load.
  const linesFailed = lineUnavailable && (ownLines === null || sharedLines === null);
  const priorityValid = priorityMin === '' || priorityMax === '' || priorityMin <= priorityMax;

  const filters: IncidentFilters = {
    query,
    operators,
    lineId,
    fromDate,
    toDate,
    preset,
    planned: plannedFilter,
    state: stateFilter,
    causes,
    priorityMin,
    priorityMax,
  };
  const apiQuery =
    priorityValid && !lineUnavailable
      ? incidentSearchParams(filters, londonDayStartIso, londonDayEndIso).toString()
      : null;

  const { pending, retry } = useLiveSearch(apiQuery, async (searched, signal) => {
    // A function, not `signal.aborted` inline: it changes across the awaits.
    const superseded = () => signal.aborted;
    try {
      const response = await fetch(`/api/incidents?${searched}`, { signal });
      if (superseded()) return;
      if (!response.ok) {
        const failure = await failedSearch(response, savedLine !== null);
        if (!superseded()) setResults(failure);
        return;
      }
      const body = (await response.json()) as IncidentSearchResponse;
      if (superseded()) return;
      setResults({
        rows: body.results,
        nextCursor: body.nextCursor,
        query: searched,
        loadMoreFailed: false,
        total: typeof body.total === 'number' ? body.total : null,
        withoutCause: body.withoutCause ?? null,
        totalAtLeast: body.totalAtLeast ?? null,
        lastPageEmpty: body.results.length === 0,
        loadedMore: null,
      });
    } catch {
      if (!superseded()) setResults('error');
    }
  });

  const shown: IncidentResultsState = linesFailed ? 'no-lines' : lineUnavailable ? 'no-line' : results;

  // A "Try again" that works takes its button away, and so does a "Load more"
  // that finds the custom line gone: the focus goes to what came instead,
  // unless the visitor has moved it.
  const resultsRef = useRef<HTMLDivElement>(null);
  const pressedRef = useRef(false);
  const canRetry = shown === 'busy' || shown === 'no-lines';
  useEffect(() => {
    if (canRetry) return;
    if (pressedRef.current && document.activeElement === document.body) {
      resultsRef.current?.focus({ preventScroll: true });
    }
    pressedRef.current = false;
  }, [shown, canRetry]);
  function handleRetry() {
    pressedRef.current = true;
    if (linesFailed) startLoadingLines(() => router.refresh());
    else retry();
  }

  useUrlFilterSync(filters, (current, state) => {
    const url = new URL(current);
    for (const key of INCIDENT_URL_PARAMS) url.searchParams.delete(key);
    for (const [key, value] of incidentUrlParams(state, londonDayStartIso, londonDayEndIso)) {
      url.searchParams.append(key, value);
    }
    const search = url.searchParams.toString();
    return `${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
  });

  useFilteredDocumentTitle(
    incidentsTitle(filters, lineNamesById, tocNamesByCode, savedLine !== null || lineUnavailable),
  );

  function handlePeriodChange(next: DatePreset | 'custom') {
    if (next === 'custom') {
      // No date reset: this only reveals the date fields for whatever
      // from/to they already held.
      setPreset(null);
      return;
    }
    setPreset(next);
    setToDate(null);
    setFromDate(next === 'all' ? null : calendarDaysAgo(PRESET_DAYS[next]));
  }

  function clearPanelFilters() {
    setOperators([]);
    setLine(null);
    handlePeriodChange('30d');
    setPlannedFilter('all');
    setStateFilter('all');
    setCauses([]);
    setPriorityMin('');
    setPriorityMax('');
  }

  const activeCount = activeIncidentFilterCount(filters);
  const searchActive = query.trim() !== '';

  async function handleLoadMore() {
    if (results === null || typeof results === 'string') return;
    if (results.nextCursor === null || loadingMore) return;
    // The exact result-set object this page is a continuation of. A new
    // search can resolve first and replace it; the live search always
    // installs a brand-new object, so identity is all that is needed to
    // spot that. Without this check the stale page would append its rows to
    // (and stamp its cursor, or its failure, onto) somebody else's search.
    const pagedFrom = results;
    pressedRef.current = true;
    setLoadingMore(true);
    try {
      // Rebuilt from the search that produced these rows (`results.query`),
      // never the live filters: a filter changed since then must not mix
      // into a page fetched with this cursor.
      const params = new URLSearchParams(results.query);
      params.set('after', results.nextCursor);
      const response = await fetch(`/api/incidents?${params.toString()}`);
      if (!response.ok) {
        // The cursor is kept, not nulled: this page just failed to load, and
        // the reader gets a named error plus a working retry rather than a
        // list that quietly stops one page short of the end. Unless the
        // custom line itself has gone, when no retry can work.
        const gone = (await failedSearch(response, savedLine !== null)) === 'no-line';
        setResults((current) => {
          if (current !== pagedFrom) return current;
          return gone ? 'no-line' : { ...pagedFrom, loadMoreFailed: true };
        });
        return;
      }
      const body = (await response.json()) as IncidentSearchResponse;
      setResults((current) =>
        current === pagedFrom
          ? {
              ...current,
              rows: [...current.rows, ...body.results],
              totalAtLeast:
                current.totalAtLeast === null
                  ? null
                  : Math.max(current.totalAtLeast, current.rows.length + body.results.length),
              lastPageEmpty: body.results.length === 0,
              loadedMore: body.results.length,
              nextCursor: body.nextCursor,
              loadMoreFailed: false,
            }
          : current,
      );
    } catch {
      setResults((current) => (current === pagedFrom ? { ...current, loadMoreFailed: true } : current));
    } finally {
      setLoadingMore(false);
    }
  }

  const loaded = typeof results === 'string' ? null : results;
  const totalAtLeast = loaded?.totalAtLeast ?? null;
  // A search that stopped early and has now been paged to its end has been
  // counted after all.
  const counted = totalAtLeast !== null && loaded?.nextCursor === null ? loaded.rows.length : null;
  const total = loaded?.total ?? counted;
  const matches =
    total === null
      ? totalAtLeast
        ? `At least ${countLabel(totalAtLeast, INCIDENT_NOUN)} ${totalAtLeast === 1 ? 'matches' : 'match'}.`
        : totalAtLeast === 0
          ? 'No matches so far.'
          : ''
      : total === 0
        ? 'No incidents match.'
        : `${countLabel(total, INCIDENT_NOUN)} ${total === 1 ? 'matches' : 'match'}.`;
  // A search by a custom line that stopped early hasn't counted those with no
  // known cause.
  const causeNote =
    totalAtLeast !== null && causes.length > 0 && !causes.includes(NO_CAUSE)
      ? 'Others may have no known cause.'
      : withoutCauseNote(causes, loaded?.withoutCause ?? null);
  const summary = [matches, causeNote].filter(Boolean).join(' ');
  // Every `clearable` field below carries an explicit `clearButtonProps`
  // aria-label (Mantine's own clear button has no accessible name, which
  // axe's `button-name` flags).
  //
  // Option lists and the date picker render inside the panel
  // (`withinPortal: false`): a portalled dropdown counts as outside the
  // popover, so picking an option closed the whole panel, and it would sit
  // outside the sheet's focus trap.
  const panelFields: ReactNode = (
    <>
      <MultiSelect
        label="Operator"
        placeholder="Any operator"
        data={tocs.map((toc) => ({ value: toc.code, label: `${toc.code} · ${toc.name}` }))}
        value={operators}
        onChange={setOperators}
        searchable
        clearable
        // Mantine hides the whole dropdown when it has no options and no
        // `nothingFoundMessage`, leaving the input `aria-expanded="true"`
        // over nothing.
        nothingFoundMessage={noOptionsFound('No matching operators')}
        clearButtonProps={{ 'aria-label': 'Clear operator filter' }}
        comboboxProps={IN_PANEL}
      />
      <Select
        label="Line"
        placeholder="Any line"
        description="Matched the same way as the line's status page."
        data={lineOptions(catalogueLines, savedLines)}
        value={lineUnavailable ? null : lineId}
        onChange={setLine}
        searchable
        clearable
        nothingFoundMessage={noOptionsFound('No matching lines')}
        clearButtonProps={{ 'aria-label': 'Clear line filter' }}
        comboboxProps={IN_PANEL}
      />
      {CAUSES_SHOWN && (
        <MultiSelect
          label="Cause"
          placeholder={causes.length === 0 ? 'Any cause' : undefined}
          description="Worked out by software from National Rail's messages about each incident, so it can be wrong or missing."
          data={CAUSE_OPTIONS}
          value={causes}
          onChange={(next) => setCauses(parseCauses(next))}
          searchable
          clearable
          nothingFoundMessage={noOptionsFound('No matching causes')}
          clearButtonProps={{ 'aria-label': 'Clear cause filter' }}
          comboboxProps={IN_PANEL}
        />
      )}
      <ChipRow
        label="Period"
        value={preset ?? 'custom'}
        onChange={handlePeriodChange}
        options={[
          { label: '7 days', value: '7d' },
          { label: '30 days', value: '30d' },
          { label: '90 days', value: '90d' },
          { label: 'All time', value: 'all' },
          { label: 'Custom dates', value: 'custom' },
        ]}
      />
      {preset === null && (
        <Group grow align="flex-start">
          <DatePickerInput
            valueFormat={PICKER_DATE_FORMAT}
            label="From"
            placeholder="Any"
            value={fromDate}
            onChange={setFromDate}
            clearable
            clearButtonProps={{ 'aria-label': 'Clear the from date' }}
            popoverProps={IN_PANEL}
          />
          <DatePickerInput
            valueFormat={PICKER_DATE_FORMAT}
            label="To"
            placeholder="Any"
            value={toDate}
            onChange={setToDate}
            clearable
            clearButtonProps={{ 'aria-label': 'Clear the to date' }}
            popoverProps={IN_PANEL}
          />
        </Group>
      )}
      <ChipRow
        label="Type"
        value={plannedFilter}
        onChange={setPlannedFilter}
        options={[
          { label: 'All', value: 'all' },
          { label: 'Planned work', value: 'planned' },
          { label: 'Real-time', value: 'realtime' },
        ]}
      />
      <ChipRow
        label="Status"
        value={stateFilter}
        onChange={setStateFilter}
        options={[
          { label: 'All', value: 'all' },
          { label: 'Active', value: 'active' },
          { label: 'Upcoming', value: 'upcoming' },
          { label: 'Ended', value: 'ended' },
          { label: 'Cleared', value: 'cleared' },
        ]}
      />
      {/* The raw-feed caveat is said once, as the wrapper's
          description. The feed has no documented "major"/"minor" meaning
          for priority, so it stays visibly unprocessed. */}
      <InputWrapper
        label="Priority range"
        description="The feed's own number, shown as is. It has no documented meaning."
        error={!priorityValid ? 'Minimum must not exceed maximum' : null}
      >
        <Group grow align="flex-start">
          <NumberInput
            hideControls
            label="Minimum"
            value={priorityMin}
            onChange={(value) => setPriorityMin(typeof value === 'number' ? value : '')}
          />
          <NumberInput
            hideControls
            label="Maximum"
            value={priorityMax}
            onChange={(value) => setPriorityMax(typeof value === 'number' ? value : '')}
          />
        </Group>
      </InputWrapper>
    </>
  );

  return (
    <Stack gap="md">
      <ListFilterBar
        searchLabel="Find an incident"
        query={query}
        onQueryChange={setQuery}
        maxQueryLength={MAX_INCIDENT_QUERY_LENGTH}
        noun={INCIDENT_NOUN}
        matchCount={pending ? null : total}
        pending={pending}
        activeCount={activeCount}
        onClearFilters={clearPanelFilters}
        panelWidth={380}
        scrollablePanel
      >
        {panelFields}
      </ListFilterBar>
      <ListResultSummary
        visible={(searchActive || activeCount > 0) && !pending && !lineUnavailable && summary !== ''}
        summary={summary}
        // Back to the default view, which is itself a filter (30 days), so
        // not "Show all incidents".
        resetLabel="Show the last 30 days"
        onReset={() => {
          clearPanelFilters();
          setQuery('');
        }}
        announcement={announcement(shown, pending || loadingLines)}
      />
      {savedLine !== null && shown !== 'no-line' && (
        <Text size="sm" c="dimmed">
          {savedLineNote(savedLine)}
        </Text>
      )}
      <Stack gap="xs" mih={72} ref={resultsRef} tabIndex={-1} role="group" aria-label="Results">
        <IncidentResults
          results={shown}
          searching={pending && shown === null}
          pending={pending || loadingLines}
          loadingMore={loadingMore}
          onLoadMore={() => void handleLoadMore()}
          onRetry={handleRetry}
          loggedIn={loggedIn}
          tocNamesByCode={tocNamesByCode}
          lineNamesById={lineNamesById}
        />
      </Stack>
    </Stack>
  );
}
