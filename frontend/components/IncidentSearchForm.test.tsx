import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MantineProvider } from '@mantine/core';
import { theme } from '@/lib/theme';
import { renderWithMantine } from '@/test/render';
import { IncidentSearchForm } from './IncidentSearchForm';
import type { IncidentSearchResponse, LineSummary, Suggestion } from '@/lib/types';
import { savedLineKey, type SavedLine, type SavedLinesLoad } from '@/lib/savedLines';
import { INCIDENT_TIMING_DEFAULTS } from '@/test/apiDefaults';

// Same rationale as `TrainSearchForm.test.tsx`'s identical mock: `DatePickerInput`'s
// real popover calendar has no real `<input>` `fireEvent.change` can drive.
// Kept to the same `onChange(string | null)` contract this form actually
// depends on.
vi.mock('@mantine/dates', () => ({
  DatePickerInput: ({
    label,
    value,
    onChange,
  }: {
    label: string;
    value: string | null;
    onChange: (value: string | null) => void;
  }) => (
    <div>
      <label htmlFor={`test-date-${label}`}>{label}</label>
      <input id={`test-date-${label}`} value={value ?? ''} onChange={(event) => onChange(event.target.value || null)} />
    </div>
  ),
}));

/** What `rerender` needs around it, as `renderWithMantine` puts it. */
const inMantine = (ui: ReactNode) => (
  <MantineProvider theme={theme} env="test">
    {ui}
  </MantineProvider>
);

const TEST_LINES: LineSummary[] = [
  { id: 'south-western', name: 'South Western Main Line', category: 'main', operators: ['SW'], source: 'catalogue' },
  { id: 'my-custom-line', name: 'My Custom Line', category: 'main', operators: ['SW'], source: 'custom' },
];
const TEST_TOCS: Suggestion[] = [
  { code: 'SW', name: 'South Western Railway' },
  { code: 'VT', name: 'Avanti West Coast' },
];

// The form never navigates: filter changes go to the URL through
// `history.replaceState` (see the URL tests below), so a router call here
// would be the server re-render this page must not trigger.
const pushMock = vi.fn();
const replaceMock = vi.fn();
const refreshMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: replaceMock, refresh: refreshMock }),
  usePathname: () => '/incidents',
  // `null`, as outside the app router: the form falls back to its props.
  useSearchParams: () => null,
}));

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  pushMock.mockClear();
  replaceMock.mockClear();
  refreshMock.mockClear();
  window.history.replaceState(null, '', '/incidents');
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

type Body = Omit<IncidentSearchResponse, 'totalAtLeast' | 'withoutCause'> & Partial<IncidentSearchResponse>;

function okResponse(body: Body) {
  const json = { totalAtLeast: null, withoutCause: null, ...body } satisfies IncidentSearchResponse;
  return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(json) } as Response);
}

function errorResponse() {
  return Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}) } as Response);
}

/** A turned down or failed request, with the api's plain text. */
function refused(status: number, text = '') {
  return Promise.resolve({ ok: false, status, text: () => Promise.resolve(text) } as Response);
}

function requestUrl(call: number): URL {
  return new URL(String(fetchMock.mock.calls[call]![0]), 'http://localhost');
}

function lastRequestUrl(): URL {
  return requestUrl(fetchMock.mock.calls.length - 1);
}

/** Waits for the search in flight (the mount search, or the live search a
 * filter change set off) to land: the search box's spinner goes away. */
async function searchSettled() {
  await waitFor(() => expect(fetchMock).toHaveBeenCalled());
  await waitFor(() => expect(screen.queryByTestId('list-filter-pending')).not.toBeInTheDocument());
}

/** Opens the Filters popover, where every filter but the search lives. */
function openFilters() {
  fireEvent.click(screen.getByRole('button', { name: /^Filters/ }));
}

function summary(
  overrides: Partial<IncidentSearchResponse['results'][number]> = {},
): IncidentSearchResponse['results'][number] {
  return {
    ...INCIDENT_TIMING_DEFAULTS,
    incidentId: '1',
    summary: 'Signal failure at Woking',
    operators: ['VT'],
    // Empty on every real row: the Knowledgebase feed has no station codes.
    affectedStations: [],
    affectedLines: ['south-western'],
    priority: 3,
    cause: null,
    isPlanned: false,
    isCleared: false,
    firstSeenAt: '2026-08-30T09:00:00Z',
    fetchedAt: '2026-08-31T10:15:00Z',
    sourceRemovedAt: null,
    savedLineMatch: null,
    ...overrides,
  };
}

describe('IncidentSearchForm', () => {
  it('has one search box and a Filters button, and no Search button: filters apply live', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: 0 }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    expect(screen.getByRole('textbox', { name: 'Find an incident' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Filters/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Search' })).not.toBeInTheDocument();
    await searchSettled();
  });

  it('offers only catalogue lines, ungrouped, to a visitor with no custom lines', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    openFilters();
    // Synchronously, with no `await` in between: an intervening await lets
    // Mantine's floating-ui positioning collapse the just-opened dropdown
    // to `display: none` under jsdom's synthetic layout.
    fireEvent.click(screen.getByRole('combobox', { name: /^Line/ }));
    const optionText = screen.getAllByRole('option').map((o) => o.textContent);
    expect(optionText).toEqual(['South Western Main Line']);
    expect(screen.queryByText('National Rail lines')).not.toBeInTheDocument();
    await searchSettled();
  });

  describe('custom lines', () => {
    const OWN: SavedLine = {
      id: 'custom-secret-commute-k3x9q2ab',
      name: 'Secret commute',
      sharedBy: null,
      isOwn: true,
      hasNoOperators: false,
    };
    const SHARED: SavedLine = {
      id: 'custom-school-run-aaaa1111',
      name: 'School run',
      sharedBy: 'Alex',
      isOwn: false,
      hasNoOperators: false,
    };
    const LOADED: SavedLinesLoad = { own: [OWN], shared: [SHARED], loggedIn: true };
    const FAILED: SavedLinesLoad = { own: null, shared: null, loggedIn: null };
    const form = (props: Partial<Parameters<typeof IncidentSearchForm>[0]> = {}) => (
      <IncidentSearchForm lines={TEST_LINES} savedLines={LOADED} tocs={TEST_TOCS} {...props} />
    );
    const render = (props: Parameters<typeof form>[0] = {}) => renderWithMantine(form(props));

    it('are listed apart from the built-in lines, and shared ones say whose they are', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: 0 }));
      render();
      openFilters();
      fireEvent.click(screen.getByRole('combobox', { name: /^Line/ }));
      expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
        'Secret commute',
        'School run (Alex)',
        'South Western Main Line',
      ]);
      for (const group of ['Your custom lines', 'Custom lines shared with you', 'National Rail lines']) {
        expect(screen.getByText(group)).toBeInTheDocument();
      }
      await searchSettled();
    });

    it("are searched by id, and the link and the tab title don't name them", async () => {
      fetchMock.mockReturnValue(
        okResponse({
          results: [
            summary({ savedLineMatch: 'places' }),
            summary({ incidentId: '2', summary: 'Disruption to some services', savedLineMatch: 'operator' }),
          ],
          nextCursor: null,
          total: 2,
        }),
      );
      render();
      await searchSettled();
      openFilters();
      fireEvent.click(screen.getByRole('combobox', { name: /^Line/ }));
      fireEvent.click(screen.getByRole('option', { name: 'Secret commute' }));
      await waitFor(() => expect(lastRequestUrl().searchParams.get('line')).toBe(OWN.id));
      await waitFor(() => expect(window.location.search).toMatch(/line=saved-[0-9a-f]{16}/));
      expect(window.location.search).not.toMatch(/secret|commute/i);
      expect(document.title).toMatch(/^Incidents: a custom line/);
      expect(
        screen.getByText(
          'Incidents on your custom line Secret commute, matched by its stations and operators as they are now.',
        ),
      ).toBeInTheDocument();
      expect(await screen.findAllByText("It doesn't name a place on this line, so it may not affect it.")).toHaveLength(
        1,
      );
    });

    it('are restored from a link', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: 0 }));
      render({ initialLine: savedLineKey(SHARED.id) });
      await searchSettled();
      expect(requestUrl(0).searchParams.get('line')).toBe(SHARED.id);
      expect(screen.getByText(/^Incidents on School run, a custom line shared by Alex/)).toBeInTheDocument();
    });

    it("get one answer when they aren't the visitor's, with no request", async () => {
      for (const initialLine of [savedLineKey('custom-theirs'), 'custom-theirs', 'custom-nobodys']) {
        const { container, unmount } = render({ initialLine });
        expect(screen.getByText("Couldn't find that custom line")).toBeInTheDocument();
        expect(container.textContent).not.toMatch(/theirs|nobodys/);
        unmount();
      }
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('get the same answer when the api turns one down', async () => {
      fetchMock.mockReturnValue(refused(400, 'unknown line'));
      render({ initialLine: savedLineKey(SHARED.id) });
      expect(await screen.findByText("Couldn't find that custom line")).toBeInTheDocument();
    });

    it('get the same answer when one goes between two pages', async () => {
      fetchMock
        .mockReturnValueOnce(okResponse({ results: [summary()], nextCursor: 'c1', total: 2 }))
        .mockReturnValueOnce(refused(400, 'unknown line'));
      render({ initialLine: savedLineKey(OWN.id) });
      const more = await screen.findByRole('button', { name: 'Load more' });
      more.focus();
      fireEvent.click(more);
      expect(await screen.findByText("Couldn't find that custom line")).toBeInTheDocument();
      // The button that had the focus has gone.
      await waitFor(() => expect(screen.getByRole('group', { name: 'Results' })).toHaveFocus());
      expect(screen.queryByText(/Incidents on your custom line/)).not.toBeInTheDocument();
    });

    it('keep the focus in the results when "Load more" is pressed the moment it appears', async () => {
      fetchMock
        .mockReturnValueOnce(okResponse({ results: [summary()], nextCursor: 'c1', total: 2 }))
        .mockReturnValueOnce(refused(400, 'unknown line'));
      // Pressed as the button lands, before the effects of that render ran.
      const observer = new MutationObserver(() => {
        const more = screen.queryByRole('button', { name: 'Load more' });
        if (more === null) return;
        observer.disconnect();
        more.focus();
        more.click();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      render({ initialLine: savedLineKey(OWN.id) });
      expect(await screen.findByText("Couldn't find that custom line")).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('group', { name: 'Results' })).toHaveFocus());
    });

    it("don't ask somebody who is logged in to log in", () => {
      const initialLine = savedLineKey('custom-theirs');
      const { unmount } = render({ initialLine });
      expect(screen.getByText(/It may have been deleted/)).not.toHaveTextContent('log in');
      unmount();
      render({ initialLine, savedLines: { own: [], shared: [], loggedIn: false } });
      expect(screen.getByText(/It may have been deleted/)).toHaveTextContent(
        "If it's yours, log in to see it. You can",
      );
    });

    it("aren't blamed for a search the api turned down for something else", async () => {
      fetchMock.mockReturnValue(refused(400, 'q must be at most 200 characters'));
      render({ initialLine: savedLineKey(OWN.id) });
      expect(await screen.findByText('Search failed')).toBeInTheDocument();
      expect(screen.queryByText("Couldn't find that custom line")).not.toBeInTheDocument();
    });

    it('never put their name in the address, even once the line has gone from the list', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [summary()], nextCursor: null, total: 1 }));
      const { rerender } = render({ initialLine: savedLineKey(OWN.id) });
      await searchSettled();
      rerender(inMantine(form({ savedLines: { own: [], shared: [], loggedIn: false } })));
      expect(screen.getByText("Couldn't find that custom line")).toBeInTheDocument();
      fireEvent.change(screen.getByRole('textbox', { name: 'Find an incident' }), { target: { value: 'signal' } });
      await waitFor(() => expect(window.location.search).toContain('q=signal'));
      expect(window.location.search).toContain(`line=${savedLineKey(OWN.id)}`);
      expect(window.location.search).not.toMatch(/custom-|secret|commute/i);

      // Back in the list, it is searched by again.
      rerender(inMantine(form()));
      await waitFor(() => expect(lastRequestUrl().searchParams.get('q')).toBe('signal'));
      expect(lastRequestUrl().searchParams.get('line')).toBe(OWN.id);
    });

    it("stay in use when a later load of them fails, and don't when they have gone", async () => {
      fetchMock.mockReturnValue(okResponse({ results: [summary()], nextCursor: null, total: 1 }));
      const { rerender } = render({ initialLine: savedLineKey(SHARED.id) });
      expect(await screen.findByText('Signal failure at Woking')).toBeInTheDocument();
      rerender(inMantine(form({ lines: null, savedLines: FAILED })));
      expect(screen.getByText('Signal failure at Woking')).toBeInTheDocument();
      expect(screen.getByText(/^Incidents on School run/)).toBeInTheDocument();
      expect(screen.getByText(/South Western Main Line/)).toBeInTheDocument();
      rerender(inMantine(form({ savedLines: { ...LOADED, shared: [] } })));
      expect(screen.getByText("Couldn't find that custom line")).toBeInTheDocument();
    });

    it("say they couldn't be loaded, not found, and are matched to the link once they load", async () => {
      fetchMock.mockReturnValue(okResponse({ results: [summary()], nextCursor: null, total: 1 }));
      const { rerender } = render({ initialLine: savedLineKey(OWN.id), lines: null, savedLines: FAILED });
      expect(screen.getByText("Couldn't load your custom lines")).toBeInTheDocument();
      expect(screen.queryByText("Couldn't find that custom line")).not.toBeInTheDocument();
      expect(screen.getAllByRole('status').map((el) => el.textContent)).toContain(
        "Couldn't load your custom lines. Try again.",
      );
      const again = screen.getByRole('button', { name: 'Try again' });
      again.focus();
      fireEvent.click(again);
      expect(refreshMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();

      // One of the two lists still missing: the line may be on that one.
      rerender(inMantine(form({ savedLines: { own: [], shared: null, loggedIn: null } })));
      expect(screen.getByText("Couldn't load your custom lines")).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();

      rerender(inMantine(form()));
      expect(screen.getByRole('group', { name: 'Results' })).toHaveFocus();
      expect(await screen.findByText('Signal failure at Woking')).toBeInTheDocument();
      expect(requestUrl(0).searchParams.get('line')).toBe(OWN.id);
    });

    it('work with the cause filter, and say what it leaves out', async () => {
      fetchMock.mockReturnValueOnce(okResponse({ results: [summary()], nextCursor: null, total: 1, withoutCause: 2 }));
      const { unmount } = render({ initialLine: savedLineKey(OWN.id), initialCause: 'fire' });
      const status = { ignore: '[role=status]' };
      expect(await screen.findByText('1 incident matches. 2 others have no known cause.', status)).toBeInTheDocument();
      expect(requestUrl(0).searchParams.get('line')).toBe(OWN.id);
      expect(requestUrl(0).searchParams.get('cause')).toBe('fire');
      unmount();

      // Stopped early, so the ones with no known cause aren't all counted.
      fetchMock.mockReturnValueOnce(
        okResponse({ results: [summary()], nextCursor: 'c1', total: null, totalAtLeast: 8 }),
      );
      const early = render({ initialLine: savedLineKey(OWN.id), initialCause: 'fire' });
      expect(
        await screen.findByText('At least 8 incidents match. Others may have no known cause.', status),
      ).toBeInTheDocument();
      early.unmount();

      // Asked for, so nothing is left out.
      fetchMock.mockReturnValueOnce(
        okResponse({ results: [summary()], nextCursor: 'c1', total: null, totalAtLeast: 8 }),
      );
      render({ initialLine: savedLineKey(OWN.id), initialCause: 'fire,none' });
      expect(await screen.findByText('At least 8 incidents match.', status)).toBeInTheDocument();
    });

    it('can be searched again when the api was busy', async () => {
      fetchMock
        .mockReturnValueOnce(refused(503))
        .mockReturnValueOnce(okResponse({ results: [summary()], nextCursor: 'c1', total: 2 }))
        .mockReturnValueOnce(refused(503));
      render({ initialLine: savedLineKey(OWN.id) });
      expect(await screen.findByText("Couldn't search incidents just now")).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('Signal failure at Woking')).toBeInTheDocument();
      expect(requestUrl(1).search).toBe(requestUrl(0).search);

      // A page that was turned away keeps the rows, and its own retry.
      fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
      expect(await screen.findByText("Couldn't load more results. Try again.")).toBeInTheDocument();
      expect(screen.getByText('Signal failure at Woking')).toBeInTheDocument();
    });

    it('say it again when a retry finds the api still busy, and move the focus once one works', async () => {
      fetchMock
        .mockReturnValueOnce(refused(503))
        .mockReturnValueOnce(refused(503))
        .mockReturnValueOnce(okResponse({ results: [summary()], nextCursor: null, total: 1 }));
      render({ initialLine: savedLineKey(OWN.id) });
      const said = () => screen.getAllByRole('status').map((el) => el.textContent);
      const busy = "Couldn't search incidents just now. Try again in a moment.";
      await waitFor(() => expect(said()).toContain(busy));
      // Not also an alert, which would say it twice.
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();

      const again = screen.getByRole('button', { name: 'Try again' });
      again.focus();
      fireEvent.click(again);
      expect(again).toHaveFocus();
      expect(said()).toContain('Searching');
      expect(said()).not.toContain(busy);
      await waitFor(() => expect(said()).toContain(busy));
      expect(again).toHaveFocus();

      fireEvent.click(again);
      expect(await screen.findByText('Signal failure at Woking')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('group', { name: 'Results' })).toHaveFocus());
    });

    it("don't take the focus from a visitor who has moved on from a retry", async () => {
      fetchMock
        .mockReturnValueOnce(refused(503))
        .mockReturnValueOnce(okResponse({ results: [summary()], nextCursor: null, total: 1 }));
      render({ initialLine: savedLineKey(OWN.id) });
      fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
      screen.getByRole('textbox', { name: 'Find an incident' }).focus();
      expect(await screen.findByText('Signal failure at Woking')).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Find an incident' })).toHaveFocus();
    });

    it('give the exact number once every page is in', async () => {
      const page = (ids: string[], nextCursor: string | null, totalAtLeast: number | null) =>
        okResponse({
          results: ids.map((incidentId) => summary({ incidentId, summary: `Incident ${incidentId}` })),
          nextCursor,
          total: null,
          totalAtLeast,
        });
      fetchMock.mockReturnValueOnce(page(['1', '2'], 'c1', 2)).mockReturnValueOnce(page(['3'], null, null));
      render({ initialLine: savedLineKey(OWN.id), initialCause: 'fire' });
      const status = { ignore: '[role=status]' };
      expect(await screen.findByText(/^At least 2 incidents match\./, status)).toBeInTheDocument();
      const more = screen.getByRole('button', { name: 'Load more' });
      more.focus();
      fireEvent.click(more);
      expect(more).toHaveFocus();
      // Those with no known cause were never counted.
      expect(await screen.findByText('3 incidents match. Others may have no known cause.', status)).toBeInTheDocument();
      expect(screen.getByText('1 more incident loaded.')).toBeInTheDocument();
      await waitFor(() => expect(screen.getByText(/^You've reached the end/).closest('[role=status]')).toHaveFocus());
    });

    it('say so when a search stopped before the end of the archive', async () => {
      fetchMock.mockReturnValueOnce(
        okResponse({ results: [summary()], nextCursor: 'c1', total: null, totalAtLeast: 1200 }),
      );
      const { unmount } = render({ initialLine: savedLineKey(OWN.id) });
      expect(
        await screen.findByText(/^At least 1,?200 incidents match\.$/, { ignore: '[role=status]' }),
      ).toBeInTheDocument();
      unmount();
    });

    it('never say nothing was found while there is more to search', async () => {
      const empty = { results: [], total: null };
      fetchMock
        .mockReturnValueOnce(okResponse({ ...empty, nextCursor: 'c1', totalAtLeast: 0 }))
        .mockReturnValueOnce(okResponse({ ...empty, nextCursor: 'c2' }))
        .mockReturnValueOnce(okResponse({ results: [summary()], nextCursor: 'c3', total: null }))
        .mockReturnValueOnce(okResponse({ ...empty, nextCursor: 'c4' }))
        .mockReturnValueOnce(okResponse({ ...empty, nextCursor: null }));
      const { container } = render({ initialLine: savedLineKey(OWN.id), initialCause: 'fire' });
      const lookFurther = async (request: number) => {
        fireEvent.click(await screen.findByRole('button', { name: 'Look further back' }));
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(request));
      };
      const soFar = 'No matches so far. There are older incidents still to check.';
      expect(await screen.findByText(soFar)).toBeInTheDocument();
      expect(container.textContent).not.toMatch(/No incidents match|reached the end/);

      await lookFurther(2);
      expect(await screen.findByText(soFar)).toBeInTheDocument();
      expect(requestUrl(1).searchParams.get('after')).toBe('c1');

      await lookFurther(3);
      expect(await screen.findByText('Signal failure at Woking')).toBeInTheDocument();
      expect(screen.getByText(/^At least 1 incident matches\./, { ignore: '[role=status]' })).toBeInTheDocument();
      expect(container.textContent).not.toMatch(/so far/);

      fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
      expect(
        await screen.findByText('No more matches so far. There are older incidents still to check.'),
      ).toBeInTheDocument();
      await lookFurther(5);
      expect(await screen.findByText(/^You've reached the end/)).toBeInTheDocument();
    });
  });

  it('searches the last 30 days on mount, once, without touching the URL', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
    const replaceState = vi.spyOn(window.history, 'replaceState');
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await searchSettled();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const from = requestUrl(0).searchParams.get('from');
    expect(from).not.toBeNull();
    const daysAgo = Math.round((Date.now() - new Date(from as string).getTime()) / (1000 * 60 * 60 * 24));
    expect(daysAgo).toBeGreaterThanOrEqual(29);
    expect(daysAgo).toBeLessThanOrEqual(31);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(replaceState).not.toHaveBeenCalled();
    replaceState.mockRestore();
  });

  it("keeps a search to the length the api takes, a link's too", async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: 0 }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} initialQuery={'a'.repeat(250)} />);
    await searchSettled();
    expect(screen.getByRole('textbox', { name: 'Find an incident' })).toHaveAttribute('maxlength', '200');
    expect(requestUrl(0).searchParams.get('q')).toHaveLength(200);
  });

  it('searches as the visitor types, sending q, and counts the matches', async () => {
    fetchMock
      .mockReturnValueOnce(okResponse({ results: [], nextCursor: null, total: 0 }))
      .mockReturnValue(okResponse({ results: [summary()], nextCursor: null, total: 1 }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await searchSettled();

    const box = screen.getByRole('textbox', { name: 'Find an incident' });
    fireEvent.change(box, { target: { value: 's' } });
    fireEvent.change(box, { target: { value: 'signal' } });
    await screen.findByText('Signal failure at Woking');
    await searchSettled();

    // One request for the settled text, not one per keystroke.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(lastRequestUrl().searchParams.get('q')).toBe('signal');
    expect(screen.getAllByRole('status').map((el) => el.textContent)).toContain('1 incident matches.');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    await waitFor(() => expect(lastRequestUrl().searchParams.has('q')).toBe(false));
  });

  it('builds a comma-joined operator query parameter from multiple selected operators', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    openFilters();
    // Both options from one dropdown open, queried synchronously -- see the
    // Line dropdown test above.
    fireEvent.click(screen.getByRole('combobox', { name: /^Operator/ }));
    fireEvent.click(screen.getByRole('option', { name: /SW/ }));
    fireEvent.click(screen.getByRole('option', { name: /VT/ }));

    await waitFor(() => expect(lastRequestUrl().searchParams.get('operator')).toBe('SW,VT'));
    expect(screen.getByTestId('list-filter-count')).toHaveTextContent('2');
  });

  // The Line filter's whole point is answering "which railway was this?",
  // and `affectedStations` can never answer it. A result row shows its
  // `affectedLines` by catalogue NAME, falling back to the raw id for a
  // line the catalogue no longer lists.
  it('labels a result row with its affected lines, by name where the catalogue knows them', async () => {
    fetchMock.mockReturnValue(
      okResponse({
        results: [summary({ incidentId: '1', affectedLines: ['south-western', 'retired-line'] })],
        nextCursor: null,
        total: null,
      }),
    );
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Signal failure at Woking');

    const list = document.querySelector('[data-incident-results]') as HTMLElement;
    expect(list.textContent).toContain('South Western Main Line');
    expect(list.textContent).toContain('retired-line');
    // Plain dimmed text, not a pill per line: a row carries at most two badges.
    expect(within(list).queryAllByTitle('Affected line')).toHaveLength(0);
  });

  it('collapses a long affected-lines list into a "+N more" badge', async () => {
    fetchMock.mockReturnValue(
      okResponse({
        results: [
          summary({
            incidentId: '1',
            affectedLines: ['line-1', 'line-2', 'line-3', 'line-4', 'line-5', 'line-6'],
          }),
        ],
        nextCursor: null,
        total: null,
      }),
    );
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Signal failure at Woking');

    const list = document.querySelector('[data-incident-results]') as HTMLElement;
    expect(list.textContent).toContain('line-4');
    expect(list.textContent).toContain('+2 more');
    expect(list.textContent).not.toContain('line-5');
  });

  it('sends London-day bounds for custom dates (FE-5)', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await searchSettled();
    openFilters();
    fireEvent.click(screen.getByRole('radio', { name: 'Custom dates' }));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-05-10' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09-15' } });

    // 15 Sep is in BST, so the London day ends at 22:59:59.999Z.
    await waitFor(() => expect(lastRequestUrl().searchParams.get('to')).toBe('2026-09-15T22:59:59.999Z'));
    expect(lastRequestUrl().searchParams.get('from')).toBe('2026-05-09T23:00:00.000Z');
  });

  it('keeps the original filters on a "Load more" request, ignoring a filter change made afterward', async () => {
    let resolveLive!: (response: Response) => void;
    fetchMock
      .mockReturnValueOnce(
        okResponse({
          results: [summary({ incidentId: '1' })],
          nextCursor: 'cursor-a',
          total: null,
        }),
      )
      // The live search the filter change below sets off: held open, so the
      // rows on screen are still page 1 of the first search.
      .mockReturnValueOnce(new Promise<Response>((resolve) => (resolveLive = resolve)))
      .mockReturnValueOnce(okResponse({ results: [summary({ incidentId: '2' })], nextCursor: null, total: null }));

    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Signal failure at Woking');
    openFilters();
    fireEvent.change(screen.getByLabelText('Minimum'), { target: { value: '4' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(requestUrl(2).searchParams.has('priority_min')).toBe(false);
    expect(requestUrl(2).searchParams.get('after')).toBe('cursor-a');
    resolveLive({ ok: true, status: 200, json: () => Promise.resolve({ results: [], nextCursor: null }) } as Response);
    await searchSettled();
  });

  it('"Load more" appends rows rather than replacing them, and disappears once nextCursor is null', async () => {
    fetchMock
      .mockReturnValueOnce(okResponse({ results: [summary({ incidentId: '1' })], nextCursor: 'cursor-a', total: 2 }))
      .mockReturnValueOnce(okResponse({ results: [summary({ incidentId: '2' })], nextCursor: null, total: null }));

    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Signal failure at Woking');
    expect(screen.getAllByText('Signal failure at Woking')).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(screen.getAllByText('Signal failure at Woking')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    // The later page's `total: null` doesn't wipe the first page's count.
    openFilters();
    expect(screen.getByRole('button', { name: 'Show 2 incidents' })).toBeInTheDocument();

    const list = document.querySelector('[data-incident-results]') as HTMLElement;
    for (const row of screen.getAllByText('Signal failure at Woking')) {
      expect(list.contains(row)).toBe(true);
    }
  });

  it('picks Ended in the Status filter and writes state=ended to both the request and the URL', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await searchSettled();
    openFilters();
    fireEvent.click(screen.getByRole('radio', { name: 'Ended' }));

    await waitFor(() => expect(lastRequestUrl().searchParams.get('state')).toBe('ended'));
    await waitFor(() => expect(window.location.search).toContain('state=ended'));
    expect(replaceMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it('picks Upcoming in the Status filter and writes state=upcoming to both the request and the URL', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await searchSettled();
    openFilters();
    fireEvent.click(screen.getByRole('radio', { name: 'Upcoming' }));

    await waitFor(() => expect(lastRequestUrl().searchParams.get('state')).toBe('upcoming'));
    await waitFor(() => expect(window.location.search).toContain('state=upcoming'));
  });

  it('filters by cause, in the request and the URL, and says how many have none', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: 8, withoutCause: 12 }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} initialCause="fire,gremlins" />);
    await searchSettled();
    expect(requestUrl(0).searchParams.get('cause')).toBe('fire');
    expect(screen.getByRole('status')).toHaveTextContent('8 incidents match. 12 others have no known cause.');

    openFilters();
    fireEvent.click(screen.getByRole('combobox', { name: 'Cause' }));
    fireEvent.click(await screen.findByRole('option', { name: 'No known cause' }));
    await waitFor(() => expect(lastRequestUrl().searchParams.get('cause')).toBe('fire,none'));
    await waitFor(() => expect(new URLSearchParams(window.location.search).get('cause')).toBe('fire,none'));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/^8 incidents match\.$/));

    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    await waitFor(() => expect(lastRequestUrl().searchParams.has('cause')).toBe(false));
  });

  it("gives a row's cause, and nothing where it isn't known", async () => {
    fetchMock.mockReturnValue(
      okResponse({
        results: [summary({ incidentId: '1', cause: 'signal_failure' }), summary({ incidentId: '2' })],
        nextCursor: null,
        total: 2,
      }),
    );
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    expect(await screen.findAllByText(/^Cause: /)).toHaveLength(1);
    expect(screen.getByText('Cause: Signal or communications fault')).toBeInTheDocument();
  });

  it('restores Upcoming from ?state=upcoming', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} initialState="upcoming" />);
    await waitFor(() => expect(lastRequestUrl().searchParams.get('state')).toBe('upcoming'));
  });

  // 2026-10-20: the row's badge is the api's `state`, so planned work that
  // hasn't started reads "Upcoming", not "Active".
  it("badges each row by the api's state, saying when an upcoming one starts", async () => {
    fetchMock.mockReturnValue(
      okResponse({
        results: [
          summary({
            incidentId: 'u',
            summary: 'Buses on Sunday',
            isPlanned: true,
            state: 'upcoming',
            startsAt: '2026-10-24T23:00:00+00:00',
            validityEndedAt: null,
          }),
          summary({
            incidentId: 'p',
            summary: 'Last weekend',
            isPlanned: true,
            state: 'ended',
            startsAt: null,
            validityEndedAt: '2026-10-18T22:59:00+00:00',
          }),
          summary({
            incidentId: 'a',
            summary: 'Signal failure',
            state: 'active',
            startsAt: null,
            validityEndedAt: null,
          }),
        ],
        nextCursor: null,
        total: null,
      }),
    );
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Buses on Sunday');

    const states = Array.from(document.querySelectorAll('[data-incident-state]')).map((el) =>
      el.getAttribute('data-incident-state'),
    );
    expect(states).toEqual(['upcoming', 'ended', 'active']);
    expect(document.querySelector('[data-incident-state="upcoming"]')).toHaveAttribute(
      'title',
      'Not in effect yet: starts 25 Oct 2026, 00:00',
    );
    expect(document.querySelector('[data-incident-state="ended"]')).toHaveAttribute(
      'title',
      'Its validity period ended 18 Oct 2026, 23:59',
    );
  });

  it('badges each row Active, Ended or Cleared, saying when an ended one was last listed', async () => {
    fetchMock.mockReturnValue(
      okResponse({
        results: [
          summary({ incidentId: 'a', summary: 'Still listed' }),
          summary({
            incidentId: 'e',
            summary: 'Purged overnight',
            sourceRemovedAt: '2026-10-05T22:55:00+00:00',
            state: 'ended',
          }),
          summary({ incidentId: 'c', summary: 'Cleared by RDM', isCleared: true, state: 'cleared' }),
        ],
        nextCursor: null,
        total: null,
      }),
    );
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Purged overnight');

    const states = Array.from(document.querySelectorAll('[data-incident-state]')).map((el) =>
      el.getAttribute('data-incident-state'),
    );
    expect(states).toEqual(['active', 'ended', 'cleared']);
    expect(document.querySelector('[data-incident-state="ended"]')).toHaveAttribute(
      'title',
      'No longer listed by the source since 5 Oct 2026, 23:55',
    );
  });

  // Regression guard for the archive being hard-clipped at a fixed height
  // (a `<ScrollArea mah={520}>` whose viewport never scrolled). jsdom does
  // no layout, so this asserts the structure instead: no Mantine scroll
  // viewport and no pinned height between the list and the form's root.
  it('renders the results list in the page flow, with no fixed-height or scroll-container ancestor', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [summary({ incidentId: '1' })], nextCursor: null, total: null }));
    const { container } = renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Signal failure at Woking');

    const list = document.querySelector('[data-incident-results]') as HTMLElement;
    for (let node: HTMLElement | null = list; node !== null && node !== container; node = node.parentElement) {
      expect(node.hasAttribute('data-scrollarea-viewport')).toBe(false);
      expect(node.style.maxHeight).toBe('');
      expect(node.style.height).toBe('');
      expect(node.style.overflow).not.toBe('hidden');
      expect(node.style.overflowY).not.toBe('hidden');
    }
    const header = screen.getByText('Signal failure at Woking').closest('a')?.parentElement as HTMLElement;
    expect(header).toHaveClass('incidentRow__head');
    expect(screen.getByText(/2026/)).toHaveClass('ds-nowrap');
  });

  it('says the end has been reached once the last page is in, rather than just dropping the button', async () => {
    fetchMock
      .mockReturnValueOnce(
        okResponse({
          results: [summary({ incidentId: '1' })],
          nextCursor: 'cursor-a',
          total: null,
        }),
      )
      .mockReturnValueOnce(okResponse({ results: [summary({ incidentId: '2' })], nextCursor: null, total: null }));

    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Signal failure at Woking');
    expect(screen.queryByText(/You've reached the end/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(
      await screen.findByText("You've reached the end. No more incidents match these filters."),
    ).toBeInTheDocument();
  });

  it('does not claim the end of results when a "Load more" page fails -- it reports the failure and keeps the retry', async () => {
    fetchMock
      .mockReturnValueOnce(
        okResponse({
          results: [summary({ incidentId: '1' })],
          nextCursor: 'cursor-a',
          total: null,
        }),
      )
      .mockReturnValueOnce(errorResponse());

    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Signal failure at Woking');
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));

    expect(await screen.findByText("Couldn't load more results. Try again.")).toBeInTheDocument();
    expect(screen.queryByText(/You've reached the end/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled();

    fetchMock.mockReturnValueOnce(
      okResponse({ results: [summary({ incidentId: '2' })], nextCursor: null, total: null }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(screen.getAllByText('Signal failure at Woking')).toHaveLength(2));
    expect(requestUrl(2).searchParams.get('after')).toBe('cursor-a');
    expect(screen.queryByText("Couldn't load more results. Try again.")).not.toBeInTheDocument();
  });

  it('reports a "Load more" whose fetch throws the same way it reports a non-2xx', async () => {
    fetchMock
      .mockReturnValueOnce(
        okResponse({
          results: [summary({ incidentId: '1' })],
          nextCursor: 'cursor-a',
          total: null,
        }),
      )
      // Lazily: a `Promise.reject` built at setup time is unhandled until used.
      .mockImplementationOnce(() => Promise.reject(new Error('network down')));

    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Signal failure at Woking');
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    expect(await screen.findByText("Couldn't load more results. Try again.")).toBeInTheDocument();
  });

  it('discards a "Load more" page that lands after a fresh search has already replaced the results', async () => {
    let resolvePageTwo!: (response: Response) => void;
    fetchMock
      .mockReturnValueOnce(
        okResponse({
          results: [summary({ incidentId: '1' })],
          nextCursor: 'cursor-a',
          total: null,
        }),
      )
      .mockReturnValueOnce(new Promise<Response>((resolve) => (resolvePageTwo = resolve)))
      .mockReturnValueOnce(
        okResponse({
          results: [summary({ incidentId: '9', summary: 'Points failure at Woking' })],
          nextCursor: null,
          total: null,
        }),
      );

    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Signal failure at Woking');
    fireEvent.click(screen.getByRole('button', { name: 'Load more' })); // page 2 of search 1
    fireEvent.change(screen.getByRole('textbox', { name: 'Find an incident' }), { target: { value: 'points' } });
    await screen.findByText('Points failure at Woking');

    resolvePageTwo({
      ok: true,
      status: 200,
      json: () =>
        Promise.resolve({
          results: [summary({ incidentId: '2', summary: 'Trespass incident at Woking' })],
          nextCursor: 'cursor-b',
        }),
    } as unknown as Response);

    await waitFor(() =>
      expect(screen.getByText("You've reached the end. No more incidents match these filters.")).toBeInTheDocument(),
    );
    expect(screen.queryByText('Trespass incident at Woking')).not.toBeInTheDocument();
  });

  it('never lets a slow, superseded search land over a newer one', async () => {
    let resolveSlow!: (response: Response) => void;
    fetchMock
      .mockReturnValueOnce(okResponse({ results: [], nextCursor: null, total: null }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => (resolveSlow = resolve)))
      .mockReturnValueOnce(
        okResponse({
          results: [summary({ summary: 'Newer search' })],
          nextCursor: null,
          total: null,
        }),
      );
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await searchSettled();
    const box = screen.getByRole('textbox', { name: 'Find an incident' });
    fireEvent.change(box, { target: { value: 'old' } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    fireEvent.change(box, { target: { value: 'newer' } });
    await screen.findByText('Newer search');
    resolveSlow({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ results: [summary({ summary: 'Old search' })], nextCursor: null }),
    } as unknown as Response);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('Old search')).not.toBeInTheDocument();
    // The superseded request was aborted.
    expect((fetchMock.mock.calls[1]![1] as RequestInit).signal?.aborted).toBe(true);
  });

  it('renders the empty-results message, not a blank screen', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('No incidents match these filters.');
    expect(screen.queryByText(/You've reached the end/)).not.toBeInTheDocument();
  });

  it('renders an error message on a failed search, not a thrown error', async () => {
    fetchMock.mockReturnValue(errorResponse());
    renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
    await screen.findByText('Search failed');
    await searchSettled();
  });

  it('Clear filters goes back to the last 30 days and nothing else set', async () => {
    fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: 0 }));
    renderWithMantine(
      <IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} initialOperator="SW" initialPeriod="all" />,
    );
    await searchSettled();
    expect(screen.getByTestId('list-filter-count')).toHaveTextContent('2');
    openFilters();
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Filters' })).getByRole('button', { name: 'Clear filters' }),
    );
    expect(screen.getByRole('radio', { name: '30 days' })).toBeChecked();
    expect(screen.queryByTestId('list-filter-count')).not.toBeInTheDocument();
    await waitFor(() => expect(lastRequestUrl().searchParams.has('operator')).toBe(false));
  });

  describe('the Period, Type and Status controls', () => {
    it('defaults to the 30-day preset, with the date pickers hidden', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
      await searchSettled();
      openFilters();
      expect(screen.getByRole('radiogroup', { name: 'Period' })).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: '30 days' })).toBeChecked();
      expect(screen.queryByLabelText('From')).not.toBeInTheDocument();
      expect(screen.getByRole('radiogroup', { name: 'Type' })).toBeInTheDocument();
      expect(screen.getByRole('radiogroup', { name: 'Status' })).toBeInTheDocument();
    });

    it('shows Custom dates as selected when initial filters supply an explicit from date', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} initialFrom="2026-08-01T00:00:00Z" />);
      await searchSettled();
      openFilters();
      expect(screen.getByRole('radio', { name: 'Custom dates' })).toBeChecked();
      expect(screen.getByLabelText<HTMLInputElement>('From').value).toBe('2026-08-01');
    });
  });

  describe('the Priority range control (review §2.14)', () => {
    it('states the raw-feed caveat once, with accessible Minimum/Maximum fields', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
      await searchSettled();
      openFilters();
      expect(screen.getByText('Priority range')).toBeInTheDocument();
      expect(screen.getAllByText(/no documented meaning/i)).toHaveLength(1);
      expect(screen.getByLabelText('Minimum')).toBeInTheDocument();
      expect(screen.getByLabelText('Maximum')).toBeInTheDocument();
    });

    it('shows the min/max error once, and does not search an inverted range', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
      await searchSettled();
      openFilters();
      fireEvent.change(screen.getByLabelText('Maximum'), { target: { value: '5' } });
      await waitFor(() => expect(lastRequestUrl().searchParams.get('priority_max')).toBe('5'));
      const calls = fetchMock.mock.calls.length;
      fireEvent.change(screen.getByLabelText('Minimum'), { target: { value: '10' } });
      expect(screen.getByText('Minimum must not exceed maximum')).toBeInTheDocument();
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(fetchMock).toHaveBeenCalledTimes(calls);
    });
  });

  // docs/superpowers/specs/2026-09-22-train-search-state-persistence-design.md:
  // following a result and pressing Back must restore the search. The URL is
  // written with `history.replaceState` (debounced), never `router.replace`,
  // which re-ran the page's server render (refetching every line and
  // operator) on each change.
  describe('URL state', () => {
    it('writes the filters to the URL with replaceState, never the router', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
      await searchSettled();
      openFilters();
      fireEvent.click(screen.getByRole('radio', { name: 'All time' }));
      fireEvent.change(screen.getByLabelText('Minimum'), { target: { value: '2' } });
      fireEvent.change(screen.getByRole('textbox', { name: 'Find an incident' }), { target: { value: 'signal' } });

      await waitFor(() => expect(window.location.search).toBe('?q=signal&priority_min=2&period=all'));
      expect(replaceMock).not.toHaveBeenCalled();
      expect(pushMock).not.toHaveBeenCalled();
      // `period` is a URL-only marker: the api never sees it.
      await waitFor(() => expect(lastRequestUrl().searchParams.get('priority_min')).toBe('2'));
      expect(lastRequestUrl().searchParams.has('period')).toBe(false);
      expect(lastRequestUrl().searchParams.has('from')).toBe(false);
    });

    it('writes a preset as period, and the 30-day default as nothing', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} initialOperator="SW" />);
      await searchSettled();
      openFilters();
      fireEvent.click(screen.getByRole('radio', { name: '7 days' }));
      await waitFor(() => expect(window.location.search).toBe('?operator=SW&period=7d'));
      fireEvent.click(screen.getByRole('radio', { name: '30 days' }));
      await waitFor(() => expect(window.location.search).toBe('?operator=SW'));
    });

    it('keeps params it does not own', async () => {
      window.history.replaceState(null, '', '/incidents?utm=x');
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} />);
      await searchSettled();
      fireEvent.change(screen.getByRole('textbox', { name: 'Find an incident' }), { target: { value: 'flood' } });
      await waitFor(() => expect(window.location.search).toBe('?utm=x&q=flood'));
    });

    it('restores the search, Type, Status and priority range from initial props, and searches with them once', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(
        <IncidentSearchForm
          lines={TEST_LINES}
          tocs={TEST_TOCS}
          initialQuery="signal"
          initialFrom="2026-08-01T00:00:00Z"
          initialPlanned="true"
          initialCleared="false"
          initialPriorityMin="2"
          initialPriorityMax="8"
        />,
      );
      await searchSettled();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const url = requestUrl(0);
      expect(url.searchParams.get('q')).toBe('signal');
      // 00:00Z on 1 Aug is 01:00 London, so the London day starts at 23:00Z
      // the day before (FE-5).
      expect(url.searchParams.get('from')).toBe('2026-07-31T23:00:00.000Z');
      expect(url.searchParams.get('planned')).toBe('true');
      // The legacy `cleared=false` restores Active, sent as `state=active`.
      expect(url.searchParams.get('state')).toBe('active');
      expect(url.searchParams.has('cleared')).toBe(false);
      expect(url.searchParams.get('priority_min')).toBe('2');
      expect(url.searchParams.get('priority_max')).toBe('8');

      expect(screen.getByRole('textbox', { name: 'Find an incident' })).toHaveValue('signal');
      openFilters();
      expect(screen.getByRole('radio', { name: 'Planned work' })).toBeChecked();
      expect(screen.getByRole('radio', { name: 'Active' })).toBeChecked();
    });

    it('restores Ended from initialState, which wins over a legacy initialCleared', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(
        <IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} initialState="ended" initialCleared="true" />,
      );
      await searchSettled();
      expect(requestUrl(0).searchParams.get('state')).toBe('ended');
    });

    it('ignores an unknown initialState and unparseable priorities rather than sending them', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(
        <IncidentSearchForm
          lines={TEST_LINES}
          tocs={TEST_TOCS}
          initialState="gone"
          initialPriorityMin="not-a-number"
          initialPriorityMax="Infinity"
        />,
      );
      await searchSettled();
      const url = requestUrl(0);
      expect(url.searchParams.has('state')).toBe(false);
      expect(url.searchParams.has('priority_min')).toBe(false);
      expect(url.searchParams.has('priority_max')).toBe(false);
    });

    it.each([
      ['all', null],
      ['7d', 7],
      ['90d', 90],
    ] as const)('restores period=%s', async (period, days) => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(<IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} initialPeriod={period} />);
      await searchSettled();
      const from = requestUrl(0).searchParams.get('from');
      if (days === null) {
        expect(from).toBeNull();
      } else {
        const daysAgo = Math.round((Date.now() - new Date(from as string).getTime()) / (1000 * 60 * 60 * 24));
        expect(Math.abs(daysAgo - days)).toBeLessThanOrEqual(1);
      }
      expect(requestUrl(0).searchParams.has('to')).toBe(false);
    });

    it('restores custom dates with no lower bound from period=custom', async () => {
      fetchMock.mockReturnValue(okResponse({ results: [], nextCursor: null, total: null }));
      renderWithMantine(
        <IncidentSearchForm lines={TEST_LINES} tocs={TEST_TOCS} initialPeriod="custom" initialTo="2026-09-15" />,
      );
      await searchSettled();
      expect(requestUrl(0).searchParams.has('from')).toBe(false);
      expect(requestUrl(0).searchParams.get('to')).toBe('2026-09-15T22:59:59.999Z');
    });
  });
});
