import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MantineProvider } from '@mantine/core';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { londonDayKey } from '@/lib/dateFormat';
import { theme } from '@/lib/theme';
import {
  AllLinesTable,
  breakableLineName,
  expandOperatorForFiltering,
  filteredTitle,
  linesFilterUrl,
} from './AllLinesTable';
import type { LineStatusReport, LineSummary, Suggestion } from '@/lib/types';

// `PinToggle` (rendered per row below) mounts `LoginPromptModal` once its
// star is clicked, which calls `useLoginHref()` -- and therefore
// `usePathname()`/`useSearchParams()` -- on every render regardless of
// whether the modal is open, not just on a 401. So this mock needs both
// stubs even though none of this file's own tests exercise the
// login-prompt path directly.
//
// `navigation.search` is the mocked address bar's query string, which the
// table seeds its filters from (`useInitialSearchParams`).
const navigation = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/lines',
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

// Counts row renders: each row formats its sample summary once a render.
const sampleSummaries = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/sampleStats', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/sampleStats')>();
  return {
    ...actual,
    formatSampleSummary: (...args: Parameters<typeof actual.formatSampleSummary>) => {
      sampleSummaries.count += 1;
      return actual.formatSampleSummary(...args);
    },
  };
});

// Injects exactly one synthetic non-GB modeName mapping, on top of the
// real (today: empty) MODE_TO_COUNTRY -- see
// docs/superpowers/plans/2026-09-05-country-filtering-plan.md Judgment
// Call 2 for why this is the only way to exercise the "two countries
// present" path without a real Ireland Tier C poller. Mirrors the
// importOriginal partial-mock pattern already used in
// components/AutoRefresh.test.tsx:15-18. Harmless to every pre-existing
// test in this file: none of their fixtures use this modeName.
//
// Mutates the real, already-exported MODE_TO_COUNTRY object in place
// rather than replacing it with a spread copy: countryForMode/
// countryForReport are real (unmocked) functions whose `table` default
// parameter closes over that exact object binding inside modes.ts's own
// module scope. Returning a *new* object under the same export name here
// would only change what AllLinesTable.tsx itself sees when it imports
// MODE_TO_COUNTRY directly -- it would not change what the default
// parameter inside the real countryForMode/countryForReport resolves to,
// since those functions still close over modes.ts's original binding, not
// this mock's replacement. In-place mutation keeps the object identity so
// both call paths see the same table.
vi.mock('@/lib/modes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/modes')>();
  Object.assign(actual.MODE_TO_COUNTRY, { 'synthetic-ni-mode': 'NorthernIreland' });
  return actual;
});

beforeEach(() => {
  navigation.search = '';
});

function report(overrides: Partial<LineStatusReport> & { id: string; name: string }): LineStatusReport {
  return {
    $type: 'DistantSignal.LineStatusReport',
    attribution: [],
    modeName: 'national-rail',
    operators: [],
    computedAt: '2026-07-15T09:00:00Z',
    lineStatuses: [],
    ...overrides,
  };
}

const lines: LineSummary[] = [
  { id: 'wcml', name: 'West Coast Main Line', category: 'Long Distance', operators: ['VT'], source: 'catalogue' },
  { id: 'gwr', name: 'Great Western Railway', category: 'Long Distance', operators: ['GW'], source: 'catalogue' },
  { id: 'swr', name: 'South Western', category: 'Regional', operators: ['SW', 'GW'], source: 'catalogue' },
];

const reports: LineStatusReport[] = [
  report({
    id: 'wcml',
    name: 'West Coast Main Line',
    lineStatuses: [
      {
        statusSeverity: 9,
        statusSeverityDescription: 'Minor Delays',
        reason: '',
        dataQuality: 'knowledgebase',
        sampleAvailability: { state: 'no-coverage' },
        fullCoverageAvailability: { state: 'not-enabled' },
        validityPeriods: [],
        sampleStats: { total: 10, delayed: 2, cancelled: 1, skipped: 0, avgDelayMinutes: 5 },
      },
    ],
  }),
  report({
    id: 'gwr',
    name: 'Great Western Railway',
    lineStatuses: [
      {
        statusSeverity: 2,
        statusSeverityDescription: 'Suspended',
        reason: '',
        dataQuality: 'knowledgebase',
        sampleAvailability: { state: 'no-coverage' },
        fullCoverageAvailability: { state: 'not-enabled' },
        validityPeriods: [],
        sampleStats: { total: 10, delayed: 5, cancelled: 3, skipped: 0, avgDelayMinutes: 20 },
      },
    ],
  }),
  // swr has no report -> worst/stats/cancelledPct all undefined/null.
];

const tocs: Suggestion[] = [
  { code: 'VT', name: 'Avanti West Coast' },
  { code: 'GW', name: 'Great Western Railway' },
  { code: 'SW', name: 'South Western Railway' },
];

function renderTable() {
  return renderWithMantine(<AllLinesTable lines={lines} reports={reports} pinnedLineIds={[]} tocs={tocs} />);
}

/** Opens the "Filters" popover (jsdom has no phone-width media query, so
 * it is always the popover, never the sheet). Idempotent: the button
 * toggles, so a second click would close it. */
function openFilters() {
  const button = screen.getByRole('button', { name: 'Filters' });
  if (button.getAttribute('aria-expanded') !== 'true') fireEvent.click(button);
}

function getOperatorInput() {
  openFilters();
  return screen.getByRole('combobox', { name: 'Operator' });
}

function statusChip(name: string) {
  openFilters();
  return screen.getByRole('radio', { name });
}

/** The first live region says how many lines are left, the second that the
 * order is out of date. */
function resultStatus() {
  return screen.getAllByRole('status')[0]!;
}

function rowNames() {
  // The header row and the group headings have no link.
  return screen.getAllByRole('row').flatMap((row) => within(row).queryAllByRole('link')[0]?.textContent ?? []);
}

describe('AllLinesTable', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not render Category or Operators columns', () => {
    renderTable();
    expect(screen.queryByText('Category')).not.toBeInTheDocument();
    expect(screen.queryByText('Operators')).not.toBeInTheDocument();
    expect(screen.queryByText('Long Distance')).not.toBeInTheDocument();
  });

  it('renders all lines when no operator filter is applied', () => {
    renderTable();
    expect(screen.getByText('West Coast Main Line')).toBeInTheDocument();
    expect(screen.getByText('Great Western Railway')).toBeInTheDocument();
    expect(screen.getByText('South Western')).toBeInTheDocument();
  });

  it('allows typing into the operator filter input', () => {
    // `fireEvent.change` below bypasses the `readOnly` attribute the way a
    // real keystroke would not -- Mantine's MultiSelect renders its input
    // `readOnly` unless `searchable` is passed, which blocks actual typing
    // in a browser even though jsdom's synthetic change events still fire.
    // Assert on the attribute directly so this test fails without `searchable`.
    renderTable();
    const input = getOperatorInput();
    expect(input).not.toHaveAttribute('readonly');
  });

  it('shows operator options as "CODE - Full Name"', async () => {
    renderTable();
    const input = getOperatorInput();
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.click(input);
    // Query synchronously, right after opening the dropdown, and read every
    // option in one pass -- Mantine's floating-ui positioning collapses the
    // dropdown to `display: none` in jsdom shortly after open (no real
    // layout/IntersectionObserver here), so a second query issued after an
    // earlier `await` sees nothing. One synchronous snapshot avoids that.
    const optionText = screen.getAllByRole('option').map((o) => o.textContent);
    expect(optionText).toEqual(['GW - Great Western Railway', 'SW - South Western Railway', 'VT - Avanti West Coast']);
  });

  it('narrows rows to lines matching the selected operator', async () => {
    renderTable();
    const input = getOperatorInput();
    input.focus();
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.click(input);
    const option = await screen.findByRole('option', { name: 'SW - South Western Railway' });
    fireEvent.click(option);

    expect(screen.getByText('South Western')).toBeInTheDocument();
    expect(screen.queryByText('West Coast Main Line')).not.toBeInTheDocument();
    expect(screen.queryByText('Great Western Railway')).not.toBeInTheDocument();
  });

  it('supports searching the operator filter by typing a name instead of a code', async () => {
    renderTable();
    const input = getOperatorInput();
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.click(input);
    fireEvent.change(input, { target: { value: 'Avanti' } });

    // Synchronous, single-pass query -- see the comment on the option-label
    // test above for why this can't be split across an `await`.
    const optionText = screen.getAllByRole('option').map((o) => o.textContent);
    expect(optionText).toEqual(['VT - Avanti West Coast']);
  });

  it('supports searching the operator filter by typing a code instead of a name', async () => {
    renderTable();
    const input = getOperatorInput();
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.click(input);
    fireEvent.change(input, { target: { value: 'SW' } });

    const optionText = screen.getAllByRole('option').map((o) => o.textContent);
    expect(optionText).toEqual(['SW - South Western Railway']);
  });

  it('shows an accessible "no matches" option instead of hiding the listbox when a search matches nothing', () => {
    // Mantine's MultiSelect hides its whole `role="listbox"` dropdown
    // outright when a search narrows the visible options to zero and no
    // `nothingFoundMessage` is set (`hiddenWhenEmpty`,
    // `OptionsDropdown.tsx`) -- leaving an open combobox
    // (`aria-expanded="true"`) whose listbox has no `option`/`group`
    // child at all, which fails axe's `aria-required-children`. This
    // field's own `nothingFoundMessage` renders an explicit
    // `role="option"` node instead of Mantine's default unstyled
    // `Combobox.Empty`, so the listbox stays structurally valid even
    // once a search comes back empty.
    renderTable();
    const input = getOperatorInput();
    fireEvent.click(input);
    fireEvent.change(input, { target: { value: 'zzz-no-such-operator' } });

    const option = screen.getByRole('option', { name: 'No matching operators' });
    expect(option).toHaveAttribute('aria-disabled', 'true');
  });

  it('clearing the filter shows all lines again', async () => {
    renderTable();
    const input = getOperatorInput();
    const { fireEvent } = await import('@testing-library/react');
    fireEvent.click(input);
    const option = await screen.findByRole('option', { name: 'SW - South Western Railway' });
    fireEvent.click(option);
    expect(screen.queryByText('West Coast Main Line')).not.toBeInTheDocument();

    // Clicking the already-selected option again is MultiSelect's standard
    // toggle-off interaction -- exercises the same "no operators selected"
    // state the dedicated clear button produces.
    fireEvent.click(option);

    expect(screen.getByText('West Coast Main Line')).toBeInTheDocument();
    expect(screen.getByText('Great Western Railway')).toBeInTheDocument();
    expect(screen.getByText('South Western')).toBeInTheDocument();
  });

  // Defaults to ascending by name, rather than the fixture's own insertion
  // order (wcml, gwr, swr) -- 125 rows with no sort applied look
  // uncatalogued.
  it('sorts by name on the first click of the Name header, and toggles on each later one', async () => {
    renderTable();
    const { fireEvent } = await import('@testing-library/react');

    const header = screen.getByText('Name');
    fireEvent.click(header);
    expect(rowNames()).toEqual(['Great Western Railway', 'South Western', 'West Coast Main Line']);

    fireEvent.click(header);
    expect(rowNames()).toEqual(['West Coast Main Line', 'South Western', 'Great Western Railway']);

    fireEvent.click(header);
    expect(rowNames()).toEqual(['Great Western Railway', 'South Western', 'West Coast Main Line']);
  });

  it('resets to ascending when switching to a different column', async () => {
    renderTable();
    const { fireEvent } = await import('@testing-library/react');

    const nameHeader = screen.getByText(/^Name/);
    fireEvent.click(nameHeader);
    fireEvent.click(nameHeader); // now descending by name

    const delayHeader = screen.getByRole('button', { name: /^Avg delay/ });
    fireEvent.click(delayHeader);

    // Ascending by avg delay: wcml (5) < gwr (20) < swr (no stats, sorts last).
    expect(rowNames()).toEqual(['West Coast Main Line', 'Great Western Railway', 'South Western']);
  });

  // A plain, case-insensitive substring filter over the
  // already-client-side-loaded line names -- there is nothing to fetch
  // suggestions for, unlike the operator filter's server-sourced options.
  it('narrows rows by typing into "Find a line"', () => {
    renderTable();
    const input = screen.getByRole('textbox', { name: 'Find a line' });
    fireEvent.change(input, { target: { value: 'western' } });

    expect(screen.getByText('South Western')).toBeInTheDocument();
    expect(screen.getByText('Great Western Railway')).toBeInTheDocument();
    expect(screen.queryByText('West Coast Main Line')).not.toBeInTheDocument();
  });

  it('AND-combines the name filter with the operator filter', async () => {
    renderTable();
    const nameInput = screen.getByRole('textbox', { name: 'Find a line' });
    fireEvent.change(nameInput, { target: { value: 'western' } });

    const operatorInput = getOperatorInput();
    fireEvent.click(operatorInput);
    fireEvent.click(await screen.findByRole('option', { name: 'SW - South Western Railway' }));

    expect(screen.getByText('South Western')).toBeInTheDocument();
    expect(screen.queryByText('Great Western Railway')).not.toBeInTheDocument();
  });

  // DS-374: what keeps the 250-row table quick to hydrate and to search.
  // A Mantine `Tooltip` or `Modal` sets up a portal as soon as it renders,
  // open or not; the rows' tooltips and log-in prompts wait until wanted.
  it('mounts no tooltip or log-in prompt in any row until one is wanted', () => {
    renderTable();
    expect(document.querySelector('[data-portal]')).toBeNull();
  });

  it('renders no row again when a search or sort keeps it', () => {
    sampleSummaries.count = 0;
    renderTable();
    expect(sampleSummaries.count).toBe(3);
    sampleSummaries.count = 0;
    const input = screen.getByRole('textbox', { name: 'Find a line' });
    fireEvent.change(input, { target: { value: 'west' } });
    fireEvent.change(input, { target: { value: 'western' } });
    expect(rowNames()).toEqual(['Great Western Railway', 'South Western']);
    expect(sampleSummaries.count).toBe(0);

    // Only the one line leaving "Lines to watch" is mounted again.
    fireEvent.click(screen.getByRole('button', { name: /^Avg delay/ }));
    expect(sampleSummaries.count).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: /^Avg delay/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Name/ }));
    expect(sampleSummaries.count).toBe(1);
  });

  it('sorts rows with no data to the end regardless of direction', async () => {
    renderTable();
    const { fireEvent } = await import('@testing-library/react');
    const delayHeader = screen.getByRole('button', { name: /^Avg delay/ });

    fireEvent.click(delayHeader); // asc
    expect(rowNames()[2]).toBe('South Western');

    fireEvent.click(delayHeader); // desc
    expect(rowNames()[2]).toBe('South Western');
  });
});

// `swr` in the top-of-file fixture has no entry in `reports`
// at all -- the real-world shape behind "the Status column is blank for
// ~120 of ~125 rows" (a line with no `line_status` row yet, not a line
// whose report just has an empty `lineStatuses`; see `worstStatus`, which
// never itself returns undefined for a real report).
describe('AllLinesTable "NO DATA" status badge', () => {
  it('renders a grey "No data" badge, with a reason tooltip, for a line with no report at all', async () => {
    renderTable();
    const row = screen.getByText('South Western').closest('tr')!;
    // The numeric cells' en dashes also read "No data" (visually hidden).
    const badgeRoot = within(row)
      .getAllByText('No data')
      .map((el) => el.closest('.mantine-Badge-root'))
      .find((el) => el !== null)!;
    expect(badgeRoot).toBeInTheDocument();

    // Mantine `Tooltip` binds its hover listeners to the wrapped child's
    // own root node -- `Badge` renders its visible text in a nested
    // `<span class="mantine-Badge-label">`, so a `mouseEnter` fired on
    // that inner span (rather than the `Badge` root itself) never reaches
    // the Tooltip at all (confirmed directly against a minimal
    // `Tooltip`+`Badge` repro; every other Tooltip+`Text` pair elsewhere in
    // this file doesn't hit this because `Text` itself is the wrapped
    // root, with no further nesting).
    // The tooltip wraps a span around the badge (StateBadge takes no ref).
    fireEvent.mouseEnter(badgeRoot.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('No status has been computed for this line yet.');
  });

  it('gives a defined sort position to "NO DATA" rows -- below every real severity -- rather than pinning them to one end regardless of direction', () => {
    renderTable();
    const statusHeader = screen.getByText('Status');

    // Ascending: swr (no data, rank -1) sorts before wcml (Minor Delays)
    // and gwr (Suspended, the worse of the two real statuses).
    fireEvent.click(statusHeader);
    expect(rowNames()[0]).toBe('South Western');

    // Descending: "no data" now sorts last, the opposite end from
    // ascending -- unlike the numeric columns' null-always-last handling,
    // this rank participates in direction like any real severity.
    fireEvent.click(statusHeader);
    expect(rowNames()[2]).toBe('South Western');
  });
});

describe('AllLinesTable dash tooltip', () => {
  const dashLines: LineSummary[] = [
    { id: 'no-coverage-line', name: 'No Coverage Line', category: 'Regional', operators: ['SW'], source: 'catalogue' },
    {
      id: 'below-threshold-line',
      name: 'Below Threshold Line',
      category: 'Regional',
      operators: ['SW'],
      source: 'catalogue',
    },
    { id: 'tube-line', name: 'Tube Line', category: 'operator', operators: ['TfL'], source: 'catalogue' },
  ];

  function dashReport(
    id: string,
    name: string,
    status: Partial<LineStatusReport['lineStatuses'][number]>,
  ): LineStatusReport {
    return report({
      id,
      name,
      lineStatuses: [
        {
          statusSeverity: 10,
          statusSeverityDescription: 'Good Service',
          reason: '',
          dataQuality: 'knowledgebase',
          sampleAvailability: { state: 'no-coverage' },
          fullCoverageAvailability: { state: 'not-enabled' },
          validityPeriods: [],
          ...status,
        },
      ],
    });
  }

  const dashReports: LineStatusReport[] = [
    dashReport('no-coverage-line', 'No Coverage Line', { sampleAvailability: { state: 'no-coverage' } }),
    dashReport('below-threshold-line', 'Below Threshold Line', {
      sampleAvailability: { state: 'below-threshold', observed: 2, required: 3 },
    }),
    dashReport('tube-line', 'Tube Line', {
      dataQuality: 'tfl',
      sampleAvailability: { state: 'below-threshold', observed: 0, required: 1 },
    }),
  ];

  // Each hover assertion targets `role="tooltip"`, not the copy itself: the
  // same reason copy is also always rendered as a `hiddenFrom="sm"` line
  // under the row's name, so a bare `findByText` matched that line before
  // the tooltip ever opened and never tested the hover at all.
  function renderDashTable() {
    return renderWithMantine(<AllLinesTable lines={dashLines} reports={dashReports} pinnedLineIds={[]} tocs={[]} />);
  }

  it('renders an en dash, read as "No data", for every state, no new visual vocabulary', () => {
    renderDashTable();
    const dashes = screen.getAllByText('–');
    // Two numeric columns (Avg Delay, Cancelled) per row, times three rows.
    expect(dashes.length).toBe(6);
    // Each reads "No data" to a screen reader; the dash itself is aria-hidden.
    expect(screen.getAllByText('No data')).toHaveLength(6);
    for (const dash of dashes) expect(dash).toHaveAttribute('aria-hidden', 'true');
  });

  it('shows the no-coverage reason on hover for a line with zero StationSample rows', async () => {
    renderDashTable();
    const row = screen.getByText('No Coverage Line').closest('tr')!;
    const [avgDelayDash] = within(row).getAllByText('–');
    // The tooltip wraps the cell text, whose en dash is an aria-hidden span.
    fireEvent.mouseEnter(avgDelayDash!.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('No live departure data received for this line yet.');
  });

  it('shows the below-threshold reason on hover for a line with thin coverage', async () => {
    renderDashTable();
    const row = screen.getByText('Below Threshold Line').closest('tr')!;
    const [avgDelayDash] = within(row).getAllByText('–');
    // The tooltip wraps the cell text, whose en dash is an aria-hidden span.
    fireEvent.mouseEnter(avgDelayDash!.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Too few live departures sampled to report a rate right now.',
    );
  });

  it('shows the TfL copy on hover, not the below-threshold copy, even though sampleAvailability says below-threshold', async () => {
    renderDashTable();
    const row = screen.getByText('Tube Line').closest('tr')!;
    const [avgDelayDash] = within(row).getAllByText('–');
    // The tooltip wraps the cell text, whose en dash is an aria-hidden span.
    fireEvent.mouseEnter(avgDelayDash!.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      "Not measured by Distant Signal. The status is TfL's own.",
    );
  });
});

describe('AllLinesTable responsive columns', () => {
  const mobileLines: LineSummary[] = [
    { id: 'northern', name: 'Northern', category: 'operator', operators: ['NT'], source: 'catalogue' },
  ];

  const mobileReports: LineStatusReport[] = [
    {
      $type: 'DistantSignal.LineStatusReport',
      attribution: [],
      id: 'northern',
      name: 'Northern',
      modeName: 'national-rail',
      operators: ['NT'],
      computedAt: '2026-08-21T12:00:00Z',
      lineStatuses: [
        {
          statusSeverity: 6,
          statusSeverityDescription: 'Severe Delays',
          reason: 'Signalling failure',
          dataQuality: 'ldbws-inferred',
          sampleAvailability: { state: 'no-coverage' },
          fullCoverageAvailability: { state: 'not-enabled' },
          validityPeriods: [{ fromDate: '2026-08-21T09:00:00Z', toDate: null, isNow: true }],
          sampleStats: { total: 10, delayed: 4, cancelled: 2, skipped: 0, avgDelayMinutes: 7.5 },
        },
      ],
    },
  ];

  function renderMobileTable(pinnedLineIds: string[] = []) {
    return renderWithMantine(
      <AllLinesTable lines={mobileLines} reports={mobileReports} pinnedLineIds={pinnedLineIds} tocs={[]} />,
    );
  }

  it('renders the full status label, never an ellipsized stub', () => {
    renderMobileTable();
    expect(screen.getByText('Severe delays')).toBeInTheDocument();
  });

  it('hides the numeric columns below the sm breakpoint', () => {
    const { container } = renderMobileTable();
    const hidden = Array.from(container.querySelectorAll('.mantine-visible-from-sm'));
    const text = hidden.map((el) => el.textContent);
    expect(text.some((t) => t.includes('Avg delay'))).toBe(true);
    expect(text.some((t) => t.includes('Cancelled'))).toBe(true);
  });

  it('keeps the Pin column at every width, unlike the numeric columns', () => {
    const { container } = renderMobileTable();
    const hidden = Array.from(container.querySelectorAll('.mantine-visible-from-sm'));
    // The numeric columns above this test are legitimately hidden below sm
    // because they reappear in the sub-line; Pin has no such fallback, so it
    // must never carry the class. Asserted on the class rather than on
    // visibility because jsdom has no layout and vitest.setup.ts stubs
    // matchMedia to `matches: false`.
    expect(hidden.map((el) => el.textContent).some((t) => t.includes('Pin'))).toBe(false);
  });

  it('names the line in each pin button, so a list of them is not identical entries', () => {
    renderWithMantine(
      <AllLinesTable
        lines={[
          ...mobileLines,
          { id: 'avanti', name: 'Avanti West Coast', category: 'operator', operators: ['VT'], source: 'catalogue' },
        ]}
        reports={mobileReports}
        pinnedLineIds={['avanti']}
        tocs={[]}
        viewerIsAnonymous
      />,
    );
    expect(screen.getByRole('button', { name: 'Pin Northern, needs an account' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unpin Avanti West Coast, currently pinned' })).toBeInTheDocument();
    const names = screen
      .getAllByRole('button')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent);
    expect(new Set(names).size).toBe(names.length);
  });

  it('names the table and scopes its column headers', () => {
    renderMobileTable();
    const table = screen.getByRole('table', { name: 'Lines' });
    const headers = within(table).getAllByRole('columnheader');
    expect(headers.length).toBeGreaterThan(0);
    for (const header of headers) expect(header).toHaveAttribute('scope', 'col');
  });

  it('renders a usable pin control in every row at mobile width', () => {
    renderMobileTable();
    expect(screen.getByRole('button', { name: 'Pin Northern, currently not pinned' })).toBeInTheDocument();
  });

  it('shows the pinned state at mobile width too, not just above sm', () => {
    // Covers the second half of F4: at mobile width an already-pinned row
    // was indistinguishable from an unpinned one.
    renderMobileTable(['northern']);
    expect(screen.getByRole('button', { name: 'Unpin Northern, currently pinned' })).toBeInTheDocument();
  });

  it('re-surfaces the numbers under the line name for the widths that lose the columns', () => {
    const { container } = renderMobileTable();
    const mobileOnly = container.querySelector('.mantine-hidden-from-sm');
    expect(mobileOnly).not.toBeNull();
    expect(mobileOnly!.textContent).toContain('7.5 min');
    expect(mobileOnly!.textContent).toContain('20%');
  });

  it('says so explicitly when a line has no sample data', () => {
    const { container } = renderWithMantine(
      <AllLinesTable lines={mobileLines} reports={[]} pinnedLineIds={[]} tocs={[]} />,
    );
    expect(container.querySelector('.mantine-hidden-from-sm')!.textContent).toContain('No sample data');
  });

  it('never renders the literal string "null" when a line has stats but zero samples', () => {
    // stats.total === 0 is a real, permitted case per SampleStats -- it
    // makes cancelledPct null even though `stats` itself is truthy, which
    // the mobile summary text must guard against separately from `stats`.
    const zeroSampleReports: LineStatusReport[] = [
      {
        $type: 'DistantSignal.LineStatusReport',
        attribution: [],
        id: 'northern',
        name: 'Northern',
        modeName: 'national-rail',
        operators: ['NT'],
        computedAt: '2026-08-21T12:00:00Z',
        lineStatuses: [
          {
            statusSeverity: 10,
            statusSeverityDescription: 'Good Service',
            reason: '',
            dataQuality: 'ldbws-inferred',
            sampleAvailability: { state: 'no-coverage' },
            fullCoverageAvailability: { state: 'not-enabled' },
            validityPeriods: [],
            sampleStats: { total: 0, delayed: 0, cancelled: 0, skipped: 0, avgDelayMinutes: 0 },
          },
        ],
      },
    ];
    const { container } = renderWithMantine(
      <AllLinesTable lines={mobileLines} reports={zeroSampleReports} pinnedLineIds={[]} tocs={[]} />,
    );
    const mobileOnly = container.querySelector('.mantine-hidden-from-sm');
    expect(mobileOnly).not.toBeNull();
    expect(mobileOnly!.textContent).not.toContain('null');
  });
});

describe('AllLinesTable full-coverage precedence (Decision 1)', () => {
  it('renders fullCoverageStats numbers, not sampleStats, in the Avg Delay/Cancelled columns when both are present', () => {
    const coverageReports: LineStatusReport[] = [
      {
        $type: 'DistantSignal.LineStatusReport',
        attribution: [],
        id: 'wcml',
        name: 'West Coast Main Line',
        modeName: 'national-rail',
        operators: ['VT'],
        computedAt: '2026-08-21T12:00:00Z',
        lineStatuses: [
          {
            statusSeverity: 10,
            statusSeverityDescription: 'Good Service',
            reason: '',
            dataQuality: 'trust-inferred',
            sampleAvailability: { state: 'no-coverage' },
            fullCoverageAvailability: { state: 'available' },
            validityPeriods: [],
            sampleStats: { total: 160, delayed: 142, cancelled: 8, skipped: 1, avgDelayMinutes: 12.4 },
            fullCoverageStats: { total: 500, delayed: 10, cancelled: 5, skipped: 0, avgDelayMinutes: 2.0 },
          },
        ],
      },
    ];
    renderWithMantine(<AllLinesTable lines={lines} reports={coverageReports} pinnedLineIds={[]} tocs={tocs} />);
    expect(screen.getByText('2.0 min')).toBeInTheDocument();
    expect(screen.getByText('1%')).toBeInTheDocument();
    expect(screen.queryByText('12.4 min')).not.toBeInTheDocument();
    expect(screen.queryByText('5%')).not.toBeInTheDocument();
  });
});

describe('expandOperatorForFiltering', () => {
  it('expands "TfL" to also include London Overground (LO) and the Elizabeth line (XR)', () => {
    expect(expandOperatorForFiltering('TfL')).toEqual(['TfL', 'LO', 'XR']);
  });

  it('leaves non-"TfL" codes, including LO and XR themselves, unexpanded', () => {
    expect(expandOperatorForFiltering('LO')).toEqual(['LO']);
    expect(expandOperatorForFiltering('XR')).toEqual(['XR']);
    expect(expandOperatorForFiltering('GW')).toEqual(['GW']);
  });
});

describe('AllLinesTable TfL operator filter', () => {
  // Real NR-side operator codes, per crates/common/src/lib.rs's
  // TFL_OPERATOR/TFL_TO_NR_LINE_ID: Tube/DLR/Tram lines are tagged "TfL"
  // directly, while London Overground and the Elizabeth line keep their
  // own NR-side codes ("LO"/"XR") in `operators` even though they're TfL
  // services to a passenger.
  const tflLines: LineSummary[] = [
    { id: 'victoria', name: 'Victoria', category: 'TfL', operators: ['TfL'], source: 'catalogue' },
    { id: 'overground-mildmay', name: 'Mildmay line', category: 'TfL', operators: ['LO'], source: 'catalogue' },
    { id: 'elizabeth-line', name: 'Elizabeth line', category: 'TfL', operators: ['XR'], source: 'catalogue' },
    { id: 'wcml', name: 'West Coast Main Line', category: 'Long Distance', operators: ['VT'], source: 'catalogue' },
  ];

  function renderTflTable() {
    return renderWithMantine(<AllLinesTable lines={tflLines} reports={[]} pinnedLineIds={[]} tocs={[]} />);
  }

  it('selecting "TfL" also shows London Overground and Elizabeth line rows', async () => {
    renderTflTable();
    const input = getOperatorInput();
    fireEvent.click(input);
    const option = await screen.findByRole('option', { name: 'TfL' });
    fireEvent.click(option);

    expect(screen.getByText('Victoria')).toBeInTheDocument();
    expect(screen.getByText('Mildmay line')).toBeInTheDocument();
    expect(screen.getByText('Elizabeth line')).toBeInTheDocument();
    expect(screen.queryByText('West Coast Main Line')).not.toBeInTheDocument();
  });

  it('selecting "LO" alone does not also pull in Tube-only ("TfL") or Elizabeth line ("XR") rows', async () => {
    renderTflTable();
    const input = getOperatorInput();
    fireEvent.click(input);
    const option = await screen.findByRole('option', { name: 'LO' });
    fireEvent.click(option);

    expect(screen.getByText('Mildmay line')).toBeInTheDocument();
    expect(screen.queryByText('Victoria')).not.toBeInTheDocument();
    expect(screen.queryByText('Elizabeth line')).not.toBeInTheDocument();
    expect(screen.queryByText('West Coast Main Line')).not.toBeInTheDocument();
  });

  it('selecting "XR" alone does not also pull in Tube-only ("TfL") or Overground ("LO") rows', async () => {
    renderTflTable();
    const input = getOperatorInput();
    fireEvent.click(input);
    const option = await screen.findByRole('option', { name: 'XR' });
    fireEvent.click(option);

    expect(screen.getByText('Elizabeth line')).toBeInTheDocument();
    expect(screen.queryByText('Victoria')).not.toBeInTheDocument();
    expect(screen.queryByText('Mildmay line')).not.toBeInTheDocument();
    expect(screen.queryByText('West Coast Main Line')).not.toBeInTheDocument();
  });

  it('keeps "LO" and "XR" as their own independently-selectable options, not merged into a single "TfL" option', async () => {
    renderTflTable();
    const input = getOperatorInput();
    fireEvent.click(input);
    const optionText = screen.getAllByRole('option').map((o) => o.textContent);
    expect(optionText).toEqual(['LO', 'TfL', 'VT', 'XR']);
  });
});

describe('AllLinesTable sorting affordance', () => {
  it('shows a sort glyph on every sortable header before anything is clicked', () => {
    renderTable();
    expect(document.querySelectorAll('[data-sort-chevron="none"]').length).toBeGreaterThanOrEqual(3);
  });

  it('makes the headers real buttons, so they are keyboard-operable', () => {
    renderTable();
    const nameHeader = screen.getByRole('button', { name: /Name/ });
    expect(nameHeader).toBeInTheDocument();
  });

  it('announces sort state via aria-sort, with no column sorted by default (Task 3.4.2)', () => {
    renderTable();
    const header = screen.getByRole('columnheader', { name: /Name/ });
    for (const column of screen.getAllByRole('columnheader')) {
      expect(column).not.toHaveAttribute('aria-sort', 'ascending');
      expect(column).not.toHaveAttribute('aria-sort', 'descending');
    }
    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(header).toHaveAttribute('aria-sort', 'descending');
    fireEvent.click(screen.getByRole('button', { name: /Name/ }));
    expect(header).toHaveAttribute('aria-sort', 'ascending');
  });
});

describe('AllLinesTable country filter', () => {
  it("does not render when every present line resolves to a single country (today's real state)", () => {
    renderTable(); // existing top-of-file fixture: every report is modeName: 'national-rail' -> Gb only
    openFilters();
    expect(screen.queryByText(/^Country/)).not.toBeInTheDocument();
  });

  it('renders once a second country is present, and filters correctly', async () => {
    const countryLines: LineSummary[] = [
      { id: 'wcml', name: 'West Coast Main Line', category: 'Long Distance', operators: ['VT'], source: 'catalogue' },
      {
        id: 'synthetic-ni-line',
        name: 'Synthetic NI Line',
        category: 'Regional',
        operators: ['NI'],
        source: 'catalogue',
      },
    ];
    const countryReports: LineStatusReport[] = [
      report({ id: 'wcml', name: 'West Coast Main Line' }), // modeName defaults to 'national-rail' -> Gb
      report({ id: 'synthetic-ni-line', name: 'Synthetic NI Line', modeName: 'synthetic-ni-mode' }), // -> NorthernIreland, via the mock above
    ];
    renderWithMantine(<AllLinesTable lines={countryLines} reports={countryReports} pinnedLineIds={[]} tocs={[]} />);

    openFilters();
    expect(screen.getByText('Country: showing all')).toBeInTheDocument();
    // Mantine's Chip in `multiple` mode renders as an accessible checkbox,
    // not a button (verified against this repo's own IssueList.test.tsx,
    // which exercises the identical ChipGroup-multiple pattern) -- see
    // docs/superpowers/plans/2026-09-05-country-filtering-plan.md's own
    // note on Step 8 flagging this as needing verification, not assumption.
    const gbChip = screen.getByRole('checkbox', { name: 'GB' });
    const niChip = screen.getByRole('checkbox', { name: 'Northern Ireland' });

    fireEvent.click(niChip);
    expect(screen.getByText('Synthetic NI Line')).toBeInTheDocument();
    expect(screen.queryByText('West Coast Main Line')).not.toBeInTheDocument();
    expect(screen.getByText('Country: 1 selected')).toBeInTheDocument();

    fireEvent.click(gbChip);
    expect(screen.getByText('Synthetic NI Line')).toBeInTheDocument();
    expect(screen.getByText('West Coast Main Line')).toBeInTheDocument();
    expect(screen.getByText('Country: 2 selected')).toBeInTheDocument();

    fireEvent.click(niChip); // toggle off, leaving only GB selected
    expect(screen.queryByText('Synthetic NI Line')).not.toBeInTheDocument();
    expect(screen.getByText('West Coast Main Line')).toBeInTheDocument();
  });

  it('AND-combines with the operator filter rather than replacing it', async () => {
    const countryLines: LineSummary[] = [
      { id: 'wcml', name: 'West Coast Main Line', category: 'Long Distance', operators: ['VT'], source: 'catalogue' },
      { id: 'gwr', name: 'Great Western Railway', category: 'Long Distance', operators: ['GW'], source: 'catalogue' },
      {
        id: 'synthetic-ni-line',
        name: 'Synthetic NI Line',
        category: 'Regional',
        operators: ['VT'],
        source: 'catalogue',
      },
    ];
    const countryReports: LineStatusReport[] = [
      report({ id: 'wcml', name: 'West Coast Main Line' }),
      report({ id: 'gwr', name: 'Great Western Railway' }),
      report({ id: 'synthetic-ni-line', name: 'Synthetic NI Line', modeName: 'synthetic-ni-mode' }),
    ];
    renderWithMantine(<AllLinesTable lines={countryLines} reports={countryReports} pinnedLineIds={[]} tocs={[]} />);

    // Filter to operator "VT" (matches wcml and synthetic-ni-line) AND
    // country "Gb" (matches wcml and gwr) -- intersection is wcml alone.
    const operatorInput = getOperatorInput();
    fireEvent.click(operatorInput);
    fireEvent.click(await screen.findByRole('option', { name: 'VT' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'GB' }));

    expect(screen.getByText('West Coast Main Line')).toBeInTheDocument();
    expect(screen.queryByText('Great Western Railway')).not.toBeInTheDocument();
    expect(screen.queryByText('Synthetic NI Line')).not.toBeInTheDocument();
  });
});

// Fixture check (against the top-of-file `lines`/`reports`): wcml has
// statusSeverity 9 ("Minor Delays"), which `severityGroup` buckets as
// 'mild' ("Minor Disruption"); gwr has statusSeverity 2 ("Suspended"),
// bucketed as 'severe' ("Severe Disruption"); swr has no report at all, so
// its `worst` is undefined and it can never match a specific bucket.
describe('status-group filter', () => {
  it('shows only lines whose worst status is in the selected group', () => {
    renderWithMantine(<AllLinesTable lines={lines} reports={reports} pinnedLineIds={[]} tocs={[]} />);
    // A non-`multiple` Mantine `ChipGroup` renders each `Chip` as
    // `type="radio"`, exposed to Testing Library as `role="radio"` (not
    // `role="button"`) -- unlike the country filter's `multiple` ChipGroup
    // above, which renders `role="checkbox"`.
    fireEvent.click(statusChip('Severe disruption'));
    expect(screen.getByRole('link', { name: 'Great Western Railway' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'West Coast Main Line' })).not.toBeInTheDocument();
  });

  it('seeds the filter from initialStatusGroup and filters on first render', () => {
    navigation.search = 'statusGroup=mild';
    renderWithMantine(<AllLinesTable lines={lines} reports={reports} pinnedLineIds={[]} tocs={[]} />);
    expect(screen.getByRole('link', { name: 'West Coast Main Line' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Great Western Railway' })).not.toBeInTheDocument();
  });

  it('"All statuses" clears the filter back to every line', () => {
    navigation.search = 'statusGroup=mild';
    renderWithMantine(<AllLinesTable lines={lines} reports={reports} pinnedLineIds={[]} tocs={[]} />);
    fireEvent.click(statusChip('All statuses'));
    expect(screen.getByRole('link', { name: 'West Coast Main Line' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Great Western Railway' })).toBeInTheDocument();
  });

  it('reflects the filter in the browser tab title, and restores the original title when cleared', () => {
    document.title = 'Lines · Distant Signal';
    renderWithMantine(<AllLinesTable lines={lines} reports={reports} pinnedLineIds={[]} tocs={[]} />);
    fireEvent.click(statusChip('Severe disruption'));
    expect(document.title).toBe('Lines: Severe Disruption · Distant Signal');
    fireEvent.click(statusChip('All statuses'));
    expect(document.title).toBe('Lines · Distant Signal');
  });

  it('shows a quantified count and a "Show all lines" way out for a filtered view (regression: 2026-09-22 UX review §3.3, no count and no way back)', () => {
    navigation.search = 'statusGroup=mild';
    renderWithMantine(<AllLinesTable lines={lines} reports={reports} pinnedLineIds={[]} tocs={[]} />);
    expect(resultStatus()).toHaveTextContent('1 line with Minor Disruption.');
    fireEvent.click(screen.getByRole('button', { name: 'Show all lines' }));
    expect(screen.getByRole('link', { name: 'West Coast Main Line' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Great Western Railway' })).toBeInTheDocument();
    expect(screen.queryByText(/Show all lines/)).not.toBeInTheDocument();
  });

  it('shows an honest zero-row message for a filter with no matching lines', () => {
    navigation.search = 'statusGroup=severe';
    renderWithMantine(<AllLinesTable lines={lines} reports={reports} pinnedLineIds={[]} tocs={[]} />);
    fireEvent.click(statusChip('Good service'));
    expect(resultStatus()).toHaveTextContent('No lines are Good Service right now.');
  });
});

describe('search and filters bar', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps the filters behind a "Filters" button, closed by default', () => {
    renderTable();
    const button = screen.getByRole('button', { name: 'Filters' });
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveAttribute('aria-haspopup', 'dialog');
    expect(screen.queryByRole('combobox', { name: 'Operator' })).not.toBeInTheDocument();
    // Search stays out of the panel, always on screen.
    expect(screen.getByRole('textbox', { name: 'Find a line' })).toBeInTheDocument();
  });

  it('opens a labelled dialog that Escape closes', () => {
    renderTable();
    openFilters();
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Filters' }), { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Filters' })).not.toBeInTheDocument();
  });

  it('Escape in the open operator list closes only the list, not the panel', () => {
    renderTable();
    const input = getOperatorInput();
    fireEvent.click(input);
    expect(input).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Filters' })).not.toBeInTheDocument();
  });

  it('counts active filters on the button, without changing its name', () => {
    renderTable();
    expect(screen.queryByTestId('list-filter-count')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveAccessibleDescription('None on');
    fireEvent.click(statusChip('Severe disruption'));
    expect(screen.getByTestId('list-filter-count')).toHaveTextContent('1');
    expect(screen.getByRole('button', { name: 'Filters' })).toHaveAccessibleDescription('1 on');
  });

  it('"Clear filters" resets the panel but keeps the search', () => {
    renderTable();
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a line' }), { target: { value: 'west' } });
    fireEvent.click(statusChip('Severe disruption'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(statusChip('All statuses')).toBeChecked();
    expect(screen.getByRole('textbox', { name: 'Find a line' })).toHaveValue('west');
    expect(screen.queryByTestId('list-filter-count')).not.toBeInTheDocument();
  });

  it('says how many lines are left in the panel and closes on "Show"', () => {
    renderTable();
    fireEvent.click(statusChip('Severe disruption'));
    fireEvent.click(screen.getByRole('button', { name: 'Show 1 line' }));
    expect(screen.queryByRole('dialog', { name: 'Filters' })).not.toBeInTheDocument();
  });

  it('says so when a search matches nothing, and "Show all lines" clears it', () => {
    renderTable();
    const search = screen.getByRole('textbox', { name: 'Find a line' });
    fireEvent.change(search, { target: { value: 'zzzz' } });
    expect(resultStatus()).toHaveTextContent('No lines match.');
    fireEvent.click(screen.getByRole('button', { name: 'Show all lines' }));
    expect(search).toHaveValue('');
    expect(rowNames()).toHaveLength(3);
  });

  it('clears the search from its own clear button', () => {
    renderTable();
    const search = screen.getByRole('textbox', { name: 'Find a line' });
    fireEvent.change(search, { target: { value: 'great' } });
    expect(resultStatus()).toHaveTextContent('1 line matches.');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveValue('');
  });

  it('seeds the search and operator filter from the URL, dropping operator codes no line has', () => {
    navigation.search = 'q=western&operator=SW&operator=NOPE';
    renderWithMantine(<AllLinesTable lines={lines} reports={reports} pinnedLineIds={[]} tocs={tocs} />);
    expect(screen.getByRole('textbox', { name: 'Find a line' })).toHaveValue('western');
    expect(rowNames()).toEqual(['South Western']);
    expect(screen.getByTestId('list-filter-count')).toHaveTextContent('1');
  });

  it('writes the search, operators and status to the URL once typing settles, not on load', () => {
    vi.useFakeTimers();
    const replaceState = vi.spyOn(window.history, 'replaceState');
    renderTable();
    vi.advanceTimersByTime(1000);
    expect(replaceState).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole('textbox', { name: 'Find a line' }), { target: { value: 'w' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a line' }), { target: { value: 'west' } });
    fireEvent.click(statusChip('Severe disruption'));
    vi.advanceTimersByTime(1000);
    expect(replaceState).toHaveBeenCalledTimes(1);
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/?q=west&statusGroup=severe');

    fireEvent.click(statusChip('All statuses'));
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    vi.advanceTimersByTime(1000);
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/');
  });
});

describe('linesFilterUrl', () => {
  it('replaces only the filter params, keeping others and the hash', () => {
    expect(
      linesFilterUrl('https://example.test/lines?utm=x&q=old&operator=GW#top', {
        query: ' west ',
        operators: ['SW', 'VT'],
        statusGroup: 'mild',
        aToZ: true,
      }),
    ).toBe('/lines?utm=x&q=west&operator=SW&operator=VT&statusGroup=mild&sort=name#top');
  });

  it('drops the query string entirely when nothing is set', () => {
    expect(
      linesFilterUrl('https://example.test/lines?statusGroup=severe&sort=name', {
        query: '',
        operators: [],
        statusGroup: null,
        aToZ: false,
      }),
    ).toBe('/lines');
  });
});

describe('filteredTitle', () => {
  it('is null when nothing is filtered', () => {
    expect(filteredTitle(null, [], '  ')).toBeNull();
  });

  it('names status, then operators, then the search', () => {
    expect(filteredTitle('severe', ['Great Western Railway'], ' west ')).toBe(
      'Lines: Severe Disruption, Great Western Railway, "west"',
    );
  });

  it('counts operators past one', () => {
    expect(filteredTitle(null, ['Avanti West Coast', 'Great Western Railway'], '')).toBe('Lines: 2 operators');
  });
});

describe('breakableLineName', () => {
  it('adds a break opportunity after each slash and keeps the text', () => {
    renderWithMantine(<span data-testid="name">{breakableLineName('Milford Haven/Fishguard/Pembroke')}</span>);
    const name = screen.getByTestId('name');
    expect(name).toHaveTextContent('Milford Haven/Fishguard/Pembroke');
    expect(name.querySelectorAll('wbr')).toHaveLength(2);
  });

  it('leaves a name without slashes alone', () => {
    expect(breakableLineName('Airedale Line')).toBe('Airedale Line');
  });
});

describe('AllLinesTable tab title and header', () => {
  it('reflects the search and operator filter in the tab title, by operator name', () => {
    document.title = 'Lines · Distant Signal';
    renderTable();
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a line' }), { target: { value: 'west' } });
    expect(document.title).toBe('Lines: "west" · Distant Signal');
    fireEvent.click(getOperatorInput());
    fireEvent.click(screen.getByRole('option', { name: 'GW - Great Western Railway' }));
    expect(document.title).toBe('Lines: Great Western Railway, "west" · Distant Signal');
    fireEvent.click(screen.getByRole('button', { name: 'Show all lines' }));
    expect(document.title).toBe('Lines · Distant Signal');
  });

  it('makes the column headers sticky, under the search bar', () => {
    renderTable();
    const thead = screen.getAllByRole('rowgroup')[0]!;
    expect(thead.tagName).toBe('THEAD');
    expect(thead).toHaveAttribute('data-sticky');
  });
});

/** Lines in catalogue order that is neither worst first nor A to Z, each
 * with the given severity, or no report at all for `null`. */
const WATCH_FIXTURE: Record<string, number | null> = {
  Yankee: 10, // Good Service
  Delta: 9, // Minor Delays
  Zulu: 2, // Suspended
  Alpha: null,
  Mike: 25, // No Issues
  Bravo: 9, // Minor Delays
  Oscar: 21, // Diverted: a high number, and severe
  Kilo: 26, // Information
};

function watchProps(severities: Record<string, number | null> = WATCH_FIXTURE) {
  const base = reports[0]!.lineStatuses[0]!;
  return {
    lines: Object.keys(severities).map((name): LineSummary => ({
      id: name,
      name,
      category: 'Regional',
      operators: ['SW'],
      source: 'catalogue',
    })),
    reports: Object.entries(severities).flatMap(([name, severity]) =>
      severity === null
        ? []
        : [
            report({
              id: name,
              name,
              lineStatuses: [{ ...base, statusSeverity: severity }],
            }),
          ],
    ),
    pinnedLineIds: [],
    tocs,
  };
}

/** With its own provider, for a test that renders it again. */
function watchTable(severities?: Record<string, number | null>, reportsFetchedAt = 0) {
  return (
    <MantineProvider theme={theme} env="test">
      <AllLinesTable {...watchProps(severities)} reportsFetchedAt={reportsFetchedAt} />
    </MantineProvider>
  );
}

const WATCH_FIRST = ['Oscar', 'Zulu', 'Bravo', 'Delta', 'Kilo', 'Alpha', 'Mike', 'Yankee'];
const NAMES_A_TO_Z = ['Alpha', 'Bravo', 'Delta', 'Kilo', 'Mike', 'Oscar', 'Yankee', 'Zulu'];

/** The second live region: whether the order is out of date. */
function orderStatus() {
  return screen.getAllByRole('status')[1]!;
}

/** What a refresh brings: Yankee suspended, Oscar good. */
const CHANGED = { ...WATCH_FIXTURE, Yankee: 2, Oscar: 10 };
const CHANGED_ORDER = ['Yankee', 'Zulu', 'Bravo', 'Delta', 'Kilo', 'Alpha', 'Mike', 'Oscar'];

function setTabHidden(hidden: boolean) {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(hidden ? 'hidden' : 'visible');
  fireEvent(document, new Event('visibilitychange'));
}

function groupHeadings() {
  return Array.from(document.querySelectorAll('th[scope="rowgroup"]'), (heading) => heading.textContent);
}

describe('AllLinesTable order', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('opens with the lines to watch, worst first, then the rest A to Z', () => {
    renderWithMantine(<AllLinesTable {...watchProps()} />);
    expect(rowNames()).toEqual(WATCH_FIRST);
  });

  it('heads each group, as the header of its own row group', () => {
    renderWithMantine(<AllLinesTable {...watchProps()} />);
    expect(groupHeadings()).toEqual(['Lines to watch (5)', 'All other lines (3)']);
    const [watch, rest] = document.querySelectorAll('th[scope="rowgroup"]');
    expect(watch!.closest('tbody')).toBe(screen.getByText('Kilo').closest('tbody'));
    expect(rest!.closest('tbody')).toBe(screen.getByText('Alpha').closest('tbody'));
    expect(watch!.closest('tbody')).not.toBe(rest!.closest('tbody'));
  });

  it('has no group headings when every line shown is in one group', () => {
    renderWithMantine(<AllLinesTable {...watchProps({ Bravo: 10, Alpha: null })} />);
    expect(rowNames()).toEqual(['Alpha', 'Bravo']);
    expect(groupHeadings()).toEqual([]);
  });

  it('switches to A to Z and back, and keeps A to Z in the URL', () => {
    vi.useFakeTimers();
    const replaceState = vi.spyOn(window.history, 'replaceState');
    renderWithMantine(<AllLinesTable {...watchProps()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Sort A to Z' }));
    expect(rowNames()).toEqual(NAMES_A_TO_Z);
    expect(groupHeadings()).toEqual([]);
    expect(screen.getByRole('columnheader', { name: /Name/ })).toHaveAttribute('aria-sort', 'ascending');
    vi.advanceTimersByTime(1000);
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/?sort=name');

    fireEvent.click(screen.getByRole('button', { name: 'Show lines to watch first' }));
    expect(rowNames()).toEqual(WATCH_FIRST);
    vi.advanceTimersByTime(1000);
    expect(replaceState).toHaveBeenLastCalledWith(null, '', '/');
  });

  it('opens A to Z from the URL', () => {
    navigation.search = 'sort=name';
    renderWithMantine(<AllLinesTable {...watchProps()} />);
    expect(rowNames()).toEqual(NAMES_A_TO_Z);
  });

  it('keeps every row in place when a refresh changes a status, until the order is updated', () => {
    const { rerender } = render(watchTable());
    expect(screen.queryByRole('button', { name: 'Update the order' })).not.toBeInTheDocument();

    rerender(watchTable(CHANGED));
    expect(rowNames()).toEqual(WATCH_FIRST);
    // The statuses themselves are the new ones.
    expect(within(screen.getByText('Yankee').closest('tr')!).getByText('Suspended')).toBeInTheDocument();
    expect(screen.getByText('Some lines have changed.')).toBeVisible();
    expect(orderStatus()).toHaveTextContent('The list keeps its order until you update it.');
    // Yankee is suspended among the other lines and Oscar is good among the
    // lines to watch, so no heading says otherwise or counts them.
    expect(groupHeadings()).toEqual(['Lines to watch at the last sort', 'Other lines at the last sort']);

    fireEvent.click(screen.getByRole('button', { name: 'Update the order' }));
    expect(rowNames()).toEqual(CHANGED_ORDER);
    expect(screen.queryByRole('button', { name: 'Update the order' })).not.toBeInTheDocument();
    // The button has gone, so focus moves to the one beside it.
    expect(screen.getByRole('button', { name: 'Sort A to Z' })).toHaveFocus();
    expect(orderStatus()).toHaveTextContent('Order updated.');
    expect(groupHeadings()).toEqual(['Lines to watch (5)', 'All other lines (3)']);
  });

  it('does not say "Order updated." again when a later refresh puts the order right', () => {
    const { rerender } = render(watchTable());
    rerender(watchTable(CHANGED));
    fireEvent.click(screen.getByRole('button', { name: 'Update the order' }));
    rerender(watchTable());
    expect(orderStatus()).toHaveTextContent('Some lines have changed.');
    rerender(watchTable(CHANGED));
    expect(rowNames()).toEqual(CHANGED_ORDER);
    expect(orderStatus()).toBeEmptyDOMElement();
  });

  it('says nothing about the order when a refresh leaves it right', () => {
    const { rerender } = render(watchTable());
    rerender(watchTable());
    expect(screen.queryByRole('button', { name: 'Update the order' })).not.toBeInTheDocument();
  });

  // `FETCHED` is by the server's clock, which has nothing to do with the
  // browser's here.
  const FETCHED = 5_000_000;
  function leaveFor(ms: number) {
    setTabHidden(true);
    vi.advanceTimersByTime(ms);
    setTabHidden(false);
  }

  it('puts the list in order on the first refresh after a minute in another tab, and only that one', () => {
    vi.useFakeTimers();
    const { rerender } = render(watchTable(WATCH_FIXTURE, FETCHED));
    leaveFor(60_000);
    expect(rowNames()).toEqual(WATCH_FIRST);

    rerender(watchTable(CHANGED, FETCHED + 60_000));
    expect(rowNames()).toEqual(CHANGED_ORDER);
    expect(screen.queryByRole('button', { name: 'Update the order' })).not.toBeInTheDocument();

    rerender(watchTable(WATCH_FIXTURE, FETCHED + 90_000));
    expect(rowNames()).toEqual(CHANGED_ORDER);
    expect(screen.getByRole('button', { name: 'Update the order' })).toBeInTheDocument();
  });

  it('keeps the order after less than a minute in another tab', () => {
    vi.useFakeTimers();
    const { rerender } = render(watchTable(WATCH_FIXTURE, FETCHED));
    leaveFor(59_000);
    rerender(watchTable(CHANGED, FETCHED + 59_000));
    expect(rowNames()).toEqual(WATCH_FIRST);
    expect(screen.getByRole('button', { name: 'Update the order' })).toBeInTheDocument();
  });

  it('waits for statuses fetched after the return, not ones asked for before it', () => {
    vi.useFakeTimers();
    const { rerender } = render(watchTable(WATCH_FIXTURE, FETCHED));
    leaveFor(300_000);
    // Asked for just before the tab was hidden.
    rerender(watchTable(WATCH_FIXTURE, FETCHED + 30_000));
    // The same statuses once more, because the fetch failed.
    rerender(watchTable(WATCH_FIXTURE, FETCHED + 30_000));

    rerender(watchTable(CHANGED, FETCHED + 331_000));
    expect(rowNames()).toEqual(CHANGED_ORDER);
  });

  it('puts the list in order when the search or a filter changes', () => {
    const { rerender } = render(watchTable());
    rerender(watchTable(CHANGED));
    const search = screen.getByRole('textbox', { name: 'Find a line' });
    fireEvent.change(search, { target: { value: 'a' } });
    expect(rowNames()).toEqual(['Yankee', 'Bravo', 'Delta', 'Alpha', 'Oscar']);
    fireEvent.change(search, { target: { value: '' } });
    expect(rowNames()).toEqual(CHANGED_ORDER);

    rerender(watchTable());
    fireEvent.click(statusChip('Severe disruption'));
    fireEvent.click(statusChip('All statuses'));
    expect(rowNames()).toEqual(WATCH_FIRST);
  });

  it('says the order is out of date even when the lines that changed are filtered out', () => {
    const { rerender } = render(watchTable());
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a line' }), { target: { value: 'l' } });
    rerender(watchTable(CHANGED));
    expect(rowNames()).toEqual(['Zulu', 'Delta', 'Kilo', 'Alpha']);
    expect(screen.getByRole('button', { name: 'Update the order' })).toBeInTheDocument();
  });

  it('does not call a column ascending once a refresh has left it out of order', () => {
    const { rerender } = render(watchTable());
    fireEvent.click(screen.getByRole('button', { name: /^Status/ }));
    const header = screen.getByRole('columnheader', { name: /Status/ });
    expect(header).toHaveAttribute('aria-sort', 'ascending');
    rerender(watchTable(CHANGED));
    expect(header).toHaveAttribute('aria-sort', 'other');
    fireEvent.click(screen.getByRole('button', { name: 'Update the order' }));
    expect(header).toHaveAttribute('aria-sort', 'ascending');
  });

  it('keeps the order while a search narrows the list', () => {
    renderWithMantine(<AllLinesTable {...watchProps()} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'Find a line' }), { target: { value: 'l' } });
    expect(rowNames()).toEqual(['Zulu', 'Delta', 'Kilo', 'Alpha']);
  });
});

describe('AllLinesTable on a day without trains', () => {
  const noTrains = { date: londonDayKey(new Date()), buses: false };
  const good = { ...reports[0]!.lineStatuses[0]!, statusSeverity: 10 };
  const rowOf = (name: string) => screen.getByRole('link', { name }).closest('tr') as HTMLElement;

  it('says so in place of a good status, outside "Lines to watch", and beside a disruption', () => {
    renderWithMantine(
      <AllLinesTable
        lines={lines}
        reports={[
          { ...reports[0]!, noTrains },
          report({ id: 'gwr', name: 'Great Western Railway', lineStatuses: [good], noTrains }),
        ]}
        pinnedLineIds={[]}
        tocs={tocs}
      />,
    );
    const quiet = rowOf('Great Western Railway');
    expect(within(quiet).getByText('No trains today').closest('[data-status-badge]')).not.toBeNull();
    expect(within(quiet).queryByText('Good service')).not.toBeInTheDocument();
    expect(within(quiet.closest('tbody') as HTMLElement).getByText(/^All other lines/)).toBeInTheDocument();

    const disrupted = rowOf('West Coast Main Line');
    expect(within(disrupted).getByText('Minor delays')).toBeInTheDocument();
    expect(within(disrupted).getByText('No trains today.')).toBeInTheDocument();
    expect(within(disrupted.closest('tbody') as HTMLElement).getByText(/^Lines to watch/)).toBeInTheDocument();
  });
});
