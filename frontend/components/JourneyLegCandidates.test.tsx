import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { JourneyLegCandidates } from './JourneyLegCandidates';
import { UsualTrainProvider } from './UsualTrainContext';
import { resetEarlierSupport } from '@/lib/candidatesEarlier';

// `LoginPromptModal`'s own `LoginButtonLink` calls `useLoginHref()`, which
// calls `usePathname()`/`useSearchParams()` -- same stub `PinToggle.test.tsx`/
// `NotificationsToggle.test.tsx` use for the same reason (these throw
// outside a real Next.js App Router tree). Only exercised once a test
// actually drives this component into its `needsLogin` state below.
vi.mock('next/navigation', () => ({
  usePathname: () => '/journeys/1',
  useSearchParams: () => new URLSearchParams(''),
}));

// A BTH -> SWI leg riding two Bristol -> London Paddington services: the
// leg's own two ends (`legOriginCrs`/`legDestinationCrs`) are neither of
// the train's (`originCrs`/`destinationCrs`), which is exactly the shape
// that made every row read identically before the 2026-09-22 review's C4.
// `operator` is deliberately split `null`/real across the two fixture rows
// (rather than both the same), so a single render of this fixture already
// covers "renders when present" and "omits when absent" without needing a
// dedicated one-off response -- `null` on the first row also keeps every
// pre-existing test below that asserts row 1's exact subtitle text
// ('Train C11052 · BRI to PAD') true unchanged.
const CANDIDATES_FIXTURE = {
  results: [
    {
      uid: 'C11052',
      scheduled: '10:32',
      destinationCrs: 'PAD',
      originCrs: 'BRI',
      destinationArrival: '12:05',
      legOriginCrs: 'BTH',
      legDestinationCrs: 'SWI',
      legDestinationArrival: '11:08',
      legDestinationArrivalDayOffset: 0,
      dayOffset: 0,
      operator: null,
    },
    {
      uid: 'C11099',
      scheduled: '11:02',
      destinationCrs: 'PAD',
      originCrs: 'BRI',
      destinationArrival: '12:35',
      legOriginCrs: 'BTH',
      legDestinationCrs: 'SWI',
      legDestinationArrival: '11:38',
      legDestinationArrivalDayOffset: 0,
      dayOffset: 0,
      operator: 'GW',
    },
  ],
  nextCursor: null,
};

// A small, fixed TOC dataset backing the Operator field's own suggestion
// dropdown -- real `searchTocs`/`useSuggestions` plumbing is exercised here
// (not mocked away), since the point of the (c) tests below is to prove
// THIS component wires that shared plumbing correctly, not to re-test
// `searchTocs`'s own server-side matching (that's `TrackTrainForm.test.tsx`'s
// job, per its own `matchesOperator`/suggestion tests).
const TEST_TOCS = [{ code: 'GW', name: 'Great Western Railway' }];

/** A row's link name starts with its time and the train's destination
 * ("10:32 to PAD"), the visually hidden "to" included. */
function rowName(time: string, destination: string): RegExp {
  return new RegExp(`^${time} to ${destination}\\b`);
}

/** Routes a mocked `fetch` by URL/method, the same shape
 * `TrackThisTrainButton.test.tsx`'s own `mockFetchByUrl` helper uses: the
 * candidates GET and the train-pick POST are configured independently so a
 * test can make either one fail/succeed without the other. */
function mockFetchByUrl(
  options: {
    candidates?: () => Response | Promise<Response>;
    train?: () => Response | Promise<Response>;
  } = {},
) {
  const {
    candidates = () => new Response(JSON.stringify(CANDIDATES_FIXTURE), { status: 200 }),
    train = () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
  } = options;
  return vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (/\/api\/Journeys\/\d+\/legs\/\d+\/train$/.test(url) && init?.method === 'POST') {
      return Promise.resolve(train());
    }
    // Matches with OR without a `?operator=...` query string -- every test
    // in this file that doesn't type into the Operator field never commits
    // a non-empty `committedOperator`, so its fetch stays queryless exactly
    // as before; the ones that do type are the only callers that
    // ever hit the `?` branch.
    if (/\/api\/Journeys\/\d+\/legs\/\d+\/candidates(\?.*)?$/.test(url)) {
      return Promise.resolve(candidates());
    }
    // The Operator field's own suggestion lookup (`useSuggestions` ->
    // `searchTocs`) -- only ever called once a test actually types into
    // that field; every other test's `operator` state stays empty, which
    // `useSuggestions` itself short-circuits before ever calling `fetch`.
    if (url.startsWith('/api/tocs?')) {
      const q = new URL(url, 'http://localhost').searchParams.get('q') ?? '';
      const matches = TEST_TOCS.filter(
        (t) => t.code.toLowerCase().includes(q.toLowerCase()) || t.name.toLowerCase().includes(q.toLowerCase()),
      );
      return Promise.resolve(new Response(JSON.stringify(matches), { status: 200 }));
    }
    throw new Error(`unexpected fetch for ${url}`);
  });
}

describe('JourneyLegCandidates', () => {
  const onPicked = vi.fn();

  beforeEach(() => {
    onPicked.mockClear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows a loading state while the candidates request is in flight', async () => {
    let resolveCandidates: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      resolveCandidates = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => pending),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    expect(screen.getByText('Searching for candidate trains')).toBeInTheDocument();

    // Let the pending fetch settle within `act` so no state update leaks
    // past the end of the test.
    resolveCandidates(new Response(JSON.stringify({ results: [], nextCursor: null }), { status: 200 }));
    await screen.findByText(/No scheduled trains match this window\./);
  });

  // Regression: the train's own route in the dimmed subtitle used to show
  // ONLY the bare `destinationCrs` code -- the backend now resolves a
  // `destinationName` alongside it (`render::calling_point_departure_json`,
  // threaded through `leg_candidate_json`), and this row must prefer the
  // name when one resolved. `CANDIDATES_FIXTURE`'s own rows have no
  // `destinationName`, so this uses a dedicated response rather than
  // mutating the shared fixture every other test in this file also relies
  // on for its exact 'Train C11052 · BRI to PAD' text.
  it('prefers destinationName over the bare destinationCrs in the train route subtitle', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () =>
          new Response(
            JSON.stringify({
              results: [{ ...CANDIDATES_FIXTURE.results[0], destinationName: 'London Paddington' }],
              nextCursor: null,
            }),
            { status: 200 },
          ),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const link = await screen.findByRole('link', { name: rowName('10:32', 'London Paddington') });
    expect(link.closest('li')).toHaveTextContent('Train C11052 · From BRI');
  });

  it("leads each row with the traveller's own leg times, not the train's route", async () => {
    vi.stubGlobal('fetch', mockFetchByUrl());
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    // The leg's departure from the boarding station, and its arrival at the
    // traveller's own destination -- not the train's terminus (12:05).
    const first = (await screen.findByRole('link', { name: rowName('10:32', 'PAD') })).closest('li') as HTMLElement;
    expect(first).toHaveTextContent('arriving at 11:08');
    expect(first).not.toHaveTextContent('12:05');
    const second = screen.getByRole('link', { name: rowName('11:02', 'PAD') }).closest('li') as HTMLElement;
    expect(second).toHaveTextContent('arriving at 11:38');
    // The train's own identity and origin survive as dimmed secondary
    // text -- useful context, no longer the whole row.
    expect(screen.getAllByText('Train C11052 · From BRI')).toHaveLength(1);
    // No live state from this backend yet.
    expect(first).toHaveTextContent('Scheduled');
  });

  // The list's own intro line, separate from the per-row leg-times above.
  it('names the match count and says the pick can still be changed', async () => {
    vi.stubGlobal('fetch', mockFetchByUrl());
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    expect(
      await screen.findByText("2 trains match your search. Pick the one you'll be on. You can change it later."),
    ).toBeInTheDocument();
  });

  it('singularizes the match count for exactly one candidate', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () =>
          new Response(JSON.stringify({ results: [CANDIDATES_FIXTURE.results[0]], nextCursor: null }), {
            status: 200,
          }),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    expect(
      await screen.findByText("1 train matches your search. Pick the one you'll be on. You can change it later."),
    ).toBeInTheDocument();
  });

  it('puts the usual train first on its own, opened from the pick reminder', async () => {
    vi.stubGlobal('fetch', mockFetchByUrl());
    renderWithMantine(
      <UsualTrainProvider usual={{ 2: 'C11099' }}>
        <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />
      </UsualTrainProvider>,
    );
    const usual = await screen.findByRole('list', { name: 'Your usual train' });
    expect(within(usual).getByRole('button', { name: /^Track this train: 11:02/ })).toBeInTheDocument();
    expect(within(usual).getAllByRole('button')).toHaveLength(1);
    const others = screen.getByRole('list', { name: 'Other trains' });
    expect(within(others).getByRole('button', { name: /^Track this train: 10:32/ })).toBeInTheDocument();
    expect(within(others).queryByRole('button', { name: /11:02/ })).not.toBeInTheDocument();
  });

  it('lists the trains as before when the usual train is not among them', async () => {
    vi.stubGlobal('fetch', mockFetchByUrl());
    renderWithMantine(
      <UsualTrainProvider usual={{ 2: 'C99999' }}>
        <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />
      </UsualTrainProvider>,
    );
    expect(await screen.findByRole('list', { name: 'Candidate trains' })).toBeInTheDocument();
    expect(screen.queryByText('Your usual train')).not.toBeInTheDocument();
  });

  it('gives every "Track this train" button its own accessible name', async () => {
    vi.stubGlobal('fetch', mockFetchByUrl());
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    // The pre-fix state: two buttons, both named exactly "Track this
    // train", indistinguishable in a screen reader's control list.
    expect(await screen.findAllByRole('button', { name: /^Track this train/ })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Track this train: 10:32 to PAD, arriving 11:08' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Track this train: 11:02 to PAD, arriving 11:38' })).toBeInTheDocument();
    // Label-in-Name (WCAG 2.5.3): the accessible name still CONTAINS the
    // visible label.
    expect(screen.getAllByText('Track this train')).toHaveLength(2);
  });

  it("links each row to the train's page, with the pick button beside the link rather than in it", async () => {
    vi.stubGlobal('fetch', mockFetchByUrl());
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const link = await screen.findByRole('link', { name: rowName('10:32', 'PAD') });
    expect(link).toHaveAttribute('href', '/train/C11052/2026-09-22');
    const button = screen.getByRole('button', { name: /^Track this train: 10:32/ });
    expect(button.closest('a')).toBeNull();
    expect(link.closest('li')).toContainElement(button);
  });

  it('omits the arrival rather than guessing when the schedule has none for the leg destination', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () =>
          new Response(
            JSON.stringify({
              results: [
                {
                  ...CANDIDATES_FIXTURE.results[0],
                  legDestinationArrival: null,
                },
              ],
              nextCursor: null,
            }),
            { status: 200 },
          ),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const row = (await screen.findByRole('link', { name: rowName('10:32', 'PAD') })).closest('li') as HTMLElement;
    // Never the train's terminus arrival standing in for the leg's own.
    expect(row).not.toHaveTextContent('12:05');
    expect(row).not.toHaveTextContent('arriving');
    expect(screen.getByRole('button', { name: 'Track this train: 10:32 to PAD' })).toBeInTheDocument();
  });

  it('shows a late train as late with its expected times, beside the booked ones', async () => {
    const live = { status: 'en_route', delayMinutes: 12, delayProvisional: false, cancelled: false };
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () =>
          new Response(JSON.stringify({ results: [{ ...CANDIDATES_FIXTURE.results[0], live }], nextCursor: null }), {
            status: 200,
          }),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const row = (await screen.findByRole('link', { name: rowName('10:32', 'PAD') })).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('12 min late');
    expect(row).toHaveTextContent('Expected 10:44, arriving 11:20');
    expect(screen.getByRole('button', { name: /^Track this train/ })).toBeEnabled();
  });

  it('marks a cancelled train and does not offer to track it', async () => {
    const live = { status: 'cancelled', delayMinutes: null, delayProvisional: false, cancelled: true };
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () =>
          new Response(JSON.stringify({ results: [{ ...CANDIDATES_FIXTURE.results[0], live }], nextCursor: null }), {
            status: 200,
          }),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const row = (await screen.findByRole('link', { name: rowName('10:32', 'PAD') })).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('Cancelled');
    expect(row).not.toHaveTextContent('Expected');
    expect(screen.getByRole('button', { name: /^Track this train/ })).toBeDisabled();
  });

  it('hedges a predicted late start, apart from any expected time', async () => {
    const predictedStart = {
      lateMinutes: 9,
      confidence: 'high',
      basis: 'previous-working',
      computedAt: '2026-09-22T09:00:00Z',
      previousWorking: { trainUid: 'C00001', serviceDate: '2026-09-22', delayMinutes: 20 },
    };
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () =>
          new Response(
            JSON.stringify({
              results: [{ ...CANDIDATES_FIXTURE.results[0], live: null, predictedStart }],
              nextCursor: null,
            }),
            { status: 200 },
          ),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const row = (await screen.findByRole('link', { name: rowName('10:32', 'PAD') })).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('Might start about 9 min late: the train working this service is running behind');
    expect(row).toHaveTextContent('Scheduled');
    expect(row).not.toHaveTextContent('Expected');
  });

  it('keeps a row with no live state as it was: scheduled, no expected times', async () => {
    vi.stubGlobal('fetch', mockFetchByUrl());
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const row = (await screen.findByRole('link', { name: rowName('10:32', 'PAD') })).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('Scheduled');
    expect(row).not.toHaveTextContent('Expected');
  });

  it('says so when the leg arrives the next day', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () =>
          new Response(
            JSON.stringify({
              results: [
                {
                  ...CANDIDATES_FIXTURE.results[0],
                  scheduled: '23:40',
                  legDestinationArrival: '02:15',
                  legDestinationArrivalDayOffset: 1,
                  dayOffset: 0,
                },
              ],
              nextCursor: null,
            }),
            { status: 200 },
          ),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const row = (await screen.findByRole('link', { name: rowName('23:40', 'PAD') })).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('arriving at 02:15+1 (next day)');
    expect(within(row).getByText('+1')).toHaveAttribute('aria-hidden', 'true');
    expect(
      screen.getByRole('button', { name: 'Track this train: 23:40 to PAD, arriving 02:15 (next day)' }),
    ).toBeInTheDocument();
  });

  it('shows the public (passenger timetable) times when the backend sends them', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () =>
          new Response(
            JSON.stringify({
              results: [
                {
                  ...CANDIDATES_FIXTURE.results[0],
                  // Working 10:32 / 11:08, public 10:31 / 11:09.
                  publicDeparture: '10:31',
                  legPublicDestinationArrival: '11:09',
                },
              ],
              nextCursor: null,
            }),
            { status: 200 },
          ),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const row = (await screen.findByRole('link', { name: rowName('10:31', 'PAD') })).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('arriving at 11:09');
  });

  it('POSTs the picked train and calls onPicked on success', async () => {
    const fetchMock = mockFetchByUrl();
    vi.stubGlobal('fetch', fetchMock);
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const buttons = await screen.findAllByRole('button', { name: /^Track this train/ });
    fireEvent.click(buttons[0]!);

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/Journeys/1/legs/2/train',
        expect.objectContaining({
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            trainUid: 'C11052',
            serviceDate: '2026-09-22',
            bookedDeparture: '2026-09-22T09:32:00.000Z',
            bookedArrival: '2026-09-22T10:08:00.000Z',
          }),
        }),
      );
    });
    await waitFor(() => expect(onPicked).toHaveBeenCalledTimes(1));
  });

  it('shows a pick error and does not call onPicked when the train POST fails', async () => {
    vi.stubGlobal('fetch', mockFetchByUrl({ train: () => new Response('boom', { status: 500 }) }));
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const buttons = await screen.findAllByRole('button', { name: /^Track this train/ });
    fireEvent.click(buttons[0]!);

    expect(await screen.findByText("Couldn't track that train. Try again.")).toBeInTheDocument();
    expect(onPicked).not.toHaveBeenCalled();
  });

  it("shows the API's own sentence when the pick is refused because the train can't serve the leg", async () => {
    const sentence =
      "You can't board train C11052 at Stirling (STG) on 22 Sep 2026: it only lets passengers off there.";
    vi.stubGlobal('fetch', mockFetchByUrl({ train: () => new Response(sentence, { status: 422 }) }));
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const buttons = await screen.findAllByRole('button', { name: /^Track this train/ });
    fireEvent.click(buttons[0]!);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(sentence);
    expect(onPicked).not.toHaveBeenCalled();
  });

  it.each([
    ['one train', [{ ...CANDIDATES_FIXTURE.results[0], scheduled: '10:44' }]],
    ['none', []],
  ])('loads the list again when the timetable has changed under a pick (%s left)', async (_, left) => {
    let loads = 0;
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () => {
          loads += 1;
          const results = loads === 1 ? CANDIDATES_FIXTURE.results : left;
          return new Response(JSON.stringify({ results, nextCursor: null }), { status: 200 });
        },
        train: () => new Response("Train C11052 doesn't make those stops at those times.", { status: 422 }),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);
    fireEvent.click((await screen.findAllByRole('button', { name: /^Track this train/ }))[0]!);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Train C11052 doesn't make those stops at those times. The timetable may have changed, so this list is now up to date.",
    );
    expect(loads).toBe(2);
    expect(screen.queryAllByRole('button', { name: /^Track this train/ })).toHaveLength(left.length);
    expect(screen.queryAllByRole('button', { name: /^Track this train: 10:44/ })).toHaveLength(left.length);
  });

  it('loads the list again even when "Load more" finishes during the refused pick', async () => {
    const page = (results: object[], nextCursor: string | null) =>
      new Response(JSON.stringify({ results, nextCursor }), { status: 200 });
    const [first, second] = CANDIDATES_FIXTURE.results;
    let finishMore = (_: Response): void => {};
    let finishPick = (_: Response): void => {};
    let loads = 0;
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () => {
          loads += 1;
          if (loads === 1) return page([first!], 'C1');
          if (loads === 2) return new Promise<Response>((resolve) => (finishMore = resolve));
          return page([{ ...first, scheduled: '10:44' }], null);
        },
        train: () => new Promise<Response>((resolve) => (finishPick = resolve)),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);
    const button = await screen.findByRole('button', { name: /^Track this train/ });
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    fireEvent.click(button);
    finishMore(page([second!], null));
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^Track this train/ })).toHaveLength(2));
    expect(screen.getByText('1 more train loaded.')).toBeInTheDocument();
    finishPick(new Response("Train C11052 doesn't make those stops at those times.", { status: 422 }));

    expect(await screen.findByRole('alert')).toHaveTextContent('so this list is now up to date.');
    expect(screen.getAllByRole('button', { name: /^Track this train/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Track this train: 10:44/ })).toBeInTheDocument();
  });

  it('says to reload when the list cannot be loaded again after a refused pick', async () => {
    let loads = 0;
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () => {
          loads += 1;
          return new Response(JSON.stringify(CANDIDATES_FIXTURE), { status: loads === 1 ? 200 : 500 });
        },
        train: () => new Response("Train C11052 doesn't make those stops at those times.", { status: 422 }),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);
    fireEvent.click((await screen.findAllByRole('button', { name: /^Track this train/ }))[0]!);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The timetable may have changed. Reload the page and try again.',
    );
    expect(screen.getAllByRole('button', { name: /^Track this train/ })).toHaveLength(
      CANDIDATES_FIXTURE.results.length,
    );
  });

  it('renders the "Search manually" fallback link when there are no candidates', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () => new Response(JSON.stringify({ results: [], nextCursor: null }), { status: 200 }),
      }),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const link = await screen.findByRole('link', { name: 'Search manually' });
    expect(link).toHaveAttribute('href', '/track');
    expect(screen.getByText(/No scheduled trains match this window\./)).toBeInTheDocument();
  });

  it('renders an error Alert when the candidates fetch rejects', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('network blip'))),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    expect(await screen.findByText('Search failed')).toBeInTheDocument();
    expect(screen.getByText("Couldn't load candidate trains right now. Try again.")).toBeInTheDocument();
  });

  it('renders an error Alert when the candidates response is not ok', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('boom', { status: 500 }))),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    expect(await screen.findByText('Search failed')).toBeInTheDocument();
  });

  // Bug: a lapsed session (401) used to fall into the same generic
  // "Couldn't load candidate trains right now. Try again." branch as any
  // other failure -- but retrying with the same expired session can never
  // succeed, and there was no login prompt telling the user why.
  it('shows a login prompt, not the generic retry message, when the candidates fetch 401s', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('no session', { status: 401 }))),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    expect(await screen.findByText('Search failed')).toBeInTheDocument();
    expect(screen.getByText('Your session has expired. Log in again to see candidate trains.')).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load candidate trains right now. Try again.")).not.toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      '/account?return_to=%2Fjourneys%2F1',
    );
  });

  it('a non-401 failure still shows the generic retry message with no login prompt', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('boom', { status: 500 }))),
    );
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    expect(await screen.findByText("Couldn't load candidate trains right now. Try again.")).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
  });

  it('shows the login prompt on a 401 from "Load more" too', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('after=')) {
        return Promise.resolve(new Response('no session', { status: 401 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ results: CANDIDATES_FIXTURE.results, nextCursor: 'cursor-1' }), {
          status: 200,
        }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

    const loadMore = await screen.findByRole('button', { name: /load more/i });
    fireEvent.click(loadMore);

    expect(await screen.findByRole('link', { name: 'Log in' })).toHaveAttribute(
      'href',
      '/account?return_to=%2Fjourneys%2F1',
    );
  });

  // The backend filters candidates by operator/TOC and echoes each row's own
  // operator back -- these tests cover the row-rendering half, the
  // debounced-refetch half, and (separately) that the Operator field's own
  // suggestion dropdown is wired through the same shared plumbing every other
  // CRS/TOC-code field in this app uses.
  describe('operator filter', () => {
    it('renders the operator on a row that has one and omits it on a row that does not', async () => {
      vi.stubGlobal('fetch', mockFetchByUrl());
      renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

      // Row 1 (`operator: null`) keeps its pre-existing exact subtitle --
      // no operator suffix appended.
      expect(await screen.findByText('Train C11052 · From BRI')).toBeInTheDocument();
      // Row 2 (`operator: 'GW'`) gets the suffix.
      expect(screen.getByText('Train C11099 · From BRI · Operator GW')).toBeInTheDocument();
    });

    it('debounces typing into the Operator field, then re-fetches with the uppercased value', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const fetchMock = mockFetchByUrl();
      vi.stubGlobal('fetch', fetchMock);
      try {
        renderWithMantine(
          <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />,
        );
        await screen.findByText('Train C11052 · From BRI');
        fetchMock.mockClear();

        fireEvent.change(screen.getByRole('combobox', { name: 'Operator (optional)' }), {
          target: { value: 'gw' },
        });
        // A fast typist mustn't fire one request per keystroke -- nothing
        // has re-fetched yet, immediately after the keystroke.
        expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('/candidates'))).toBe(false);

        // Settles both this component's own `committedOperator` debounce
        // AND `useSuggestions`' independent 250ms debounce together (same
        // `FILTER_DEBOUNCE_MS`/`DEBOUNCE_MS` value, `JourneyLegCandidates.tsx`
        // and `lib/useSuggestions.ts` respectively).
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250);
        });

        const candidateCalls = fetchMock.mock.calls
          .map((call) => String(call[0]))
          .filter((url) => url.includes('/candidates'));
        // Lower-case as typed, but sent upper-case -- real ATOC codes are
        // always upper-case, and the backend's `operator_atoc = ANY($N)`
        // match is case-sensitive.
        expect(candidateCalls).toEqual(['/api/Journeys/1/legs/2/candidates?operator=GW']);
      } finally {
        vi.useRealTimers();
      }
    });

    it('resets pagination (drops existing rows and nextCursor) when the operator filter changes', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      // Unfiltered: page 1 is row 1 with a `nextCursor`, so "Load more"
      // appends row 2 -- same two-page shape the `pagination` describe
      // block below already exercises. Once `?operator=GW` is committed,
      // the (simulated) filtered result is row 2 ALONE with no
      // `nextCursor` -- deliberately different from a mere continuation of
      // the unfiltered pages, so "row 1 is gone and Load more disappears"
      // can only be explained by a real reset, not by page-2 arriving late
      // or being appended on top.
      const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (/\/api\/Journeys\/\d+\/legs\/\d+\/train$/.test(url) && init?.method === 'POST') {
          return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        }
        if (url.includes('operator=GW')) {
          return Promise.resolve(
            new Response(JSON.stringify({ results: [CANDIDATES_FIXTURE.results[1]], nextCursor: null }), {
              status: 200,
            }),
          );
        }
        if (/\/api\/Journeys\/\d+\/legs\/\d+\/candidates(\?.*)?$/.test(url)) {
          return Promise.resolve(
            new Response(JSON.stringify({ results: [CANDIDATES_FIXTURE.results[0]], nextCursor: 'CURSOR1' }), {
              status: 200,
            }),
          );
        }
        if (url.startsWith('/api/tocs?')) {
          return Promise.resolve(new Response(JSON.stringify(TEST_TOCS), { status: 200 }));
        }
        throw new Error(`unexpected fetch for ${url}`);
      });
      vi.stubGlobal('fetch', fetchMock);
      try {
        renderWithMantine(
          <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />,
        );
        await screen.findByText('Train C11052 · From BRI');
        expect(await screen.findByRole('button', { name: 'Load more' })).toBeInTheDocument();

        fireEvent.change(screen.getByRole('combobox', { name: 'Operator (optional)' }), {
          target: { value: 'gw' },
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250);
        });

        // Row 1 (the unfiltered page 1) is gone, replaced by row 2 (the
        // filtered response) -- not appended alongside it.
        await screen.findByText('Train C11099 · From BRI · Operator GW');
        expect(screen.queryByText('Train C11052 · From BRI')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();

        const candidateCalls = fetchMock.mock.calls
          .map((call) => String(call[0]))
          .filter((url) => url.includes('/candidates'));
        // No `after=` on the filtered call -- a fresh page-1 search, not a
        // "load more" continuation of the old cursor.
        expect(candidateCalls).toEqual([
          '/api/Journeys/1/legs/2/candidates',
          '/api/Journeys/1/legs/2/candidates?operator=GW',
        ]);
      } finally {
        vi.useRealTimers();
      }
    });

    // (c): proves this component wires the Operator field through the SAME
    // shared `useSuggestions(..., searchTocs)` + `suggestionAutocompleteProps`
    // plumbing every other CRS/TOC-code field in this app uses -- not a
    // re-test of `searchTocs`'s own server-side matching logic
    // (`TrackTrainForm.test.tsx` already covers that), just that selecting a
    // suggestion here behaves identically: the dropdown shows `CODE · Name`,
    // and picking an option writes the bare code into the field.
    it("uses the shared suggestion plumbing for the Operator field's own dropdown", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      vi.stubGlobal('fetch', mockFetchByUrl());
      try {
        renderWithMantine(
          <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />,
        );
        await screen.findByText('Train C11052 · From BRI');

        const input = screen.getByRole('combobox', { name: 'Operator (optional)' });
        fireEvent.focus(input);
        fireEvent.change(input, { target: { value: 'g' } });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250);
        });

        // `hidden: true`: jsdom-only workaround for the stubbed
        // `ResizeObserver` -- see `TrackTrainForm.test.tsx`'s identical
        // comment on this exact pattern.
        const option = await screen.findByRole('option', { name: 'GW · Great Western Railway', hidden: true });
        fireEvent.click(option);

        // Selecting the option shows the operator by name and code
        // (`OperatorField`); the filter itself gets the bare code. Same
        // assertion `TrackTrainForm.test.tsx`'s analogous test makes.
        expect(input).toHaveValue('Great Western Railway (GW)');
      } finally {
        vi.useRealTimers();
      }
    });

    // Finding 4 of the final review pass: an empty result set while an
    // operator filter is committed used to render the SAME "No scheduled
    // trains match this window" text as a genuinely empty unfiltered
    // window, wrongly blaming the time window rather than the filter the
    // user just set. Paired with
    // 'renders the "Search manually" fallback link when there are no
    // candidates' above, which pins the unchanged, no-filter wording.
    it('blames the operator filter, not the window, when a committed operator filter matches nothing', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (/\/api\/Journeys\/\d+\/legs\/\d+\/train$/.test(url) && init?.method === 'POST') {
          return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        }
        if (url.includes('operator=GW')) {
          return Promise.resolve(new Response(JSON.stringify({ results: [], nextCursor: null }), { status: 200 }));
        }
        if (/\/api\/Journeys\/\d+\/legs\/\d+\/candidates(\?.*)?$/.test(url)) {
          return Promise.resolve(new Response(JSON.stringify(CANDIDATES_FIXTURE), { status: 200 }));
        }
        if (url.startsWith('/api/tocs?')) {
          return Promise.resolve(new Response(JSON.stringify(TEST_TOCS), { status: 200 }));
        }
        throw new Error(`unexpected fetch for ${url}`);
      });
      vi.stubGlobal('fetch', fetchMock);
      try {
        renderWithMantine(
          <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />,
        );
        await screen.findByText('Train C11052 · From BRI');

        fireEvent.change(screen.getByRole('combobox', { name: 'Operator (optional)' }), {
          target: { value: 'gw' },
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250);
        });

        expect(await screen.findByText(/No scheduled trains from operator GW match this window\./)).toBeInTheDocument();
        expect(screen.queryByText(/^No scheduled trains match this window\./)).not.toBeInTheDocument();
        const link = screen.getByRole('link', { name: 'Search manually' });
        expect(link).toHaveAttribute('href', '/track');
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // Regression: EUS-MKC is a high-frequency corridor with two operators'
  // services interleaved by departure time. The backend's default 50-row
  // page can genuinely fill up on a moderately wide window, and this
  // component used to throw `nextCursor` away entirely -- no "Load more",
  // no indication more results existed, so whichever operator's services
  // sorted past the cutoff silently vanished. These tests pin the fix:
  // `TrainSearchForm.test.tsx`'s own "Load more" tests are the pattern
  // mirrored here.
  describe('pagination', () => {
    const PAGE_ONE = [CANDIDATES_FIXTURE.results[0]];
    const PAGE_TWO = [CANDIDATES_FIXTURE.results[1]];

    function candidatesFetchMock(
      options: {
        page1?: () => Response | Promise<Response>;
        page2?: (url: string) => Response | Promise<Response>;
      } = {},
    ) {
      const {
        page1 = () => new Response(JSON.stringify({ results: PAGE_ONE, nextCursor: 'CURSOR1' }), { status: 200 }),
        page2 = () => new Response(JSON.stringify({ results: PAGE_TWO, nextCursor: null }), { status: 200 }),
      } = options;
      return vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (/\/api\/Journeys\/\d+\/legs\/\d+\/train$/.test(url) && init?.method === 'POST') {
          return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
        }
        if (/\/api\/Journeys\/\d+\/legs\/\d+\/candidates\?/.test(url)) {
          return Promise.resolve(page2(url));
        }
        if (/\/api\/Journeys\/\d+\/legs\/\d+\/candidates$/.test(url)) {
          return Promise.resolve(page1());
        }
        throw new Error(`unexpected fetch for ${url}`);
      });
    }

    it('does not offer Load more when the response has no nextCursor', async () => {
      vi.stubGlobal('fetch', mockFetchByUrl());
      renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

      await screen.findByRole('link', { name: rowName('10:32', 'PAD') });
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
    });

    it('offers Load more when the first page carries a nextCursor', async () => {
      vi.stubGlobal('fetch', candidatesFetchMock());
      renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

      expect(await screen.findByRole('button', { name: 'Load more' })).toBeInTheDocument();
    });

    it('appends the second page to the first rather than replacing it, sending after=', async () => {
      const fetchMock = candidatesFetchMock();
      vi.stubGlobal('fetch', fetchMock);
      renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

      await screen.findByRole('link', { name: rowName('10:32', 'PAD') });
      fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));

      expect(await screen.findByRole('link', { name: rowName('11:02', 'PAD') })).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: rowName('10:32', 'PAD') }),
        'page 1 must still be on screen -- Load more appends, it does not replace',
      ).toBeInTheDocument();

      const candidateCalls = fetchMock.mock.calls
        .map((call) => String(call[0]))
        .filter((url) => url.includes('/candidates'));
      expect(candidateCalls).toEqual([
        '/api/Journeys/1/legs/2/candidates',
        '/api/Journeys/1/legs/2/candidates?after=CURSOR1',
      ]);

      // The control disappears once nextCursor comes back null.
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument());
      expect(
        screen.getByText("You've reached the end. No more candidate trains match this window."),
      ).toBeInTheDocument();
    });

    it('updates the match count to include appended rows', async () => {
      vi.stubGlobal('fetch', candidatesFetchMock());
      renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

      await screen.findByText(/1 train matches your search/);
      fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));

      expect(await screen.findByText(/2 trains match your search/)).toBeInTheDocument();
    });

    it('reports a failed Load more and keeps the cursor for a retry, without losing page 1', async () => {
      vi.stubGlobal('fetch', candidatesFetchMock({ page2: () => new Response('boom', { status: 500 }) }));
      renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

      fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));

      expect(await screen.findByText("Couldn't load more results. Try again.")).toBeInTheDocument();
      expect(screen.getByRole('link', { name: rowName('10:32', 'PAD') })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled();
    });

    it('does not double-fetch page 2 when Load more is clicked rapidly', async () => {
      let resolvePageTwo!: (response: Response) => void;
      const pageTwo = new Promise<Response>((resolve) => {
        resolvePageTwo = resolve;
      });
      const fetchMock = candidatesFetchMock({ page2: () => pageTwo });
      vi.stubGlobal('fetch', fetchMock);
      renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);

      const button = await screen.findByRole('button', { name: 'Load more' });
      fireEvent.click(button);
      fireEvent.click(button);
      fireEvent.click(button);

      resolvePageTwo(new Response(JSON.stringify({ results: PAGE_TWO, nextCursor: null }), { status: 200 }));
      await screen.findByRole('link', { name: rowName('11:02', 'PAD') });

      const candidateCalls = fetchMock.mock.calls
        .map((call) => String(call[0]))
        .filter((url) => url.includes('after=CURSOR1'));
      expect(candidateCalls).toHaveLength(1);
    });
  });
});

describe('JourneyLegCandidates: service mode and live fields', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stub(row: Record<string, unknown>) {
    vi.stubGlobal(
      'fetch',
      mockFetchByUrl({
        candidates: () =>
          new Response(JSON.stringify({ results: [{ ...CANDIDATES_FIXTURE.results[0], ...row }], nextCursor: null }), {
            status: 200,
          }),
      }),
    );
  }

  it('says what a bus is, and offers to track the bus rather than a train', async () => {
    stub({ serviceMode: 'replacementBus', liveTracking: false });
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={vi.fn()} />);

    const row = (await screen.findByRole('link', { name: rowName('10:32', 'PAD') })).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('Rail replacement bus');
    expect(row).toHaveTextContent('Timetable only');
    expect(row).toHaveTextContent('Bus C11052 · From BRI');
    expect(within(row).getByRole('button', { name: /^Track this bus: 10:32 to PAD/ })).toHaveTextContent(
      'Track this bus',
    );
  });

  it('shows live status when the backend sends it', async () => {
    stub({
      live: {
        status: 'en_route',
        delayMinutes: 8,
        delayProvisional: false,
        cancelled: false,
        lastReportedLocation: null,
      },
    });
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={vi.fn()} />);

    const row = (await screen.findByRole('link', { name: rowName('10:32', 'PAD') })).closest('li') as HTMLElement;
    expect(row).toHaveTextContent('8 min late');
  });
});

describe('JourneyLegCandidates: earlier trains and the current one', () => {
  const onPicked = vi.fn();
  const row = (uid: string, scheduled: string, arrival: string) => ({
    uid,
    scheduled,
    destinationCrs: 'SWI',
    originCrs: 'BTH',
    destinationArrival: arrival,
    legOriginCrs: 'BTH',
    legDestinationCrs: 'SWI',
    legDestinationArrival: arrival,
    legDestinationArrivalDayOffset: 0,
    dayOffset: 0,
    operator: null,
  });
  const EARLIER = [row('E0950', '09:50', '10:20'), row('E1010', '10:10', '10:40')];
  const WINDOW = [row('W1030', '10:30', '11:00'), row('W1100', '11:00', '11:30')];

  function stubCandidates(body: object) {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (/\/candidates(\?.*)?$/.test(url)) return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
      throw new Error(`unexpected fetch for ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  beforeEach(() => {
    onPicked.mockClear();
    resetEarlierSupport();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const UNKNOWN_FIELD =
    'Failed to deserialize query string: unknown field `earlier`, expected one of `limit`, `after`, `operator`';

  /** An api from before `?earlier=`: it 400s a request that carries it. */
  function stubOldApi(body: object, refusal = UNKNOWN_FIELD, status = 400) {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (!/\/candidates(\?.*)?$/.test(url)) throw new Error(`unexpected fetch for ${url}`);
      if (url.includes('earlier=')) return Promise.resolve(new Response(refusal, { status }));
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('retries without earlier against an api that does not know it, with no error and no earlier group', async () => {
    const fetchMock = stubOldApi({ results: WINDOW, nextCursor: null });
    renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );
    expect(await screen.findByRole('button', { name: /^Track this train: 10:30/ })).toBeInTheDocument();
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      '/api/Journeys/1/legs/2/candidates?earlier=3',
      '/api/Journeys/1/legs/2/candidates',
    ]);
    expect(screen.queryByRole('list', { name: 'Earlier trains' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('remembers that earlier is unsupported and skips it on later requests', async () => {
    stubOldApi({ results: WINDOW, nextCursor: null });
    const first = renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );
    await screen.findByRole('button', { name: /^Track this train: 10:30/ });
    first.unmount();
    const again = stubOldApi({ results: WINDOW, nextCursor: null });
    renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="3" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );
    await screen.findByRole('button', { name: /^Track this train: 10:30/ });
    expect(again.mock.calls.map((call) => String(call[0]))).toEqual(['/api/Journeys/1/legs/3/candidates']);
  });

  it('still shows a 400 that is not about earlier as an error, without retrying', async () => {
    const fetchMock = stubOldApi({ results: WINDOW, nextCursor: null }, 'operator must be an ATOC code');
    renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('asks for the earlier trains only when told to', async () => {
    const plain = stubCandidates({ results: WINDOW, nextCursor: null });
    const { unmount } = renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />,
    );
    await screen.findByRole('list', { name: 'Candidate trains' });
    expect(plain.mock.calls.map((call) => String(call[0]))).toEqual(['/api/Journeys/1/legs/2/candidates']);
    unmount();

    const asking = stubCandidates({ results: WINDOW, earlier: EARLIER, nextCursor: null });
    renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );
    await screen.findByRole('list', { name: 'Trains in your search' });
    expect(asking.mock.calls.map((call) => String(call[0]))).toEqual(['/api/Journeys/1/legs/2/candidates?earlier=3']);
  });

  it('lists the earlier trains above the search, each in its own named list with a heading', async () => {
    stubCandidates({ results: WINDOW, earlier: EARLIER, nextCursor: null });
    renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );

    const earlier = await screen.findByRole('list', { name: 'Earlier trains' });
    const later = screen.getByRole('list', { name: 'Trains in your search' });
    expect(within(earlier).getAllByRole('listitem')).toHaveLength(2);
    expect(within(later).getAllByRole('listitem')).toHaveLength(2);
    expect(within(earlier).getByRole('button', { name: /^Track this train: 09:50/ })).toBeInTheDocument();
    expect(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('Earlier trains')).toBeInTheDocument();
    expect(screen.getByText('Trains in your search')).toBeInTheDocument();
    // The count is of the search's own trains.
    expect(screen.getByText(/2 trains match your search/)).toBeInTheDocument();
  });

  it('shows no earlier group, and the old list name, when there are none', async () => {
    stubCandidates({ results: WINDOW, nextCursor: null });
    renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );
    expect(await screen.findByRole('list', { name: 'Candidate trains' })).toBeInTheDocument();
    expect(screen.queryByText('Earlier trains')).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Earlier trains' })).not.toBeInTheDocument();
  });

  it('still lists the earlier trains when the search itself finds none', async () => {
    stubCandidates({ results: [], earlier: EARLIER, nextCursor: null });
    renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );
    const earlier = await screen.findByRole('list', { name: 'Earlier trains' });
    expect(within(earlier).getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText(/No trains match your search, but these leave earlier/)).toBeInTheDocument();
    expect(screen.queryByText(/No scheduled trains match this window/)).not.toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Trains in your search' })).not.toBeInTheDocument();
  });

  it('says there are no trains when neither the search nor the earlier list has any', async () => {
    stubCandidates({ results: [], nextCursor: null });
    renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );
    expect(await screen.findByText(/No scheduled trains match this window\./)).toBeInTheDocument();
  });

  it('marks the current train with a badge instead of a pick button', async () => {
    stubCandidates({ results: WINDOW, earlier: EARLIER, nextCursor: null });
    renderWithMantine(
      <JourneyLegCandidates
        journeyId="1"
        legId="2"
        serviceDate="2026-09-22"
        currentUid="W1030"
        earlier={3}
        onPicked={onPicked}
      />,
    );
    const later = await screen.findByRole('list', { name: 'Trains in your search' });
    const [first, second] = within(later).getAllByRole('listitem');
    expect(within(first!).getByText(/Current train/)).toBeInTheDocument();
    expect(within(first!).queryByRole('button')).not.toBeInTheDocument();
    expect(within(second!).getByRole('button', { name: /^Track this train: 11:00/ })).toBeInTheDocument();
    expect(screen.getAllByText(/Current train/)).toHaveLength(1);
  });

  it('marks the current train when it is one of the earlier ones', async () => {
    stubCandidates({ results: WINDOW, earlier: EARLIER, nextCursor: null });
    renderWithMantine(
      <JourneyLegCandidates
        journeyId="1"
        legId="2"
        serviceDate="2026-09-22"
        currentUid="E1010"
        earlier={3}
        onPicked={onPicked}
      />,
    );
    const earlier = await screen.findByRole('list', { name: 'Earlier trains' });
    const [, second] = within(earlier).getAllByRole('listitem');
    expect(within(second!).getByText(/Current train/)).toBeInTheDocument();
  });

  it('does not mark the current train in a search for another day', async () => {
    stubCandidates({ results: WINDOW, nextCursor: null });
    renderWithMantine(
      <JourneyLegCandidates
        journeyId="1"
        legId="2"
        serviceDate="2026-09-22"
        search={{
          originCrs: 'BTH',
          destinationCrs: 'SWI',
          serviceDate: '2026-09-23',
          departAfter: '10:30',
          departBefore: null,
          arriveAfter: null,
          arriveBefore: null,
          filters: null,
        }}
        currentUid="W1030"
        earlier={3}
        onPicked={onPicked}
      />,
    );
    await screen.findByRole('list', { name: 'Candidate trains' });
    expect(screen.queryByText(/Current train/)).not.toBeInTheDocument();
  });

  it('picks an earlier train like any other', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/train') && init?.method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      }
      return Promise.resolve(
        new Response(JSON.stringify({ results: WINDOW, earlier: EARLIER, nextCursor: null }), { status: 200 }),
      );
    });
    vi.stubGlobal('fetch', fetchMock);
    renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Track this train: 09:50/ }));
    await waitFor(() => expect(onPicked).toHaveBeenCalledTimes(1));
    const post = fetchMock.mock.calls.find((call) => call[1]?.method === 'POST');
    expect(JSON.parse(String(post?.[1]?.body))).toEqual({
      trainUid: 'E0950',
      serviceDate: '2026-09-22',
      bookedDeparture: '2026-09-22T08:50:00.000Z',
      bookedArrival: '2026-09-22T09:20:00.000Z',
    });
  });

  it('keeps the earlier trains when the next page is loaded, and does not ask for them again', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const body = url.includes('after=')
        ? { results: [WINDOW[1]], nextCursor: null }
        : { results: [WINDOW[0]], earlier: EARLIER, nextCursor: 'C1' };
      return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    renderWithMantine(
      <JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" earlier={3} onPicked={onPicked} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await screen.findByRole('link', { name: /^11:00 to/ });
    expect(within(screen.getByRole('list', { name: 'Earlier trains' })).getAllByRole('listitem')).toHaveLength(2);
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      '/api/Journeys/1/legs/2/candidates?earlier=3',
      '/api/Journeys/1/legs/2/candidates?after=C1',
    ]);
  });
});

describe('JourneyLegCandidates: a train that calls at the station twice', () => {
  const onPicked = vi.fn();
  const row = (scheduled: string, arrival: string | undefined) => ({
    ...CANDIDATES_FIXTURE.results[0],
    uid: 'T0001',
    scheduled,
    legDestinationArrival: arrival,
  });

  function stub(rows: object[], train: () => Response | Promise<Response>) {
    const fetchMock = mockFetchByUrl({
      candidates: () => new Response(JSON.stringify({ results: rows, nextCursor: null }), { status: 200 }),
      train,
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }
  const pickBody = (fetchMock: ReturnType<typeof stub>): unknown =>
    JSON.parse(String(fetchMock.mock.calls.find(([input]) => String(input).endsWith('/train'))?.[1]?.body));

  beforeEach(() => {
    onPicked.mockClear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the times of the row picked, and only that row shows it is loading', async () => {
    const fetchMock = stub([row('10:31', '11:00'), row('11:11', '11:40')], () => new Promise<Response>(() => {}));
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);
    const second = await screen.findByRole('button', { name: /^Track this train: 11:11/ });
    fireEvent.click(second);

    await waitFor(() => expect(second).toHaveAttribute('data-loading', 'true'));
    expect(screen.getByRole('button', { name: /^Track this train: 10:31/ })).not.toHaveAttribute('data-loading');
    expect(pickBody(fetchMock)).toEqual({
      trainUid: 'T0001',
      serviceDate: '2026-09-22',
      bookedDeparture: '2026-09-22T10:11:00.000Z',
      bookedArrival: '2026-09-22T10:40:00.000Z',
    });
  });

  it('sends neither time when the row has no arrival', async () => {
    const fetchMock = stub([row('10:31', undefined)], () => new Response('{}', { status: 200 }));
    renderWithMantine(<JourneyLegCandidates journeyId="1" legId="2" serviceDate="2026-09-22" onPicked={onPicked} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Track this train: 10:31/ }));
    await waitFor(() => expect(onPicked).toHaveBeenCalledTimes(1));
    expect(pickBody(fetchMock)).toEqual({ trainUid: 'T0001', serviceDate: '2026-09-22' });
  });

  it('marks only the row of the calls the leg is on', async () => {
    stub([row('10:31', '11:00'), row('11:11', '11:40')], () => new Response('{}', { status: 200 }));
    renderWithMantine(
      <JourneyLegCandidates
        journeyId="1"
        legId="2"
        serviceDate="2026-09-22"
        currentUid="T0001"
        currentCalls={{
          boardStop: 3,
          alightStop: 4,
          departure: '2026-09-22T10:11:00Z',
          arrival: '2026-09-22T10:40:00Z',
        }}
        onPicked={onPicked}
      />,
    );
    expect(await screen.findByRole('button', { name: /^Track this train: 10:31/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Track this train: 11:11/ })).not.toBeInTheDocument();
  });
});
