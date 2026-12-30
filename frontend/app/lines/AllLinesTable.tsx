'use client';

import { Fragment, memo, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Box,
  Chip,
  ChipGroup,
  Group,
  Stack,
  Table,
  TableThead,
  TableTbody,
  TableTr,
  TableTh,
  Text,
  MultiSelect,
  UnstyledButton,
  VisuallyHidden,
} from '@mantine/core';
import { LazyTooltip } from '@/components/LazyTooltip';
import { PinToggle } from '@/components/PinToggle';
import { TextLink } from '@/components/TextLink';
import { LineBadge } from '@/components/LineBadge';
import {
  worstStatus,
  SEVERITY_GROUP_LABELS,
  severityGroupLabel,
  SEVERITY_GROUPS_BY_RANK,
  isSeverityGroup,
  isGoodSeverity,
  type SeverityGroup,
} from '@/lib/severity';
import {
  cancelledPercent,
  displayedStats,
  formatSampleSummary,
  representativeStatus,
  sampleUnavailableReason,
} from '@/lib/sampleStats';
import { lineSeverityGroup, lineSeverityRank, NO_TRAINS_TODAY, noTrainsText, noTrainsToday } from '@/lib/noTrains';
import { countryForReport, type Country } from '@/lib/modes';
import type { LineStatus, LineStatusReport, LineSummary, Suggestion } from '@/lib/types';
import { countLabel, ListFilterBar, type ListNoun } from '@/components/ListFilterBar';
import { ListResultSummary } from '@/components/ListResultSummary';
import { replaceUrlParams, useUrlFilterSync } from '@/lib/useUrlFilterSync';
import { useFilteredDocumentTitle } from '@/lib/useFilteredDocumentTitle';
import { useInitialSearchParams } from '@/lib/useInitialSearchParams';
import { StateBadge } from '@/components/StateBadge';
import { noOptionsFound } from '@/components/noOptionsFound';
import classes from './AllLinesTable.module.css';

const LINE_NOUN: ListNoun = { one: 'line', other: 'lines' };

type SortField = 'name' | 'status' | 'avgDelay' | 'cancelled';
/** A column sort. `null` where one is optional means the list's own order:
 * the lines to watch first, worst first, then every other line A to Z. */
interface SortState {
  field: SortField;
  direction: 'asc' | 'desc';
}
const A_TO_Z: SortState = { field: 'name', direction: 'asc' };

/** Feather-style chevrons: up, down, or both stacked for an unsorted
 * column. 12px, `currentColor`, decorative. */
function SortChevron({ direction }: { direction: 'asc' | 'desc' | null }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-sort-chevron={direction ?? 'none'}
    >
      {direction !== 'desc' && <polyline points={direction === 'asc' ? '6 15 12 9 18 15' : '7 10 12 5 17 10'} />}
      {direction !== 'asc' && <polyline points={direction === 'desc' ? '6 9 12 15 18 9' : '7 14 12 19 17 14'} />}
    </svg>
  );
}

/** A neutral glyph on every sortable column, not just the active one:
 * without it there was no affordance at all until after a click, so the
 * headers looked like plain labels. `aria-hidden` because `aria-sort` on
 * the `<th>` carries the same information properly. */
function SortGlyph({ field, sort }: { field: SortField; sort: SortState | null }) {
  const active = sort?.field === field;
  return (
    <Text span size="xs" c="dimmed" aria-hidden className="sortHeader__glyph">
      <SortChevron direction={active ? sort.direction : null} />
    </Text>
  );
}

/** `other` while a refresh has left the rows out of order: neither
 * "ascending" nor "descending" is then true of the column. */
function ariaSort(
  field: SortField,
  sort: SortState | null,
  isOld: boolean,
): 'ascending' | 'descending' | 'other' | 'none' {
  if (sort?.field !== field) return 'none';
  if (isOld) return 'other';
  return sort.direction === 'asc' ? 'ascending' : 'descending';
}

/** Sort-by-status gets a defined rank for "no data" rows,
 * rather than falling into the generic "missing value always sorts last"
 * handling `rankFor` gives the two numeric columns -- a rank participates
 * in ascending/descending order like any real severity, instead of being
 * pinned to one end regardless of direction. Placed below every real
 * severity (`severityRank`'s range is 0-4): "no data" is not a claim about
 * how good or bad service is, but ranking it below "good" keeps ascending
 * order reading as "best-known state first", worst last, missing last of
 * all -- the most natural fit for a table whose primary job is surfacing
 * problems. */
const NO_DATA_STATUS_RANK = -1;

/** The "No data" badge's tooltip reason. Mirrors the numeric
 * columns' own `representative ? sampleUnavailableReason(representative) :
 * <plain dash>` shape immediately below for the same reason -- `worst` and
 * `representative` are both derived from the same possibly-absent
 * `report` (see `rows` above), so today `representative` is always
 * `undefined` whenever `worst` is. Kept conditional anyway so this stays
 * correct if that ever changes, rather than silently going stale. */
function noStatusReason(representative: LineStatus | undefined): string {
  if (representative) {
    return sampleUnavailableReason(representative) ?? 'No status has been computed for this line yet.';
  }
  return 'No status has been computed for this line yet.';
}

/** Real NR-side operator codes for TfL-branded railways that a `line`'s own
 * `operators` array tags with their own code rather than `"TfL"` -- London
 * Overground is `"LO"`, the Elizabeth line is `"XR"` (see
 * `TFL_TO_NR_LINE_ID` in `crates/common/src/lib.rs`). To a passenger both
 * are TfL services, so filtering by "TfL" should surface them too even
 * though nothing in the data literally says "TfL" on those rows. */
const TFL_ADJACENT_OPERATORS = ['LO', 'XR'];

/** Widens one selected operator filter value into every code it should
 * match against a row's `operators` array. One-directional: selecting
 * "TfL" also matches "LO"/"XR" rows, but selecting "LO" or "XR" directly
 * still matches only that code -- Overground/Elizabeth line riders can
 * filter to just their own line without pulling in the Tube. This is
 * filter-matching only; it must not change what `operatorOptions` lists or
 * what code a line's own badge displays. */
export function expandOperatorForFiltering(operator: string): string[] {
  return operator === 'TfL' ? [operator, ...TFL_ADJACENT_OPERATORS] : [operator];
}

const COUNTRY_LABELS: Record<Country, string> = {
  Gb: 'GB',
  NorthernIreland: 'Northern Ireland',
  RepublicOfIreland: 'Republic of Ireland',
};

/** Each row is plain elements with Mantine's own classes, not Mantine's
 * `TableTr`/`TableTd`/`Text`/`VisuallyHidden` (DS-374). Every Mantine
 * component resolves its props, theme and styles on each render, and with
 * five or more per row that was much of the 250-row table's hydration,
 * which a click or keypress in the table before it had hydrated waited
 * for. The markup is the same as theirs: the components' classes, their
 * data attributes, and `AllLinesTable.module.css` for the size and colour
 * they set inline. */
function cx(...names: (string | false | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}
const TR = cx(Table.classes.tr, 'mantine-Table-tr');
const TD = cx(Table.classes.td, 'mantine-Table-td');
const TEXT = cx('mantine-focus-auto', Text.classes.root, 'mantine-Text-root');
const VISUALLY_HIDDEN = cx(VisuallyHidden.classes.root, 'mantine-VisuallyHidden-root');
/** Mantine's `visibleFrom="sm"` and `hiddenFrom="sm"`. */
const VISIBLE_FROM_SM = 'mantine-visible-from-sm';
const HIDDEN_FROM_SM = 'mantine-hidden-from-sm';

/** An empty numeric cell (no sampled rate): an en dash keeps the column
 * scannable at a glance; a screen reader hears "No data" instead.
 * docs/style-guide.md, Writing: placeholders. */
const NO_VALUE = (
  <p className={cx(TEXT, classes.textSm, classes.dimmed)} data-size="sm">
    <span aria-hidden="true">–</span>
    <span className={VISUALLY_HIDDEN}>No data</span>
  </p>
);

/** Mirrors `chipRowLabel` in `components/IssueList.tsx:131-133` --
 * duplicated rather than imported since that function isn't exported and
 * this is a one-line, component-local concern in both places (same as
 * `expandOperatorForFiltering` being its own component-local helper
 * rather than shared). States explicitly that an empty selection filters
 * nothing, not "filters to nothing" -- the exact confusion that file's own
 * comment names. */
function countryChipLabel(selected: number): string {
  return selected === 0 ? 'Country: showing all' : `Country: ${selected} selected`;
}

/** Mirrors `countryChipLabel` immediately above -- single-select, not
 * multi (a line has exactly one worst status right now, so "2 selected"
 * would never be a meaningful state the way it is for operator/country). */
function statusChipLabel(selected: SeverityGroup | null): string {
  return selected ? `Status: ${groupChipLabel(selected)}` : 'Status: showing all';
}

/** A severity group's name as a chip or label, in sentence case ("Minor
 * disruption"), matching the sentence-case status badges in the table
 * below and the /status tiles (`severityGroupLabel`). */
const groupChipLabel = severityGroupLabel;

/** The query params this table keeps in the URL. `statusGroup` is also
 * what `app/status/page.tsx`'s counter tiles link to. */
export const LINES_QUERY_PARAM = 'q';
export const LINES_OPERATOR_PARAM = 'operator';
export const LINES_STATUS_GROUP_PARAM = 'statusGroup';
/** `?sort=name` is the plain A to Z order. Anything else, or nothing, is the
 * list's own order. The other column sorts are not kept in the URL. */
export const LINES_SORT_PARAM = 'sort';
export const LINES_SORT_BY_NAME = 'name';

/** The current URL with the filter params replaced by `state`, leaving any
 * other params alone. */
export function linesFilterUrl(
  current: string,
  state: { query: string; operators: readonly string[]; statusGroup: SeverityGroup | null; aToZ: boolean },
): string {
  return replaceUrlParams(
    current,
    [LINES_QUERY_PARAM, LINES_OPERATOR_PARAM, LINES_STATUS_GROUP_PARAM, LINES_SORT_PARAM],
    {
      [LINES_QUERY_PARAM]: state.query.trim(),
      [LINES_OPERATOR_PARAM]: state.operators,
      [LINES_STATUS_GROUP_PARAM]: state.statusGroup,
      [LINES_SORT_PARAM]: state.aToZ ? LINES_SORT_BY_NAME : null,
    },
  );
}

/** A line name with a line-break opportunity after every "/". Names like
 * "West Wales Line (Swansea/Carmarthen - Milford Haven/Fishguard/Pembroke
 * Dock)" have no spaces around the slashes, so "Haven/Fishguard/Pembroke"
 * was one 212px unbreakable word that set the Name column's minimum width
 * and pushed the table past a 390px screen. */
export function breakableLineName(name: string): ReactNode {
  const parts = name.split('/');
  if (parts.length === 1) return name;
  return parts.map((part, index) => (
    <Fragment key={index}>
      {index > 0 && '/'}
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

/** The browser tab title for the current filters, or `null` when nothing
 * is filtered. Status first (what the dashboard tiles link to), then
 * operators by name (style guide: operators appear by name, never code),
 * then the search text in quotes. */
export function filteredTitle(
  statusGroup: SeverityGroup | null,
  operatorNames: readonly string[],
  query: string,
): string | null {
  const parts: string[] = [];
  if (statusGroup) parts.push(SEVERITY_GROUP_LABELS[statusGroup]);
  const [onlyOperator] = operatorNames;
  if (operatorNames.length > 1) parts.push(`${operatorNames.length} operators`);
  else if (onlyOperator) parts.push(onlyOperator);
  const trimmed = query.trim();
  if (trimmed) parts.push(`"${trimmed}"`);
  return parts.length > 0 ? `Lines: ${parts.join(', ')}` : null;
}

/** One row's data: the line, joined to its report. */
function lineRowData(line: LineSummary, report: LineStatusReport | undefined) {
  const worst = report ? worstStatus(report) : undefined;
  const representative = representativeStatus(report?.lineStatuses ?? []);
  // Prefer full-coverage numbers over sample numbers when
  // both exist -- derived from the SAME `representative` status used
  // for the subtitle/tooltip below, not a separate scan, so "which
  // status is representative" and "which numbers render" never
  // disagree.
  const stats = displayedStats(representative);
  const cancelledPct = cancelledPercent(stats);
  // A line with no report at all has no modeName to derive a country
  // from; every such line today is GB by construction (no non-GB
  // LineSummary is reachable through GET /public/lines yet; see
  // docs/superpowers/plans/2026-09-05-country-filtering-plan.md), so it
  // defaults the same way
  // countryForReport itself defaults an unrecognised modeName.
  const country: Country = report ? countryForReport(report) : 'Gb';
  const noTrains = report ? noTrainsToday(report) : undefined;
  return { line, report, worst, stats, cancelledPct, representative, country, noTrains };
}

type LineRowData = ReturnType<typeof lineRowData>;

/** Whether a line belongs under "Lines to watch": the same test as the
 * status page's section of that name, any status that isn't good. A line
 * with no data has no known problem, so it doesn't. */
function isToWatch(row: LineRowData): boolean {
  return row.worst !== undefined && !isGoodSeverity(row.worst.statusSeverity);
}

function byName(a: LineRowData, b: LineRowData): number {
  return a.line.name.localeCompare(b.line.name);
}

/** What `row` sorts by in a column other than the name. */
function sortRank(row: LineRowData, field: Exclude<SortField, 'name'>): number | null {
  switch (field) {
    case 'status':
      return row.report ? lineSeverityRank(row.report) : NO_DATA_STATUS_RANK;
    case 'avgDelay':
      return row.stats ? row.stats.avgDelayMinutes : null;
    case 'cancelled':
      return row.cancelledPct;
  }
}

/** `rows` in order, split into the lines to watch and the rest. A column
 * sort has no split: every line is in `rest`.
 *
 * Missing avgDelay/cancelled values (no sample stats) always sort to the
 * end, regardless of direction -- flipping direction shouldn't make
 * "unknown" rows jump to the top. Status is the one exception: it has its
 * own defined `NO_DATA_STATUS_RANK` bucket instead, so it sorts like any
 * other rank rather than through this null-to-the-end path. */
function orderRows(rows: LineRowData[], sort: SortState | null): { watch: LineRowData[]; rest: LineRowData[] } {
  if (!sort) {
    return {
      watch: rows
        .filter(isToWatch)
        .sort((a, b) => (sortRank(b, 'status') ?? 0) - (sortRank(a, 'status') ?? 0) || byName(a, b)),
      rest: rows.filter((row) => !isToWatch(row)).sort(byName),
    };
  }
  const { field, direction } = sort;
  const sign = direction === 'asc' ? 1 : -1;
  const rest = [...rows].sort((a, b) => {
    if (field === 'name') return sign * byName(a, b);
    const av = sortRank(a, field);
    const bv = sortRank(b, field);
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    return sign * (av - bv);
  });
  return { watch: [], rest };
}

/** An order as text, to tell whether two orders differ. */
function orderKey({ watch, rest }: ReturnType<typeof orderRows>): string {
  return JSON.stringify([watch.map((row) => row.line.id), rest.map((row) => row.line.id)]);
}

/** One line's row. Memoised (DS-374): `row` is the same object for as long
 * as the line's data is, so typing in "Find a line" or sorting only renders
 * the rows that come or go, not all 250. */
const LineRow = memo(function LineRow({
  row: { line, report, stats, cancelledPct, representative, noTrains },
  pinned,
  viewerIsAnonymous,
}: {
  row: LineRowData;
  pinned: boolean;
  viewerIsAnonymous: boolean;
}) {
  return (
    <tr className={TR} data-with-row-border="true">
      <td className={cx(TD, 'linesNameCell')}>
        {/* At narrow widths a wrapped two-line name read
          as two separate stacked list items rather than one
          wrapped link, at Mantine `Text`'s default (looser)
          line-height. */}
        <TextLink href={`/lines/${line.id}`} lh={1.3}>
          {breakableLineName(line.name)}
        </TextLink>
        {/* At 390px five columns cannot all fit, and the one that
          was losing was Status — the page's whole point — while
          two numeric columns kept their width. Below `sm` the
          numbers move here instead of disappearing; `visibleFrom`/
          `hiddenFrom` are Mantine's `display: none` classes,
          emitted by MantineProvider on server and client alike,
          so this is SSR-safe (unlike `useMediaQuery`). "No trains
          today" has no column of its own, so it shows at every width. */}
        <p className={cx(TEXT, classes.textXs, classes.dimmed, noTrains ? undefined : HIDDEN_FROM_SM)} data-size="xs">
          {noTrains ? noTrainsText(noTrains) : formatSampleSummary(representative)}
        </p>
      </td>
      <td className={TD}>
        {report ? (
          <LineBadge report={report} />
        ) : (
          // Most rows have no `line_status` row yet (see `lineRowData`), so
          // without this the Status column is blank with no way to tell
          // "good service" from "no data" from "not computed yet".
          // Grey/outline, not one of StatusBadge's severity colours
          // (`severity.ts`'s hue map stays untouched) -- this is the
          // absence of a status, not one more severity.
          // `data-status-badge` opts out of Mantine Badge's default
          // ellipsis truncation, the same fix `/lines/[id]`'s own
          // "No status yet" badge and `StatusBadge` itself already
          // rely on (see app/globals.css's `[data-status-badge]`
          // rule) -- otherwise "No data" clips to "N…" in this same
          // table at narrow widths.
          <LazyTooltip label={noStatusReason(representative)}>
            <span>
              <StateBadge tone="neutral" data-status-badge="">
                No data
              </StateBadge>
            </span>
          </LazyTooltip>
        )}
      </td>
      <td className={cx(TD, VISIBLE_FROM_SM)}>
        {stats ? (
          <p className={cx(TEXT, classes.textSm)} data-size="sm">
            {stats.avgDelayMinutes.toFixed(1)} min
          </p>
        ) : representative ? (
          <LazyTooltip label={noTrains ? `${NO_TRAINS_TODAY}.` : sampleUnavailableReason(representative)}>
            {NO_VALUE}
          </LazyTooltip>
        ) : (
          NO_VALUE
        )}
      </td>
      <td className={cx(TD, VISIBLE_FROM_SM)}>
        {cancelledPct !== null ? (
          <p className={cx(TEXT, classes.textSm)} data-size="sm">
            {cancelledPct}%
          </p>
        ) : representative ? (
          <LazyTooltip label={noTrains ? `${NO_TRAINS_TODAY}.` : sampleUnavailableReason(representative)}>
            {NO_VALUE}
          </LazyTooltip>
        ) : (
          NO_VALUE
        )}
      </td>
      <td className={TD}>
        <PinToggle
          kind="line"
          id={line.id}
          name={line.name}
          initiallyPinned={pinned}
          needsAccountHint={viewerIsAnonymous}
        />
      </td>
    </tr>
  );
});

/** The row that names a group of lines. `scope="rowgroup"` makes it the
 * header of its own `<tbody>`, so a screen reader can say which group a row
 * is in. */
function GroupHeading({ label }: { label: string }) {
  return (
    <TableTr>
      <TableTh scope="rowgroup" colSpan={5} className={classes.groupHeading}>
        {label}
      </TableTh>
    </TableTr>
  );
}

/** How long the tab must have been hidden for the list to be put in order
 * again on coming back. After a quick look at another tab, the reader still
 * knows where they were. */
const REORDER_AFTER_AWAY_MS = 60_000;

const ORDER_CHANGED = 'Some lines have changed.';
const UPDATE_ORDER = 'Update the order';

interface OrderState {
  /** The rows as they were when the list was last put in order. */
  rows: LineRowData[];
  /** The rows of the last render, to notice a refresh. */
  latest: LineRowData[];
  filterKey: string;
  /** `reportsFetchedAt` of the last render, and when the tab was hidden. */
  fetchedAt: number;
  fetchedAtOnLeaving: number;
  /** After a long enough absence: the list is put in order by the first
   * reports fetched at this time or later. It is the time of the reports on
   * screen on leaving plus the time away, so it is by the server's clock and
   * the visitor's own clock needn't agree. Reports requested before leaving,
   * or served again because a fetch failed, are older than this. */
  reorderFrom: number | null;
}

export function AllLinesTable({
  lines,
  reports,
  pinnedLineIds,
  tocs,
  viewerIsAnonymous = false,
  initialStatusGroup: initialStatusGroupProp,
  initialOperators: initialOperatorsProp,
  initialQuery: initialQueryProp,
  initialAToZ: initialAToZProp = false,
  reportsFetchedAt = 0,
}: {
  lines: LineSummary[];
  reports: LineStatusReport[];
  pinnedLineIds: string[];
  tocs: Suggestion[];
  // Hints the pin star that pinning needs an account, for a
  // visitor who has none yet. Optional, defaulting to `false`, so every
  // existing caller/test that doesn't pass it keeps today's behaviour.
  viewerIsAnonymous?: boolean;
  /** Seeds the new status-group filter below from a query param (e.g.
   * `/lines?statusGroup=severe`, followed from `app/status/page.tsx`'s
   * counter tiles) -- consumed only as this `useState`'s initial value on
   * mount, same as `IncidentSearchForm`'s own `initialOperator`/
   * `initialLine`/`initialFrom`/`initialTo` props. Unlike those, this one
   * IS written back to afterwards -- see the URL sync effect
   * below (otherwise tapping a dashboard tile then
   * clearing the filter would leave `?statusGroup=severe` in the address
   * bar disagreeing with an unfiltered table). */
  initialStatusGroup?: SeverityGroup | undefined;
  /** Seeds the operator filter from `?operator=` (repeatable). Codes no
   * line carries are dropped. */
  initialOperators?: readonly string[] | undefined;
  /** Seeds "Find a line" from `?q=`. */
  initialQuery?: string | undefined;
  /** Opens in plain A to Z order, from `?sort=name`. */
  initialAToZ?: boolean | undefined;
  /** When the server fetched `reports` (`fetchedAt` in
   * `lib/liveDataCache.ts`), which tells whether a refresh carries data from
   * after the visitor came back to the tab. */
  reportsFetchedAt?: number | undefined;
}) {
  // Seeded from the address bar when there is one, not the server props:
  // after following a line and pressing Back, Next.js restores this page
  // with the props of the URL it was first opened at, while the address
  // bar has the filters last set (see `useInitialSearchParams`).
  const urlParams = useInitialSearchParams();
  const urlStatusGroup = urlParams?.get(LINES_STATUS_GROUP_PARAM) ?? undefined;
  const initialStatusGroup = urlParams
    ? isSeverityGroup(urlStatusGroup)
      ? urlStatusGroup
      : undefined
    : initialStatusGroupProp;
  const initialOperators = urlParams ? urlParams.getAll(LINES_OPERATOR_PARAM) : initialOperatorsProp;
  const initialQuery = urlParams ? (urlParams.get(LINES_QUERY_PARAM) ?? undefined) : initialQueryProp;
  const [selectedOperators, setSelectedOperators] = useState<string[]>(() => {
    const known = new Set(lines.flatMap((line) => line.operators));
    return Array.from(new Set(initialOperators ?? [])).filter((code) => known.has(code));
  });
  const [selectedCountries, setSelectedCountries] = useState<Country[]>([]);
  const [statusGroupFilter, setStatusGroupFilter] = useState<SeverityGroup | null>(initialStatusGroup ?? null);
  const [nameQuery, setNameQuery] = useState(initialQuery ?? '');
  const initialAToZ = urlParams ? urlParams.get(LINES_SORT_PARAM) === LINES_SORT_BY_NAME : initialAToZProp;
  // `null`, the default, is the lines to watch first (see `orderRows`).
  const [sort, setSort] = useState<SortState | null>(initialAToZ ? A_TO_Z : null);
  const aToZ = sort?.field === 'name' && sort.direction === 'asc';
  const countryLabelId = useId();
  const statusLabelId = useId();

  // The URL stays truthful for refresh, share and Back for the search and
  // operator filter too, not just the status group. See `useUrlFilterSync` for why it is
  // `history.replaceState`, debounced.
  useUrlFilterSync(
    { query: nameQuery, operators: selectedOperators, statusGroup: statusGroupFilter, aToZ },
    linesFilterUrl,
  );

  function clearPanelFilters() {
    setSelectedOperators([]);
    setSelectedCountries([]);
    setStatusGroupFilter(null);
  }

  function clearEverything() {
    clearPanelFilters();
    setNameQuery('');
  }

  // §3.2's own "let the title reflect it", once a chip (or a dashboard
  // tile landing here) has filtered the table.
  const nameByCode = useMemo(() => new Map(tocs.map((toc) => [toc.code, toc.name])), [tocs]);
  const title = filteredTitle(
    statusGroupFilter,
    selectedOperators.map((code) => nameByCode.get(code) ?? code),
    nameQuery,
  );
  useFilteredDocumentTitle(title);

  const reportsById = useMemo(() => new Map(reports.map((report) => [report.id, report])), [reports]);
  const pinnedSet = useMemo(() => new Set(pinnedLineIds), [pinnedLineIds]);
  // `label` carries both the code and the name (not just the code, with
  // the name relegated to a separate renderOption) so Mantine's default
  // label-based dropdown filter can match a search on either -- the
  // station-search autocomplete elsewhere in this app had a bug from
  // getting this backwards.
  const operatorOptions = useMemo(
    () =>
      Array.from(new Set(lines.flatMap((line) => line.operators)))
        .sort()
        .map((code) => {
          const name = nameByCode.get(code);
          return { value: code, label: name ? `${code} - ${name}` : code };
        }),
    [lines, nameByCode],
  );

  const rows = useMemo(() => lines.map((line) => lineRowData(line, reportsById.get(line.id))), [lines, reportsById]);

  // Mirrors operatorOptions's own "derive the option set from what's
  // actually present" pattern above, over `rows` rather than raw `lines`
  // since country is only knowable once a line is joined to its report.
  // This is also this feature's self-hiding gate: a length
  // of 1 (today, always exactly ['Gb']) means the filter control below does
  // not render at all.
  const countryOptions = useMemo(() => Array.from(new Set(rows.map((row) => row.country))).sort(), [rows]);

  const filteredRows = useMemo(() => {
    let result = rows;
    // A plain case-insensitive substring match against the
    // line's own name -- unlike the operator filter's server-sourced
    // `Suggestion` list, every line is already loaded client-side here, so
    // there is nothing to fetch suggestions for. AND-combined with the
    // other two filters below, same posture as country/operator.
    const trimmedQuery = nameQuery.trim().toLowerCase();
    if (trimmedQuery.length > 0) {
      result = result.filter((row) => row.line.name.toLowerCase().includes(trimmedQuery));
    }
    if (selectedOperators.length > 0) {
      // Expand the selection (e.g. "TfL" -> "TfL"/"LO"/"XR"), not each row's
      // own `operators` -- the option list and a line's own displayed code
      // must stay exact, only what a selection matches against widens.
      const expandedSelection = new Set(selectedOperators.flatMap(expandOperatorForFiltering));
      result = result.filter((row) => row.line.operators.some((op) => expandedSelection.has(op)));
    }
    // AND-combined with the operator filter, not folded into it (Decision
    // 4): operator and country answer different questions, and a line has
    // exactly one country but potentially several operators.
    if (selectedCountries.length > 0) {
      result = result.filter((row) => selectedCountries.includes(row.country));
    }
    // AND-combined with the other three filters, same posture: a
    // severity-group filter answers a different question (what state is
    // the line in right now) than operator/country/name do. `row.worst` is
    // `undefined` for a line with no computed status at all ("No data" in
    // the table below) -- such a row cannot match any specific bucket, and
    // is only ever visible under "All statuses".
    if (statusGroupFilter) {
      result = result.filter((row) => row.report !== undefined && lineSeverityGroup(row.report) === statusGroupFilter);
    }
    return result;
  }, [rows, selectedOperators, selectedCountries, statusGroupFilter, nameQuery]);

  // The rows as they were when the list was last put in order. The page
  // refreshes itself (`AutoRefresh`), and a line that moved as its status
  // changed would shift every row under the reader. So a refresh updates
  // what the rows say and leaves them where they are. The list is put in
  // order again when the reader isn't in the middle of it: on choosing an
  // order, a filter or a search, on "Update the order", and on coming back
  // to the tab after at least `REORDER_AFTER_AWAY_MS`. State set while
  // rendering, so no frame shows the old order first.
  const filterKey = JSON.stringify([nameQuery, selectedOperators, selectedCountries, statusGroupFilter]);
  const [order, setOrder] = useState<OrderState>({
    rows,
    latest: rows,
    filterKey,
    fetchedAt: reportsFetchedAt,
    fetchedAtOnLeaving: reportsFetchedAt,
    reorderFrom: null,
  });
  if (order.latest !== rows || order.filterKey !== filterKey || order.fetchedAt !== reportsFetchedAt) {
    const returned = order.reorderFrom !== null && reportsFetchedAt >= order.reorderFrom;
    setOrder({
      ...order,
      rows: returned || order.filterKey !== filterKey ? rows : order.rows,
      latest: rows,
      filterKey,
      fetchedAt: reportsFetchedAt,
      reorderFrom: returned ? null : order.reorderFrom,
    });
  }

  useEffect(() => {
    let leftAt = document.visibilityState === 'hidden' ? Date.now() : null;
    function onVisibilityChange() {
      if (document.visibilityState === 'hidden') {
        leftAt = Date.now();
        setOrder((current) => ({ ...current, fetchedAtOnLeaving: current.fetchedAt }));
        return;
      }
      const away = leftAt === null ? 0 : Date.now() - leftAt;
      leftAt = null;
      if (away >= REORDER_AFTER_AWAY_MS) {
        setOrder((current) => ({ ...current, reorderFrom: current.fetchedAtOnLeaving + away }));
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  const orderedById = useMemo(() => new Map(order.rows.map((row) => [row.line.id, row])), [order.rows]);
  // Over every line, not only those the filters leave: whether the order is
  // out of date doesn't depend on what is on screen.
  const orderIsOld = useMemo(
    () =>
      order.rows !== rows &&
      orderKey(orderRows(rows, sort)) !==
        orderKey(
          orderRows(
            rows.map((row) => orderedById.get(row.line.id) ?? row),
            sort,
          ),
        ),
    [order.rows, orderedById, rows, sort],
  );
  // Said once "Update the order" has been pressed, until the order is next
  // out of date: a later refresh that happens to put it right moved nothing.
  const [orderUpdated, setOrderUpdated] = useState(false);
  if (orderIsOld && orderUpdated) setOrderUpdated(false);

  const { watch, rest } = useMemo(() => {
    const current = new Map(filteredRows.map((row) => [row.line.id, row]));
    // A line the list didn't have when it was last ordered goes where it
    // belongs now.
    const ordered = orderRows(
      filteredRows.map((row) => orderedById.get(row.line.id) ?? row),
      sort,
    );
    const shownNow = (row: LineRowData) => current.get(row.line.id) ?? row;
    return { watch: ordered.watch.map(shownNow), rest: ordered.rest.map(shownNow) };
  }, [filteredRows, orderedById, sort]);
  // A search or a status filter can leave only one of the two groups, which
  // then needs no heading.
  const grouped = watch.length > 0 && rest.length > 0;

  const activeFilterCount = selectedOperators.length + selectedCountries.length + (statusGroupFilter ? 1 : 0);
  const filtersOrSearchActive =
    nameQuery.trim().length > 0 || selectedOperators.length > 0 || selectedCountries.length > 0;
  const shown = filteredRows.length;
  const summaryVisible = statusGroupFilter !== null || filtersOrSearchActive;
  const shownLabel = countLabel(shown, LINE_NOUN);
  // The status-only wording predates the search and operator summary and
  // is what the dashboard's counter tiles land on, so it stays.
  const resultSummary =
    statusGroupFilter && !filtersOrSearchActive
      ? shown === 0
        ? `No lines are ${SEVERITY_GROUP_LABELS[statusGroupFilter]} right now.`
        : `${shownLabel} with ${SEVERITY_GROUP_LABELS[statusGroupFilter]}.`
      : shown === 0
        ? 'No lines match.'
        : `${shownLabel} ${shown === 1 ? 'matches' : 'match'}.`;

  function changeSort(next: SortState | null) {
    setSort(next);
    setOrder({ ...order, rows });
    setOrderUpdated(false);
  }

  const orderButtonRef = useRef<HTMLButtonElement>(null);
  function updateOrder() {
    changeSort(sort);
    setOrderUpdated(true);
    // This button goes away once pressed; keep the keyboard's place.
    orderButtonRef.current?.focus({ preventScroll: true });
  }

  function toggleSort(field: SortField) {
    changeSort({ field, direction: sort?.field === field && sort.direction === 'asc' ? 'desc' : 'asc' });
  }

  const renderRow = (row: LineRowData) => (
    <LineRow key={row.line.id} row={row} pinned={pinnedSet.has(row.line.id)} viewerIsAnonymous={viewerIsAnonymous} />
  );

  return (
    <Stack gap="md" className="linesTableRoot">
      <ListFilterBar
        searchLabel="Find a line"
        query={nameQuery}
        onQueryChange={setNameQuery}
        noun={LINE_NOUN}
        activeCount={activeFilterCount}
        matchCount={shown}
        onClearFilters={clearPanelFilters}
        scrollablePanel
      >
        <MultiSelect
          label="Operator"
          placeholder="All operators"
          data={operatorOptions}
          value={selectedOperators}
          onChange={setSelectedOperators}
          searchable
          clearable
          clearButtonProps={{ 'aria-label': 'Clear operator filter' }}
          nothingFoundMessage={noOptionsFound('No matching operators')}
        />
        <Stack gap={4}>
          <Text id={statusLabelId} size="xs" fw={600} c="dimmed">
            {statusChipLabel(statusGroupFilter)}
          </Text>
          <ChipGroup
            value={statusGroupFilter ?? ''}
            onChange={(value) => setStatusGroupFilter(value === '' ? null : value)}
          >
            <Group gap="xs" role="group" aria-labelledby={statusLabelId}>
              <Chip value="" size="sm" variant={statusGroupFilter === null ? 'filled' : 'outline'}>
                All statuses
              </Chip>
              {SEVERITY_GROUPS_BY_RANK.map((group) => (
                <Chip key={group} value={group} size="sm" variant={statusGroupFilter === group ? 'filled' : 'outline'}>
                  {groupChipLabel(group)}
                </Chip>
              ))}
            </Group>
          </ChipGroup>
        </Stack>
        {/* Self-hiding: with fewer than two countries present
            (today, always exactly ['Gb']) there is nothing meaningful to
            filter by, and a one-option control is worse than no control at
            all -- see
            docs/superpowers/specs/2026-09-05-country-filtering-design.md §5. */}
        {countryOptions.length > 1 && (
          <Stack gap={4}>
            <Text id={countryLabelId} size="xs" fw={600} c="dimmed">
              {countryChipLabel(selectedCountries.length)}
            </Text>
            <ChipGroup multiple value={selectedCountries} onChange={(value) => setSelectedCountries(value)}>
              <Group gap="xs" role="group" aria-labelledby={countryLabelId}>
                {countryOptions.map((country) => (
                  <Chip
                    key={country}
                    value={country}
                    size="sm"
                    variant={selectedCountries.includes(country) ? 'filled' : 'outline'}
                  >
                    {COUNTRY_LABELS[country]}
                  </Chip>
                ))}
              </Group>
            </ChipGroup>
          </Stack>
        )}
      </ListFilterBar>
      {/* A filtered view says how many rows are
          left and offers a way back, including the zero-row case a
          `0`-count dashboard tile (or a search with no match) can produce. */}
      <ListResultSummary
        visible={summaryVisible}
        summary={resultSummary}
        resetLabel="Show all lines"
        onReset={clearEverything}
      />
      {/* The way to A to Z and back, and to the current order once a refresh
          has changed a status. The notice's room is kept while there is
          nothing to say, so its appearing never moves the table. On a phone
          that room is the gap above the table (`.orderBar`). */}
      <Box className={classes.orderBar}>
        <UnstyledButton
          ref={orderButtonRef}
          onClick={() => changeSort(sort ? null : A_TO_Z)}
          className="textButton"
          fz="sm"
        >
          {sort ? 'Show lines to watch first' : 'Sort A to Z'}
        </UnstyledButton>
        {orderIsOld ? (
          <Text c="dimmed" className={classes.orderNotice}>
            <span aria-hidden="true">{ORDER_CHANGED} </span>
            <UnstyledButton onClick={updateOrder} className="textButton">
              {UPDATE_ORDER}
            </UnstyledButton>
          </Text>
        ) : (
          <Text
            aria-hidden="true"
            className={`${classes.orderNotice} ${classes.orderNoticeRoom}`}
            data-notice={`${ORDER_CHANGED} ${UPDATE_ORDER}`}
          />
        )}
        <VisuallyHidden role="status">
          {orderIsOld
            ? `${ORDER_CHANGED} The list keeps its order until you update it.`
            : orderUpdated
              ? 'Order updated.'
              : ''}
        </VisuallyHidden>
      </Box>
      {/* No `TableScrollContainer` (2026-10-14): its `overflow-x: auto` made
          a scroll container, which stops the sticky header below from
          sticking to the page. It isn't needed either. From `sm` up the
          content is at least 728px wide, well over the 420px five columns
          need, and below `sm` the table is three columns (Avg delay and
          Cancelled fold into the Name cell's sub-line, see `hiddenFrom`
          below) that fit even a 320px screen once long names can wrap
          (`breakableLineName`, and `.linesNameCell`/`.linesTableWrap` in
          app/globals.css), so the page itself never scrolls sideways
          (e2e/nav.spec.ts's `hasHorizontalOverflow`).

          `stickyHeader`: the column headings stick under the sticky search
          bar, offset by the bar's own height (`--list-filter-bar-height`,
          which also sizes the bar, so the two can't drift apart). */}
      <Box className="linesTableWrap">
        <Table aria-label="Lines" stickyHeader stickyHeaderOffset="var(--list-filter-bar-height)">
          {/* Flat `TableThead`/`TableTr`/... named exports, not the
              `Table.Thead` dot-notation compound API -- kept consistent with
              the rest of this codebase's Table usage even though this is a
              Client Component (see the Server Component variant this was
              extracted from for why the flat exports matter there). */}
          <TableThead>
            <TableTr>
              {/* `UnstyledButton` inside the `<th>` rather than `onClick` on
                the `<th>` itself: a bare cell with a click handler is not
                focusable and cannot be triggered from the keyboard, which
                made the whole sorting feature mouse-only. */}
              {/* `white-space: nowrap` so "Avg delay ↕" (the
                longest of the four labels) can't wrap its own sort glyph
                onto a second line, orphaning it away from the label it
                belongs to. */}
              <TableTh scope="col" aria-sort={ariaSort('name', sort, orderIsOld)} className="sortHeader">
                <UnstyledButton onClick={() => toggleSort('name')} className="sortHeader__button">
                  Name
                  <SortGlyph field="name" sort={sort} />
                </UnstyledButton>
              </TableTh>
              <TableTh scope="col" aria-sort={ariaSort('status', sort, orderIsOld)} className="sortHeader">
                <UnstyledButton onClick={() => toggleSort('status')} className="sortHeader__button">
                  Status
                  <SortGlyph field="status" sort={sort} />
                </UnstyledButton>
              </TableTh>
              <TableTh
                scope="col"
                aria-sort={ariaSort('avgDelay', sort, orderIsOld)}
                visibleFrom="sm"
                className="sortHeader"
              >
                <UnstyledButton onClick={() => toggleSort('avgDelay')} className="sortHeader__button">
                  Avg delay
                  <SortGlyph field="avgDelay" sort={sort} />
                </UnstyledButton>
              </TableTh>
              <TableTh
                scope="col"
                aria-sort={ariaSort('cancelled', sort, orderIsOld)}
                visibleFrom="sm"
                className="sortHeader"
              >
                <UnstyledButton onClick={() => toggleSort('cancelled')} className="sortHeader__button">
                  Cancelled
                  <SortGlyph field="cancelled" sort={sort} />
                </UnstyledButton>
              </TableTh>
              {/* No `visibleFrom="sm"`, unlike the two numeric columns beside it.
                Those are hidden on mobile only because they are re-surfaced in the
                `hiddenFrom="sm"` sub-line under the line name (:225) -- Pin got the
                hiding half of that pattern without the re-surfacing half in
                678b15a, and unlike a number it is an interactive control with no
                other home: `PinToggle` exists in exactly two places in this app,
                here and on the station detail page (`kind="station"`), so below the
                sm breakpoint there was no way to pin or unpin a LINE anywhere in
                the application, and a pinned row was visually identical to an
                unpinned one. See
                docs/superpowers/specs/2026-09-02-frontend-ui-ux-review.md §F4. */}
              <TableTh scope="col">Pin</TableTh>
            </TableTr>
          </TableThead>
          {/* Keyed, so changing the order only mounts again the few rows
              that leave or join "Lines to watch". */}
          {watch.length > 0 && (
            <TableTbody key="watch">
              {grouped && (
                <GroupHeading
                  label={orderIsOld ? 'Lines to watch at the last sort' : `Lines to watch (${watch.length})`}
                />
              )}
              {watch.map(renderRow)}
            </TableTbody>
          )}
          <TableTbody key="rest">
            {grouped && (
              <GroupHeading label={orderIsOld ? 'Other lines at the last sort' : `All other lines (${rest.length})`} />
            )}
            {rest.map(renderRow)}
          </TableTbody>
        </Table>
      </Box>
    </Stack>
  );
}
