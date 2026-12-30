import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { ITINERARY_DEFAULTS, plannedTrainLeg, SEGMENT_DEFAULTS, TRIP_PLAN_DEFAULTS } from '@/test/apiDefaults';
import { resetStationGroupsCache } from '@/lib/stationGroups';
import type { PlanFormInitial } from '@/lib/tripPlanUrl';
import type { PlannerOperatorCatalogue, TripPlanItinerary, TripPlanLegLive, TripPlanResponse } from '@/lib/types';
import { PlanTripFlow } from './PlanTripFlow';
import { RegularJourneyForm } from './RegularJourneyForm';

/* Every view that lists planner routes, given the same routes: each has to
 * draw the same cards. Compare options once kept a card of its own, which fell
 * behind (no platforms, no time to change). A new view goes in `VIEWS`, and a
 * route that needs a new prop in `ROUTES`, so that no view can leave it out. */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/plan',
  useSearchParams: () => new URLSearchParams(''),
}));
vi.mock('@/lib/suggestions', () => ({
  searchStations: async () => [],
  searchPlannerLocations: async () => [],
  searchTocs: async () => [],
  getStationNames: async () => new Map(),
}));
vi.mock('@/lib/plannerEnds', () => ({ searchPlannerEnds: async () => [] }));

const DATE = '2099-01-05';
const CATALOGUE: PlannerOperatorCatalogue = {
  operators: [
    { code: 'EM', name: 'East Midlands Railway' },
    { code: 'NT', name: 'Northern' },
  ],
  groups: [],
  dsOperators: [],
};

const live = (fields: Partial<TripPlanLegLive>): TripPlanLegLive => ({
  status: 'OnTime',
  cancelled: false,
  delayMinutes: 0,
  arrivalDelayMinutes: 0,
  reason: null,
  reasonSource: null,
  platform: null,
  observedAt: null,
  interchangeFeasible: null,
  ...fields,
});

const train = (from: string, to: string, departs: string, arrives: string, fields: object) =>
  plannedTrainLeg({
    trainUid: `${from}${departs}`,
    serviceDate: DATE,
    originCrs: from,
    destinationCrs: to,
    scheduledDeparture: `${departs}:00`,
    scheduledArrival: `${arrives}:00`,
    ...fields,
  });

const late = train('SPT', 'SHF', '08:20', '09:02', {
  operator: 'EM',
  bookedDeparturePlatform: '2',
  bookedArrivalPlatform: '5',
  live: live({ status: 'Late', delayMinutes: 6, arrivalDelayMinutes: 6, reason: 'a points failure' }),
});
const onward = { operator: 'NT', bookedDeparturePlatform: '1' };

/** A stop of the Tube, an invented 12 stops from Stockport. */
const TUBE_STOP = { id: '940GZZLUUXB', name: 'Uxbridge', modes: ['tube'], lines: [] };

/** Between them, one of everything a card can say, and something from each of
 * its props: `CLOCKS` has the times their journeys come with. */
const ROUTES: TripPlanItinerary[] = [
  {
    ...ITINERARY_DEFAULTS,
    legs: [late, train('SHF', 'LDS', '09:15', '10:14', onward)],
    changeCount: 1,
    totalDurationMinutes: 114,
    exceedsRecommendedChanges: true,
    labels: [{ kind: 'fastest' }, { kind: 'alternative', viaCrs: 'SHF' }],
  },
  {
    ...ITINERARY_DEFAULTS,
    legs: [late, train('SHF', 'LDS', '09:06', '10:20', { ...onward, live: live({ interchangeFeasible: false }) })],
    changeCount: 1,
    totalDurationMinutes: 120,
    liveFeasible: false,
    labels: [{ kind: 'otherOperator', operators: ['NT'] }],
  },
  // `extraChangeMinutes`: 18 minutes are too few only with the 5 extra.
  {
    ...ITINERARY_DEFAULTS,
    legs: [late, train('SHF', 'LDS', '09:26', '10:25', onward)],
    changeCount: 1,
    totalDurationMinutes: 125,
    liveFeasible: false,
    labels: [{ kind: 'operatorOnly', operators: ['NT'] }],
  },
  // `setOff`: the journey leaves 25 minutes before the train, not the 20 the
  // card would guess. `stopAccess` has how many stops the Tube takes.
  {
    ...ITINERARY_DEFAULTS,
    legs: [
      {
        kind: 'transfer',
        mode: 'TUBE',
        line: 'Metropolitan',
        originCrs: null,
        originStop: TUBE_STOP,
        destinationCrs: 'SPT',
        minutes: 10,
        access: { end: 'origin', basis: 'line', distanceMetres: 4000 },
      },
      train('SPT', 'LDS', '08:50', '10:40', { operator: 'NT' }),
    ],
    changeCount: 0,
    totalDurationMinutes: 135,
  },
  {
    ...ITINERARY_DEFAULTS,
    legs: [
      train('SPT', 'LDS', '08:40', '10:30', {
        operator: 'NT',
        bookedDeparturePlatform: '3',
        live: live({ status: 'Late', delayMinutes: 4, arrivalDelayMinutes: 9, reason: 'a signalling fault' }),
      }),
    ],
    changeCount: 0,
    totalDurationMinutes: 110,
    labels: [{ kind: 'moreTimeToChange' }],
  },
  {
    ...ITINERARY_DEFAULTS,
    legs: [train('SPT', 'LDS', '08:55', '10:50', { operator: 'EM', live: live({}) })],
    changeCount: 0,
    totalDurationMinutes: 115,
    liveFeasible: false,
  },
  // `refusal`: each view has its own words for a route it can't take.
  {
    ...ITINERARY_DEFAULTS,
    legs: [{ kind: 'transfer', mode: 'WALK', originCrs: 'SPT', destinationCrs: 'LDS', minutes: 45 }],
    changeCount: 0,
    totalDurationMinutes: 45,
  },
];
const WALK = ROUTES.length - 1;

/** When each of `ROUTES` leaves and arrives. */
const CLOCKS: [departs: string, arrives: string][] = [
  ['08:20', '10:14'],
  ['08:20', '10:20'],
  ['08:20', '10:25'],
  ['08:25', '10:40'],
  ['08:40', '10:30'],
  ['08:55', '10:50'],
  ['09:00', '09:45'],
];

const GROUPS = [{ group: 'PK', code: 'group:PK', name: 'Peak stations', members: [{ crs: 'DOR', name: 'Dore' }] }];

/** What the first view is checked for, card by card; the rest are compared
 * with it. */
const SAID: string[][] = [
  [
    'Fastest',
    'Via Sheffield',
    '08:20 to 10:14',
    '1 h 54 min',
    '1 change',
    '6 min late',
    'Change at Sheffield, 7 min',
    'East Midlands Railway, Northern',
    'More train changes than usually recommended',
    'Platform 2',
    'Platform 5',
    'Platform 1',
    'A points failure',
    'Passes through Dore (one of the Peak stations) without stopping',
    '7 min to change (was 13 min)',
  ],
  [
    'With Northern',
    'May no longer work',
    'Live data says this route may no longer work',
    'This change may no longer work',
  ],
  ['Northern only', 'May no longer work', 'This change may no longer work'],
  ['08:25 to 10:40', '2 h 15 min', 'Board at 08:50', 'Tube (Metropolitan line) to Stockport', '12 stops'],
  [
    'More time to change',
    'Direct',
    'Platform 3',
    'Expected departure 08:44, 4 min late',
    'Expected arrival 10:39, 9 min late',
    'A signalling fault',
  ],
  ['May no longer work', 'Live data says this route may no longer work', 'Expected departure 08:55, on time'],
  ['Leave at any time', 'Walk'],
];

/** An answer with `ROUTES`, before a train on from a stop to call at when
 * `stop`. */
function answer(results: 'fastest' | 'options', stop = false): TripPlanResponse {
  const segment = {
    ...SEGMENT_DEFAULTS,
    originCrs: 'SPT',
    destinationCrs: 'LDS',
    itineraries: structuredClone(ROUTES),
  };
  const onwards = {
    ...SEGMENT_DEFAULTS,
    originCrs: 'LDS',
    destinationCrs: 'YRK',
    itineraries: ROUTES.map(() => ({
      ...ITINERARY_DEFAULTS,
      legs: [train('LDS', 'YRK', '11:10', '11:40', { operator: 'NT' })],
      changeCount: 0,
      totalDurationMinutes: 30,
    })),
  };
  return {
    ...TRIP_PLAN_DEFAULTS,
    results,
    ...(!stop && { count: 5 }),
    via: ['group:PK'],
    appliedExtraChangeMinutes: 5,
    access: {
      origin: {
        stop: TUBE_STOP,
        candidates: [
          {
            crs: 'SPT',
            mode: 'TUBE',
            minutes: 10,
            basis: 'line',
            line: 'Metropolitan',
            distanceMetres: 4000,
            stopCount: 12,
          },
        ],
      },
      destination: null,
    },
    stationNames: { SPT: 'Stockport', SHF: 'Sheffield', LDS: 'Leeds', DOR: 'Dore', YRK: 'York' },
    segments: stop ? [segment, onwards] : [segment],
    journeys: ROUTES.map((route, i) => ({
      changeCount: route.changeCount,
      accessChangeCount: 0,
      departure: { time: `${CLOCKS[i]![0]}:00`, dayOffset: 0 },
      arrival: { time: stop ? '11:40:00' : `${CLOCKS[i]![1]}:00`, dayOffset: 0 },
      totalDurationMinutes: route.totalDurationMinutes,
      ...(i === 0 && {
        viaSatisfiedBy: [{ crs: 'group:PK', matchedCrs: 'DOR', segment: 0, leg: 0, how: 'pass' as const }],
      }),
      ...(stop && {
        waypointSatisfiedBy: [{ crs: 'LDS|WKF', matchedCrs: 'LDS', segment: 0, how: 'call' as const }],
      }),
    })),
  };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

function answerWith(plan: TripPlanResponse) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/Trips/plan')) return json(plan);
      if (url.includes('station-groups')) return json({ groups: GROUPS });
      if (url.includes('station-buffer')) return json({ minutes: null });
      if (url.endsWith('/preview-dates'))
        return json({ nextDate: DATE, upcomingDates: [{ date: DATE, skipReason: null }] });
      return json({});
    }),
  );
}

async function plan(query: PlanFormInitial, plan: TripPlanResponse) {
  answerWith(plan);
  renderWithMantine(
    <PlanTripFlow
      onCreated={vi.fn()}
      operatorCatalogue={CATALOGUE}
      initialQuery={{ originCrs: 'SPT', destinationCrs: 'LDS', date: DATE, departAfter: '08:00', ...query }}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Find routes' }));
  await screen.findByTestId('plan-timing-summary');
}

interface View {
  name: string;
  open: () => Promise<void>;
  /** What this view alone says on every card. */
  own?: string;
  /** Why it can't take the walk, `null` when it can. */
  refusal: string | null;
}

const NOT_SAVED =
  'This route has no train, Tube, DLR or tram, so it can\'t be saved from a plan. Add it under "Tube, bus or walk" instead.';

const VIEWS: [View, ...View[]] = [
  { name: 'Fastest', open: () => plan({ results: 'fastest' }, answer('fastest')), refusal: NOT_SAVED },
  { name: 'Compare options', open: () => plan({ results: 'options' }, answer('options')), refusal: NOT_SAVED },
  {
    name: 'a stop to call at',
    open: () => plan({ results: 'fastest', destinationCrs: 'YRK', waypointCrs: ['LDS|WKF'] }, answer('fastest', true)),
    own: 'Stops at Leeds (one of Leeds, WKF)',
    // The whole trip has a train.
    refusal: null,
  },
  {
    name: "a regular journey's usual train",
    open: async () => {
      answerWith(answer('fastest'));
      renderWithMantine(<RegularJourneyForm operatorCatalogue={CATALOGUE} />);
      fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'SPT' } });
      fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'LDS' } });
      fireEvent.change(screen.getAllByLabelText('Time')[0]!, { target: { value: '08:00' } });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Find trains' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
      await screen.findByText(/Pick the one you usually take\./);
    },
    refusal: "This route has no train, so it can't be your usual train.",
  },
];

/** The words of each card with `ROUTES`, closed or folded away alike, and what
 * describes its radio, without what the view alone says: that is checked
 * here. */
async function cardsOf({ name, open, own = '', refusal }: View) {
  resetStationGroupsCache();
  await open();
  // The groups' names load after the routes.
  await waitFor(() => expect(document.body.textContent).toContain('(one of the Peak stations)'));
  const radios = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')].filter((radio) =>
    radio.labels?.[0]?.querySelector('[data-departure-summary]'),
  );
  const said = radios.slice(0, ROUTES.length).map((radio, i) => {
    const card = radio.closest<HTMLElement>('.mantine-Card-root')!;
    const refused = i === WALK ? refusal : null;
    expect({ name, i, disabled: radio.disabled }).toEqual({ name, i, disabled: refused !== null });
    expect(card.textContent).toContain(own);
    expect(card.textContent).toContain(refused ?? '');
    const described = (radio.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    return {
      words: card.textContent.replace(own, '').replace(refused ?? '', ''),
      name: radio.labels?.[0]?.textContent,
      description: described
        .map((id) => document.getElementById(id)?.textContent.replace(own, ''))
        .filter((text) => text !== ''),
      open: [...card.querySelectorAll('[aria-expanded]')].map((button) => button.getAttribute('aria-expanded')),
    };
  });
  cleanup();
  return said;
}

describe("every view of the planner's routes", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.sessionStorage.clear();
  });

  it('shows platforms, times to change, warnings and labels on the same card', async () => {
    const [first, ...others] = VIEWS;
    const expected = await cardsOf(first);
    expect(expected).toHaveLength(ROUTES.length);
    SAID.forEach((words, i) => {
      for (const said of words) expect(expected[i]!.words).toContain(said);
    });
    for (const view of others)
      expect({ name: view.name, cards: await cardsOf(view) }).toEqual({ name: view.name, cards: expected });
  });
});
