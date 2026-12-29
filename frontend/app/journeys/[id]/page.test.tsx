import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import JourneyDetailPage, { generateMetadata } from './page';
import * as api from '@/lib/api';
import type { JourneyDetail, JourneyLegDetail, TrackedTrainState } from '@/lib/types';
import {
  testLegId,
  testPublicId,
  JOURNEY_DETAIL_DEFAULTS,
  JOURNEY_LEG_DEFAULTS,
  JOURNEY_STOP_DEFAULTS,
  TRACKED_TRAIN_STATE_DEFAULTS,
  testBreakId,
  testTemplateId,
} from '@/test/apiDefaults';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    getJourney: vi.fn(),
    getJourneyTemplate: vi.fn(),
    getAllTocs: vi.fn(async () => [{ code: 'GR', name: 'London North Eastern Railway' }]),
    getSessionOrLoggedOut: vi.fn(async () => ({ calendarFeedEnabled: false })),
  };
});

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT ${url}`);
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => '/journeys/167',
  useSearchParams: () => new URLSearchParams(''),
}));

// `getSiteOrigin()` (lib/siteOrigin.ts), called unconditionally by this
// page to build `ShareJourneyControl`'s `origin` prop, reads
// `next/headers` when `NEXT_PUBLIC_SITE_URL` isn't set -- there is no Next
// request context in a unit test. Same stub shape
// `app/groups/[id]/page.test.tsx` uses for the same reason.
vi.mock('next/headers', () => ({
  headers: async () => ({ get: () => null }),
}));

function trackedState(overrides: Partial<TrackedTrainState> = {}): TrackedTrainState {
  return {
    ...TRACKED_TRAIN_STATE_DEFAULTS,
    id: 1,
    serviceDate: '2026-09-22',
    pinOriginCrs: 'KGX',
    pinDestinationCrs: 'EDB',
    pinOriginName: null,
    pinDestinationName: null,
    resolutionStatus: 'resolved',
    trainUid: 'P9E010',
    trainId: null,
    status: 'en_route',
    lastReportedLocation: null,
    lastEventType: null,
    delayMinutes: 22,
    nextCallingPoint: null,
    etaNext: null,
    etaSource: null,
    scheduleDestinationCrs: 'EDB',
    scheduleDestinationName: 'Edinburgh',
    scheduleCallingPoints: null,
    journeyStops: [
      {
        ...JOURNEY_STOP_DEFAULTS,
        crs: 'KGX',
        name: 'London Kings Cross',
        tiploc: null,
        kind: 'Origin',
        scheduledArrival: null,
        scheduledDeparture: '2026-09-22T15:00:00Z',
        actualArrival: null,
        actualDeparture: '2026-09-22T15:00:00Z',
        estimatedArrival: null,
        estimatedDeparture: null,
        lastEventType: 'DEPARTURE',
        variationStatus: null,
        delayMinutes: 0,
        stopStatus: 'Called',
        skipSource: null,
        platform: null,
        plannedPlatform: null,
        platformChanged: false,
      },
      {
        ...JOURNEY_STOP_DEFAULTS,
        crs: 'YRK',
        name: 'York',
        tiploc: null,
        kind: 'Intermediate',
        scheduledArrival: '2026-09-22T17:00:00Z',
        scheduledDeparture: null,
        actualArrival: null,
        actualDeparture: null,
        estimatedArrival: '2026-09-22T17:22:00Z',
        estimatedDeparture: null,
        lastEventType: null,
        variationStatus: null,
        delayMinutes: null,
        stopStatus: 'Scheduled',
        skipSource: null,
        platform: null,
        plannedPlatform: null,
        platformChanged: false,
      },
    ],
    mayHaveArrived: false,
    customName: null,
    sharedGroupCount: 0,
    ...overrides,
  };
}

function matchedLeg(overrides: Partial<JourneyLegDetail> = {}): JourneyLegDetail {
  return {
    kind: 'train',
    ...JOURNEY_LEG_DEFAULTS,
    id: 1,
    originCrs: 'KGX',
    originName: null,
    destinationCrs: 'YRK',
    destinationName: null,
    serviceDate: '2026-09-22',
    departAfter: null,
    departBefore: null,
    arriveAfter: null,
    arriveBefore: null,
    windowSearched: false,
    matchMode: 'manual',
    trackedTrainState: trackedState(),
    legSkip: null,
    ...overrides,
  };
}

function baseJourney(overrides: Partial<JourneyDetail> = {}): JourneyDetail {
  return {
    ...JOURNEY_DETAIL_DEFAULTS,
    id: 167,
    publicId: testPublicId(167),
    customName: null,
    createdAt: '2026-09-22T00:00:00Z',
    legs: [matchedLeg()],
    isOwner: false,
    shareLink: null,
    sharedWithGroups: [],
    ...overrides,
  };
}

async function renderPage(id = testPublicId(167)) {
  return renderWithMantine(await JourneyDetailPage({ params: Promise.resolve({ id }) }));
}

/** The owner's actions menu beside the name. */
const actionsButton = () => screen.queryByRole('button', { name: 'More actions for this journey' });
/** An item of the open menu. `hidden`: jsdom measures everything 0x0, so
 * floating-ui hides the dropdown (see AccountMenu.test.tsx). */
const action = (name: string) => screen.queryByRole('menuitem', { name, hidden: true });
async function openActions() {
  if (action('Delete journey') === null) fireEvent.click(actionsButton()!);
  await screen.findByRole('menuitem', { name: 'Delete journey', hidden: true });
}

describe('JourneyDetailPage ids in the URL', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.mocked(api.getJourney).mockReset();
  });

  it('moves a numeric URL to the opaque one after the read, keeping the query', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney());
    await expect(
      JourneyDetailPage({
        params: Promise.resolve({ id: '167' }),
        searchParams: Promise.resolve({ break: '5', src: 'push' }),
      }),
    ).rejects.toThrow(`NEXT_REDIRECT /journeys/${testPublicId(167)}?break=5&src=push`);
    expect(api.getJourney).toHaveBeenCalledWith('167');
  });

  it('never redirects when the read is refused', async () => {
    vi.mocked(api.getJourney).mockRejectedValue(new api.ApiNotFoundError('http://api/Journeys/167'));
    await expect(JourneyDetailPage({ params: Promise.resolve({ id: '167' }) })).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('renders an opaque URL without redirecting', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney());
    await renderPage();
    expect(api.getJourney).toHaveBeenCalledWith(testPublicId(167));
  });

  it('answers 404 for an id of neither form without asking the api', async () => {
    await expect(JourneyDetailPage({ params: Promise.resolve({ id: 'j_nope' }) })).rejects.toThrow('NEXT_NOT_FOUND');
    expect(api.getJourney).not.toHaveBeenCalled();
  });
});

describe('JourneyDetailPage generateMetadata (DS-534)', () => {
  beforeEach(() => {
    vi.mocked(api.getJourney).mockReset();
  });

  const meta = (id = testPublicId(167)) => generateMetadata({ params: Promise.resolve({ id }) });

  it("titles the tab with the journey's own name, the same as its h1", async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      openSuiteJourney({ legs: [openLeg({ originName: 'London Kings Cross', destinationName: 'Edinburgh' })] }),
    );
    expect(await meta()).toMatchObject({
      title: 'London Kings Cross (KGX) to Edinburgh (EDB), 22 Sep 2026',
      robots: { index: false },
    });
  });

  it('prefers a custom name, and never adds link-preview cards', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(openSuiteJourney({ customName: 'Work trip' }));
    const result = await meta();
    expect(result.title).toBe('Work trip');
    expect(result.openGraph).toBeUndefined();
    expect(result.twitter).toBeUndefined();
  });

  it.each<[string, Error]>([
    ['signed out', new api.ApiUnauthorizedError('http://api/Journeys/167')],
    ['not theirs or missing', new api.ApiNotFoundError('http://api/Journeys/167')],
    ['an outage', new Error('boom')],
  ])('keeps the generic title when the read fails (%s)', async (_why, error) => {
    vi.mocked(api.getJourney).mockRejectedValue(error);
    expect(await meta()).toEqual({ title: 'Journey', robots: { index: false } });
  });

  it('keeps the generic title for a malformed id without asking the api', async () => {
    expect(await meta('j_nope')).toEqual({ title: 'Journey', robots: { index: false } });
    expect(api.getJourney).not.toHaveBeenCalled();
  });
});

describe('JourneyDetailPage', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  // A null customName defaults to the route, not a flat "Tracked journey".
  it('defaults the <h1> to the route when there is no custom name', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney());
    await renderPage();
    expect(
      screen.getByRole('heading', { level: 1, name: /London Kings Cross \(KGX\) to York \(YRK\)/ }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Tracked journey')).not.toBeInTheDocument();
  });

  // DS-144: a train leg saved before its train had a timetable has no
  // station on either end. The heading names its train, never
  // "Unknown station".
  it('names a journey with no stations by its train in the <h1>', async () => {
    const routeless = trackedState({
      pinOriginCrs: null,
      pinDestinationCrs: null,
      scheduleDestinationCrs: null,
      scheduleDestinationName: null,
      journeyStops: [],
      trainUid: 'W12345',
      status: null,
    });
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({
        legs: [matchedLeg({ originCrs: null, destinationCrs: null, trackedTrainState: routeless })],
      }),
    );
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Train W12345, 22 Sep 2026$/);
    expect(screen.queryByText(/Unknown station/)).not.toBeInTheDocument();
  });

  it('names a journey with no stations and no train by its date in the <h1>', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({
        legs: [matchedLeg({ originCrs: null, destinationCrs: null, matchMode: 'unmatched', trackedTrainState: null })],
      }),
    );
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Journey on 22 Sep 2026$/);
  });

  it('still honours a real custom name when one is set', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ customName: "Trip to Grandma's" }));
    await renderPage();
    expect(screen.getByRole('heading', { level: 1, name: "Trip to Grandma's" })).toBeInTheDocument();
  });

  // Without a freshness timestamp nothing says when the page's figures were
  // measured.
  it('shows a "Data as of" freshness line', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney());
    await renderPage();
    expect(screen.getByText(/Data as of/)).toBeInTheDocument();
  });

  // A single-leg journey has nothing to number or connect.
  it('does not number legs or show a per-leg summary line for a single-leg journey', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney());
    await renderPage();
    expect(screen.queryByText(/Leg 1 of/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Leg 1 /)).not.toBeInTheDocument();
  });

  describe('a multi-leg journey', () => {
    function twoLegJourney(): JourneyDetail {
      return baseJourney({
        legs: [
          matchedLeg({ id: 1, originCrs: 'KGX', destinationCrs: 'YRK' }),
          matchedLeg({
            id: 2,
            originCrs: 'YRK',
            destinationCrs: 'NCL',
            trackedTrainState: null,
          }),
        ],
      });
    }

    // Numbering the legs makes the journey read as a chain.
    it('numbers each leg "Leg N of M"', async () => {
      vi.mocked(api.getJourney).mockResolvedValue(twoLegJourney());
      await renderPage();
      expect(screen.getByText('Leg 1 of 2')).toBeInTheDocument();
      expect(screen.getByText('Leg 2 of 2')).toBeInTheDocument();
    });

    // Same finding: a connector between legs naming the change point.
    it('draws a connector naming the change point after a non-final leg', async () => {
      vi.mocked(api.getJourney).mockResolvedValue(twoLegJourney());
      await renderPage();
      const connector = screen.getByText(/Change at York/);
      expect(connector).toBeInTheDocument();
      // The down arrow is decorative: aria-hidden, not read as "down arrow".
      expect(connector.querySelector('[aria-hidden="true"]')).toHaveTextContent('↓');
    });

    // The headline fix: the rollup badge alone would show only "Needs a
    // train picked" (leg 2, unmatched outranks delayed) and fully hide
    // leg 1's real 22-minute delay. The per-leg summary line must
    // surface both facts.
    it("surfaces every leg's own status in one summary line, not just the worst one", async () => {
      vi.mocked(api.getJourney).mockResolvedValue(twoLegJourney());
      await renderPage();
      expect(screen.getByText('Leg 1 22 min late · Leg 2 needs a train picked')).toBeInTheDocument();
      // And the header badge (worst-status rollup) is still present too --
      // this is additive, not a replacement. (I15/2.3: the badge itself
      // now also counts and links to the unmatched leg.)
      expect(screen.getByText('1 leg needs a train')).toBeInTheDocument();
    });
  });
});

function openLeg(overrides: Partial<JourneyLegDetail> = {}): JourneyLegDetail {
  return {
    kind: 'train',
    ...JOURNEY_LEG_DEFAULTS,
    id: 1,
    originCrs: 'KGX',
    originName: null,
    destinationCrs: 'EDB',
    destinationName: null,
    serviceDate: '2026-09-22',
    departAfter: null,
    departBefore: null,
    arriveAfter: null,
    arriveBefore: null,
    windowSearched: false,
    matchMode: 'unmatched',
    trackedTrainState: null,
    legSkip: null,
    ...overrides,
  };
}

function openSuiteTrackedState(overrides: Partial<TrackedTrainState> = {}): TrackedTrainState {
  return {
    ...TRACKED_TRAIN_STATE_DEFAULTS,
    id: 1,
    serviceDate: '2026-09-22',
    pinOriginCrs: 'KGX',
    pinDestinationCrs: 'EDB',
    pinOriginName: null,
    pinDestinationName: null,
    resolutionStatus: 'resolved',
    trainUid: 'C21373',
    trainId: null,
    status: 'en_route',
    lastReportedLocation: null,
    lastEventType: null,
    delayMinutes: null,
    nextCallingPoint: null,
    etaNext: null,
    etaSource: null,
    scheduleDestinationCrs: null,
    scheduleDestinationName: null,
    scheduleCallingPoints: null,
    journeyStops: null,
    mayHaveArrived: false,
    sharedGroupCount: 0,
    customName: null,
    ...overrides,
  };
}

function openSuiteJourney(overrides: Partial<JourneyDetail> = {}): JourneyDetail {
  return {
    ...JOURNEY_DETAIL_DEFAULTS,
    id: 1,
    publicId: 'j_1',
    customName: null,
    createdAt: '2026-09-22T10:00:00Z',
    legs: [openLeg()],
    isOwner: true,
    shareLink: null,
    sharedWithGroups: [],
    ...overrides,
  };
}

describe('JourneyDetailPage title (M18)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('defaults the <h1> to the route/date when there is no custom name, using resolved names when available', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"results":[],"nextCursor":null}', { status: 200 })),
    );
    vi.mocked(api.getJourney).mockResolvedValue(
      openSuiteJourney({ legs: [openLeg({ originName: 'London Kings Cross', destinationName: 'Edinburgh' })] }),
    );

    renderWithMantine(await JourneyDetailPage({ params: Promise.resolve({ id: testPublicId(167) }) }));
    await screen.findAllByText(/No scheduled trains match this window\./);

    expect(
      screen.getByRole('heading', { level: 1, name: 'London Kings Cross (KGX) to Edinburgh (EDB), 22 Sep 2026' }),
    ).toBeInTheDocument();
    expect(screen.queryByText('Tracked journey')).not.toBeInTheDocument();
  });

  it('falls back to bare CRS codes in the title when no station name resolved', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"results":[],"nextCursor":null}', { status: 200 })),
    );
    vi.mocked(api.getJourney).mockResolvedValue(openSuiteJourney());

    renderWithMantine(await JourneyDetailPage({ params: Promise.resolve({ id: testPublicId(167) }) }));
    await screen.findAllByText(/No scheduled trains match this window\./);

    expect(screen.getByRole('heading', { level: 1, name: 'KGX to EDB, 22 Sep 2026' })).toBeInTheDocument();
  });

  it('still prefers a real customName over the computed default', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"results":[],"nextCursor":null}', { status: 200 })),
    );
    vi.mocked(api.getJourney).mockResolvedValue(openSuiteJourney({ customName: 'My commute' }));

    renderWithMantine(await JourneyDetailPage({ params: Promise.resolve({ id: testPublicId(167) }) }));
    await screen.findAllByText(/No scheduled trains match this window\./);

    expect(screen.getByRole('heading', { level: 1, name: 'My commute' })).toBeInTheDocument();
    // The route and date the custom name hides come back under it, as on
    // the Track list row (the open leg's own card says the same once more).
    expect(screen.getAllByText('KGX to EDB, 22 Sep 2026')).toHaveLength(2);
  });

  it('names a journey with no legs plainly', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(openSuiteJourney({ legs: [] }));

    renderWithMantine(await JourneyDetailPage({ params: Promise.resolve({ id: testPublicId(167) }) }));

    expect(screen.getByRole('heading', { level: 1, name: 'Journey with no legs yet' })).toBeInTheDocument();
  });

  it("spans a multi-leg journey from the first leg's origin to the last leg's destination", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"results":[],"nextCursor":null}', { status: 200 })),
    );
    vi.mocked(api.getJourney).mockResolvedValue(
      openSuiteJourney({
        legs: [
          openLeg({ id: 1, originCrs: 'KGX', destinationCrs: 'YRK', matchMode: 'manual' }),
          openLeg({ id: 2, originCrs: 'YRK', destinationCrs: 'NCL' }),
        ],
      }),
    );

    renderWithMantine(await JourneyDetailPage({ params: Promise.resolve({ id: testPublicId(167) }) }));
    await screen.findAllByText(/No scheduled trains match this window\./);

    expect(screen.getByRole('heading', { level: 1, name: 'KGX to NCL, 22 Sep 2026' })).toBeInTheDocument();
  });
});

describe('JourneyDetailPage "Add a leg" gating (M16)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('hides "Add a leg" while the current (last) leg still needs a train picked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"results":[],"nextCursor":null}', { status: 200 })),
    );
    vi.mocked(api.getJourney).mockResolvedValue(openSuiteJourney());

    renderWithMantine(await JourneyDetailPage({ params: Promise.resolve({ id: testPublicId(167) }) }));
    await screen.findAllByText(/No scheduled trains match this window\./);

    await openActions();
    expect(action('Add a leg')).toBeNull();
  });

  it('shows "Add a leg" once the last leg has a matched train', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      openSuiteJourney({ legs: [openLeg({ matchMode: 'manual', trackedTrainState: openSuiteTrackedState() })] }),
    );

    renderWithMantine(await JourneyDetailPage({ params: Promise.resolve({ id: testPublicId(167) }) }));

    await openActions();
    expect(action('Add a leg')).not.toBeNull();
  });

  it('never shows "Add a leg" to a non-owning group member, matched or not', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      openSuiteJourney({
        isOwner: false,
        legs: [openLeg({ matchMode: 'manual', trackedTrainState: openSuiteTrackedState() })],
      }),
    );

    renderWithMantine(await JourneyDetailPage({ params: Promise.resolve({ id: testPublicId(167) }) }));

    expect(actionsButton()).not.toBeInTheDocument();
  });
});

describe('JourneyDetailPage "Delete journey" button', () => {
  // Feature request: "journeys should be mutable ... delete parts or even
  // the whole journey" -- owner-only, same gating as every other
  // owner-only action on this page (`DELETE /Journeys/{id}` 404s a
  // non-owner identically to a nonexistent journey).
  it('renders for the owner', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true }));
    await renderPage();
    await openActions();
    expect(action('Delete journey')).not.toBeNull();
  });

  it('does not render for a non-owner shared-group viewer', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: false }));
    await renderPage();
    expect(actionsButton()).not.toBeInTheDocument();
  });
});

describe('JourneyDetailPage share icon', () => {
  it('renders one share icon for the owner, with no old text buttons', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true }));
    await renderPage();
    expect(screen.getAllByRole('button', { name: 'Share this journey' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Get shareable link' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Manage shared link' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Share with a group' })).not.toBeInTheDocument();
  });

  it('does not render for a non-owner shared-group viewer', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: false }));
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Share this journey' })).not.toBeInTheDocument();
  });

  it('sits beside the title, before the actions menu', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true }));
    await renderPage();
    const share = screen.getByRole('button', { name: 'Share this journey' });
    const heading = screen.getByRole('heading', { level: 1 });
    const header = heading.parentElement?.parentElement;
    expect(header).toContainElement(share);
    expect(header).toContainElement(actionsButton());
    expect(share.compareDocumentPosition(actionsButton()!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('JourneyDetailPage "Download calendar file" button', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  it("downloads the owner's journey while the calendar feed is on", async () => {
    vi.mocked(api.getSessionOrLoggedOut).mockResolvedValueOnce({ calendarFeedEnabled: true } as never);
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true }));
    await renderPage();
    await openActions();
    expect(action('Download calendar file')).not.toBeNull();
  });

  it("saves the file when the api has it, and says so when it hasn't", async () => {
    vi.mocked(api.getSessionOrLoggedOut).mockResolvedValueOnce({ calendarFeedEnabled: true } as never);
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true }));
    await renderPage();
    const id = testPublicId(167);
    vi.mocked(fetch).mockResolvedValueOnce(new Response('no journey with that id', { status: 404 }));
    const createObjectURL = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
    await openActions();
    fireEvent.click(action('Download calendar file')!);
    expect(
      await screen.findByText("Couldn't download the calendar file. It may have been removed."),
    ).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(`/api/Journeys/${id}/calendar.ics`);
    expect(createObjectURL).not.toHaveBeenCalled();
    vi.mocked(fetch).mockResolvedValueOnce(new Response('BEGIN:VCALENDAR', { status: 200 }));
    await openActions();
    fireEvent.click(action('Download calendar file')!);
    await waitFor(() => expect(createObjectURL).toHaveBeenCalledTimes(1));
  });

  it('shows that the download is under way, and starts only one', async () => {
    vi.mocked(api.getSessionOrLoggedOut).mockResolvedValueOnce({ calendarFeedEnabled: true } as never);
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true }));
    await renderPage();
    let answer!: (response: Response) => void;
    vi.mocked(fetch).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await openActions();
    fireEvent.click(action('Download calendar file')!);
    await waitFor(() => expect(actionsButton()).toHaveAttribute('aria-busy', 'true'));
    expect(actionsButton()).toBeEnabled();
    expect(screen.getByText('Downloading the calendar file')).toHaveAttribute('role', 'status');
    await openActions();
    fireEvent.click(action('Download calendar file')!);
    expect(fetch).toHaveBeenCalledTimes(1);
    answer(new Response('', { status: 404 }));
    await waitFor(() => expect(actionsButton()).not.toHaveAttribute('aria-busy'));
    expect(screen.queryByText('Downloading the calendar file')).not.toBeInTheDocument();
  });

  it('is not offered while the feed is off, or to a non-owner', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true }));
    await renderPage();
    await openActions();
    expect(action('Download calendar file')).toBeNull();
    cleanup();
    vi.mocked(api.getSessionOrLoggedOut).mockResolvedValueOnce({ calendarFeedEnabled: true } as never);
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: false }));
    await renderPage();
    expect(actionsButton()).not.toBeInTheDocument();
  });
});

describe('JourneyDetailPage "Track this journey again" button', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  it('is in the menu for the owner', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true }));
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Track this journey again' })).not.toBeInTheDocument();
    await openActions();
    expect(action('Track this journey again')).not.toBeNull();
  });

  it('is a button for a non-owner shared-group viewer', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: false }));
    await renderPage();
    expect(screen.getByRole('button', { name: 'Track this journey again' })).toBeInTheDocument();
  });
});

/** Spec 2026-10-20 §2.3: an untracked leg sits in the journey like any
 * other, with connections worked out across mixed legs. */
describe('JourneyDetailPage: untracked legs', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function tubeLeg(overrides: Partial<JourneyLegDetail> = {}): JourneyLegDetail {
    return {
      ...JOURNEY_LEG_DEFAULTS,
      id: 2,
      kind: 'untracked',
      originCrs: null,
      originName: 'York',
      destinationCrs: null,
      destinationName: 'York Minster',
      serviceDate: '2026-09-22',
      departAfter: null,
      departBefore: null,
      arriveAfter: null,
      arriveBefore: null,
      windowSearched: false,
      matchMode: 'manual',
      trackedTrainState: null,
      legSkip: null,
      transitMode: 'walk',
      lineName: null,
      plannedDeparture: '2026-09-22T17:15:00Z',
      plannedArrival: '2026-09-22T17:35:00Z',
      untrackedStatus: 'planned',
      ...overrides,
    };
  }

  it('shows an untracked leg as its own card, not as a leg that needs a train', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true, legs: [matchedLeg(), tubeLeg()] }));
    await renderPage();
    expect(screen.getByText('Walk')).toBeInTheDocument();
    expect(screen.getByText('York to York Minster')).toBeInTheDocument();
    expect(screen.getByText('22 Sep 2026, 18:15 to 18:35')).toBeInTheDocument();
    expect(screen.getByText('Times are planned. We have no live data for this leg.')).toBeInTheDocument();
    expect(screen.queryByText(/needs a train/)).not.toBeInTheDocument();
    expect(screen.queryByText(/pick a train/i)).not.toBeInTheDocument();
    // "Add a leg" follows an untracked last leg.
    await openActions();
    expect(action('Add a leg')).not.toBeNull();
  });

  it('offers a regular journey only when there is a train to make it from', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true, legs: [matchedLeg(), tubeLeg()] }));
    await renderPage();
    await openActions();
    expect(action('Make this a regular journey')).not.toBeNull();
    cleanup();
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({ isOwner: true, legs: [tubeLeg({ transitMode: 'tube', lineName: 'Victoria' })] }),
    );
    await renderPage();
    await openActions();
    expect(action('Delete journey')).not.toBeNull();
    expect(action('Make this a regular journey')).toBeNull();
  });

  it.each([
    ['Add a leg', [matchedLeg(), tubeLeg()], 'Add a leg to this journey'],
    ['Add a leg at the start', [tubeLeg(), matchedLeg()], 'Add a leg at the start'],
  ])('"%s" shows it is busy while it looks up the station', async (name, legs, title) => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true, legs }));
    await renderPage();
    const answers: ((response: Response) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => answers.push(resolve))),
    );
    await openActions();
    fireEvent.click(action(name)!);
    await waitFor(() => expect(actionsButton()).toHaveAttribute('aria-busy', 'true'));
    expect(screen.getByText('Finding the station')).toHaveAttribute('role', 'status');
    expect(screen.queryByText(title, { selector: 'h2' })).not.toBeInTheDocument();
    await waitFor(() => expect(answers).toHaveLength(1));
    // Opened again meanwhile, the menu makes way for the dialog.
    await waitFor(() => expect(actionsButton()).toHaveAttribute('aria-expanded', 'false'));
    fireEvent.click(actionsButton()!);
    expect(actionsButton()).toHaveAttribute('aria-expanded', 'true');
    answers[0]!(new Response('[]', { status: 200 }));
    expect(await screen.findByText(title, { selector: 'h2' })).toBeInTheDocument();
    expect(screen.queryByText('Finding the station')).not.toBeInTheDocument();
    expect(screen.getByLabelText('More actions for this journey', { selector: 'button' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it("works out the change from a late train's estimated arrival to the next leg", async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({ legs: [matchedLeg(), tubeLeg({ transitMode: 'tube' })] }),
    );
    await renderPage();
    // The train is estimated at York at 18:22 (BST), the ride leaves 18:15.
    expect(
      screen.getByText(/Change at York, arrive est\. 18:22\. The next leg leaves before this one arrives\./),
    ).toBeInTheDocument();
  });

  it('says how long the change is when the connection works', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({
        legs: [
          tubeLeg({
            id: 1,
            transitMode: 'tube',
            plannedDeparture: '2026-09-22T14:20:00Z',
            plannedArrival: '2026-09-22T14:48:00Z',
          }),
          matchedLeg({ id: 2 }),
        ],
      }),
    );
    await renderPage();
    // Ride arrives 15:48 BST, the train leaves King's Cross at 16:00.
    expect(screen.getByText(/Change at York Minster, arrive 15:48\. 12 min to change\./)).toBeInTheDocument();
    // Named from the walk's place, never "Unknown station".
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^York to York \(YRK\), 22 Sep 2026$/);
  });

  it('says a tight change usually needs more time, and never that it is missed', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({
        legs: [
          tubeLeg({
            id: 1,
            transitMode: 'tube',
            plannedDeparture: '2026-09-22T14:20:00Z',
            plannedArrival: '2026-09-22T14:48:00Z',
          }),
          matchedLeg({ id: 2, connection: { gapMinutes: 12, minimumChangeMinutes: 15, state: 'tight' } }),
        ],
      }),
    );
    await renderPage();
    expect(
      screen.getByText(/Change at York Minster, arrive 15:48\. 12 min to change, usually needs 15\./),
    ).toBeInTheDocument();
    expect(screen.queryByText(/miss/i)).not.toBeInTheDocument();
  });

  it('re-times a timetabled leg after a late train, and takes the change after it from there', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({
        legs: [
          tubeLeg({
            id: 1,
            plannedDeparture: '2026-09-22T14:20:00Z',
            plannedArrival: '2026-09-22T14:48:00Z',
            connection: null,
          }),
          tubeLeg({
            id: 2,
            transitMode: 'tram',
            plannedDeparture: '2026-09-22T14:50:00Z',
            plannedArrival: '2026-09-22T15:00:00Z',
            connection: {
              gapMinutes: 7,
              minimumChangeMinutes: null,
              state: 'ok',
              nextTimetabled: { departure: '2026-09-22T14:55:00Z', arrival: '2026-09-22T15:05:00Z' },
            },
          }),
          matchedLeg({ id: 3 }),
        ],
      }),
    );
    await renderPage();
    expect(
      screen.getByText('On the timetable, the next tram once you get there leaves at 15:55 and gets in at 16:05.'),
    ).toBeInTheDocument();
    // The change after the tram is from its re-timed arrival.
    expect(screen.getByText(/arrive 16:05\./)).toBeInTheDocument();
  });

  it('summarises a multi-leg journey with each untracked state', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({
        legs: [
          tubeLeg({ id: 1, transitMode: 'tube', untrackedStatus: 'done' }),
          tubeLeg({ id: 2, transitMode: 'tube', untrackedStatus: 'inProgress' }),
        ],
      }),
    );
    await renderPage();
    expect(screen.getByText('Leg 1 done · Leg 2 in progress (not live tracked)')).toBeInTheDocument();
    // The header badge of a journey with no train legs is its own worst.
    expect(screen.getAllByText('In progress (not live tracked)').length).toBeGreaterThanOrEqual(2);
  });
});

/** Mid-journey changes spec 2026-10-22 §6.4: the break push opens
 * `/journeys/{id}?break={breakId}&src=push`. */
describe('JourneyDetailPage break deep link', () => {
  const openBreak = {
    id: 5,
    publicId: testBreakId(5),
    cause: 'connection_missed' as const,
    fault: 'operator' as const,
    severity: 3 as const,
    triggerLegId: 1,
    triggerLegPublicId: testLegId(1),
    detectedAt: '2026-09-22T17:00:00Z',
    suggestionsReady: true,
    stale: false,
    stationName: 'York',
    destinationName: 'Edinburgh',
    suggestionCount: 2,
    firstArrival: '2026-09-22T19:12:00Z',
  };
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // Never answers: these tests only check what was asked for.
    fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function renderWithQuery(query: Record<string, string>) {
    return renderWithMantine(
      await JourneyDetailPage({
        params: Promise.resolve({ id: testPublicId(167) }),
        searchParams: Promise.resolve(query),
      }),
    );
  }

  it("opens the owner's open break, saying it came from the push", async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true, openBreak }));
    await renderWithQuery({ break: '5', src: 'push' });
    expect(screen.getByText('Loading trains')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(`/api/Journeys/${testPublicId(167)}/breaks/current?src=push`, {
      method: 'GET',
    });
  });

  it('puts the break above the note that suggestions are off', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true, openBreak, suggestionsMuted: true }));
    const { container } = await renderWithQuery({});
    const banner = container.querySelector('[data-journey-break]');
    const muted = screen.getByText('Suggestion notifications are off for this journey.');
    expect(banner).not.toBeNull();
    expect(banner!.compareDocumentPosition(muted) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens it from the break link's b_ id too", async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true, openBreak }));
    await renderWithQuery({ break: testBreakId(5), src: 'push' });
    expect(screen.getByText('Loading trains')).toBeInTheDocument();
  });

  it('opens it from a numeric link where the api returns no b_ id', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({ isOwner: true, openBreak: { ...openBreak, publicId: '' } }),
    );
    await renderWithQuery({ break: '5', src: 'push' });
    expect(screen.getByText('Loading trains')).toBeInTheDocument();
  });

  it('never matches break=0 against a break whose id is blanked', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({ isOwner: true, openBreak: { ...openBreak, id: 0, publicId: '' } }),
    );
    await renderWithQuery({ break: '0', src: 'push' });
    expect(screen.queryByText('Loading trains')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('only shows the banner for another break id', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true, openBreak }));
    await renderWithQuery({ break: '4', src: 'push' });
    expect(screen.getByText('Connection at York missed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'See options' })).toBeInTheDocument();
    expect(screen.queryByText('Loading trains')).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never opens it for someone who is not the owner', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: false, openBreak }));
    await renderWithQuery({ break: '5', src: 'push' });
    expect(screen.getByText('Connection at York missed')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'See options' })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// DS-146: a journey shared with the caller can be followed into their own
// lists; a followed one says whose it is, with Unfollow, and is read-only.
describe('JourneyDetailPage following', () => {
  const followedFrom = {
    via: 'group',
    ownerName: 'Olive',
    ownerTag: null,
    groupId: 'grp-1',
    groupName: 'Family',
    followedAt: '2026-09-21T08:00:00Z',
  } as const;

  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  it("offers to follow a journey shared into one of the caller's groups", async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ canFollow: true }));
    await renderPage();
    expect(screen.getByRole('button', { name: 'Follow this journey' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unfollow' })).not.toBeInTheDocument();
  });

  it('says whose a followed journey is, offers Unfollow, and no owner controls', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ followedFrom }));
    await renderPage();
    expect(screen.getByText('Shared by Olive')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unfollow' })).toBeInTheDocument();
    for (const name of ['More actions for this journey', 'Change train']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('labels a journey followed through a share link without naming anyone', async () => {
    vi.mocked(api.getJourney).mockResolvedValue(
      baseJourney({ followedFrom: { ...followedFrom, via: 'link', ownerName: null, groupId: null, groupName: null } }),
    );
    await renderPage();
    expect(screen.getByText('Shared with you by link')).toBeInTheDocument();
  });

  it("offers no follow on the caller's own journey", async () => {
    vi.mocked(api.getJourney).mockResolvedValue(baseJourney({ isOwner: true }));
    await renderPage();
    expect(screen.queryByRole('button', { name: 'Follow this journey' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Unfollow' })).not.toBeInTheDocument();
  });

  describe('made from a regular journey', () => {
    beforeEach(() => {
      vi.mocked(api.getJourneyTemplate).mockRejectedValue(new Error('offline'));
    });

    function occurrence(overrides: Partial<JourneyLegDetail> = {}) {
      return baseJourney({
        isOwner: true,
        sourceTemplateId: 5,
        sourceTemplatePublicId: testTemplateId(5),
        legs: [
          matchedLeg({
            serviceDate: '2099-01-05',
            trackedTrainState: trackedState({ status: 'awaiting_activation', delayMinutes: null }),
            ...overrides,
          }),
        ],
      });
    }

    it('links to it and offers Skip while the journey has not started', async () => {
      vi.mocked(api.getJourney).mockResolvedValue(occurrence());
      await renderPage();
      expect(screen.getByRole('link', { name: 'Regular journey' })).toHaveAttribute(
        'href',
        `/journeys/regular/${testTemplateId(5)}`,
      );
      expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
    });

    it('links by the numeric id where the api returns no opaque one', async () => {
      vi.mocked(api.getJourney).mockResolvedValue({ ...occurrence(), sourceTemplatePublicId: null });
      await renderPage();
      expect(screen.getByRole('link', { name: 'Regular journey' })).toHaveAttribute('href', '/journeys/regular/5');
    });

    it('offers no Skip once the journey has started', async () => {
      vi.mocked(api.getJourney).mockResolvedValue(occurrence({ serviceDate: '2000-01-01' }));
      await renderPage();
      expect(screen.getByRole('link', { name: 'Regular journey' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Skip' })).not.toBeInTheDocument();
    });

    it('says nothing of it to someone else, and reads it for the owner', async () => {
      vi.mocked(api.getJourney).mockResolvedValue({ ...occurrence(), isOwner: false });
      await renderPage();
      expect(screen.queryByRole('link', { name: 'Regular journey' })).not.toBeInTheDocument();
      expect(api.getJourneyTemplate).not.toHaveBeenCalled();

      vi.mocked(api.getJourney).mockResolvedValue(occurrence());
      renderWithMantine(
        await JourneyDetailPage({
          params: Promise.resolve({ id: testPublicId(167) }),
          searchParams: Promise.resolve({ pick: 'usual' }),
        }),
      );
      expect(api.getJourneyTemplate).toHaveBeenCalledWith(testTemplateId(5));
    });

    // DS-398: Remind me to pick my train. The leg's window is the usual
    // 09:00, five minutes either way; the pick looks from 08:30 to 10:00.
    it.each([
      ['manual', 'Departing between 08:30 and 10:00'],
      ['auto', 'Departing between 08:55 and 09:05'],
    ] as const)('on a %s day, the pick shows %s', async (mode, window) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(new Response(JSON.stringify({ results: [], nextCursor: null }), { status: 200 }))),
      );
      vi.mocked(api.getJourney).mockResolvedValue({
        ...occurrence(),
        legs: [
          openLeg({
            serviceDate: '2099-01-05',
            departAfter: '08:55:00',
            departBefore: '09:05:00',
            windowSearched: true,
          }),
        ],
      });
      vi.mocked(api.getJourneyTemplate).mockResolvedValue({
        defaultMatchMode: mode,
        usualItinerary: null,
      } as unknown as Awaited<ReturnType<typeof api.getJourneyTemplate>>);
      await renderPage();
      expect(await screen.findByText(window)).toBeInTheDocument();
    });

    it("shows the day's suggested train until one is tracked", async () => {
      const departure = '2099-01-05T08:12:00Z';
      const arrival = '2099-01-05T08:45:00Z';
      const suggested: JourneyDetail['regularPlan'] = {
        status: 'suggested',
        plannedAt: '2099-01-04T18:00:00Z',
        reason: 'usual',
        choice: {
          departure,
          arrival,
          changeCount: 0,
          legs: [
            {
              kind: 'train',
              trainUid: 'W00002',
              serviceDate: '2099-01-05',
              originCrs: 'WOK',
              originName: 'Woking',
              destinationCrs: 'WAT',
              destinationName: 'London Waterloo',
              departure,
              arrival,
              operator: 'SW',
              operatorName: null,
            },
          ],
        },
        alternatives: [],
        acceptedIndex: null,
      };
      vi.mocked(api.getJourney).mockResolvedValue({ ...occurrence(), regularPlan: suggested });
      const { unmount } = await renderPage();
      expect(
        screen.getByRole('heading', { name: 'Your usual train: 08:12 Woking to London Waterloo' }),
      ).toBeInTheDocument();
      unmount();

      vi.mocked(api.getJourney).mockResolvedValue({
        ...occurrence(),
        regularPlan: { ...suggested, status: 'committed', acceptedIndex: 0 },
      });
      await renderPage();
      expect(screen.queryByRole('heading', { name: /Your usual train/ })).not.toBeInTheDocument();
    });
  });
});
