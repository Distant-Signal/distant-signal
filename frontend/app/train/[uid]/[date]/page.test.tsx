import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
import { flushPendingDeletes, resetPendingDeletes } from '@/lib/pendingDeletes';
import { screen, fireEvent, waitFor, within } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import TrackedTrainByUidPage, {
  toJourneyState,
  trainPageDescription,
  generateMetadata,
  renderTrainPage,
  dynamic,
} from './page';
import * as api from '@/lib/api';
import { ApiNotFoundError } from '@/lib/api';
import type { PublicTrainState, TrackedTrainListItem } from '@/lib/types';
import { byVisibleText } from '@/test/routeText';
import {
  JOURNEY_STOP_DEFAULTS,
  PUBLIC_TRAIN_DEFAULTS,
  TRACKED_TRAIN_LIST_ITEM_DEFAULTS,
  testTrackingId,
} from '@/test/apiDefaults';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    getTrainByUidAndDateForViewer: vi.fn(),
    getPreviewTrain: vi.fn(),
    getMyTrackedTrains: vi.fn(),
    getTrackedTrainById: vi.fn(),
  };
});
// Mocked so a real Next.js `notFound()` throw (its actual behaviour) doesn't
// require an app-router tree to render -- same pattern as
// app/lines/[id]/page.test.tsx.
const notFoundMock = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
// Named, module-level mocks (not a fresh `vi.fn()` per render) so tests can
// assert on them -- needed for the `DeleteTrainButton` "stays on the page
// and refreshes" coverage below, which must confirm `router.refresh()` was
// called and `router.push()` was NOT.
const pushMock = vi.fn();
const refreshMock = vi.fn();
vi.mock('next/navigation', () => ({
  notFound: () => notFoundMock(),
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  usePathname: () => '/train/W12345/2026-08-31',
  useSearchParams: () => new URLSearchParams(''),
}));

// Logged-out by default -- individual tests in the "tracking overlay"
// describe block below override this per case.
beforeEach(() => {
  vi.mocked(api.getMyTrackedTrains).mockResolvedValue(null);
  pushMock.mockClear();
  refreshMock.mockClear();
});

/** The PUBLIC response shape (`crates/api/src/data/trains.rs`'s
 * `PublicTrainState`) -- note `trainsId`, a `trains.id`, deliberately NOT
 * named `id` and deliberately NOT a tracking id. */
function publicTrainState(overrides: Partial<PublicTrainState> = {}): PublicTrainState {
  return {
    ...PUBLIC_TRAIN_DEFAULTS,
    trainsId: 42,
    trainUid: 'W12345',
    serviceDate: '2026-08-31',
    originCrs: 'WAT',
    originName: null,
    destinationCrs: 'WOK',
    destinationName: null,
    scheduledDeparture: '2026-08-31T18:32:00Z',
    callingPoints: null,
    trainId: '1A23',
    status: 'en_route',
    lastReportedLocation: 'Woking',
    lastEventType: 'DEPARTURE',
    delayMinutes: 0,
    nextCallingPoint: 'Basingstoke',
    etaNext: null,
    etaSource: null,
    journeyStops: null,
    mayHaveArrived: false,
    ...overrides,
  };
}

/** One timetabled stop, for a train that has its stops. */
const ORIGIN_STOP = {
  ...JOURNEY_STOP_DEFAULTS,
  crs: 'WAT',
  name: 'London Waterloo',
  kind: 'Origin' as const,
  scheduledArrival: null,
  scheduledDeparture: '2026-08-31T18:32:00Z',
  plannedPlatform: null,
  platformChanged: false,
};

async function renderPage(uid = 'W12345', date = '2026-08-31') {
  const element = await TrackedTrainByUidPage({ params: Promise.resolve({ uid, date }) });
  return renderWithMantine(element);
}

/** `GET /Train/mine`'s per-item shape -- see `TrackedTrainListItem`'s own
 * doc comment in `lib/types.ts`. `trainUid`/`serviceDate` default to a
 * match against `renderPage()`'s own defaults, since the overlay tests
 * below are all about whether those two fields line up with the URL. */
function trackedTrainListItem(overrides: Partial<TrackedTrainListItem> = {}): TrackedTrainListItem {
  return {
    ...TRACKED_TRAIN_LIST_ITEM_DEFAULTS,
    id: 7,
    publicId: testTrackingId(7),
    serviceDate: '2026-08-31',
    pinOriginCrs: 'WAT',
    pinDestinationCrs: 'WOK',
    pinOriginName: null,
    pinDestinationName: null,
    pinScheduledDeparture: null,
    resolutionStatus: 'resolved',
    trainUid: 'W12345',
    status: 'en_route',
    delayMinutes: 0,
    trackedAt: '2026-08-31T10:00:00Z',
    customName: null,
    sharedGroupCount: 0,
    ...overrides,
  };
}

describe('TrackedTrainByUidPage error handling', () => {
  beforeEach(() => {
    notFoundMock.mockClear();
  });

  it('still calls notFound() on ApiNotFoundError', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockRejectedValue(new ApiNotFoundError('not found'));
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(notFoundMock).toHaveBeenCalled();
  });

  it('still propagates a bare Error uncaught', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockRejectedValue(new Error('boom'));
    await expect(renderPage()).rejects.toThrow('boom');
    expect(notFoundMock).not.toHaveBeenCalled();
  });
});

describe('TrackedTrainByUidPage success path', () => {
  // Review finding C3: this page used to feed the public response's own
  // `id` (a `trains.id`) into RenameTrainButton/DeleteTrainButton/
  // TicketPanel as a `trackingId`, which every `/Train/{trackingId}` route
  // reads as a `train_subscriptions.id` -- a different BIGSERIAL space
  // that also starts at 1. Those controls now don't render at all: this
  // page describes a shared, public train and carries no subscription.
  it('renders no owner actions -- there is no subscription id in a public response', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Stop tracking' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /rename/i })).not.toBeInTheDocument();
  });

  it('names the operator with its code in the header, once', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({ operatorName: 'West Midlands Railway', operatorCode: 'WM' }),
    );
    await renderPage();
    expect(screen.getAllByText('Operated by West Midlands Railway (WM)')).toHaveLength(1);
  });

  it.each([
    [{ operatorName: null, operatorCode: 'WM' }, 'Operated by Operator WM'],
    [{ operatorName: 'West Midlands Railway', operatorCode: null }, 'Operated by West Midlands Railway'],
  ])('shows whichever of the operator name and code the api sent (%o)', async (operator, text) => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState(operator));
    await renderPage();
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('shows no operator line when the api sent neither', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({ operatorName: null, operatorCode: null }),
    );
    await renderPage();
    expect(screen.queryByText(/Operated by/)).not.toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('undefined');
  });

  it('says the timetable may change for a provisional (far-ahead) service date', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({ provisional: true, provisionalFrom: '2026-10-16' }),
    );
    await renderPage();
    expect(screen.getByText('Timetable may change')).toBeInTheDocument();
  });

  it('puts the cancellation above the note that the timetable may change', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({ provisional: true, provisionalFrom: '2026-10-16', status: 'cancelled' }),
    );
    await renderPage();
    const cancelled = screen.getByText('Cancelled', { selector: '.mantine-Alert-title *, .mantine-Alert-title' });
    const note = screen.getByText('Timetable may change');
    expect(cancelled.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([false, undefined])('shows no timetable note when provisional is %s', async (provisional) => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState(provisional === undefined ? {} : { provisional }),
    );
    await renderPage();
    expect(screen.queryByText('Timetable may change')).not.toBeInTheDocument();
  });

  // A train added at short notice: live running, but no timetable, so no
  // route, stops or departure time (U06535 on 16 Nov 2026).
  it('says why a live train with no stops has none', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({
        trainUid: 'U06535',
        serviceDate: '2026-11-16',
        headcode: '1Z72',
        originCrs: null,
        destinationCrs: null,
        scheduledDeparture: null,
        nextCallingPoint: null,
        lastReportedLocation: 'HAT',
        delayMinutes: 60,
        trackingPhase: 'live',
        journeyStops: null,
      }),
    );
    await renderPage('U06535', '2026-11-16');
    const note = screen.getByRole('note', { name: 'Timetable not available yet' });
    expect(note).toHaveTextContent("This train was added at short notice, so we don't have its stops yet.");
    expect(screen.getByText(/Last reported: HAT/)).toBeInTheDocument();
  });

  it("doesn't explain missing stops when the train has its stops", async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({ trackingPhase: 'live', journeyStops: [ORIGIN_STOP] }),
    );
    await renderPage();
    expect(screen.queryByText('Timetable not available yet')).not.toBeInTheDocument();
    expect(screen.getAllByText('London Waterloo').length).toBeGreaterThan(0);
  });

  it("doesn't explain missing stops before the train is running", async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({
        trainId: null,
        originCrs: null,
        destinationCrs: null,
        status: null,
        lastReportedLocation: null,
        nextCallingPoint: null,
        trackingPhase: 'noTimetable',
        journeyStops: null,
      }),
    );
    await renderPage();
    expect(screen.queryByText('Timetable not available yet')).not.toBeInTheDocument();
    expect(document.querySelector('[data-timetable-stops-note]')).toBeNull();
  });

  // The footer carries no credits: the train's sources are credited on the
  // page (CIF, TRUST and Darwin samples).
  it("credits the train's timetable, movements and live samples on the page", async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    await renderPage();
    const credits = [...document.querySelectorAll('[data-data-credits] [data-credit]')].map((node) =>
      node.getAttribute('data-credit'),
    );
    expect(credits).toEqual(['national-rail', 'network-rail', 'rsp-timetable']);
  });

  it('renders the shared train journey from the public response', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    await renderPage();
    expect(screen.getByRole('heading', { name: '19:32 WAT to WOK' })).toBeInTheDocument();
    expect(screen.getByText('UID W12345')).toBeInTheDocument();
    expect(screen.getByText(/Last reported: Woking/)).toBeInTheDocument();
    expect(screen.getByText(/Next calling point: Basingstoke/)).toBeInTheDocument();
    // `TrainJourney`'s own UID line would repeat the page's own identifiers line, so it is suppressed
    // here.
    expect(screen.getAllByText(/UID W12345/)).toHaveLength(1);
  });

  // The shared `trains` row has no `resolution_status` column -- that is
  // per-subscription state -- so the page derives one. A train with no
  // TRUST `train_id` and no schedule match yet is "pending".
  it('derives a pending state for a bare train_uid with no schedule or TRUST data', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({
        originCrs: null,
        destinationCrs: null,
        scheduledDeparture: null,
        trainId: null,
        status: null,
        lastReportedLocation: null,
        lastEventType: null,
        delayMinutes: null,
        nextCallingPoint: null,
      }),
    );
    await renderPage();
    expect(screen.getByText('Waiting to hear from Network Rail')).toBeInTheDocument();
  });

  it('derives a schedule_matched state when there is schedule data but no TRUST train_id', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({
        destinationName: 'Woking',
        trainId: null,
        status: null,
        lastReportedLocation: null,
        lastEventType: null,
        delayMinutes: null,
        nextCallingPoint: null,
      }),
    );
    await renderPage();
    expect(screen.getByText('Matched to the timetabled service to Woking')).toBeInTheDocument();
  });

  it('renders a Track this train button for every visitor', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    renderWithMantine(await TrackedTrainByUidPage({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) }));
    expect(screen.getByRole('button', { name: 'Track this train' })).toBeInTheDocument();
  });

  it('tracks by the uid and date from the URL, not from the response body', async () => {
    // Discriminating: the fixture's own trainUid deliberately differs from
    // the URL segment, so a component wired to the wrong source fails here.
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ journeyId: 99, legId: 1, trackingId: 42, resolutionStatus: 'pending' }), {
          status: 200,
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState({ trainUid: 'DIFFERENT' }));
    renderWithMantine(await TrackedTrainByUidPage({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) }));

    fireEvent.click(screen.getByRole('button', { name: 'Track this train' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/Journeys',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            leg: { mode: 'knownTrain', trainUid: 'W12345', serviceDate: '2026-08-31' },
          }),
        }),
      ),
    );
  });

  // Tickets are a journey leg's details now: tracking from here makes no
  // other call.
  it('makes no ticket-attach call after tracking', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ journeyId: 99, legId: 1, trackingId: 42, resolutionStatus: 'pending' }), {
          status: 200,
        }),
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    renderWithMantine(await TrackedTrainByUidPage({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) }));

    fireEvent.click(screen.getByRole('button', { name: 'Track this train' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const attachCalls = fetchMock.mock.calls.filter((args: unknown[]) => String(args[0]).includes('/attach'));
    expect(attachCalls).toHaveLength(0);
  });

  it('still renders no owner actions alongside the new CTA', async () => {
    // Regression guard on this page's whole reason for being read-only:
    // Rename/Delete/tickets all key on a train_subscriptions.id this
    // response does not carry (see the page's own doc comment). Adding a
    // track CTA must not have opened that door.
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    renderWithMantine(await TrackedTrainByUidPage({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) }));
    expect(screen.queryByRole('button', { name: /Rename/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Delete/i })).not.toBeInTheDocument();
  });

  it('points back at the Trains section for looking up other trains', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    renderWithMantine(await TrackedTrainByUidPage({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) }));
    expect(screen.getByRole('link', { name: 'Look up another train' })).toHaveAttribute('href', '/trains');
  });

  it('offers tracking as a light, secondary button, not the primary action', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    renderWithMantine(await TrackedTrainByUidPage({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) }));
    expect(screen.getByRole('button', { name: 'Track this train' })).toHaveAttribute('data-variant', 'light');
  });

  it('has one link to an outside site besides the data credits, with only the train and its date', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([trackedTrainListItem({ customName: 'Home' })]);
    const { container } = await renderPage();
    const outside = container.querySelectorAll('a[target="_blank"], a[href^="http"]');
    const links = Array.from(outside).filter((link) => !link.closest('[data-data-credits]'));
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      'https://www.realtimetrains.co.uk/service/gb-nr:W12345/2026-08-31/detailed',
    ]);
    expect(links[0]).toHaveAttribute('rel', 'noopener noreferrer');
  });

  // A "when was this fetched"/"how often does it refresh" caption under the summary block, using the
  // app's real 30s AutoRefresh cadence rather than a hardcoded number, plus the same UK-local-time note
  // as the incidents detail and line history pages.
  it('shows a LastUpdated caption with the real auto-refresh cadence and UK-time note', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    await renderPage();
    expect(screen.getByText(/Updated/)).toBeInTheDocument();
    expect(screen.getByText(/refreshes every 30s/)).toBeInTheDocument();
    expect(screen.getByText(/Times in UK local time/)).toBeInTheDocument();
  });
});

describe('TrackedTrainByUidPage tracking overlay', () => {
  beforeEach(() => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
  });

  it('renders the plain public view when logged out', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue(null);
    await renderPage();
    expect(screen.getByRole('button', { name: 'Track this train' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rename/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop tracking' })).not.toBeInTheDocument();
    expect(api.getTrackedTrainById).not.toHaveBeenCalled();
  });

  it('renders the plain public view when logged in but not tracking this exact train', async () => {
    // Neither field matches the URL's own uid/date -- a real tracked train
    // of this visitor's, just not this one.
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
      trackedTrainListItem({ trainUid: 'OTHER', serviceDate: '2026-08-31' }),
      trackedTrainListItem({ trainUid: 'W12345', serviceDate: '2020-01-01' }),
    ]);
    await renderPage();
    expect(screen.getByRole('button', { name: 'Track this train' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rename/i })).not.toBeInTheDocument();
    expect(api.getTrackedTrainById).not.toHaveBeenCalled();
  });

  it('renders owner controls instead of Track this train when the visitor already tracks this exact train', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
      trackedTrainListItem({ id: 7, trainUid: 'W12345', serviceDate: '2026-08-31' }),
    ]);
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Track this train' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Rename/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stop tracking' })).toBeInTheDocument();
    // ShareButton stays regardless of ownership.
    expect(screen.getByRole('button', { name: /share/i })).toBeInTheDocument();
    // Finding 4: `TrackedTrainListItem` (the `GET /Train/mine` match)
    // already carries everything the owner controls/journey overlay need
    // -- no second `GET /Train/{id}` fetch should ever fire.
    expect(api.getTrackedTrainById).not.toHaveBeenCalled();
  });

  it("puts a running train's delay before the owner's buttons", async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([trackedTrainListItem()]);
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({ delayMinutes: 12, journeyStops: [ORIGIN_STOP] }),
    );
    await renderPage();
    const stop = screen.getByRole('button', { name: 'Stop tracking' });
    expect(screen.getByText('Delay:').compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const stops = screen.getByRole('table', { name: 'Journey timeline' });
    expect(stop.compareDocumentPosition(stops) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  // Finding 1: a renamed/pinned train's custom name must show on the
  // overlay -- `toJourneyState(train)` alone hardcodes `customName: null`
  // (there's nothing per-subscriber on the public response to read it
  // from), so the page must overlay the visitor's own `customName` from
  // the `GET /Train/mine` match once one is found.
  it('shows the tracking owner custom name on the overlay', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
      trackedTrainListItem({ id: 7, trainUid: 'W12345', serviceDate: '2026-08-31', customName: 'My commute' }),
    ]);
    await renderPage();
    expect(screen.getByText('My commute')).toBeInTheDocument();
  });

  // Finding 2: `getMyTrackedTrains()` is an auxiliary "am I tracking this?"
  // check, not the primary content of this public page -- a transient
  // failure of it (matching app/page.tsx's own `.catch(() => null)`
  // precedent) must degrade to the plain public view for every visitor,
  // not crash the whole page.
  it('falls back to the plain public view when getMyTrackedTrains() itself fails', async () => {
    vi.mocked(api.getMyTrackedTrains).mockRejectedValue(new Error('boom'));
    await renderPage();
    expect(screen.getByRole('button', { name: 'Track this train' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rename/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Stop tracking' })).not.toBeInTheDocument();
  });

  // This page's whole reason for passing `afterDelete="refresh"` to
  // `TrackedTrainOwnerControls` (unlike `/train/by-id/[trackingId]`, which
  // takes the default `'redirect'`): this page's own URL -- the train's
  // real `(uid, date)` identity -- stays meaningful after the tracking
  // subscription is gone, so deleting it should stay put and let the
  // Server Component re-fetch, not navigate to `/journeys`.
  it('stays on the page and calls router.refresh() (not router.push) after deleting the tracked train', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
      trackedTrainListItem({ id: 7, trainUid: 'W12345', serviceDate: '2026-08-31' }),
    ]);
    const fetchMock = vi.fn(
      async (_: string, init?: RequestInit) => new Response(null, { status: init?.method === 'DELETE' ? 204 : 404 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Stop tracking' }));
    await waitFor(() => screen.getByRole('button', { name: 'Confirm stop tracking' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm stop tracking' }));

    // The DELETE waits out the undo window; closing the page sends it now.
    expect(fetchMock).not.toHaveBeenCalled();
    flushPendingDeletes();
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(`/api/Train/${testTrackingId(7)}?journeys=`, {
        method: 'DELETE',
        keepalive: true,
      });
    });
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
    expect(pushMock).not.toHaveBeenCalled();

    resetPendingDeletes();
    vi.unstubAllGlobals();
  });

  // The tracking-overlay match (`TrackedTrainListItem`) carries its own
  // `sharedGroupCount` -- this page must pass it through to
  // `DeleteTrainButton`'s confirm modal rather than dropping it, the same
  // as `TrackedTrainState` does on `/train/by-id/[trackingId]`.
  it('warns in the delete confirmation when the tracked train is shared into groups', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
      trackedTrainListItem({ id: 7, trainUid: 'W12345', serviceDate: '2026-08-31', sharedGroupCount: 2 }),
    ]);
    await renderPage();

    fireEvent.click(screen.getByRole('button', { name: 'Stop tracking' }));
    await waitFor(() => screen.getByRole('button', { name: 'Confirm stop tracking' }));
    expect(
      screen.getByText('This train is shared in 2 groups. It will be removed from those groups too.'),
    ).toBeInTheDocument();
  });
});

describe('toJourneyState', () => {
  it('carries journeyStops through unchanged from PublicTrainState', () => {
    const stop = {
      ...JOURNEY_STOP_DEFAULTS,
      crs: 'RDG',
      name: 'Reading',
      tiploc: null,
      kind: 'Origin' as const,
      scheduledArrival: null,
      scheduledDeparture: '2026-09-08T08:00:00Z',
      actualArrival: null,
      actualDeparture: null,
      estimatedArrival: null,
      estimatedDeparture: null,
      lastEventType: null,
      variationStatus: null,
      delayMinutes: null,
      stopStatus: 'Unknown' as const,
      skipSource: null,
      platform: '6',
      plannedPlatform: '4',
      platformChanged: true,
    };
    const result = toJourneyState({
      ...PUBLIC_TRAIN_DEFAULTS,
      trainsId: 1,
      trainUid: 'X12345',
      serviceDate: '2026-09-08',
      originCrs: 'RDG',
      originName: 'Reading',
      destinationCrs: 'WAT',
      destinationName: 'London Waterloo',
      scheduledDeparture: '2026-09-08T08:00:00Z',
      callingPoints: null,
      trainId: null,
      status: null,
      lastReportedLocation: null,
      lastEventType: null,
      delayMinutes: null,
      nextCallingPoint: null,
      etaNext: null,
      etaSource: null,
      journeyStops: [stop],
      mayHaveArrived: false,
    });

    expect(result.journeyStops).toEqual([stop]);
  });

  it('carries mayHaveArrived through from PublicTrainState', () => {
    const result = toJourneyState(
      publicTrainState({
        mayHaveArrived: true,
      }),
    );

    expect(result.mayHaveArrived).toBe(true);
  });
});

describe('generateMetadata', () => {
  beforeEach(() => {
    notFoundMock.mockClear();
    vi.mocked(api.getPreviewTrain).mockReset();
    vi.mocked(api.getPreviewTrain).mockRejectedValue(new Error('not stubbed'));
  });

  it('lists its own preview card, versioned by the train state the card shows', async () => {
    // On the train's own day, while it runs: its card is live.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T18:50:00Z'));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const train = publicTrainState({ originName: 'London Waterloo', destinationName: 'Woking' });
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(train);
    vi.mocked(api.getPreviewTrain).mockResolvedValue({ ...train, delayMinutes: 0 });
    const onTime = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    const [image] = onTime.openGraph?.images as { url: string; alt: string }[];
    expect(image).toEqual({
      url: expect.stringMatching(/^\/train\/W12345\/2026-08-31\/card\.png\?v=[0-9a-f]{8}$/) as unknown,
      alt: '19:32 London Waterloo to Woking on Distant Signal',
      width: 1200,
      height: 630,
      type: 'image/png',
    });
    expect(onTime.twitter).toMatchObject({ images: [{ url: image!.url }] });
    expect(api.getPreviewTrain).toHaveBeenCalledWith('W12345', '2026-08-31');

    const again = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    expect((again.openGraph?.images as { url: string }[])[0]!.url).toBe(image!.url);

    vi.mocked(api.getPreviewTrain).mockResolvedValue({ ...train, delayMinutes: 7 });
    const late = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    expect((late.openGraph?.images as { url: string }[])[0]!.url).not.toBe(image!.url);
  });

  it('still lists its card, unversioned by state, when the preview read fails', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState());
    vi.mocked(api.getPreviewTrain).mockRejectedValue(new Error('down'));
    const metadata = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    expect((metadata.openGraph?.images as { url: string }[])[0]!.url).toMatch(
      /^\/train\/W12345\/2026-08-31\/card\.png\?v=[0-9a-f]{8}$/,
    );
  });

  it('titles the page with origin and destination when both are known', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({ originName: 'London Waterloo', destinationName: 'Woking' }),
    );
    const metadata = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    expect(metadata.title).toBe('19:32 London Waterloo to Woking');
    // One train on one day: crawlable, never indexed.
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.openGraph?.title).toBe('19:32 London Waterloo to Woking · Distant Signal');
    expect(metadata.twitter).toMatchObject({
      card: 'summary_large_image',
      title: '19:32 London Waterloo to Woking · Distant Signal',
    });
  });

  it('falls back to a bare train uid title when origin/destination are unknown', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({ originCrs: null, originName: null, destinationCrs: null, destinationName: null }),
    );
    const metadata = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    expect(metadata.title).toBe('Train W12345');
  });

  // Evergreen (docs/style-guide.md "Live link previews"): the live state is
  // in the card image only, so a chat app's hours-old unfurl never says a
  // delay or a location that has moved on.
  it("describes the page, not the train's live state", async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({ lastReportedLocation: 'Woking', delayMinutes: 5, journeyStops: [ORIGIN_STOP] }),
    );
    const metadata = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    expect(metadata.description).toBe('19:32 WAT to WOK, Mon 31 Aug: calling points, platforms and live running.');
    expect(metadata.openGraph?.description).toBe(
      '19:32 WAT to WOK, Mon 31 Aug: calling points, platforms and live running.',
    );
    expect(metadata.description).not.toMatch(/late|Woking/);
  });

  it('says the same for a cancelled train or one cut short', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(publicTrainState({ status: 'cancelled' }));
    const cancelled = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    expect(cancelled.description).toBe('19:32 WAT to WOK, Mon 31 Aug: calling points, platforms and live running.');

    const raynes = { crs: 'RAY', name: 'Raynes Park', stopIndex: 5 };
    const waterloo = { crs: 'WAT', name: 'London Waterloo', stopIndex: 11 };
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({
        status: 'cancelled',
        cancellation: {
          kind: 'partial',
          startsFrom: null,
          terminatesAt: raynes,
          from: raynes,
          to: waterloo,
          sections: [{ from: raynes, to: waterloo }],
          reason: { code: 'TG', text: 'Driver', source: 'trust' },
          at: '2026-08-31T08:00:00Z',
        },
      }),
    );
    const cutShort = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    expect(cutShort.description).toBe('19:32 WAT to WOK, Mon 31 Aug: calling points, platforms and live running.');
  });

  it('names an untitled train by its UID', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({
        originCrs: null,
        originName: null,
        destinationCrs: null,
        destinationName: null,
        journeyStops: [ORIGIN_STOP],
      }),
    );
    const metadata = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    expect(metadata.description).toBe('Train W12345, Mon 31 Aug: calling points, platforms and live running.');
  });

  it('calls notFound() on ApiNotFoundError, matching the page component', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockRejectedValue(new ApiNotFoundError('not found'));
    await expect(generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) })).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
    expect(notFoundMock).toHaveBeenCalled();
  });

  it('calls notFound() for a malformed date, without fetching', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockClear();
    await expect(generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: 'not-a-date' }) })).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
    expect(notFoundMock).toHaveBeenCalled();
    expect(api.getTrainByUidAndDateForViewer).not.toHaveBeenCalled();
  });
});

describe('trainPageDescription', () => {
  const running: Parameters<typeof trainPageDescription>[1] = {
    serviceDate: '2026-11-01',
    serviceMode: 'train',
    liveTracking: true,
    status: 'en_route',
    trackingPhase: 'live',
    journeyStops: [ORIGIN_STOP],
  };

  it('says what the page has, with the date', () => {
    expect(trainPageDescription('13:42 Woking to London Waterloo', running)).toBe(
      '13:42 Woking to London Waterloo, Sun 1 Nov: calling points, platforms and live running.',
    );
  });

  it('a train not yet running still promises its calling points', () => {
    expect(
      trainPageDescription('13:42 Woking to London Waterloo', {
        ...running,
        status: 'awaiting_activation',
        trackingPhase: 'awaitingReport',
        journeyStops: null,
      }),
    ).toBe('13:42 Woking to London Waterloo, Sun 1 Nov: calling points, platforms and live running.');
  });

  it.each([null, []])('a live train with no stops (%j) promises no calling points', (journeyStops) => {
    expect(trainPageDescription('Train U06535', { ...running, serviceDate: '2026-11-16', journeyStops })).toBe(
      'Train U06535, Mon 16 Nov: live running.',
    );
  });

  it('a cancelled train with no stops keeps the usual description', () => {
    expect(
      trainPageDescription('Train U06535', {
        ...running,
        serviceDate: '2026-11-16',
        status: 'cancelled',
        journeyStops: null,
      }),
    ).toBe('Train U06535, Mon 16 Nov: calling points, platforms and live running.');
  });

  it('a service never tracked live has its timetable only', () => {
    expect(
      trainPageDescription('13:42 Woking to Guildford', {
        ...running,
        serviceMode: 'replacementBus',
        liveTracking: false,
        status: null,
        trackingPhase: 'timetableOnly',
      }),
    ).toBe('13:42 Woking to Guildford, Sun 1 Nov: calling points and timetabled times.');
  });
});

/** The train detail page shows its departure time twice, from two values
 * the backend writes independently of each other:
 *
 * - the **header**, via `toJourneyState`'s
 *   `pinScheduledDeparture: train.scheduledDeparture` (the
 *   `trains.scheduled_departure` column, stored already-zoned and never
 *   re-converted -- `crates/api/src/data/trains.rs`'s
 *   `find_or_create_train_with_schedule_match`), rendered by
 *   `lib/trackingName.ts`'s `trackedTrainDisplayName`;
 * - the **timetable row**, via `journeyStops[].scheduledDeparture`, which
 *   `crates/api/src/data/journey.rs` derives by converting the calling
 *   point's naive London wall-clock `bookedDeparture` through
 *   `london_to_utc`, rendered by `components/JourneyTimeline.tsx`.
 *
 * Both end at the same `lib/dateFormat.ts` `formatTime`, which pins
 * `Europe/London` -- so given one instant they cannot disagree, and this
 * test is what says so. It guards the rendering half of the same invariant
 * `crates/api/src/data/journey.rs`'s
 * `origin_stops_scheduled_departure_equals_the_pin_instant_it_was_matched_against`
 * guards on the data half: a header showing 10:00 above a table showing
 * 09:00 for one train (the BST-offset symptom that prompted this test) can
 * only come from the two *inputs* naming different instants, never from the
 * two render paths formatting one instant differently.
 *
 * The instant is deliberately on a BST date: 18:32Z is 19:32 London in
 * summer, so a path that dropped the `Europe/London` pinning and fell back
 * to the Node process's UTC would render 18:32 and fail. */
describe('header and timetable departure times', () => {
  const DEPARTURE = '2026-08-31T18:32:00Z'; // 19:32 London (BST, UTC+1)

  function originStop(scheduledDeparture: string) {
    return {
      ...JOURNEY_STOP_DEFAULTS,
      crs: 'WAT',
      name: 'London Waterloo',
      tiploc: null,
      kind: 'Origin' as const,
      scheduledArrival: null,
      scheduledDeparture,
      actualArrival: null,
      actualDeparture: null,
      estimatedArrival: null,
      estimatedDeparture: null,
      lastEventType: null,
      variationStatus: null,
      delayMinutes: null,
      stopStatus: 'Unknown' as const,
      skipSource: null,
      platform: null,
      plannedPlatform: null,
      platformChanged: false,
    };
  }

  it('renders one instant identically in the page header and the timetable row', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({
        originName: 'London Waterloo',
        destinationName: 'Woking',
        // The two independent inputs, set to the SAME instant -- which is
        // what a real schedule match always produces (see the Rust-side
        // test named above).
        scheduledDeparture: DEPARTURE,
        journeyStops: [originStop(DEPARTURE)],
      }),
    );

    await renderPage();

    const header = screen.getByText(byVisibleText(/London Waterloo \(WAT\) to Woking \(WOK\)/));
    const headerTime = /(\d{2}:\d{2})\s*$/.exec(header.textContent)?.[1];

    const row = screen.getAllByRole('row').find((r) => within(r).queryByText('London Waterloo') !== null);
    expect(row).toBeDefined();
    const rowTime = within(row!).getByText(/^\d{2}:\d{2}$/).textContent;

    expect(headerTime).toBe(rowTime);
    // Stated absolutely too, so a regression that broke BOTH paths the same
    // way (e.g. dropping the Europe/London pinning) still fails here rather
    // than passing on a shared error.
    expect(headerTime).toBe('19:32');
  });
});

describe('TrackedTrainByUidPage: buses and ferries', () => {
  // The schedule-only view of an untracked bus: no shared row
  // (`trainsId: 0`), no live fields.
  const bus = (serviceMode: 'replacementBus' | 'bus' | 'ferry') =>
    publicTrainState({
      trainsId: 0,
      trainUid: 'C30818',
      trainId: null,
      status: null,
      lastReportedLocation: null,
      lastEventType: null,
      delayMinutes: null,
      nextCallingPoint: null,
      serviceMode,
      liveTracking: false,
    });

  it.each([
    ['replacementBus', 'Rail replacement bus · UID C30818', 'Track this bus'],
    ['bus', 'Bus service · UID C30818', 'Track this bus'],
    ['ferry', 'Ferry · UID C30818', 'Track this ferry'],
  ] as const)('%s: the header uses the mode label and the page says timetabled only', async (mode, heading, button) => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(bus(mode));
    await renderPage('C30818');
    expect(screen.getByText(heading)).toBeInTheDocument();
    expect(screen.getByText(/Timetabled only. Buses and ferries aren't tracked live/)).toBeInTheDocument();
    expect(screen.queryByText(/Waiting/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: button })).toBeInTheDocument();
    expect(screen.getByText(/there are no live alerts for buses and ferries/)).toBeInTheDocument();
  });

  it('a train is named by its time and route, with the UID as secondary text', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(
      publicTrainState({ serviceMode: 'train', liveTracking: true }),
    );
    await renderPage();
    expect(screen.getByRole('heading', { level: 1, name: '19:32 WAT to WOK' })).toBeInTheDocument();
    expect(screen.getByText('UID W12345')).toBeInTheDocument();
  });

  it('the metadata says a bus or ferry has its timetable only', async () => {
    const state = toJourneyState(bus('bus'));
    expect(state.serviceMode).toBe('bus');
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(bus('ferry'));
    const metadata = await generateMetadata({ params: Promise.resolve({ uid: 'C30818', date: '2026-08-31' }) });
    expect(metadata.description).toMatch(/: calling points and timetabled times\.$/);
    expect(metadata.description).not.toMatch(/live/);
  });
});

describe('a pruned train served from a journey leg (DS-638)', () => {
  const snapshotTrain = () =>
    publicTrainState({
      trainDetail: 'snapshot',
      snapshotAt: '2026-10-01T03:00:00Z',
      trainId: null,
      status: 'completed',
      delayMinutes: 6,
      lastReportedLocation: null,
      lastEventType: null,
      nextCallingPoint: null,
      operatorName: null,
      operatorCode: null,
      trackingPhase: null,
      originName: 'London Waterloo',
      destinationName: 'Woking',
      journeyStops: [ORIGIN_STOP],
    });

  beforeEach(() => {
    notFoundMock.mockClear();
    vi.mocked(api.getPreviewTrain).mockReset();
    vi.mocked(api.getPreviewTrain).mockRejectedValue(new Error('not stubbed'));
    vi.mocked(api.getTrainByUidAndDateForViewer).mockResolvedValue(snapshotTrain());
  });

  it('shows the booked timetable and recorded outcome with the neutral note, and nothing live', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('London Waterloo to Woking');
    expect(screen.getByText(/Live details for this train are no longer kept\./)).toBeInTheDocument();
    expect(screen.getByText(/The booked timetable is shown\./)).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Journey timeline' })).toBeInTheDocument();
    expect(screen.queryByText(/refreshes every/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Waiting for its first movement report/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Last reported/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Track this/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /share/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^View on/ })).not.toBeInTheDocument();
  });

  it("puts the owner's buttons between the outcome and the stops", async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([trackedTrainListItem()]);
    await renderPage();
    const stop = screen.getByRole('button', { name: 'Stop tracking' });
    const outcome = screen.getByText('This train arrived at Woking.');
    expect(outcome.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const stops = screen.getByRole('table', { name: 'Journey timeline' });
    expect(stop.compareDocumentPosition(stops) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('passes the share token to the fetch on a share-link route', async () => {
    const element = await renderTrainPage('W12345', '2026-08-31', 'Tok_en-1');
    renderWithMantine(element);
    expect(api.getTrainByUidAndDateForViewer).toHaveBeenCalledWith('W12345', '2026-08-31', 'Tok_en-1');
  });

  it('keeps the metadata generic: no route, times or card from the private copy', async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) });
    expect(metadata.title).toBe('Train W12345');
    expect(metadata.description).toBe('A train from a journey.');
    expect(JSON.stringify(metadata)).not.toMatch(/Waterloo|Woking|WAT|WOK|card\.png/);
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
    expect(api.getPreviewTrain).not.toHaveBeenCalled();
  });

  it('stays the usual not-found for a viewer the api gave a 404', async () => {
    vi.mocked(api.getTrainByUidAndDateForViewer).mockRejectedValue(new ApiNotFoundError('not found'));
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(generateMetadata({ params: Promise.resolve({ uid: 'W12345', date: '2026-08-31' }) })).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
  });

  it('forces the route dynamic so nothing is stored or shared', () => {
    expect(dynamic).toBe('force-dynamic');
  });
});
