import { act, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { renderWithMantine } from '@/test/render';
import { PlanTripFlow } from './PlanTripFlow';
import { resetStationGroupsCache } from '@/lib/stationGroups';
import { trackFeature } from '@/lib/usageAnalytics';
import type { TripPlanLeg, PlannerOperatorCatalogue, TripPlanOptionLabel, TripPlanResponse } from '@/lib/types';
import type { PlanFormInitial } from '@/lib/tripPlanUrl';
import { byVisibleText } from '@/test/routeText';
import { RAIL_TRAM_RAIL, REPLACEMENT_BUS_LEG, TUBE_ONLY } from '@/test/transitPlanFixtures';
import { ITINERARY_DEFAULTS, SEGMENT_DEFAULTS, TRIP_PLAN_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';

// `LoginPromptModal` (rendered unconditionally, per its own doc comment)
// pulls in `useLoginHref`, which calls `usePathname`/`useSearchParams` --
// real Next.js navigation hooks that throw outside a router context. Same
// mock `TrackTrainForm.test.tsx` already needs for the exact same reason.
const mockPush = vi.fn();
vi.mock('@/lib/usageAnalytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/usageAnalytics')>()),
  trackFeature: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  usePathname: () => '/plan',
  useSearchParams: () => new URLSearchParams(''),
}));

const singleSegmentPlan: TripPlanResponse = {
  ...TRIP_PLAN_DEFAULTS,
  results: 'fastest',
  segments: [
    {
      ...SEGMENT_DEFAULTS,
      originCrs: 'EUS',
      destinationCrs: 'MKC',
      cappedByMaxChanges: false,
      itineraries: [
        {
          ...ITINERARY_DEFAULTS,
          legs: [
            plannedTrainLeg({
              kind: 'train',
              trainUid: 'C11052',
              serviceDate: '2026-09-23',
              originCrs: 'EUS',
              destinationCrs: 'MKC',
              scheduledDeparture: '08:00:00',
              scheduledArrival: '08:50:00',
              arrivalDayOffset: 0,
            }),
          ],
          changeCount: 0,
          totalDurationMinutes: 50,
        },
      ],
    },
  ],
};

// `PlanTripForm`'s From/To fields are real `Autocomplete`s backed by
// `useSuggestions` (`lib/useSuggestions.ts`), which fires its own debounced
// `searchStations` fetch 250ms after every keystroke -- entirely unrelated
// to this file's own `fetch` mocking of `GET /Trips/plan`/`POST /Journeys`.
// Without stubbing it out, that background fetch would consume one of the
// `mockResolvedValueOnce` slots below (or throw once they're exhausted) the
// moment 250ms of real time elapses during one of this file's own `await
// screen.findByText`/`waitFor` calls, since none of these tests use fake
// timers. `PlanTripForm.test.tsx` itself never hits this because it never
// awaits anything long enough for the debounce to fire; this file's own
// itinerary-selection round trips routinely do. Mocking the module keeps
// every `fetchMock` below scoped to exactly the calls each test cares
// about, sidestepping the interference at its source rather than
// papering over it with a URL-routing fetch mock (contrast
// `TrackTrainForm.test.tsx`'s `mockFetchByUrl`, which takes that heavier
// approach because IT depends on real timers advancing through
// `vi.advanceTimersByTimeAsync` for its own suggestion-dropdown
// assertions -- this file has no such need).
//
// Final-review fix (C2): plain `async` functions, NOT `vi.fn().
// mockResolvedValue(...)`. This file's own `afterEach(() =>
// vi.restoreAllMocks())` below strips a `vi.fn()`'s mock IMPLEMENTATION
// after the first test runs, while leaving the `vi.fn()` itself in place
// as the module's export -- from the second test onward `searchStations`/
// `searchTocs` returned `undefined` instead of a promise. `useSuggestions`'
// 250ms debounce timer from an EARLIER test's field interaction can still
// be pending when it fires during a LATER test (test bodies run faster
// than 250ms, but real time keeps advancing across tests since none of
// them use fake timers), calling `.then()` on that `undefined` and
// throwing an uncaught `TypeError` that doesn't fail the individual `it()`
// but crashes the whole `npm test` process (reproduced ~1-in-3 runs when
// running multiple test files together). A plain `async () => []` has no
// mock-implementation state for `restoreAllMocks` to strip, so it keeps
// returning a real, resolved promise for the lifetime of this module,
// across every test in this file.
// `mock`-prefixed (per Vitest's own hoisting exception -- a `vi.mock`
// factory can only reference outer variables named `mock*`), and read
// live rather than via `mockResolvedValue(...)`: same C2 rationale as
// `searchStations`/`searchTocs` below -- a plain function that reads
// mutable state at call time has no mock-implementation state for this
// file's own `afterEach(() => vi.restoreAllMocks())` to strip, so it keeps
// resolving correctly for the lifetime of this module, across every test.
// Empty by default (no test needs a resolved name unless it populates
// this first), and cleared in `afterEach` below so one test's names never
// leak into the next.
const mockStationNames = new Map<string, string>();
// Held back by a test that needs the names to come after the results.
let stationNamesReady: Promise<void> = Promise.resolve();
const searchedForNames = vi.fn();

vi.mock('@/lib/suggestions', () => ({
  searchStations: async () => [],
  searchPlannerLocations: async () => [],
  searchTocs: async () => [],
  getStationNames: async (codes: string[]) => {
    searchedForNames(codes);
    await stationNamesReady;
    return new Map(mockStationNames);
  },
}));

// The From and To search also asks the transit networks for tram stations
// (`GET /api/transit/networks`), which would take one of the `fetch`
// mocks below for the same debounce reason.
vi.mock('@/lib/plannerEnds', () => ({ searchPlannerEnds: async () => [] }));

describe('PlanTripFlow', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockStationNames.clear();
    stationNamesReady = Promise.resolve();
  });

  // From an api without `stationNames`: a search for each code.
  it('shows resolved station names (CODE · Name) in the segment heading', async () => {
    mockStationNames.set('EUS', 'London Euston');
    mockStationNames.set('MKC', 'Milton Keynes Central');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(singleSegmentPlan) }));

    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText(byVisibleText('EUS · London Euston to MKC · Milton Keynes Central'));
  });

  it('keeps the codes in the segment heading when the search finds no name at all', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(singleSegmentPlan) }));

    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText(byVisibleText('EUS to MKC'));
    await screen.findByText('08:00 to 08:50');
  });

  it('creates the journey via POST /api/Journeys/itinerary after picking the only itinerary', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(singleSegmentPlan) })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ journeyId: 42, legId: 1, trackingId: 7, resolutionStatus: null }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const onCreated = vi.fn();
    renderWithMantine(<PlanTripFlow onCreated={onCreated} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));

    // The one route's card.
    await screen.findByText('08:00 to 08:50');
    // Not `getByRole('radio')` -- `PlanTripForm`'s own "Fastest"/"Compare
    // options" `SegmentedControl` also renders as a pair of `type="radio"`
    // inputs under the hood (Mantine's implementation, not a styling
    // choice this test controls), so a bare role query matches three
    // radios, not one. `DepartureOption`'s own `Radio` is the last one in
    // DOM order -- it's the only one below the form -- so it's the last
    // entry in `getAllByRole`'s result.
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]!);
    fireEvent.click(screen.getByText('Track this journey'));

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ journeyId: 42 }), expect.any(Array)),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/Journeys/itinerary',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          legs: [
            {
              trainUid: 'C11052',
              serviceDate: '2026-09-23',
              originCrs: 'EUS',
              destinationCrs: 'MKC',
              bookedDeparture: '2026-09-23T07:00:00.000Z',
              bookedArrival: '2026-09-23T07:50:00.000Z',
            },
          ],
        }),
      }),
    );
    // An Idempotency-Key, so a retried request cannot save the journey twice.
    const init = fetchMock.mock.calls[1]![1] as RequestInit;
    const headers = init.headers as Record<string, string>;
    expect(headers['Idempotency-Key']).toMatch(/\S{8,}/);
  });

  it('hands the route, its time and the picked train to the regular journey form', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(singleSegmentPlan) }));
    mockPush.mockClear();
    window.sessionStorage.clear();
    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));
    await screen.findByText('08:00 to 08:50');
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Make this a regular journey' }));

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/journeys/regular/new'));
    const draft = JSON.parse(window.sessionStorage.getItem('ds:regular-journey-draft') ?? 'null') as Record<
      string,
      unknown
    >;
    expect(draft).toMatchObject({
      originCrs: 'EUS',
      destinationCrs: 'MKC',
      // The search's own "Depart at" time.
      target: { kind: 'depart_after', time: expect.stringMatching(/^\d{2}:\d{2}$/), dayOffset: 0 },
      planOptions: null,
      usualItinerary: {
        legs: [
          expect.objectContaining({
            kind: 'train',
            trainUid: 'C11052',
            serviceDate: '2026-09-23',
            originCrs: 'EUS',
            destinationCrs: 'MKC',
            departs: '08:00',
            arrives: '08:50',
          }),
        ],
      },
    });
  });

  it('omits originCrs/destinationCrs entirely (not null) when the itinerary leg has no CRS for either end', async () => {
    // `TripPlanLeg`'s train variant types `originCrs`/`destinationCrs` as
    // `string | null` -- a real `GET /Trips/plan` response can carry `null`
    // for a TIPLOC with no CRS mapping (`crs_for_tiploc`,
    // `crates/api/src/data/trip_planning_itinerary.rs`). The conditional
    // spread in `PlanTripFlow.tsx` must omit the key entirely on that
    // `null` branch, not send an explicit `null` -- every other test in
    // this file only ever exercises the non-null branch, since their
    // fixtures always carry real CRS strings.
    const nullOverridesPlan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'EUS',
          destinationCrs: 'MKC',
          cappedByMaxChanges: false,
          itineraries: [
            {
              ...ITINERARY_DEFAULTS,
              legs: [
                plannedTrainLeg({
                  kind: 'train',
                  trainUid: 'C11052',
                  serviceDate: '2026-09-23',
                  originCrs: null,
                  destinationCrs: null,
                  scheduledDeparture: '08:00:00',
                  scheduledArrival: '08:50:00',
                  arrivalDayOffset: 0,
                }),
              ],
              changeCount: 0,
              totalDurationMinutes: 50,
            },
          ],
        },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(nullOverridesPlan) })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ journeyId: 42, legId: 1, trackingId: 7, resolutionStatus: null }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const onCreated = vi.fn();
    renderWithMantine(<PlanTripFlow onCreated={onCreated} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText('08:00 to 08:50');
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]!);
    fireEvent.click(screen.getByText('Track this journey'));

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ journeyId: 42 }), expect.any(Array)),
    );
    // No `originCrs`/`destinationCrs` keys at all -- not present as `null`.
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/Journeys/itinerary',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ legs: [{ trainUid: 'C11052', serviceDate: '2026-09-23' }] }),
      }),
    );
  });

  it('shows a plain-text error and does not offer the button when the plan request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        text: () => Promise.resolve('no schedule data published'),
      }),
    );
    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText('no schedule data published');
    expect(screen.queryByText('Track this journey')).not.toBeInTheDocument();
  });

  describe('a plan with its own station names', () => {
    const leg = (uid: string, from: string, to: string, departs: string, arrives: string) =>
      plannedTrainLeg({
        trainUid: uid,
        serviceDate: '2026-09-23',
        originCrs: from,
        destinationCrs: to,
        scheduledDeparture: `${departs}:00`,
        scheduledArrival: `${arrives}:00`,
      });
    const namedPlan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      stationNames: {
        BTN: 'Brighton',
        SPL: 'London St Pancras International',
        STP: 'London St Pancras International',
      },
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'BTN',
          destinationCrs: 'ZZU',
          itineraries: [
            {
              ...ITINERARY_DEFAULTS,
              legs: [
                leg('A1', 'BTN', 'SPL', '08:00', '09:20'),
                { kind: 'transfer', mode: 'WALK', originCrs: 'SPL', destinationCrs: 'STP', minutes: 5 },
                leg('A2', 'STP', 'ZZU', '09:45', '10:50'),
              ],
              changeCount: 1,
              totalDurationMinutes: 170,
            },
          ],
        },
      ],
    };

    async function search(plan: TripPlanResponse, save?: object, heading = 'BTN · Brighton to ZZU · Unnamed station') {
      searchedForNames.mockClear();
      const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(plan) });
      if (save) fetchMock.mockResolvedValueOnce(save);
      vi.stubGlobal('fetch', fetchMock);
      renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
      fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'BTN' } });
      fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'ZZU' } });
      // From the first time the heading is on the page.
      const headings: string[] = [];
      const observer = new MutationObserver(() => {
        const heading = document.querySelector('h2')?.textContent;
        if (heading) headings.push(heading);
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      fireEvent.click(screen.getByText('Find routes'));
      await screen.findByText(byVisibleText(heading));
      observer.disconnect();
      return { fetchMock, headings: [...new Set(headings)] };
    }

    it('shows them at once, with no search for each code', async () => {
      const { headings } = await search(namedPlan);
      expect(headings).toEqual(['BTN · Brighton to ZZU · Unnamed station']);
      expect(searchedForNames).not.toHaveBeenCalled();
      expect(document.querySelector('[data-departure-summary]')).toHaveTextContent(
        'Change at London St Pancras International, 25 min',
      );
    });

    it('names a From or To that the search could not', async () => {
      const onlyCode = { ...namedPlan, stationNames: { ...namedPlan.stationNames, ZZV: 'Named By The Plan' } };
      onlyCode.segments = [{ ...namedPlan.segments[0]!, destinationCrs: 'ZZV' }];
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(onlyCode) }));
      renderWithMantine(
        <PlanTripFlow onCreated={vi.fn()} initialQuery={{ originCrs: 'BTN', destinationCrs: 'ZZV' }} />,
      );
      expect(screen.getByRole('combobox', { name: 'To' })).toHaveValue('ZZV');
      fireEvent.click(screen.getByText('Find routes'));
      await waitFor(() => expect(screen.getByRole('combobox', { name: 'To' })).toHaveValue('Named By The Plan (ZZV)'));
    });

    it('saves the names', async () => {
      const { fetchMock } = await search(namedPlan, { ok: false, status: 400, text: () => Promise.resolve('No') });
      fireEvent.click(document.querySelector('[data-plan-entry] input[type="radio"]')!);
      fireEvent.click(screen.getByText('Track this journey'));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const body = JSON.parse(String((fetchMock.mock.calls[1]![1] as RequestInit).body)) as { legs: object[] };
      expect(body.legs[1]).toMatchObject({
        originName: 'London St Pancras International (SPL)',
        destinationName: 'London St Pancras International (STP)',
      });
    });

    it('calls no station unnamed after a search for each, and saves its code', async () => {
      mockStationNames.set('BTN', 'Brighton');
      const { stationNames: _none, ...unnamed } = namedPlan;
      const { fetchMock } = await search(
        unnamed,
        { ok: false, status: 400, text: () => Promise.resolve('No') },
        'BTN · Brighton to ZZU',
      );
      expect(document.querySelector('[data-departure-summary]')).toHaveTextContent('Change at SPL (walk to STP)');
      expect(document.body).not.toHaveTextContent(/unnamed/i);
      fireEvent.click(document.querySelector('[data-plan-entry] input[type="radio"]')!);
      fireEvent.click(screen.getByText('Track this journey'));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const body = JSON.parse(String((fetchMock.mock.calls[1]![1] as RequestInit).body)) as { legs: object[] };
      expect(body.legs[1]).toMatchObject({ originName: 'SPL', destinationName: 'STP' });
    });

    it('names the restored "Call at" and "Pass through" stations', async () => {
      const through = {
        ...namedPlan,
        via: ['SPL'],
        segments: [
          { ...namedPlan.segments[0]!, destinationCrs: 'STP' },
          { ...namedPlan.segments[0]!, originCrs: 'STP' },
        ],
      };
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(through) }));
      renderWithMantine(
        <PlanTripFlow
          onCreated={vi.fn()}
          initialQuery={{ originCrs: 'BTN', destinationCrs: 'ZZU', waypointCrs: ['STP'], viaCrs: ['SPL'] }}
        />,
      );
      const callAt = screen.getByRole('combobox', { name: /^Call at/ });
      expect(callAt).toHaveValue('STP');
      fireEvent.click(screen.getByText('Find routes'));
      await waitFor(() => expect(callAt).toHaveValue('London St Pancras International (STP)'));
      expect(screen.getByText(/Pass through London St Pancras International/)).toBeInTheDocument();
    });

    it('names the stations in why there is no route', async () => {
      await search({
        ...namedPlan,
        segments: [
          {
            ...namedPlan.segments[0]!,
            itineraries: [],
            noResultReason: {
              constraint: 'avoid',
              values: ['SPL'],
              message: 'No itinerary from BTN to ZZU while avoiding SPL; one exists without that.',
            },
          },
        ],
      });
      expect(
        screen.getByText(
          'No itinerary from Brighton to an unnamed station (ZZU) while avoiding London St Pancras International; one exists without that.',
        ),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Try removing SPL · London St Pancras International from "Avoid completely".'),
      ).toBeInTheDocument();
    });
  });

  it('names the failing segment when a segment has no itineraries', async () => {
    const noRoutePlan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [
        { ...SEGMENT_DEFAULTS, originCrs: 'EUS', destinationCrs: 'ZZZ', itineraries: [], cappedByMaxChanges: false },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(noRoutePlan) }));
    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'ZZZ' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText(byVisibleText('No route found for EUS to ZZZ.'));
  });

  it('says which constraint left a segment with no itineraries', async () => {
    const noRoutePlan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'EUS',
          destinationCrs: 'MKC',
          itineraries: [],
          cappedByMaxChanges: false,
          noResultReason: {
            constraint: 'departAfter',
            values: ['23:30'],
            message: 'No itinerary from EUS to MKC departs after 23:30 on 2026-09-29; the last one leaves at 23:10.',
          },
        },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(noRoutePlan) }));
    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText(/the last one leaves at 23:10/);
  });

  it('saves every train leg across multiple segments, in order, in one POST /Journeys/itinerary', async () => {
    const twoSegmentPlan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'EUS',
          destinationCrs: 'MKC',
          cappedByMaxChanges: false,
          itineraries: [
            {
              ...ITINERARY_DEFAULTS,
              legs: [
                plannedTrainLeg({
                  kind: 'train',
                  trainUid: 'C11052',
                  serviceDate: '2026-09-23',
                  originCrs: 'EUS',
                  destinationCrs: 'MKC',
                  scheduledDeparture: '08:00:00',
                  scheduledArrival: '08:50:00',
                  arrivalDayOffset: 0,
                }),
              ],
              changeCount: 0,
              totalDurationMinutes: 50,
            },
          ],
        },
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'MKC',
          destinationCrs: 'EDB',
          cappedByMaxChanges: false,
          itineraries: [
            {
              ...ITINERARY_DEFAULTS,
              legs: [
                plannedTrainLeg({
                  kind: 'train',
                  trainUid: 'C22000',
                  serviceDate: '2026-09-23',
                  originCrs: 'MKC',
                  destinationCrs: 'EDB',
                  scheduledDeparture: '09:10:00',
                  scheduledArrival: '13:00:00',
                  arrivalDayOffset: 0,
                }),
              ],
              changeCount: 0,
              totalDurationMinutes: 230,
            },
          ],
        },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(twoSegmentPlan) })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ journeyId: 42, legId: 1, trackingId: 7, resolutionStatus: null }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const onCreated = vi.fn();
    renderWithMantine(<PlanTripFlow onCreated={onCreated} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'EDB' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText('08:00 to 08:50');
    await screen.findByText('09:10 to 13:00');
    // Both segments' own single itinerary, the last two radios in DOM order
    // -- see the first test's own comment on why a bare `getByRole('radio')`
    // isn't usable here (the form's SegmentedControl radios come first).
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 2]!);
    fireEvent.click(radios[radios.length - 1]!);
    fireEvent.click(screen.getByText('Track this journey'));

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ journeyId: 42 }), expect.any(Array)),
    );
    // One request after the plan GET, carrying every train leg in order:
    // the journey and its legs are created together or not at all.
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/api/Journeys/itinerary',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          legs: [
            {
              trainUid: 'C11052',
              serviceDate: '2026-09-23',
              originCrs: 'EUS',
              destinationCrs: 'MKC',
              bookedDeparture: '2026-09-23T07:00:00.000Z',
              bookedArrival: '2026-09-23T07:50:00.000Z',
            },
            {
              trainUid: 'C22000',
              serviceDate: '2026-09-23',
              originCrs: 'MKC',
              destinationCrs: 'EDB',
              bookedDeparture: '2026-09-23T08:10:00.000Z',
              bookedArrival: '2026-09-23T12:00:00.000Z',
            },
          ],
        }),
      }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  // Spec 2026-10-20 §2, follow-up: a cross-London Tube transfer is saved
  // as an untracked leg with its mode, station names and planned times,
  // instead of being dropped.
  it('saves a Tube transfer between two trains as an untracked leg', async () => {
    const plan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'MKC',
          destinationCrs: 'YRK',
          cappedByMaxChanges: false,
          itineraries: [
            {
              ...ITINERARY_DEFAULTS,
              legs: [
                plannedTrainLeg({
                  kind: 'train',
                  trainUid: 'A11111',
                  serviceDate: '2026-10-21',
                  originCrs: 'MKC',
                  destinationCrs: 'EUS',
                  scheduledDeparture: '09:00:00',
                  scheduledArrival: '09:50:00',
                  arrivalDayOffset: 0,
                }),
                { kind: 'transfer', mode: 'TUBE', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 20 },
                plannedTrainLeg({
                  kind: 'train',
                  trainUid: 'B22222',
                  serviceDate: '2026-10-21',
                  originCrs: 'KGX',
                  destinationCrs: 'YRK',
                  scheduledDeparture: '10:30:00',
                  scheduledArrival: '12:30:00',
                  arrivalDayOffset: 0,
                }),
              ],
              changeCount: 1,
              totalDurationMinutes: 210,
            },
          ],
        },
      ],
    };
    mockStationNames.set('EUS', 'London Euston');
    mockStationNames.set('KGX', 'London Kings Cross');
    const fetchMock = vi.fn((input: RequestInfo | URL, _init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/Journeys/itinerary')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ journeyId: 42, legId: 1, trackingId: 7, resolutionStatus: null }),
        });
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve(plan) });
    });
    vi.stubGlobal('fetch', fetchMock);

    const onCreated = vi.fn();
    renderWithMantine(<PlanTripFlow onCreated={onCreated} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'MKC' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'YRK' } });
    fireEvent.click(screen.getByText('Find routes'));
    await waitFor(() => expect(screen.getAllByRole('radio').length).toBeGreaterThan(0));
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]!);
    // Station names arrive with the plan; wait for them before saving.
    await screen.findAllByText(/London Euston/);
    fireEvent.click(screen.getByText('Track this journey'));

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ journeyId: 42 }), expect.any(Array)),
    );
    const saved = fetchMock.mock.calls.find(([input]) => String(input).startsWith('/api/Journeys/itinerary'));
    const body = JSON.parse(String(saved?.[1]?.body)) as { legs: unknown[] };
    expect(body.legs).toEqual([
      {
        trainUid: 'A11111',
        serviceDate: '2026-10-21',
        originCrs: 'MKC',
        destinationCrs: 'EUS',
        bookedDeparture: '2026-10-21T08:00:00.000Z',
        bookedArrival: '2026-10-21T08:50:00.000Z',
      },
      {
        kind: 'untracked',
        transitMode: 'tube',
        originName: 'London Euston',
        destinationName: 'London Kings Cross',
        plannedDeparture: '2026-10-21T08:50:00.000Z',
        plannedArrival: '2026-10-21T09:10:00.000Z',
      },
      {
        trainUid: 'B22222',
        serviceDate: '2026-10-21',
        originCrs: 'KGX',
        destinationCrs: 'YRK',
        bookedDeparture: '2026-10-21T09:30:00.000Z',
        bookedArrival: '2026-10-21T11:30:00.000Z',
      },
    ]);
  });

  it("sends the train leg's own origin/destination, not the segment's, for a leg that boards/alights mid-route", async () => {
    // A Birmingham->Glasgow/Crewe->Preston example, made
    // concrete: a single segment advertised as BHM -> GLC whose one
    // itinerary's train leg actually boards at Crewe and alights at
    // Preston (a transfer leg before/after the train leg in a real
    // itinerary is what would produce this -- irrelevant to this test,
    // which only needs the train leg's own origin/destination to differ
    // from the segment's). The committed `knownTrain` request must carry
    // the LEG's own CRE/PRE, never the segment's BHM/GLC.
    const midRoutePlan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'BHM',
          destinationCrs: 'GLC',
          cappedByMaxChanges: false,
          itineraries: [
            {
              ...ITINERARY_DEFAULTS,
              legs: [
                plannedTrainLeg({
                  kind: 'train',
                  trainUid: 'X12345',
                  serviceDate: '2026-09-23',
                  originCrs: 'CRE',
                  destinationCrs: 'PRE',
                  scheduledDeparture: '10:00:00',
                  scheduledArrival: '11:15:00',
                  arrivalDayOffset: 0,
                }),
              ],
              changeCount: 0,
              totalDurationMinutes: 75,
            },
          ],
        },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(midRoutePlan) })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ journeyId: 42, legId: 1, trackingId: 7, resolutionStatus: null }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const onCreated = vi.fn();
    renderWithMantine(<PlanTripFlow onCreated={onCreated} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'BHM' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'GLC' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText('10:00 to 11:15');
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]!);
    fireEvent.click(screen.getByText('Track this journey'));

    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(expect.objectContaining({ journeyId: 42 }), expect.any(Array)),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/Journeys/itinerary',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          legs: [
            {
              trainUid: 'X12345',
              serviceDate: '2026-09-23',
              originCrs: 'CRE',
              destinationCrs: 'PRE',
              bookedDeparture: '2026-09-23T09:00:00.000Z',
              bookedArrival: '2026-09-23T10:15:00.000Z',
            },
          ],
        }),
      }),
    );
  });

  it('shows the failure, creates nothing and keeps the button when the save fails', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(singleSegmentPlan) })
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(
        new Response("You're already tracking 100 upcoming trains, which is the maximum. Remove some to make room.", {
          status: 400,
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const onCreated = vi.fn();
    renderWithMantine(<PlanTripFlow onCreated={onCreated} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText('08:00 to 08:50');
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]!);

    // A network failure: the generic sentence, and the button stays, since
    // the atomic save created nothing.
    fireEvent.click(screen.getByText('Track this journey'));
    expect(await screen.findByText("Couldn't track this journey. Try again.")).toBeInTheDocument();
    // The sentence says it all: no heading that repeats it.
    expect(screen.queryByText("Couldn't track this journey")).not.toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.getByText('Track this journey')).toBeInTheDocument();

    // An API refusal: its own sentence.
    fireEvent.click(screen.getByText('Track this journey'));
    expect(
      await screen.findByText(
        "You're already tracking 100 upcoming trains, which is the maximum. Remove some to make room.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Couldn't track this journey")).toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
    // The same choice keeps its key and body, so a save whose answer was
    // lost isn't made twice.
    const keys = fetchMock.mock.calls
      .slice(1)
      .map((call) => ((call[1] as RequestInit).headers as Record<string, string>)['Idempotency-Key']);
    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(1);
    expect((fetchMock.mock.calls[1]![1] as RequestInit).body).toBe((fetchMock.mock.calls[2]![1] as RequestInit).body);
  });

  /** Searches with `plan` as the answer, `save` as the save's, and picks the only route. */
  async function pickOnlyRoute(plan: TripPlanResponse, save?: object) {
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(plan) });
    if (save) fetchMock.mockResolvedValueOnce(save);
    vi.stubGlobal('fetch', fetchMock);
    const onCreated = vi.fn();
    const { unmount } = renderWithMantine(<PlanTripFlow onCreated={onCreated} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'KGX' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'BRX' } });
    fireEvent.click(screen.getByText('Find routes'));
    await screen.findByRole('button', { name: 'Track this journey' });
    const routes = document.querySelectorAll('[data-plan-entry] input[type="radio"]');
    if (routes[0]) fireEvent.click(routes[0]);
    return { fetchMock, onCreated, unmount };
  }

  const tubePlan: TripPlanResponse = {
    ...TRIP_PLAN_DEFAULTS,
    results: 'fastest',
    segments: [{ ...SEGMENT_DEFAULTS, originCrs: 'KGX', destinationCrs: 'BRX', itineraries: [TUBE_ONLY] }],
  };

  it('saves a trip with no train, with its network, line and stops', async () => {
    const answer = { journeyId: 42, trackingId: null, trackingPublicId: null, legs: [] };
    const { fetchMock, onCreated } = await pickOnlyRoute(tubePlan, {
      ok: true,
      json: () => Promise.resolve(answer),
    });
    // Nothing is tracked, and a regular journey needs a train.
    expect(screen.queryByRole('button', { name: 'Track this journey' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Make this a regular journey' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save this journey' }));
    await waitFor(() =>
      expect(onCreated).toHaveBeenCalledWith(answer, [expect.objectContaining({ transitMode: 'tube' })]),
    );
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/Journeys/itinerary');
    expect(JSON.parse(init.body as string)).toEqual({
      legs: [
        expect.objectContaining({
          kind: 'untracked',
          transitMode: 'tube',
          originStopId: '940GZZLUKSX',
          destinationStopId: '940GZZLUBXN',
          transitNetwork: 'tfl',
          transitLineId: 'victoria',
        }),
      ],
    });
  });

  it('asks a logged-out visitor to log in to save it, not to track it', async () => {
    await pickOnlyRoute(tubePlan, { ok: false, status: 401, text: () => Promise.resolve('') });
    fireEvent.click(screen.getByRole('button', { name: 'Save this journey' }));
    expect(await screen.findByText('Log in to save this journey.')).toBeInTheDocument();
  });

  it('says it could not save it', async () => {
    await pickOnlyRoute(tubePlan, { ok: false, status: 500, text: () => Promise.resolve('') });
    fireEvent.click(screen.getByRole('button', { name: 'Save this journey' }));
    expect(await screen.findByText("Couldn't save this journey. Try again.")).toBeInTheDocument();
  });

  it("drops a failed save's error when another route is chosen, which has its own key", async () => {
    const train = singleSegmentPlan.segments[0]!.itineraries[0]!;
    const plan = { ...tubePlan, segments: [{ ...tubePlan.segments[0]!, itineraries: [TUBE_ONLY, train] }] };
    const failure = { ok: false, status: 500, text: () => Promise.resolve('') };
    const { fetchMock } = await pickOnlyRoute(plan, failure);
    fetchMock.mockResolvedValueOnce(failure);
    fireEvent.click(screen.getByRole('button', { name: 'Save this journey' }));
    await screen.findByText("Couldn't save this journey. Try again.");

    fireEvent.click(document.querySelectorAll('[data-plan-entry] input[type="radio"]')[1]!);
    expect(screen.queryByText(/Couldn't (save|track) this journey/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Track this journey' }));
    await screen.findByText("Couldn't track this journey. Try again.");
    const keys = fetchMock.mock.calls
      .slice(1)
      .map((call) => ((call[1] as RequestInit).headers as Record<string, string>)['Idempotency-Key']);
    expect(new Set(keys).size).toBe(2);
  });

  describe('a save that fails after another route is chosen', () => {
    const train = singleSegmentPlan.segments[0]!.itineraries[0]!;
    const twoRoutes = { ...tubePlan, segments: [{ ...tubePlan.segments[0]!, itineraries: [TUBE_ONLY, train] }] };
    const TUBE_NAME = `Couldn't save the route you chose before, the 08:14 from ${TUBE_ONLY.legs[0]!.kind === 'transit' ? TUBE_ONLY.legs[0]!.originStop.name : ''}, arriving 08:22`;
    const choose = (index: number) =>
      fireEvent.click(document.querySelectorAll('[data-plan-entry] input[type="radio"]')[index]!);
    const saveButton = () => screen.getByRole('button', { name: /(Save|Track) this journey/ });

    /** Saves the Tube route, chooses the train, and leaves the save to answer. */
    async function saveThenLeave() {
      const { fetchMock, onCreated } = await pickOnlyRoute(twoRoutes);
      let answer = (_response: Response | 'lost') => {};
      fetchMock.mockReturnValueOnce(
        new Promise((resolve, reject) => {
          answer = (response) => (response === 'lost' ? reject(new TypeError('Failed to fetch')) : resolve(response));
        }),
      );
      fireEvent.click(saveButton());
      choose(1);
      expect(saveButton()).toHaveAttribute('aria-disabled', 'true');
      const keys = () =>
        fetchMock.mock.calls
          .filter(([url]) => url === '/api/Journeys/itinerary')
          .map((call) => ((call[1] as RequestInit).headers as Record<string, string>)['Idempotency-Key']);
      return { fetchMock, onCreated, answer, keys };
    }

    it('names that route and how to retry, without taking focus', async () => {
      const { answer } = await saveThenLeave();
      const radio = document.querySelectorAll<HTMLInputElement>('[data-plan-entry] input[type="radio"]')[1]!;
      radio.focus();
      answer(new Response('', { status: 422 }));
      const alert = await screen.findByRole('alert', { name: TUBE_NAME });
      expect(alert).toHaveTextContent('Choose it again to retry.');
      expect(alert).not.toHaveTextContent('may have been saved');
      expect(radio).toHaveFocus();
      expect(screen.queryByText(/this journey\. /)).not.toBeInTheDocument();
      expect(saveButton()).not.toHaveAttribute('aria-disabled', 'true');
    });

    it("gives the api's own reason", async () => {
      const { answer } = await saveThenLeave();
      answer(new Response("You've reached the maximum.", { status: 400 }));
      expect(await screen.findByRole('alert', { name: TUBE_NAME })).toHaveTextContent(
        "You've reached the maximum. Choose it again to retry.",
      );
    });

    it('asks for a wait after a 429', async () => {
      const { answer } = await saveThenLeave();
      answer(new Response('', { status: 429 }));
      expect(await screen.findByRole('alert', { name: TUBE_NAME })).toHaveTextContent(
        'Too many requests. Wait a minute, then choose it again to retry.',
      );
    });

    it.each([408, 409, 500, 503, 'lost'] as const)('after %s, points to the journeys first', async (status) => {
      const { answer } = await saveThenLeave();
      answer(status === 'lost' ? status : new Response('A code for this.', { status }));
      const alert = await screen.findByRole('alert', { name: TUBE_NAME });
      expect(alert).toHaveTextContent(/^\S.*It may have been saved anyway\. Check your journeys/);
      expect(alert).toHaveTextContent("first. If it isn't there, choose it again to retry.");
      expect(alert).not.toHaveTextContent('A code for this');
      // In a new tab: these results and this choice are still here to go back to.
      const link = within(alert).getByRole('link', { name: /^your journeys/ });
      expect(link).toHaveAttribute('href', '/journeys');
      expect(link).toHaveAttribute('target', '_blank');
    });

    it('shows the ordinary error when that route is chosen again by then', async () => {
      const { answer } = await saveThenLeave();
      choose(0);
      answer('lost');
      expect(await screen.findByText("Couldn't save this journey. Try again.")).toBeInTheDocument();
      expect(screen.queryByText(/you chose before/)).not.toBeInTheDocument();
    });

    it('retries with the key it had, so a lost save is not made twice', async () => {
      const { fetchMock, onCreated, answer, keys } = await saveThenLeave();
      answer('lost');
      await screen.findByRole('alert', { name: TUBE_NAME });
      // Chosen again, it is the ordinary error; the other route clears that.
      choose(0);
      expect(screen.getByText("Couldn't save this journey. Try again.")).toBeInTheDocument();
      choose(1);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      choose(0);
      fetchMock.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve({ journeyId: 42, legs: [] }) });
      fireEvent.click(saveButton());
      await waitFor(() => expect(onCreated).toHaveBeenCalled());
      expect(keys()).toHaveLength(2);
      expect(new Set(keys()).size).toBe(1);
    });

    it('keeps the key for the same route found by another search', async () => {
      const { fetchMock, answer, keys } = await saveThenLeave();
      answer('lost');
      await screen.findByRole('alert', { name: TUBE_NAME });
      fetchMock.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve(JSON.parse(JSON.stringify(twoRoutes)) as TripPlanResponse),
      });
      fireEvent.click(screen.getByText('Find routes'));
      // A new search clears it.
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      await waitFor(() => expect(document.querySelectorAll('[data-plan-entry]')).toHaveLength(2));
      choose(0);
      fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      fireEvent.click(saveButton());
      await screen.findByText("Couldn't save this journey. Try again.");
      expect(keys()).toHaveLength(2);
      expect(new Set(keys()).size).toBe(1);
    });

    it('still says so after another search, which may not find the route', async () => {
      const { fetchMock, answer } = await saveThenLeave();
      fetchMock.mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(singleSegmentPlan) });
      fireEvent.click(screen.getByText('Find routes'));
      await waitFor(() => expect(document.querySelectorAll('[data-plan-entry]')).toHaveLength(1));
      answer('lost');
      expect(await screen.findByRole('alert', { name: TUBE_NAME })).toHaveTextContent(
        "If it isn't there, search for it again to retry.",
      );
    });

    it('goes when the route chosen since is saved', async () => {
      const { fetchMock, answer } = await saveThenLeave();
      answer('lost');
      await screen.findByRole('alert', { name: TUBE_NAME });
      fetchMock.mockReturnValueOnce(new Promise(() => {}));
      fireEvent.click(saveButton());
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('still asks for a login after a 401', async () => {
      const { answer } = await saveThenLeave();
      answer(new Response('', { status: 401 }));
      expect(await screen.findByText(new RegExp(`^${TUBE_NAME.replace("Couldn't", 'Log in to')}`))).toBeInTheDocument();
      expect(screen.queryByText(/^Log in to track this journey/)).not.toBeInTheDocument();
      expect(screen.queryByText(/Couldn't/)).not.toBeInTheDocument();
    });

    it("gives a later refusal's reason as well as the doubt an earlier try left", async () => {
      const { fetchMock, answer } = await saveThenLeave();
      choose(0);
      answer('lost');
      await screen.findByText("Couldn't save this journey. Try again.");
      let refuse = (_response: Response) => {};
      fetchMock.mockReturnValueOnce(new Promise((resolve) => (refuse = resolve)));
      fireEvent.click(saveButton());
      choose(1);
      refuse(new Response("You've reached the maximum.", { status: 400 }));
      const alert = await screen.findByRole('alert', { name: TUBE_NAME });
      expect(alert).toHaveTextContent(
        "You've reached the maximum. An earlier try may have saved it. Check your journeys",
      );
    });
  });

  /** The keys of the saves sent when each press gets the next of `answers`. */
  async function keysOfPresses(...answers: (number | 'lost')[]) {
    const { fetchMock } = await pickOnlyRoute(tubePlan);
    for (const [index, answer] of answers.entries()) {
      if (answer === 'lost') fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      else fetchMock.mockResolvedValueOnce(new Response('', { status: answer }));
      const button = screen.getByRole('button', { name: /Save this journey/ });
      fireEvent.click(button);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(index + 2));
      await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled', 'true'));
    }
    return fetchMock.mock.calls
      .slice(1)
      .map((call) => ((call[1] as RequestInit).headers as Record<string, string>)['Idempotency-Key']);
  }

  it.each([400, 401, 422, 429])('starts a save afresh after a %i, which saved nothing', async (status) => {
    expect(new Set(await keysOfPresses(status, 500)).size).toBe(2);
  });

  it.each([408, 409, 500, 503, 'lost'] as const)('keeps the key after %s, which may have saved it', async (answer) => {
    expect(new Set(await keysOfPresses(answer, 500)).size).toBe(1);
  });

  it('keeps the key when a refusal follows a lost answer', async () => {
    expect(new Set(await keysOfPresses('lost', 429, 500)).size).toBe(1);
  });

  // The api couldn't name the stations, and the search for each isn't done.
  const unnamedWalkPlan: TripPlanResponse = {
    ...singleSegmentPlan,
    segments: [
      {
        ...singleSegmentPlan.segments[0]!,
        itineraries: [
          {
            ...singleSegmentPlan.segments[0]!.itineraries[0]!,
            legs: [
              { kind: 'transfer', mode: 'WALK', originCrs: 'KGX', destinationCrs: 'EUS', minutes: 12 },
              ...singleSegmentPlan.segments[0]!.itineraries[0]!.legs,
            ],
          },
        ],
      },
    ],
  };

  it("waits for a walk's station names before saving them", async () => {
    let namesArrive = () => {};
    stationNamesReady = new Promise((resolve) => (namesArrive = resolve));
    const { fetchMock } = await pickOnlyRoute(unnamedWalkPlan, {
      ok: true,
      json: () => Promise.resolve({ journeyId: 42, legs: [] }),
    });
    const track = screen.getByRole('button', { name: 'Track this journey' });
    fireEvent.click(track);
    await waitFor(() => expect(track).toHaveAttribute('aria-disabled', 'true'));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    mockStationNames.set('KGX', 'London Kings Cross').set('EUS', 'London Euston');
    namesArrive();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const body = JSON.parse((fetchMock.mock.calls[1]![1] as RequestInit).body as string) as { legs: object[] };
    expect(body.legs[0]).toMatchObject({ originName: 'London Kings Cross', destinationName: 'London Euston' });
  });

  it('waits for them before making a regular journey, unless the page is left', async () => {
    window.sessionStorage.clear();
    mockPush.mockClear();
    let namesArrive = () => {};
    stationNamesReady = new Promise((resolve) => (namesArrive = resolve));
    const { unmount } = await pickOnlyRoute(unnamedWalkPlan);
    fireEvent.click(screen.getByRole('button', { name: 'Make this a regular journey' }));
    expect(mockPush).not.toHaveBeenCalled();
    mockStationNames.set('KGX', 'London Kings Cross').set('EUS', 'London Euston');
    await act(async () => namesArrive());
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    const draft = JSON.parse(window.sessionStorage.getItem('ds:regular-journey-draft') ?? 'null') as {
      usualItinerary: { legs: object[] };
    };
    expect(draft.usualItinerary.legs[0]).toMatchObject({ destinationName: 'London Euston' });
    unmount();

    mockStationNames.clear();
    stationNamesReady = new Promise((resolve) => (namesArrive = resolve));
    const left = await pickOnlyRoute(unnamedWalkPlan);
    fireEvent.click(screen.getByRole('button', { name: 'Make this a regular journey' }));
    left.unmount();
    await act(async () => namesArrive());
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it('saves with the codes in a browser that cannot limit the wait', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      throw new TypeError('AbortSignal.timeout is not a function');
    });
    const { fetchMock } = await pickOnlyRoute(unnamedWalkPlan, {
      ok: true,
      json: () => Promise.resolve({ journeyId: 42, legs: [] }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Track this journey' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const body = JSON.parse((fetchMock.mock.calls[1]![1] as RequestInit).body as string) as { legs: object[] };
    expect(body.legs[0]).toMatchObject({ destinationName: 'EUS' });
  });

  // `unnamedWalkPlan` and the same an hour later.
  const twoUnnamedWalks: TripPlanResponse = {
    ...unnamedWalkPlan,
    segments: unnamedWalkPlan.segments.map((segment) => ({
      ...segment,
      itineraries: segment.itineraries.flatMap((itinerary) => [
        itinerary,
        {
          ...itinerary,
          legs: itinerary.legs.map((leg) =>
            leg.kind === 'train'
              ? { ...leg, trainUid: 'C11053', scheduledDeparture: '09:00:00', scheduledArrival: '09:50:00' }
              : leg,
          ),
        },
      ]),
    })),
  };
  const chooseSecond = () => fireEvent.click(document.querySelectorAll('[data-plan-entry] input[type="radio"]')[1]!);

  it('makes no regular journey of a route left for another during the wait', async () => {
    mockPush.mockClear();
    let namesArrive = () => {};
    stationNamesReady = new Promise((resolve) => (namesArrive = resolve));
    await pickOnlyRoute(twoUnnamedWalks);
    const make = screen.getByRole('button', { name: 'Make this a regular journey' });
    fireEvent.click(make);
    chooseSecond();
    mockStationNames.set('KGX', 'London Kings Cross').set('EUS', 'London Euston');
    await act(async () => namesArrive());
    expect(mockPush).not.toHaveBeenCalled();

    // The button is ready for the new choice.
    fireEvent.click(make);
    await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1));
    expect(window.sessionStorage.getItem('ds:regular-journey-draft')).toContain('C11053');
  });

  it('names the route a failed save was for with the names found for it', async () => {
    let namesArrive = () => {};
    stationNamesReady = new Promise((resolve) => (namesArrive = resolve));
    await pickOnlyRoute(twoUnnamedWalks, new Response('', { status: 503 }));
    fireEvent.click(screen.getByRole('button', { name: 'Track this journey' }));
    chooseSecond();
    mockStationNames.set('KGX', 'London Kings Cross').set('EUS', 'London Euston');
    await act(async () => namesArrive());
    expect(await screen.findByText(/the 08:00 from London Euston, arriving 08:50/)).toBeInTheDocument();
  });

  it('with a stop to call at, judges the trip whole, not each part', async () => {
    const part = (legs: TripPlanLeg[]) => ({ ...ITINERARY_DEFAULTS, legs, changeCount: 0, totalDurationMinutes: 20 });
    const walk = { kind: 'transfer' as const, mode: 'WALK', originCrs: 'KGX', destinationCrs: 'EUS', minutes: 12 };
    const tubeLink = { ...walk, mode: 'TUBE' };
    const bus = { ...REPLACEMENT_BUS_LEG };
    const train = singleSegmentPlan.segments[0]!.itineraries[0]!;
    // Three journeys: a walk then a train, a Tube link timed by the bus after
    // it, and one with nothing to save in either part.
    const journey = {
      accessChangeCount: 0,
      changeCount: 0,
      departure: { time: '08:00', dayOffset: 0 },
      arrival: { time: '08:50', dayOffset: 0 },
      totalDurationMinutes: 50,
    };
    const { fetchMock } = await pickOnlyRoute(
      {
        ...TRIP_PLAN_DEFAULTS,
        segments: [
          {
            ...SEGMENT_DEFAULTS,
            originCrs: 'KGX',
            destinationCrs: 'EUS',
            itineraries: [part([walk]), part([tubeLink]), part([walk])],
          },
          {
            ...SEGMENT_DEFAULTS,
            originCrs: 'EUS',
            destinationCrs: 'MKC',
            itineraries: [train, part([bus]), part([bus])],
          },
        ],
        journeys: [journey, journey, journey],
      },
      { ok: true, json: () => Promise.resolve({ journeyId: 42, legs: [] }) },
    );
    const radios = [...document.querySelectorAll<HTMLInputElement>('[data-plan-entry] input[type="radio"]')];
    expect(radios.map((radio) => radio.disabled)).toEqual([false, false, true, false, false, true]);
    expect(screen.getAllByText(/can't be saved from a plan/)).toHaveLength(2);

    fireEvent.click(radios[1]!);
    fireEvent.click(screen.getByRole('button', { name: 'Save this journey' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const body = JSON.parse((fetchMock.mock.calls[1]![1] as RequestInit).body as string) as {
      legs: { transitMode: string }[];
    };
    expect(body.legs.map((leg) => leg.transitMode)).toEqual(['tube', 'bus']);
  });

  it('sends nothing for a plan with no ride to save', async () => {
    // A route the api would refuse has its radio disabled, so only a plan
    // with no parts at all gets this far.
    const { fetchMock, onCreated } = await pickOnlyRoute({ ...tubePlan, segments: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Track this journey' }));
    await screen.findByText(
      'This route has no train, Tube, DLR or tram, so it can\'t be saved from a plan. Add it under "Tube, bus or walk" instead.',
    );
    expect(onCreated).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('renders the cappedByMaxChanges hint for a segment capped at the max-changes limit', async () => {
    const cappedPlan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [{ ...singleSegmentPlan.segments[0]!, cappedByMaxChanges: true }],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(cappedPlan) }));
    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText('A faster route exists with more train changes than shown below.');
  });

  it.each([
    [true, true],
    [false, false],
    [undefined, false],
  ])('provisional %s shows the timetable note: %s', async (provisional, shown) => {
    const plan: TripPlanResponse =
      provisional === undefined
        ? singleSegmentPlan
        : { ...singleSegmentPlan, provisional, provisionalFrom: '2026-10-16' };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(plan) }));
    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText(byVisibleText('EUS to MKC'));
    if (shown) {
      expect(screen.getByText('Timetable may change')).toBeInTheDocument();
    } else {
      expect(screen.queryByText('Timetable may change')).not.toBeInTheDocument();
    }
  });

  it('shows the login prompt (not a raw error) on a 401 from POST /Journeys/itinerary, and never calls onCreated', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(singleSegmentPlan) })
      .mockResolvedValueOnce(new Response('no session', { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);

    const onCreated = vi.fn();
    renderWithMantine(<PlanTripFlow onCreated={onCreated} />);

    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText('08:00 to 08:50');
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]!);
    fireEvent.click(screen.getByText('Track this journey'));

    // Same `LoginPromptModal` copy/pattern `TrackTrainForm.tsx` already
    // uses for its own `POST /Journeys` 401 -- not the raw "no session"
    // body text.
    expect(await screen.findByText('Log in to track this journey.')).toBeInTheDocument();
    expect(screen.getByText("You'll need to search and choose your route again after you log in.")).toBeInTheDocument();
    expect(screen.queryByText('no session')).not.toBeInTheDocument();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it('shows a loading label on the search button while a plan search is pending, then clears it', async () => {
    let resolveFetch: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    const fetchMock = vi.fn().mockReturnValueOnce(pending);
    vi.stubGlobal('fetch', fetchMock);

    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });

    expect(screen.queryByText('Searching')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Find routes'));

    await screen.findByText('Searching');

    resolveFetch({ ok: true, json: () => Promise.resolve(singleSegmentPlan) } as Response);

    await screen.findByText('Find routes');
    expect(screen.queryByText('Searching')).not.toBeInTheDocument();
    await screen.findByText('08:00 to 08:50');
  });

  it('keeps focus on Find routes while it runs, then moves it to the results and announces them', async () => {
    let resolveFetch: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(pending));

    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    const find = screen.getByRole('button', { name: 'Find routes' });
    find.focus();
    fireEvent.click(find);

    const searching = await screen.findByRole('button', { name: 'Searching' });
    expect(searching).toHaveAttribute('aria-disabled', 'true');
    expect(searching).toHaveFocus();
    expect(screen.getAllByRole('status').some((node) => node.textContent === 'Searching for routes.')).toBe(true);

    resolveFetch({ ok: true, json: () => Promise.resolve(singleSegmentPlan) } as Response);
    const summary = await screen.findByTestId('plan-timing-summary');
    await waitFor(() => expect(summary).toHaveFocus());
    expect(screen.getAllByRole('status').some((node) => node.textContent === '1 route found.')).toBe(true);
  });

  it('leaves focus alone when the person has moved to another field before the results arrive', async () => {
    let resolveFetch: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(pending));

    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    const from = screen.getByRole('combobox', { name: 'From' });
    fireEvent.change(from, { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
    await screen.findByRole('button', { name: 'Searching' });
    from.focus();

    resolveFetch({ ok: true, json: () => Promise.resolve(singleSegmentPlan) } as Response);
    await screen.findByTestId('plan-timing-summary');
    expect(from).toHaveFocus();
  });

  it('blocks Track this journey with its reason until a route is chosen, and stays focusable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(singleSegmentPlan) }));
    const onCreated = vi.fn();
    renderWithMantine(<PlanTripFlow onCreated={onCreated} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
    const track = await screen.findByRole('button', { name: 'Track this journey' });
    expect(track).toHaveAttribute('aria-disabled', 'true');
    expect(track).toHaveAccessibleDescription('Choose a route first.');
    track.focus();
    expect(track).toHaveFocus();
    fireEvent.click(track);
    expect(onCreated).not.toHaveBeenCalled();
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]!);
    expect(track).not.toHaveAttribute('aria-disabled');
  });

  it('discards a stale plan response that resolves after a newer one', async () => {
    // Regression coverage for the `searchRequestId` guard itself
    // (`PlanTripFlow.tsx`'s own doc comment) -- kept as defense-in-depth
    // even though the search button is now disabled while `searching`
    // (see the "does not double-fetch" test below for that), by driving
    // TWO overlapping searches the way the guard is actually built to
    // survive: each call captures its own request id, and only the most
    // recent one is allowed to apply its result, regardless of resolution
    // order. Simulated here via two full render passes (`unmount` + a
    // fresh `render`) rather than two rapid clicks on the same button,
    // since the latter is now a genuine no-op by design (`PlanTripForm`'s
    // `disabled` prop) and can no longer produce two in-flight requests.
    const firstPlan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [
        { ...SEGMENT_DEFAULTS, originCrs: 'AAA', destinationCrs: 'BBB', cappedByMaxChanges: false, itineraries: [] },
      ],
    };
    const secondPlan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [
        { ...SEGMENT_DEFAULTS, originCrs: 'CCC', destinationCrs: 'DDD', cappedByMaxChanges: false, itineraries: [] },
      ],
    };

    let resolveFirst: (value: Response) => void = () => {};
    let resolveSecond: (value: Response) => void = () => {};
    const firstResponse = new Promise<Response>((resolve) => {
      resolveFirst = resolve;
    });
    const secondResponse = new Promise<Response>((resolve) => {
      resolveSecond = resolve;
    });

    const fetchMock = vi.fn().mockReturnValueOnce(firstResponse).mockReturnValueOnce(secondResponse);
    vi.stubGlobal('fetch', fetchMock);

    const { unmount } = renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'AAA' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'BBB' } });
    fireEvent.click(screen.getByText('Find routes'));
    await screen.findByText('Searching');
    // Unmounting mid-search does not cancel the in-flight `fetch` -- the
    // stale first request is still going to resolve later, same as it
    // would if a second, later click had issued it instead.
    unmount();

    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'CCC' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'DDD' } });
    fireEvent.click(screen.getByText('Find routes'));
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Resolve the NEWER (second) request first, then the STALE (first,
    // slower) one -- the stale one must not clobber the newer result once
    // it finally resolves.
    resolveSecond({ ok: true, json: () => Promise.resolve(secondPlan) } as Response);
    await screen.findByText(byVisibleText('CCC to DDD'));

    // Flush the stale response's own `.then()`/`.finally()` chain (a real
    // `setTimeout(0)`, not `waitFor` -- there's nothing to poll for since
    // the CORRECT outcome is that nothing further changes).
    await act(async () => {
      resolveFirst({ ok: true, json: () => Promise.resolve(firstPlan) } as Response);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByText(byVisibleText('AAA to BBB'))).not.toBeInTheDocument();
    expect(screen.getByText(byVisibleText('CCC to DDD'))).toBeInTheDocument();
  });

  it('does not double-fetch GET /Trips/plan when the search button is clicked rapidly twice', async () => {
    // Final-review follow-up: the request-id guard above already made an
    // overlapping response harmless, but nothing stopped a second click
    // while a search was in flight from firing another real
    // `GET /Trips/plan` -- wasted backend pathfinding work per extra
    // click. Mirrors `JourneyLegCandidates.test.tsx`'s own "does not
    // double-fetch page 2 when Load more is clicked rapidly" test:
    // several synchronous clicks on the SAME button reference before the
    // in-flight request resolves, then assert only one fetch actually went
    // out.
    let resolveFetch: (value: Response) => void = () => {};
    const pending = new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
    const fetchMock = vi.fn().mockReturnValueOnce(pending);
    vi.stubGlobal('fetch', fetchMock);

    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });

    const button = screen.getByText('Find routes');
    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);

    await screen.findByText('Searching');
    resolveFetch({ ok: true, json: () => Promise.resolve(singleSegmentPlan) } as Response);

    await screen.findByText('08:00 to 08:50');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('PlanTripFlow advanced options', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mockStationNames.clear();
    stationNamesReady = Promise.resolve();
    window.history.replaceState(null, '', '/');
  });

  const viaPlan: TripPlanResponse = {
    ...TRIP_PLAN_DEFAULTS,
    results: 'fastest',
    via: ['STA', 'CRE'],
    segments: [
      {
        ...SEGMENT_DEFAULTS,
        originCrs: 'EUS',
        destinationCrs: 'PRE',
        cappedByMaxChanges: false,
        itineraries: [
          {
            ...ITINERARY_DEFAULTS,
            legs: [
              plannedTrainLeg({
                kind: 'train',
                trainUid: 'C11052',
                serviceDate: '2026-10-08',
                originCrs: 'EUS',
                destinationCrs: 'CRE',
                scheduledDeparture: '08:00:00',
                scheduledArrival: '09:30:00',
                arrivalDayOffset: 0,
              }),
              plannedTrainLeg({
                kind: 'train',
                trainUid: 'C22000',
                serviceDate: '2026-10-08',
                originCrs: 'CRE',
                destinationCrs: 'PRE',
                scheduledDeparture: '09:40:00',
                scheduledArrival: '10:20:00',
                arrivalDayOffset: 0,
              }),
            ],
            changeCount: 1,
            totalDurationMinutes: 140,
          },
        ],
      },
    ],
    journeys: [
      {
        accessChangeCount: 0,
        changeCount: 1,
        departure: { time: '08:00', dayOffset: 0 },
        arrival: { time: '10:20', dayOffset: 0 },
        totalDurationMinutes: 140,
        viaSatisfiedBy: [
          { matchedCrs: null, crs: 'STA', segment: 0, leg: 0, how: 'pass' },
          { matchedCrs: null, crs: 'CRE', segment: 0, leg: 0, how: 'call' },
        ],
      },
    ],
  };

  async function search(fetchMock: ReturnType<typeof vi.fn>, props: Partial<Parameters<typeof PlanTripFlow>[0]> = {}) {
    vi.stubGlobal('fetch', fetchMock);
    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} {...props} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'PRE' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
  }

  it('names the London terminal a group "Call at" stop used (2026-10-07)', async () => {
    resetStationGroupsCache();
    mockStationNames.set('KGX', 'London Kings Cross');
    mockStationNames.set('EUS', 'London Euston');
    mockStationNames.set('PRE', 'Preston');
    const train = (originCrs: string, destinationCrs: string) =>
      plannedTrainLeg({
        trainUid: 'G1',
        serviceDate: '2026-10-08',
        originCrs,
        destinationCrs,
        scheduledDeparture: '08:00:00',
        scheduledArrival: '09:00:00',
        arrivalDayOffset: 0,
      });
    const groupPlan: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      via: [],
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'EUS',
          destinationCrs: 'group:LON',
          cappedByMaxChanges: false,
          itineraries: [
            { ...ITINERARY_DEFAULTS, legs: [train('EUS', 'KGX')], changeCount: 0, totalDurationMinutes: 60 },
          ],
        },
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'group:LON',
          destinationCrs: 'PRE',
          cappedByMaxChanges: false,
          itineraries: [
            { ...ITINERARY_DEFAULTS, legs: [train('KGX', 'PRE')], changeCount: 0, totalDurationMinutes: 60 },
          ],
        },
      ],
      journeys: [
        {
          accessChangeCount: 0,
          changeCount: 1,
          departure: { time: '08:00', dayOffset: 0 },
          arrival: { time: '09:00', dayOffset: 0 },
          totalDurationMinutes: 120,
          waypointSatisfiedBy: [{ crs: 'group:LON', matchedCrs: 'KGX', segment: 0, how: 'call' }],
        },
      ],
    };
    const groups = {
      groups: [
        {
          group: 'LON',
          code: 'group:LON',
          name: 'London Terminals',
          members: [{ crs: 'KGX', name: 'London Kings Cross' }],
        },
      ],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(groupPlan) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(groups) });
    await search(fetchMock);
    expect(await screen.findByText('Stops at London Kings Cross (one of the London Terminals)')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/Trips/station-groups', {});
    // The segment headings name the group.
    expect(screen.getAllByText(byVisibleText(/Any of the London Terminals \(1 station\)/)).length).toBeGreaterThan(0);
    resetStationGroupsCache();
  });

  it('says how each via was passed: through without stopping, or calling there', async () => {
    mockStationNames.set('STA', 'Stafford');
    mockStationNames.set('CRE', 'Crewe');
    await search(vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(viaPlan) }));
    expect(await screen.findByText('Passes through Stafford without stopping')).toBeInTheDocument();
    expect(screen.getByText('Calls at Crewe')).toBeInTheDocument();
  });

  it('sends the restored advanced options to GET /Trips/plan', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(viaPlan) });
    await search(fetchMock, { initialQuery: { viaCrs: ['STA', 'CRE'], avoidStopCrs: ['WVH'], maxChanges: 5 } });
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const url = new URL(String(fetchMock.mock.calls[0]![0]), 'http://localhost');
    expect(url.searchParams.get('via')).toBe('STA,CRE');
    expect(url.searchParams.get('avoidStop')).toBe('WVH');
    expect(url.searchParams.get('maxChanges')).toBe('5');
  });

  it('writes the search into the address bar on /plan', async () => {
    window.history.replaceState(null, '', '/plan?origin=EUS');
    await search(vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(viaPlan) }), {
      initialQuery: { viaCrs: ['STA'] },
      syncUrl: true,
    });
    await waitFor(() => expect(window.location.search).toContain('via=STA'));
    expect(window.location.pathname).toBe('/plan');
    expect(window.location.search).toContain('origin=EUS');
    expect(window.location.search).toContain('destination=PRE');
  });

  it('leaves the address bar alone without syncUrl', async () => {
    window.history.replaceState(null, '', '/journeys/42');
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(viaPlan) });
    await search(fetchMock);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(window.location.search).toBe('');
  });

  it('turns the search-size 400 into advice', async () => {
    await search(
      // A plain search asks twice: as departures, then as before.
      vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        text: () =>
          Promise.resolve(
            'results=options with 4 waypoints, 3 vias and maxChanges=6 is too large a search ((waypoints + 1) * (2 * vias + 1) * (maxChanges + 2) = 280, at most 252); use fewer waypoints or vias, a lower maxChanges, or results=fastest',
          ),
      }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('the search is too large');
    expect(alert).toHaveTextContent('Switch Results to Fastest');
    expect(alert).toHaveTextContent('Remove some stops to call at, or some "Pass through" stations');
    expect(alert).not.toHaveTextContent('(waypoints + 1)');
  });

  it('explains a via no route passes, with what to try', async () => {
    mockStationNames.set('STA', 'Stafford');
    const noVia: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      via: ['STA'],
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'EUS',
          destinationCrs: 'PRE',
          cappedByMaxChanges: false,
          itineraries: [],
          noResultReason: {
            constraint: 'via',
            values: ['STA'],
            message:
              'No itinerary from EUS to PRE departing after 09:45 on 2026-10-08 passes through STA (calling there or not); one exists without that via.',
          },
        },
      ],
      journeys: [],
    };
    await search(vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(noVia) }));
    expect(await screen.findByText(/passes through Stafford \(calling there or not\)/)).toBeInTheDocument();
    expect(await screen.findByText(/Try removing STA · Stafford from "Pass through"/)).toBeInTheDocument();
  });

  it.each([
    [0, 'Every route found for this time needs a train change.'],
    [2, 'Every route found for this time needs more than 2 train changes.'],
  ])('says why and suggests allowing more changes for a cap of %i', async (cap, why) => {
    const capped: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'options',
      maxChanges: cap,
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'EUS',
          destinationCrs: 'PRE',
          cappedByMaxChanges: true,
          itineraries: [],
          noResultReason: {
            constraint: 'maxChanges',
            values: [],
            message: `Every itinerary needs more than ${cap} changes.`,
          },
        },
      ],
    };
    await search(vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(capped) }));
    expect(await screen.findByText(/Allow more train changes in Advanced options/)).toBeInTheDocument();
    expect(screen.getByText(why)).toBeInTheDocument();
    expect(screen.queryByText(/Every itinerary/)).not.toBeInTheDocument();
  });
});

describe('PlanTripFlow arrive-by and paging (2026-10-19)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mockStationNames.clear();
    stationNamesReady = Promise.resolve();
    window.history.replaceState(null, '', '/');
  });

  // A future date, so the form keeps it (a past one is replaced by today).
  const DATE = '2030-10-24';

  function planWith(departure: [string, number], arrival: [string, number]): TripPlanResponse {
    return {
      ...singleSegmentPlan,
      journeys: [
        {
          accessChangeCount: 0,
          changeCount: 0,
          departure: { time: departure[0], dayOffset: departure[1] },
          arrival: { time: arrival[0], dayOffset: arrival[1] },
          totalDurationMinutes: 50,
        },
      ],
    };
  }

  function ok(plan: TripPlanResponse) {
    return { ok: true, json: () => Promise.resolve(plan) };
  }

  function sentParams(fetchMock: ReturnType<typeof vi.fn>, call: number): URLSearchParams {
    return new URL(String(fetchMock.mock.calls[call]![0]), 'http://localhost').searchParams;
  }

  async function searchArriveBy(fetchMock: ReturnType<typeof vi.fn>, arriveBy: string) {
    vi.stubGlobal('fetch', fetchMock);
    renderWithMantine(
      <PlanTripFlow
        onCreated={vi.fn()}
        syncUrl
        initialQuery={{ originCrs: 'EUS', destinationCrs: 'MKC', date: DATE, arriveBy }}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  }

  it('plans by arrival time and says so above the results', async () => {
    window.history.replaceState(null, '', '/plan');
    const fetchMock = vi.fn().mockResolvedValueOnce(ok(planWith(['08:00:00', 0], ['08:50:00', 0])));
    await searchArriveBy(fetchMock, '09:00');
    const sent = sentParams(fetchMock, 0);
    expect(sent.get('arriveBy')).toBe('09:00:00');
    expect(sent.has('departAfter')).toBe(false);
    expect(sent.has('dayOffset')).toBe(false);
    expect(await screen.findByText('Arrive by 09:00, 24 Oct 2030')).toBeInTheDocument();
    expect(window.location.search).toContain('arriveBy=09%3A00');
    expect(window.location.search).not.toContain('departAfter');
  });

  it("sends an arrival just after midnight as the previous day across midnight, but shows the visitor's date", async () => {
    window.history.replaceState(null, '', '/plan');
    const fetchMock = vi.fn().mockResolvedValueOnce(ok(planWith(['23:30:00', 0], ['00:20:00', 1])));
    await searchArriveBy(fetchMock, '00:30');
    const sent = sentParams(fetchMock, 0);
    expect(sent.get('date')).toBe('2030-10-23');
    expect(sent.get('arriveBy')).toBe('00:30:00');
    expect(sent.get('dayOffset')).toBe('1');
    expect(sent.get('acrossMidnight')).toBe('true');
    expect(await screen.findByText('Arrive by 00:30, 24 Oct 2030')).toBeInTheDocument();
    // The address bar keeps what the visitor asked for.
    expect(window.location.search).toContain(`date=${DATE}`);
    expect(window.location.search).not.toContain('dayOffset');
  });

  /** A page of one-train journeys (uid, departure, arrival, live minutes late). */
  function pageOf(...rides: [string, string, string, number?][]): TripPlanResponse {
    const at = (time: string, late = 0) => {
      const [h = 0, m = 0] = time.split(':').map(Number);
      const total = h * 60 + m + late;
      const day = Math.floor(total / 1440);
      const rest = total - day * 1440;
      return {
        time: `${String(Math.floor(rest / 60)).padStart(2, '0')}:${String(rest % 60).padStart(2, '0')}:00`,
        dayOffset: day,
      };
    };
    return {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [
        {
          ...SEGMENT_DEFAULTS,
          originCrs: 'EUS',
          destinationCrs: 'MKC',
          cappedByMaxChanges: false,
          itineraries: rides.map(([uid, departure, arrival]) => ({
            ...ITINERARY_DEFAULTS,
            legs: [
              plannedTrainLeg({
                trainUid: uid,
                serviceDate: DATE,
                originCrs: 'EUS',
                destinationCrs: 'MKC',
                scheduledDeparture: `${departure}:00`,
                scheduledArrival: `${arrival}:00`,
                arrivalDayOffset: 0,
              }),
            ],
            changeCount: 0,
            totalDurationMinutes: 50,
          })),
        },
      ],
      journeys: rides.map(([, departure, arrival, late]) => ({
        changeCount: 0,
        accessChangeCount: 0,
        departure: at(departure, late),
        arrival: at(arrival, late),
        totalDurationMinutes: 50,
      })),
    };
  }

  /** The cards' trains, top to bottom. */
  function shownTrains(): string[] {
    return Array.from(document.querySelectorAll('[data-plan-entry]')).map(
      (card) => /^0:(\w+)@/.exec(card.getAttribute('data-plan-entry') ?? '')?.[1] ?? '?',
    );
  }

  it('appends later routes below and prepends earlier ones above, keeping the search, form and URL', async () => {
    window.history.replaceState(null, '', '/plan');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50'])))
      .mockResolvedValueOnce(ok(pageOf(['C', '08:30', '09:20'])))
      .mockResolvedValueOnce(ok(pageOf(['A', '07:30', '08:20'])));
    await searchArriveBy(fetchMock, '09:00');
    await waitFor(() => expect(shownTrains()).toEqual(['B']));

    fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['B', 'C']));
    expect(screen.getByText('1 later route added.')).toBeInTheDocument();
    let sent = sentParams(fetchMock, 1);
    // Just after the latest departure shown.
    expect(sent.get('departAfter')).toBe('08:01:00');
    expect(sent.has('arriveBy')).toBe(false);
    expect(sent.get('date')).toBe(DATE);

    fireEvent.click(screen.getByRole('button', { name: 'Earlier routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['A', 'B', 'C']));
    sent = sentParams(fetchMock, 2);
    // Just before the earliest arrival shown.
    expect(sent.get('arriveBy')).toBe('08:49:00');
    expect(sent.has('departAfter')).toBe(false);

    // The visitor's own search stays: summary, form and address bar.
    expect(screen.getByTestId('plan-timing-summary')).toHaveTextContent('Arrive by 09:00, 24 Oct 2030');
    expect(screen.getByRole('radio', { name: 'Arrive by' })).toBeChecked();
    expect(screen.getByLabelText('Time')).toHaveValue('09:00');
    expect(window.location.search).toContain('arriveBy=09%3A00');
    expect(window.location.search).not.toContain('departAfter');
  });

  it('pages after a late first train from its live departure and never shows it twice', async () => {
    // B is booked 08:00 and running 10 late, so the planner had it at 08:10.
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50', 10])))
      // Its delay grew: the same train, now after the cursor. Nothing new,
      // so the click asks again from the new latest departure.
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50', 13])))
      .mockResolvedValueOnce(ok(pageOf(['C', '08:30', '09:20'])));
    await searchArriveBy(fetchMock, '09:00');
    await waitFor(() => expect(shownTrains()).toEqual(['B']));
    fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['B', 'C']));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sentParams(fetchMock, 1).get('departAfter')).toBe('08:11:00');
    expect(sentParams(fetchMock, 2).get('departAfter')).toBe('08:14:00');
  });

  it('lists the next departures, closed, and adds more below without repeating one', async () => {
    const departures = (resume: string | null, ...rides: [string, string, string][]) => ({
      ...pageOf(...rides),
      count: 5,
      ...(resume && { resumeFrom: { time: resume, dayOffset: 0 } }),
    });
    const fetchMock = vi
      .fn()
      // A is overtaken by B, and stays.
      .mockResolvedValueOnce(ok(departures('08:40:00', ['A', '08:00', '09:10'], ['B', '08:10', '08:50'])))
      .mockResolvedValueOnce(
        ok(departures('08:41:00', ['B', '08:10', '08:50'], ['C', '08:30', '09:20'], ['D', '08:40', '09:30'])),
      )
      .mockResolvedValueOnce(ok(departures(null, ['E', '08:50', '09:40'])));
    await searchArriveBy(fetchMock, '09:30');
    await waitFor(() => expect(shownTrains()).toEqual(['A', 'B']));
    expect(sentParams(fetchMock, 0).get('results')).toBe('departures');
    expect(sentParams(fetchMock, 0).get('count')).toBe('3');
    expect(sentParams(fetchMock, 0).get('alternatives')).toBe('false');
    expect(window.location.search).not.toContain('count');
    expect(window.location.search).not.toContain('results');
    expect(screen.queryByRole('button', { name: /^Details/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['A', 'B', 'C', 'D']));
    expect(sentParams(fetchMock, 1).get('departAfter')).toBe('08:11:00');
    expect(screen.getByText('2 later routes added.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
    // The last page says itself that it is the last.
    expect(await screen.findByText('1 later route added. Found no later journeys.')).toBeInTheDocument();
    expect(shownTrains()).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(sentParams(fetchMock, 2).get('departAfter')).toBe('08:41:00');
    expect(screen.queryByRole('button', { name: 'Later routes' })).not.toBeInTheDocument();
  });

  describe('with the departures search', () => {
    const at = (time: string, dayOffset = 0) => ({ time: `${time}:00`, dayOffset });
    function departures(resume: string | null, ...rides: [string, string, string][]): TripPlanResponse {
      return {
        ...pageOf(...rides),
        results: 'departures',
        count: 3,
        ...(resume !== null && { resumeFrom: at(resume) }),
      };
    }

    async function searchFrom(departAfter: string, ...answers: unknown[]) {
      const fetchMock = vi.fn();
      for (const answer of answers) fetchMock.mockResolvedValueOnce(answer);
      vi.stubGlobal('fetch', fetchMock);
      renderWithMantine(
        <PlanTripFlow
          onCreated={vi.fn()}
          initialQuery={{ originCrs: 'EUS', destinationCrs: 'MKC', date: DATE, departAfter }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
      await screen.findByTestId('plan-timing-summary');
      return fetchMock;
    }
    const radios = () => screen.getAllByRole('radio').filter((radio) => radio.closest('[data-plan-entry]'));

    it('lists three trains and nothing beside them', async () => {
      const fetchMock = await searchFrom(
        '08:00',
        ok(departures('08:51', ['A', '08:10', '08:50'], ['B', '08:30', '09:10'], ['C', '08:50', '09:30'])),
      );
      expect(shownTrains()).toEqual(['A', 'B', 'C']);
      expect(sentParams(fetchMock, 0).get('count')).toBe('3');
      expect(sentParams(fetchMock, 0).get('alternatives')).toBe('false');
      expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument();
      expect(screen.getByText('3 routes found.')).toBeInTheDocument();
    });

    it('says how far a page with fewer than three got, with the day when it is another', async () => {
      const fetchMock = await searchFrom('08:00', ok(departures('13:01', ['A', '13:00', '13:50'])));
      expect(screen.getByText('Showing trains that leave up to 13:00.')).toBeInTheDocument();
      expect(screen.getByText('1 route found. Showing trains that leave up to 13:00.')).toBeInTheDocument();
      const nextDay = departures(null, ['B', '23:50', '23:58']);
      fetchMock.mockResolvedValueOnce(ok({ ...nextDay, resumeFrom: at('00:00', 1) }));
      fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
      await waitFor(() => expect(shownTrains()).toEqual(['A', 'B']));
      expect(screen.getByText('Showing trains that leave up to 23:59.')).toBeInTheDocument();
      const night = departures(null, ['C', '01:00', '01:40']);
      night.journeys[0]!.departure = at('01:00', 1);
      night.journeys[0]!.arrival = at('01:40', 1);
      fetchMock.mockResolvedValueOnce(ok({ ...night, resumeFrom: at('04:00', 1) }));
      fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
      await waitFor(() => expect(shownTrains()).toEqual(['A', 'B', 'C']));
      expect(screen.getByText('Showing trains that leave up to 03:59 on 25 Oct 2030.')).toBeInTheDocument();
    });

    it('says there may be more when the search stopped early, and nothing for a full page', async () => {
      const cut = { ...departures('08:31', ['A', '08:10', '08:50']), searchCutShort: true };
      const full = { ...departures('09:00', ['B', '08:35', '09:20']), count: 1 };
      await searchFrom('08:00', ok(cut), ok(full));
      expect(screen.getByText('There may be more trains.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
      await waitFor(() => expect(shownTrains()).toEqual(['A', 'B']));
      expect(screen.queryByText(/There may be more|Showing trains/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Later routes' })).toBeInTheDocument();
    });

    it('says from when trains arrive for an arrive-by search', async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(ok(departures('14:11', ['A', '17:10', '17:50'])));
      await searchArriveBy(fetchMock, '18:00');
      expect(await screen.findByText('Showing trains that arrive from 14:12.')).toBeInTheDocument();
    });

    it("doesn't claim every train that arrives in the morning, when the day before's still do", async () => {
      const fetchMock = vi.fn().mockResolvedValueOnce(ok(departures('05:11', ['A', '08:10', '08:50'])));
      await searchArriveBy(fetchMock, '09:00');
      expect(await screen.findByText('There may be more trains.')).toBeInTheDocument();
    });

    it('never says how far it got again once a page without `count` is in the list', async () => {
      const fetchMock = await searchFrom('23:30', ok(departures('23:59', ['A', '23:50', '23:58'])));
      expect(screen.getByText('Showing trains that leave up to 23:58.')).toBeInTheDocument();
      const nights = (uid: string, plan: TripPlanResponse) => {
        for (const name of ['departure', 'arrival'] as const) {
          plan.journeys[0]![name] = at(plan.journeys[0]![name].time.slice(0, 5), 1);
        }
        return { ...plan, uid };
      };
      // Busy after midnight, where the older search takes no `count`.
      const over = { ...departures(null, ['B', '23:59', '23:59']), resumeFrom: at('00:00', 1) };
      fetchMock.mockResolvedValueOnce(ok(over));
      fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
      await waitFor(() => expect(shownTrains()).toEqual(['A', 'B']));
      fetchMock
        .mockResolvedValueOnce({ ok: false, status: 503, text: () => Promise.resolve('busy') })
        .mockResolvedValueOnce(ok(nights('C', pageOf(['C', '01:00', '01:40']))));
      fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
      await waitFor(() => expect(shownTrains()).toEqual(['A', 'B', 'C']));
      fetchMock.mockResolvedValueOnce(
        ok({ ...nights('D', departures(null, ['D', '02:00', '02:40'])), resumeFrom: at('05:00', 1) }),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
      await waitFor(() => expect(shownTrains()).toEqual(['A', 'B', 'C', 'D']));
      expect(screen.queryByText(/Showing trains/)).not.toBeInTheDocument();
      expect(screen.getByText('There may be more trains.')).toBeInTheDocument();
      fetchMock.mockResolvedValueOnce(ok(departures(null)));
      fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
      expect((await screen.findAllByText('Found no later journeys.')).length).toBeGreaterThan(0);
    });

    it('shows a route over the cap on changes, with what the saved link asked for', async () => {
      const over = pageOf(['A', '08:10', '08:50']);
      over.segments[0]!.cappedByMaxChanges = true;
      const fetchMock = vi.fn().mockResolvedValue(ok({ ...over, count: 5 }));
      vi.stubGlobal('fetch', fetchMock);
      renderWithMantine(
        <PlanTripFlow
          onCreated={vi.fn()}
          initialQuery={{
            originCrs: 'EUS',
            destinationCrs: 'MKC',
            waypointCrs: [],
            date: DATE,
            departAfter: '08:00',
            results: 'fastest',
            maxChanges: 0,
          }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
      await waitFor(() => expect(shownTrains()).toEqual(['A']));
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(sentParams(fetchMock, 0).get('results')).toBe('fastest');
      expect(sentParams(fetchMock, 0).get('maxChanges')).toBe('0');
    });

    it('goes unnoticed when the search is busy', async () => {
      const page = { ...pageOf(['A', '08:10', '08:50']), count: 5, resumeFrom: at('08:11') };
      const fetchMock = await searchFrom(
        '08:00',
        { ok: false, status: 503, text: () => Promise.resolve('busy') },
        ok(page),
      );
      expect(shownTrains()).toEqual(['A']);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    // The first answer has X on time; a later page has it 6 minutes late.
    const lateX = (plan: TripPlanResponse): TripPlanResponse => {
      const leg = plan.segments[0]!.itineraries[0]!.legs[0]!;
      if (leg.kind === 'train') {
        leg.live = {
          status: 'Late',
          cancelled: false,
          delayMinutes: 6,
          arrivalDelayMinutes: 6,
          reason: null,
          reasonSource: 'trust',
          platform: null,
          observedAt: null,
          interchangeFeasible: null,
        };
      }
      plan.journeys[0]!.departure = at('08:46');
      return plan;
    };
    const X: [string, string, string] = ['X', '08:40', '09:50'];
    const keysOf = (fetchMock: ReturnType<typeof vi.fn>) =>
      fetchMock.mock.calls
        .filter(([url]) => url === '/api/Journeys/itinerary')
        .map((call) => ((call[1] as RequestInit).headers as Record<string, string>)['Idempotency-Key']);

    it('keeps the save key when a fallback search finds the same journey with other live times', async () => {
      const fetchMock = await searchFrom('08:00', ok(departures(null, X)));
      const save = async (times: number) => {
        fireEvent.click(radios()[0]!);
        fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        fireEvent.click(screen.getByRole('button', { name: 'Track this journey' }));
        await waitFor(() => expect(keysOf(fetchMock)).toHaveLength(times));
        await screen.findByText("Couldn't track this journey. Try again.");
      };
      await save(1);
      const fallback = lateX({ ...pageOf(X), count: 5, resumeFrom: at('08:47') });
      fetchMock
        .mockResolvedValueOnce({ ok: false, status: 503, text: () => Promise.resolve('') })
        .mockResolvedValueOnce(ok(fallback));
      fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
      await waitFor(() => expect(shownTrains()).toEqual(['X']));
      await save(2);
      expect(new Set(keysOf(fetchMock)).size).toBe(1);
    });
  });

  describe('with "Compare options"', () => {
    type Label = TripPlanOptionLabel;
    type Option = [ride: [string, string, string], label: Label];
    const best: Option = [['BEST', '08:00', '08:50'], { kind: 'fastest' }];
    const five: Option[] = [
      best,
      [['OTHER', '08:05', '09:05'], { kind: 'otherOperator', operators: ['LM'] }],
      [['ROOMY', '08:10', '09:20'], { kind: 'moreTimeToChange' }],
      [['L1', '08:20', '09:10'], { kind: 'laterTrain' }],
      [['L2', '08:40', '09:30'], { kind: 'laterTrain' }],
    ];
    /** What the api answers `count=5` with. */
    function compared(...options: Option[]): TripPlanResponse {
      const plan = pageOf(...options.map(([ride]) => ride));
      plan.segments[0]!.itineraries.forEach((itinerary, i) => (itinerary.labels = [options[i]![1]]));
      plan.journeys.forEach((journey, i) => (journey.labels = [options[i]![1]]));
      return { ...plan, results: 'options', count: 5 };
    }
    const catalogue: PlannerOperatorCatalogue = {
      operators: [{ code: 'LM', name: 'London Northwestern Railway' }],
      groups: [],
      dsOperators: [],
    };

    async function compare(initialQuery: PlanFormInitial, ...answers: unknown[]) {
      const fetchMock = vi.fn();
      for (const answer of answers) fetchMock.mockResolvedValueOnce(answer);
      vi.stubGlobal('fetch', fetchMock);
      const onCreated = vi.fn();
      renderWithMantine(
        <PlanTripFlow
          onCreated={onCreated}
          operatorCatalogue={catalogue}
          initialQuery={{
            originCrs: 'EUS',
            destinationCrs: 'MKC',
            date: DATE,
            departAfter: '08:00',
            results: 'options',
            ...initialQuery,
          }}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
      await screen.findByTestId('plan-timing-summary');
      return { fetchMock, onCreated };
    }
    const apart = () => document.querySelector<HTMLElement>('[data-apart-trains]');
    const trainsIn = (element: HTMLElement) =>
      Array.from(element.querySelectorAll('[data-plan-entry]')).map(
        (card) => /^\d:(\w+)@/.exec(card.getAttribute('data-plan-entry') ?? '')?.[1],
      );
    const button = (name: string) => screen.getByRole('button', { name });
    const isBefore = (a: HTMLElement, b: HTMLElement) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

    it('lists the different routes, then later departures under a heading, and says what each is', async () => {
      const { fetchMock } = await compare({}, ok(compared(...five)));
      expect(sentParams(fetchMock, 0).get('count')).toBe('5');
      expect(shownTrains()).toEqual(['BEST', 'OTHER', 'ROOMY', 'L1', 'L2']);
      expect(within(apart()!).getByRole('heading', { level: 3, name: 'Later departures' })).toBeInTheDocument();
      expect(trainsIn(apart()!)).toEqual(['L1', 'L2']);
      expect(within(apart()!).getAllByText('Later departure')).toHaveLength(2);
      expect(screen.getByText('With London Northwestern Railway')).toBeInTheDocument();
      expect(screen.getByText('More time to change')).toBeInTheDocument();
      expect(screen.getByText('3 routes found, and 2 later departures.')).toBeInTheDocument();
      expect(isBefore(button('Earlier routes'), screen.getByText('More time to change'))).toBe(true);
      expect(isBefore(apart()!, button('Later routes'))).toBe(true);
    });

    describe('on a route with a change', () => {
      /** [`compared`], each option with a change at Crewe between its times. */
      function changing(...options: Option[]): TripPlanResponse {
        const plan = compared(...options);
        plan.segments[0]!.itineraries.forEach((itinerary, i) => {
          const [uid, departs, arrives] = options[i]![0];
          const leg = (from: string, to: string, times: [string, string], platforms: [string, string]) =>
            plannedTrainLeg({
              trainUid: `${uid}${to}`,
              serviceDate: DATE,
              originCrs: from,
              destinationCrs: to,
              scheduledDeparture: `${times[0]}:00`,
              scheduledArrival: `${times[1]}:00`,
              bookedDeparturePlatform: platforms[0],
              bookedArrivalPlatform: platforms[1],
            });
          const hour = departs.slice(0, 3);
          itinerary.legs = [
            leg('EUS', 'CRE', [departs, `${hour}42`], ['4', '11']),
            leg('CRE', 'MKC', [`${hour}49`, arrives], ['6', '2']),
          ];
          itinerary.changeCount = 1;
        });
        return plan;
      }

      it('says what the time to change is, and has the platforms behind a closed Details', async () => {
        await compare({}, ok(changing(...five)));
        const details = screen.getAllByRole('button', { name: /^Details/ });
        expect(details.map((toggle) => toggle.getAttribute('aria-expanded'))).toEqual(Array(5).fill('false'));
        const [first] = document.querySelectorAll<HTMLElement>('[data-plan-entry]');
        const card = within(first!);
        expect(card.getByRole('radio', { name: /08:00 to 08:50.*Change at CRE, 7 min/ })).toHaveAccessibleDescription(
          'Fastest',
        );
        expect(card.getByText('7 min to change')).not.toBeVisible();
        fireEvent.click(details[0]!);
        expect(card.getByText('7 min to change')).toBeVisible();
        const platforms = [...first!.querySelectorAll('[data-platform-badge]')];
        expect(platforms.map((badge) => /^Platform \d+/.exec(badge.textContent)?.[0])).toEqual([
          'Platform 4',
          'Platform 11',
          'Platform 6',
          'Platform 2',
        ]);
        for (const platform of platforms) expect(platform).toBeVisible();
        expect(card.getByRole('radio')).not.toBeChecked();
      });

      it('opens the only route, which has nothing to be compared with, and keeps it open as more load', async () => {
        const { count: _count, ...more } = changing([['L3', '09:00', '09:50'], { kind: 'fastest' }]);
        await compare({}, ok(changing(best)), ok(more));
        const expanded = () =>
          screen.getAllByRole('button', { name: /^Details/ }).map((toggle) => toggle.getAttribute('aria-expanded'));
        expect(expanded()).toEqual(['true']);
        fireEvent.click(button('Later routes'));
        await waitFor(() => expect(expanded()).toEqual(['true', 'false']));
      });
    });

    it('says when to set off for a later departure that starts with a walk', async () => {
      const plan = compared(best, five[3]!);
      const later = plan.segments[0]!.itineraries[1]!;
      later.legs = [
        { kind: 'transfer', mode: 'WALK', originCrs: 'KGX', destinationCrs: 'EUS', minutes: 12 },
        ...later.legs,
      ];
      // The api's own departure: the walk, and 7 minutes to change.
      plan.journeys[1]!.departure = { time: '08:01:00', dayOffset: 0 };
      await compare({}, ok(plan));
      expect(within(apart()!).getByRole('radio', { name: /^08:01 to 09:10.*Board at 08:20/ })).toBeInTheDocument();
    });

    it('puts more later departures under that heading, from after the last one', async () => {
      const { count: _count, ...more } = compared([['L3', '09:00', '09:50'], { kind: 'fastest' }]);
      const { fetchMock } = await compare({}, ok(compared(...five)), ok(more));
      fireEvent.click(button('Later routes'));
      await waitFor(() => expect(trainsIn(apart()!)).toEqual(['L1', 'L2', 'L3']));
      expect(sentParams(fetchMock, 1).get('departAfter')).toBe('08:41:00');
      expect(sentParams(fetchMock, 1).has('count')).toBe(false);
      expect(screen.getAllByText('Fastest', { selector: '[data-option-labels] *' })).toHaveLength(1);
    });

    it('does the same going back when arriving by a time, with the button for earlier ones last', async () => {
      const { fetchMock } = await compare(
        { departAfter: undefined, arriveBy: '09:00' },
        ok(
          compared(
            [['BEST', '08:00', '08:50'], { kind: 'leavesLatest' }],
            [['E1', '07:40', '08:30'], { kind: 'earlierTrain' }],
          ),
        ),
        ok(pageOf(['E2', '07:20', '08:10'])),
        ok(pageOf(['L', '08:20', '09:10'])),
      );
      expect(within(apart()!).getByRole('heading', { level: 3, name: 'Earlier departures' })).toBeInTheDocument();
      expect(screen.getByText('1 route found, and 1 earlier departure.')).toBeInTheDocument();
      expect(isBefore(button('Later routes'), apart()!)).toBe(true);
      expect(isBefore(apart()!, button('Earlier routes'))).toBe(true);
      fireEvent.click(button('Earlier routes'));
      await waitFor(() => expect(trainsIn(apart()!)).toEqual(['E1', 'E2']));
      expect(sentParams(fetchMock, 1).get('arriveBy')).toBe('08:29:00');
      fireEvent.click(button('Later routes'));
      await waitFor(() => expect(shownTrains()).toEqual(['BEST', 'L', 'E1', 'E2']));
    });

    describe('across midnight', () => {
      /** [`compared`] on the trains of `serviceDate`, with an hour past 24 for the next day. LM runs `LNWR`. */
      function overnight(serviceDate: string, ...options: Option[]): TripPlanResponse {
        const plan = compared(...options);
        plan.segments[0]!.itineraries.forEach((itinerary, i) => {
          const [uid] = options[i]![0];
          const { departure, arrival } = plan.journeys[i]!;
          itinerary.legs = [
            plannedTrainLeg({
              trainUid: uid,
              serviceDate,
              originCrs: 'EUS',
              destinationCrs: 'MKC',
              scheduledDeparture: departure.time,
              departureDayOffset: departure.dayOffset,
              scheduledArrival: arrival.time,
              arrivalDayOffset: arrival.dayOffset,
              operator: uid === 'LNWR' ? 'LM' : 'VT',
            }),
          ];
        });
        return plan;
      }
      const lateNight = overnight(
        DATE,
        [['BEST', '23:50', '24:40'], { kind: 'fastest' }],
        [['LNWR', '24:10', '25:15'], { kind: 'laterTrain' }],
        [['L1', '24:05', '24:55'], { kind: 'laterTrain' }],
      );

      it("lists another company's train after midnight as a later departure, in order", async () => {
        await compare({ departAfter: '23:40' }, ok(lateNight));
        expect(within(apart()!).getByRole('heading', { level: 3, name: 'Later departures' })).toBeInTheDocument();
        expect(shownTrains()).toEqual(['BEST', 'L1', 'LNWR']);
        expect(trainsIn(apart()!)).toEqual(['L1', 'LNWR']);
        expect(within(apart()!).getAllByText('Later departure')).toHaveLength(2);
        expect(screen.queryByText(/^With |^Another train company$/)).not.toBeInTheDocument();
      });

      it("keeps that train where it is when the next day's page has it as another company's", async () => {
        const { count: _count, ...nextDay } = overnight(
          DATE,
          [['L2', '24:30', '25:20'], { kind: 'fastest' }],
          [['LNWR', '24:10', '25:15'], { kind: 'otherOperator', operators: ['LM'] }],
        );
        const { fetchMock } = await compare({ departAfter: '23:40' }, ok(lateNight), ok(nextDay));
        fireEvent.click(button('Later routes'));
        await waitFor(() => expect(shownTrains()).toEqual(['BEST', 'L1', 'LNWR', 'L2']));
        expect(sentParams(fetchMock, 1).get('dayOffset')).toBe('1');
        expect(trainsIn(apart()!)).toEqual(['L1', 'LNWR', 'L2']);
        expect(screen.queryByText(/^With |^Another train company$/)).not.toBeInTheDocument();
      });

      it('lists a train before midnight as an earlier departure for a time to arrive by after it', async () => {
        const plan = overnight(
          '2030-10-23',
          [['BEST', '24:30', '25:20'], { kind: 'leavesLatest' }],
          [['E1', '23:55', '24:45'], { kind: 'earlierTrain' }],
        );
        const { fetchMock } = await compare({ departAfter: undefined, arriveBy: '01:30' }, ok(plan));
        expect(sentParams(fetchMock, 0).get('date')).toBe('2030-10-23');
        expect(within(apart()!).getByRole('heading', { level: 3, name: 'Earlier departures' })).toBeInTheDocument();
        expect(shownTrains()).toEqual(['BEST', 'E1']);
        expect(trainsIn(apart()!)).toEqual(['E1']);
        expect(within(apart()!).getByText('Earlier departure')).toBeInTheDocument();
      });
    });

    it('shows what an api that refuses the count has, as before', async () => {
      const { count: _count, ...plan } = compared(best, [
        ['X', '08:05', '09:20'],
        { kind: 'alternative', viaCrs: null },
      ]);
      const refused = { ok: false, status: 400, text: () => Promise.resolve('count needs results=fastest') };
      const { fetchMock } = await compare({}, refused, ok(plan), ok(pageOf(['L', '08:30', '09:20'])));
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      expect(screen.getByText('2 routes found.')).toBeInTheDocument();
      fireEvent.click(button('Later routes'));
      await waitFor(() => expect(shownTrains()).toEqual(['BEST', 'X', 'L']));
      expect(apart()).toBeNull();
    });

    it.each([
      ['fastest', 0, false],
      ['otherOperator', 1, true],
      ['moreTimeToChange', 2, true],
      ['laterTrain', 3, false],
    ] as const)(
      'counts choosing and saving a %s option as an alternative only when it differs',
      async (_kind, i, counted) => {
        vi.mocked(trackFeature).mockClear();
        const saved = ok({ journeyId: 42, legId: 1, trackingId: 7, resolutionStatus: null } as never);
        const { onCreated } = await compare({}, ok(compared(...five)), saved);
        const radios = screen.getAllByRole('radio').filter((radio) => radio.closest('[data-plan-entry]'));
        fireEvent.click(radios[i]!);
        fireEvent.click(button('Track this journey'));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        const counts = vi.mocked(trackFeature).mock.calls.filter(([, action]) => action.startsWith('alternative_'));
        expect(counts.map(([, action]) => action)).toEqual(
          counted ? ['alternative_selected', 'alternative_saved'] : [],
        );
      },
    );

    it.each(five.map(([[uid], { kind }], i) => [kind, uid, i] as const))(
      'tracks a chosen %s option',
      async (_kind, uid, i) => {
        const saved = ok({ journeyId: 42, legId: 1, trackingId: 7, resolutionStatus: null } as never);
        const { fetchMock, onCreated } = await compare({}, ok(compared(...five)), saved);
        const radios = screen.getAllByRole('radio').filter((radio) => radio.closest('[data-plan-entry]'));
        fireEvent.click(radios[i]!);
        expect(radios[i]).toBeChecked();
        expect(button('Make this a regular journey')).not.toHaveAttribute('aria-disabled', 'true');
        fireEvent.click(button('Track this journey'));
        await waitFor(() => expect(onCreated).toHaveBeenCalled());
        const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
        expect(url).toBe('/api/Journeys/itinerary');
        const { legs } = JSON.parse(init.body as string) as { legs: Record<string, unknown>[] };
        expect(legs).toHaveLength(1);
        expect(legs[0]).toMatchObject({ trainUid: uid });
      },
    );

    it('chooses a later departure whole with a stop to call at', async () => {
      const plan = compared(best, five[3]!);
      const [first] = plan.segments;
      plan.segments = [first!, { ...structuredClone(first!), originCrs: 'MKC', destinationCrs: 'CRE' }];
      const { fetchMock } = await compare(
        { destinationCrs: 'CRE', waypointCrs: ['MKC'] },
        ok(plan),
        ok({ journeyId: 42, legId: 1, trackingId: 7, resolutionStatus: null } as never),
      );
      expect(within(apart()!).getByRole('heading', { level: 2, name: 'Later departures' })).toBeInTheDocument();
      expect(within(apart()!).getAllByRole('heading', { level: 3 })).toHaveLength(2);
      expect(screen.getByText('1 route found, and 1 later departure.')).toBeInTheDocument();
      const later = within(apart()!).getAllByRole('radio');
      fireEvent.click(later[0]!);
      expect(later[1]).toBeChecked();
      fireEvent.click(button('Track this journey'));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      const { legs } = JSON.parse((fetchMock.mock.calls[1]![1] as RequestInit).body as string) as { legs: unknown[] };
      expect(legs).toHaveLength(2);
    });
  });

  it('looks further for a first route, and says how far it got instead of that there is none', async () => {
    const empty = (time: string) => ok({ ...pageOf(), ...{ count: 5, resumeFrom: { time, dayOffset: 0 } } });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(empty('08:00:00'))
      .mockResolvedValueOnce(empty('07:00:00'))
      .mockResolvedValueOnce(empty('06:00:00'))
      .mockResolvedValueOnce(ok({ ...pageOf(['A', '04:30', '05:20']), count: 5 }))
      .mockResolvedValue(ok({ ...pageOf(), count: 8 }));
    await searchArriveBy(fetchMock, '09:00');
    const notice = 'Looked back to 06:00 and found no earlier routes. Try again to keep looking.';
    await waitFor(() => expect(screen.getAllByText(notice)).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(/No route found/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Earlier routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['A']));
    expect(sentParams(fetchMock, 3).get('arriveBy')).toBe('06:00:00');
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });

  it('says how far it looked when pages have only the same walk again, and lets the visitor carry on', async () => {
    const walkAt = (hour: number) => {
      const at = String(hour).padStart(2, '0');
      const plan = pageOf(['W', `${at}:00`, `${at}:14`]);
      plan.segments[0]!.itineraries[0]!.legs = [
        { kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 14 },
      ];
      const resumeFrom = { time: `${String(hour + 1).padStart(2, '0')}:00:00`, dayOffset: 0 };
      return ok({ ...plan, ...{ count: 5, resumeFrom } });
    };
    const fetchMock = vi.fn((url: string) => {
      const time = new URL(url, 'http://localhost').searchParams.get('departAfter');
      return Promise.resolve(walkAt(time ? Number(time.slice(0, 2)) : 9));
    });
    await searchArriveBy(fetchMock, '09:30');
    fireEvent.click(await screen.findByRole('button', { name: 'Later routes' }));
    const notice = (time: string) => `Looked on to ${time} and found no later routes. Try again to keep looking.`;
    await waitFor(() => expect(screen.getAllByText(notice('12:00'))).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(4);
    const button = screen.getByRole('button', { name: 'Later routes' });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(button);
    await waitFor(() => expect(screen.getAllByText(notice('15:00'))).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(7);
    expect(document.querySelectorAll('[data-plan-entry]')).toHaveLength(1);
  });

  it('keeps looking past routes already shown, then says it found none yet and carries on from there', async () => {
    // The same late train, served at its real time however late the search
    // starts (an api that has not learned to leave it out).
    const fetchMock = vi.fn().mockResolvedValue(ok(pageOf(['B', '08:00', '08:50', 10])));
    await searchArriveBy(fetchMock, '09:00');
    await waitFor(() => expect(shownTrains()).toEqual(['B']));
    fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
    const notice = 'Looked on to 08:15 and found no later routes. Try again to keep looking.';
    // Under the button, and in the live region.
    await waitFor(() => expect(screen.getAllByText(notice)).toHaveLength(2));
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(sentParams(fetchMock, 1).get('departAfter')).toBe('08:11:00');
    expect(sentParams(fetchMock, 4).get('departAfter')).toBe('08:14:00');
    expect(shownTrains()).toEqual(['B']);

    fetchMock.mockResolvedValue(ok(pageOf(['C', '08:30', '09:20'])));
    fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['B', 'C']));
    expect(sentParams(fetchMock, 5).get('departAfter')).toBe('08:15:00');
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
  });

  it('carries on from where a failed page got to', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50'])))
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50', 13])))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(ok(pageOf(['C', '08:30', '09:20'])));
    await searchArriveBy(fetchMock, '09:00');
    fireEvent.click(await screen.findByRole('button', { name: 'Later routes' }));
    expect(await screen.findByText(/Couldn't load later routes\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Later routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['B', 'C']));
    expect(sentParams(fetchMock, 3).get('departAfter')).toBe('08:14:00');
  });

  it('says when there is nothing earlier on this day, and keeps what is shown', async () => {
    const empty: TripPlanResponse = {
      ...TRIP_PLAN_DEFAULTS,
      results: 'fastest',
      segments: [
        {
          ...singleSegmentPlan.segments[0]!,
          itineraries: [],
          noResultReason: { constraint: 'arriveBy', values: ['07:29'], message: 'Nothing arrives by 07:29.' },
        },
      ],
      journeys: [],
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50'])))
      .mockResolvedValueOnce(ok(empty));
    await searchArriveBy(fetchMock, '09:00');
    fireEvent.click(await screen.findByRole('button', { name: 'Earlier routes' }));
    // In place of the button, and in the live region.
    await waitFor(() => expect(screen.getAllByText('Found no earlier journeys.')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: 'Earlier routes' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Later routes' })).toBeEnabled();
    expect(shownTrains()).toEqual(['B']);
    expect(screen.queryByText(/No route found/)).not.toBeInTheDocument();
  });

  it('keeps the chosen route chosen while more are loaded', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50'])))
      .mockResolvedValueOnce(ok(pageOf(['A', '07:30', '08:20'])));
    await searchArriveBy(fetchMock, '09:00');
    await waitFor(() => expect(shownTrains()).toEqual(['B']));
    const options = () => screen.getAllByRole('radio').filter((radio) => radio.closest('[data-plan-entry]'));
    fireEvent.click(options()[0]!);
    expect(screen.getByRole('button', { name: 'Track this journey' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['A', 'B']));
    expect(options()[1]).toBeChecked();
    expect(screen.getByRole('button', { name: 'Track this journey' })).toBeEnabled();
  });

  it('holds the card on screen still when earlier routes go in above it, and when their names arrive late', async () => {
    let scrolled = 0;
    const scrollBy = vi.fn((_x: number, y: number) => {
      scrolled += y;
    });
    vi.stubGlobal('scrollBy', scrollBy);
    // Each card 100px tall, the first one half scrolled past. With station
    // names their text wraps on to another line, 20px more.
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const cards = Array.from(document.querySelectorAll('[data-plan-entry]'));
      const height = document.body.textContent.includes('London Euston') ? 120 : 100;
      const top = cards.indexOf(this) * height - 50 - scrolled;
      return { top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top } as DOMRect;
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(pageOf(['C', '08:00', '08:50'])))
      .mockResolvedValueOnce(ok(pageOf(['A', '07:00', '07:50'], ['B', '07:30', '08:20'])));
    await searchArriveBy(fetchMock, '09:00');
    await waitFor(() => expect(shownTrains()).toEqual(['C']));
    let namesArrive = () => {};
    stationNamesReady = new Promise((resolve) => (namesArrive = resolve));
    fireEvent.click(screen.getByRole('button', { name: 'Earlier routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['A', 'B', 'C']));
    expect(screen.getByText('2 earlier routes added.')).toBeInTheDocument();
    // C moved down two cards; the window follows it.
    expect(scrollBy.mock.calls).toEqual([[0, 200]]);

    mockStationNames.set('EUS', 'London Euston');
    mockStationNames.set('MKC', 'Milton Keynes Central');
    namesArrive();
    // The two cards above C are now 20px taller each.
    await waitFor(() =>
      expect(scrollBy.mock.calls).toEqual([
        [0, 200],
        [0, 40],
      ]),
    );
  });

  it('names a later page from its own names, and searches only for a page without them', async () => {
    const names = { EUS: 'London Euston', MKC: 'Milton Keynes Central' };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok({ ...pageOf(['A', '08:00', '08:50']), stationNames: names }))
      .mockResolvedValueOnce(ok({ ...pageOf(['B', '08:30', '09:20']), stationNames: names }))
      .mockResolvedValueOnce(ok(pageOf(['C', '09:00', '09:50'])));
    searchedForNames.mockClear();
    // The form asks for its own two ends, one at a time.
    const searched = () => searchedForNames.mock.calls.filter(([codes]) => (codes as string[]).length > 1);
    await searchArriveBy(fetchMock, '09:00');
    const later = async (uids: string[]) => {
      fireEvent.click(await screen.findByRole('button', { name: 'Later routes' }));
      await waitFor(() => expect(shownTrains()).toEqual(uids));
    };
    await later(['A', 'B']);
    expect(searched()).toHaveLength(0);
    await later(['A', 'B', 'C']);
    expect(searched()).toHaveLength(1);
    // Its search found nothing, which loses none of the names.
    expect(screen.getByText(byVisibleText('EUS · London Euston to MKC · Milton Keynes Central'))).toBeInTheDocument();
  });

  it('shows a failed page by its button and keeps the results', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50'])))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await searchArriveBy(fetchMock, '09:00');
    fireEvent.click(await screen.findByRole('button', { name: 'Later routes' }));
    expect(await screen.findByText(/Couldn't load later routes\./)).toBeInTheDocument();
    expect(shownTrains()).toEqual(['B']);
    expect(screen.getByRole('button', { name: 'Later routes' })).toBeEnabled();
  });

  it('keeps the routes it got when the second request of an earlier page fails, and gets the rest on the next click', async () => {
    const first = { ...pageOf(['B', '08:00', '08:50']), count: 5, resumeFrom: { time: '08:49:00', dayOffset: 0 } };
    const earlier = { ...pageOf(['A', '07:30', '08:20']), count: 5, resumeFrom: { time: '08:19:00', dayOffset: 0 } };
    const overtaken = {
      ...pageOf(['A', '07:30', '08:20'], ['S', '07:40', '08:55'], ['B', '08:00', '08:50']),
      count: 8,
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(first))
      .mockResolvedValueOnce(ok(earlier))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(ok(overtaken));
    await searchArriveBy(fetchMock, '09:00');
    fireEvent.click(await screen.findByRole('button', { name: 'Earlier routes' }));
    expect(await screen.findByText(/Couldn't load earlier routes\./)).toBeInTheDocument();
    expect(shownTrains()).toEqual(['A', 'B']);
    expect(screen.getByText('1 earlier route added.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Earlier routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['A', 'S', 'B']));
    expect(sentParams(fetchMock, 3).get('departAfter')).toBe('07:30:00');
  });

  it('says how far it looked back, and names the search for slower trains only once it has begun', async () => {
    const page = (resume: string | null, count = 5) =>
      ok({ ...pageOf(), ...{ count, ...(resume && { resumeFrom: { time: resume, dayOffset: 0 } }) } });
    const first = { ...pageOf(['B', '08:00', '08:50']), count: 5, resumeFrom: { time: '08:49:00', dayOffset: 0 } };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(first))
      // The third is the last page, so the search for slower trains comes next.
      .mockResolvedValueOnce(page('07:00:00'))
      .mockResolvedValueOnce(page('06:00:00'))
      .mockResolvedValueOnce(page(null))
      .mockResolvedValueOnce(page('01:00:00', 8))
      .mockResolvedValueOnce(page('02:00:00', 8))
      .mockResolvedValueOnce(page('03:00:00', 8));
    await searchArriveBy(fetchMock, '09:00');
    fireEvent.click(await screen.findByRole('button', { name: 'Earlier routes' }));
    const pages = 'Looked back to 00:00 and found no earlier routes. Try again to keep looking.';
    await waitFor(() => expect(screen.getAllByText(pages)).toHaveLength(2));
    fireEvent.click(screen.getByRole('button', { name: 'Earlier routes' }));
    const slower = 'Looked for slower trains between 00:00 and 03:00 and found none. Try again to keep looking.';
    await waitFor(() => expect(screen.getAllByText(slower)).toHaveLength(2));
  });

  it('drops a page still on its way when a new search is made', async () => {
    let answerPage: (value: unknown) => void = () => {};
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50'])))
      .mockReturnValueOnce(new Promise((resolve) => (answerPage = resolve)))
      .mockResolvedValueOnce(ok(pageOf(['D', '08:10', '09:00'])))
      .mockResolvedValueOnce(ok(pageOf(['E', '08:40', '09:30'])));
    await searchArriveBy(fetchMock, '09:00');
    fireEvent.click(await screen.findByRole('button', { name: 'Later routes' }));
    fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['D']));
    // The new results can be paged at once, whatever the old page does.
    const later = screen.getByRole('button', { name: 'Later routes' });
    expect(later).not.toHaveAttribute('aria-disabled');
    await act(async () => {
      answerPage(ok(pageOf(['C', '08:30', '09:20'])));
      await Promise.resolve();
    });
    expect(shownTrains()).toEqual(['D']);
    fireEvent.click(later);
    await waitFor(() => expect(shownTrains()).toEqual(['D', 'E']));
  });

  it('keeps focus on the button while a page loads, and moves it to the line that replaces it', async () => {
    let answerPage: (value: unknown) => void = () => {};
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50'])))
      .mockReturnValueOnce(new Promise((resolve) => (answerPage = resolve)))
      .mockResolvedValueOnce(ok(pageOf()));
    await searchArriveBy(fetchMock, '09:00');
    const later = await screen.findByRole('button', { name: 'Later routes' });
    later.focus();
    fireEvent.click(later);
    expect(later).toHaveFocus();
    expect(later).toHaveAttribute('aria-busy', 'true');
    expect(later).not.toBeDisabled();
    expect(screen.getByRole('button', { name: 'Earlier routes' })).toHaveAccessibleDescription(
      'Wait for the other routes to load.',
    );
    answerPage(ok(pageOf(['C', '08:30', '09:20'])));
    await waitFor(() => expect(shownTrains()).toEqual(['B', 'C']));
    expect(later).toHaveFocus();
    fireEvent.click(later);
    await waitFor(() => expect(later).not.toBeInTheDocument());
    const line = screen.getAllByText('Found no later journeys.').find((text) => text.hasAttribute('tabindex'));
    expect(line).toHaveFocus();
  });

  it('starts afresh on a new search', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(ok(pageOf(['B', '08:00', '08:50'])))
      .mockResolvedValueOnce(ok(pageOf(['C', '08:30', '09:20'])))
      .mockResolvedValueOnce(ok(pageOf(['D', '08:10', '09:00'])));
    await searchArriveBy(fetchMock, '09:00');
    fireEvent.click(await screen.findByRole('button', { name: 'Later routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['B', 'C']));
    fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
    await waitFor(() => expect(shownTrains()).toEqual(['D']));
  });

  it('offers no paging before a search', () => {
    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Later routes' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Earlier routes' })).not.toBeInTheDocument();
  });
});

describe('PlanTripFlow with tram legs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockStationNames.clear();
    stationNamesReady = Promise.resolve();
  });

  const tramPlan: TripPlanResponse = {
    ...TRIP_PLAN_DEFAULTS,
    results: 'fastest',
    segments: [
      {
        ...SEGMENT_DEFAULTS,
        originCrs: 'SPT',
        destinationCrs: 'LDS',
        cappedByMaxChanges: false,
        itineraries: [RAIL_TRAM_RAIL],
      },
    ],
    transitNotices: [],
  };

  async function search() {
    renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'SPT' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'LDS' } });
    fireEvent.click(screen.getByText('Find routes'));
  }

  it('asks for tram legs, and shows the tram and its caption', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(tramPlan) });
    vi.stubGlobal('fetch', fetchMock);
    await search();
    await screen.findByText(/^Blue Line/);
    expect(screen.getByText('Scheduled times, not live')).toBeInTheDocument();
    const url = String(fetchMock.mock.calls[0]![0]);
    expect(new URLSearchParams(url.slice(url.indexOf('?') + 1)).get('transit')).toBe('true');
  });

  it("shows a network's notice as information, in the api's words", async () => {
    const plan: TripPlanResponse = {
      ...tramPlan,
      segments: [{ ...tramPlan.segments[0]!, itineraries: [] }],
      transitNotices: [
        { network: 'metrolink', reason: 'noTimetable', message: "Tram times aren't available for this date." },
      ],
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(plan) }));
    const { container } = renderWithMantine(<PlanTripFlow onCreated={vi.fn()} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'SPT' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'LDS' } });
    fireEvent.click(screen.getByText('Find routes'));
    await screen.findByText("Tram times aren't available for this date.");
    expect(container.querySelector('[data-transit-notice]')).not.toBeNull();
    expect(container.textContent).not.toMatch(/no trams/i);
  });

  it('saves the trains and the tram ride between them', async () => {
    mockStationNames.set('MAN', 'Manchester Piccadilly');
    mockStationNames.set('MCV', 'Manchester Victoria');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(tramPlan) })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ journeyId: 42, legId: 1, trackingId: 7, resolutionStatus: null }),
      });
    vi.stubGlobal('fetch', fetchMock);
    const onCreated = vi.fn();
    renderWithMantine(<PlanTripFlow onCreated={onCreated} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'SPT' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'LDS' } });
    fireEvent.click(screen.getByText('Find routes'));
    await screen.findByText(/^Blue Line/);
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]!);
    fireEvent.click(screen.getByText('Track this journey'));
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const body = JSON.parse(String((fetchMock.mock.calls[1]![1] as RequestInit).body)) as {
      legs: { kind?: string; transitMode?: string; originStopId?: string }[];
    };
    expect(body.legs.map((leg) => leg.transitMode ?? 'train')).toEqual(['train', 'walk', 'tram', 'walk', 'train']);
    expect(body.legs[2]).toMatchObject({ kind: 'untracked', originStopId: '9400ZZMAPIC' });
  });
});

describe('PlanTripFlow operator filter (2026-10-31)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mockStationNames.clear();
    stationNamesReady = Promise.resolve();
    window.history.replaceState(null, '', '/');
  });

  const operatorCatalogue: PlannerOperatorCatalogue = {
    operators: [
      { code: 'LT', name: 'London Underground' },
      { code: 'SN', name: 'Southern' },
      { code: 'VT', name: 'Avanti West Coast' },
    ],
    groups: [],
    dsOperators: [],
  };

  const filteredPlan: TripPlanResponse = {
    ...singleSegmentPlan,
    operator: ['VT'],
    avoidOperator: [],
    segments: [
      {
        ...singleSegmentPlan.segments[0]!,
        itineraries: [
          {
            ...singleSegmentPlan.segments[0]!.itineraries[0]!,
            legs: [{ ...(singleSegmentPlan.segments[0]!.itineraries[0]!.legs[0] as object), operator: 'VT' } as never],
          },
        ],
      },
    ],
  };

  const noTubePlan: TripPlanResponse = {
    ...TRIP_PLAN_DEFAULTS,
    results: 'fastest',
    operator: ['SN', 'VT'],
    avoidOperator: [],
    segments: [
      {
        ...SEGMENT_DEFAULTS,
        originCrs: 'MAN',
        destinationCrs: 'BTN',
        itineraries: [],
        cappedByMaxChanges: false,
        noResultReason: {
          constraint: 'operator',
          values: ['SN', 'VT'],
          linkOperators: ['LT'],
          message:
            'No itinerary from MAN to BTN while using only SN, VT: the route needs LT, which this filter leaves out.',
        },
      },
    ],
  };

  async function searchWith(fetchMock: ReturnType<typeof vi.fn>, initial: PlanFormInitial) {
    vi.stubGlobal('fetch', fetchMock);
    renderWithMantine(
      <PlanTripFlow onCreated={vi.fn()} operatorCatalogue={operatorCatalogue} initialQuery={initial} />,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'MAN' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'BTN' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
  }

  it('says which filter the results used, and names each leg operator', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(filteredPlan) });
    await searchWith(fetchMock, { operatorMode: 'only', operators: ['VT'] });
    expect(
      await screen.findByText(
        /Showing routes using only Avanti West Coast\. Walks between stations are included; the Tube is not\./,
      ),
    ).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0]![0])).toContain('operator=VT');
    expect(screen.getByText('Avanti West Coast')).toBeInTheDocument();
    // "Change" opens Advanced options.
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Advanced options/ })).toHaveAttribute('aria-expanded', 'true'),
    );
  });

  it('adds London Underground and searches again when the route needs the Tube', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(noTubePlan) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(filteredPlan) });
    await searchWith(fetchMock, { operatorMode: 'only', operators: ['VT', 'SN'] });
    expect(await screen.findByText(/Crossing London needs the Tube/)).toBeInTheDocument();
    expect(
      screen.getByText(
        /while using only Southern, Avanti West Coast: the route needs London Underground, which this filter leaves out\.$/,
      ),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add London Underground' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(new URL(String(fetchMock.mock.calls[1]![0]), 'http://x').searchParams.get('operator')).toBe('VT,SN,LT');
    // The form now holds it too.
    await waitFor(() =>
      expect(screen.getByText(/Only Avanti West Coast, Southern, London Underground/)).toBeInTheDocument(),
    );
  });

  it('saves the journey with the filter the plan applied', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(filteredPlan) })
      .mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({ journeyId: 42, legId: 1, trackingId: 7, resolutionStatus: null }),
      });
    await searchWith(fetchMock, { operatorMode: 'only', operators: ['VT'] });
    await screen.findByText(/Showing routes using only Avanti West Coast/);
    const radios = screen.getAllByRole('radio');
    fireEvent.click(radios[radios.length - 1]!);
    fireEvent.click(screen.getByText('Track this journey'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const body = JSON.parse(String((fetchMock.mock.calls[1]![1] as RequestInit).body)) as {
      operatorFilter?: unknown;
    };
    expect(body.operatorFilter).toEqual({ mode: 'only', entries: ['VT'] });
  });
});

describe('PlanTripFlow Prefer (2026-10-31)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    mockStationNames.clear();
    stationNamesReady = Promise.resolve();
    window.history.replaceState(null, '', '/');
  });

  const catalogue: PlannerOperatorCatalogue = {
    operators: [{ code: 'GR', name: 'LNER' }],
    groups: [],
    dsOperators: [],
  };

  async function searchPreferring(plan: TripPlanResponse) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(plan) }));
    renderWithMantine(
      <PlanTripFlow
        onCreated={vi.fn()}
        operatorCatalogue={catalogue}
        initialQuery={{ results: 'options', operatorMode: 'prefer', operators: ['GR'] }}
      />,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'EUS' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'MKC' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
  }

  it('labels the operator-only option by name', async () => {
    const itinerary = singleSegmentPlan.segments[0]!.itineraries[0]!;
    await searchPreferring({
      ...singleSegmentPlan,
      results: 'options',
      preferOperator: ['GR'],
      preferOperatorResult: 'added',
      segments: [
        {
          ...singleSegmentPlan.segments[0]!,
          itineraries: [{ ...itinerary, labels: [{ kind: 'operatorOnly', operators: ['GR'] }] }],
        },
      ],
    });
    expect(await screen.findByText('LNER only')).toBeInTheDocument();
    expect(screen.queryByText(/Showing routes/)).not.toBeInTheDocument();
  });

  it('says when the operator-only route was too slow to show', async () => {
    await searchPreferring({
      ...singleSegmentPlan,
      results: 'options',
      preferOperator: ['GR'],
      preferOperatorResult: 'tooSlow',
    });
    expect(
      await screen.findByText("The best route using only LNER is much slower than these, so it isn't shown."),
    ).toBeInTheDocument();
  });
});
