import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { RegularJourneyForm } from './RegularJourneyForm';
import { londonToday } from '@/lib/londonWallClock';
import { nextDateOnWeekday } from '@/lib/templateRecurrence';
import type { TripPlanResponse } from '@/lib/types';
import { ITINERARY_DEFAULTS, SEGMENT_DEFAULTS, TRIP_PLAN_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';
import { TRAM_ONLY } from '@/test/transitPlanFixtures';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: vi.fn() }),
  usePathname: () => '/journeys/regular/new',
  useSearchParams: () => new URLSearchParams(''),
}));

const FOUND_NAMES: [string, string][] = [
  ['WOK', 'Woking'],
  ['WAT', 'London Waterloo'],
];
let mockFoundNames = FOUND_NAMES;

// The station fields' suggestions would take `fetch` calls of their own.
vi.mock('@/lib/suggestions', () => ({
  searchStations: async () => [],
  searchPlannerLocations: async () => [],
  getStationNames: async () => new Map(mockFoundNames),
}));

function plan(uid: string, from: string, to: string, departs: string): TripPlanResponse {
  return {
    ...TRIP_PLAN_DEFAULTS,
    results: 'options',
    segments: [
      {
        ...SEGMENT_DEFAULTS,
        originCrs: from,
        destinationCrs: to,
        itineraries: [
          {
            ...ITINERARY_DEFAULTS,
            changeCount: 0,
            totalDurationMinutes: 32,
            legs: [
              plannedTrainLeg({
                trainUid: uid,
                serviceDate: '2099-01-05',
                originCrs: from,
                destinationCrs: to,
                scheduledDeparture: `${departs}:00`,
                scheduledArrival: '08:20:00',
                operator: 'SW',
              }),
            ],
          },
        ],
      },
    ],
  };
}

/** `GET /Trips/plan?results=fastest&count=5`'s answer: one direct train
 * per `[uid, departs, arrives]`, in departure order, with the journeys. */
function trains(rows: [string, string, string][]): TripPlanResponse {
  return {
    ...TRIP_PLAN_DEFAULTS,
    results: 'fastest',
    count: 5,
    segments: [
      {
        ...SEGMENT_DEFAULTS,
        originCrs: 'WOK',
        destinationCrs: 'WAT',
        itineraries: rows.map(([uid, departs, arrives]) => ({
          ...ITINERARY_DEFAULTS,
          changeCount: 0,
          totalDurationMinutes: 30,
          legs: [
            plannedTrainLeg({
              trainUid: uid,
              serviceDate: '2099-01-05',
              originCrs: 'WOK',
              destinationCrs: 'WAT',
              scheduledDeparture: `${departs}:00`,
              scheduledArrival: `${arrives}:00`,
              operator: 'SW',
            }),
          ],
        })),
      },
    ],
    journeys: rows.map(([, departs, arrives]) => ({
      changeCount: 0,
      accessChangeCount: 0,
      departure: { time: `${departs}:00`, dayOffset: 0 },
      arrival: { time: `${arrives}:00`, dayOffset: 0 },
      totalDurationMinutes: 30,
    })),
  };
}

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200 });
}

/** The api's preview of Monday to Friday from Monday 5 Jan 2099, with a
 * bank holiday on the Tuesday. */
const PREVIEW = {
  nextDate: '2099-01-05',
  upcomingDates: [
    { date: '2099-01-05', skipReason: null },
    { date: '2099-01-06', skipReason: 'bank_holiday' },
    { date: '2099-01-07', skipReason: null },
    { date: '2099-01-08', skipReason: null },
  ],
};

/** Picks the last train option shown: every radio but the form's own
 * ("Leave after" / "Arrive by" and "Each day"). */
const FORM_RADIOS = ['depart_after', 'arrive_by', 'manual', 'auto'];
function pickOnlyTrain() {
  const options = screen
    .getAllByRole('radio')
    .filter((radio) => !FORM_RADIOS.includes((radio as HTMLInputElement).value));
  fireEvent.click(options[options.length - 1]!);
}

/** A fetch answering by URL: the station-buffer pre-fill from `buffers`
 * (by station code), the preferences with `division` as the bank holiday
 * division, the dates preview with `preview`, each trip plan from `plans`
 * (by origin), and the create with `created`. Returns the calls other than
 * the three reads. */
function routeFetch(
  buffers: Record<string, number | null>,
  plans: Record<string, Response | ((url: string) => Response)>,
  created: () => Response,
  division: string | null = 'england-and-wales',
  preview: () => Response = () => json(PREVIEW),
): () => [string, RequestInit | undefined][] {
  const fetchMock = vi.mocked(fetch);
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    const prefill = /station-buffer\?crs=([A-Z]{3})/.exec(url);
    if (prefill) return json({ minutes: buffers[prefill[1]!] ?? null });
    if (url === '/api/preferences') return json({ bankHolidayDivision: division });
    if (url === '/api/preferences/bank-holiday-division') return new Response(null, { status: 204 });
    if (url.endsWith('/preview-dates')) return preview();
    const origin = /Trips\/plan\?origin=([A-Z]{3})/.exec(url);
    if (origin) {
      const answer = plans[origin[1]!]!;
      return typeof answer === 'function' ? answer(url) : answer.clone();
    }
    return created();
  });
  return () =>
    fetchMock.mock.calls
      .map(([input, init]) => [String(input), init] as [string, RequestInit | undefined])
      .filter(
        ([url]) => !url.includes('station-buffer') && url !== '/api/preferences' && !url.endsWith('/preview-dates'),
      );
}

function fillOutbound() {
  fireEvent.change(screen.getByRole('combobox', { name: 'From' }), { target: { value: 'WOK' } });
  fireEvent.change(screen.getByRole('combobox', { name: 'To' }), { target: { value: 'WAT' } });
  fireEvent.change(screen.getAllByLabelText('Time')[0]!, { target: { value: '07:45' } });
}

describe('RegularJourneyForm', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    pushMock.mockClear();
    window.sessionStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('starts on Monday to Friday, "Remind me", and nothing to save', () => {
    renderWithMantine(<RegularJourneyForm />);
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) {
      expect(screen.getByRole('checkbox', { name: day })).toBeChecked();
    }
    expect(screen.getByRole('checkbox', { name: 'Sat' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Remind me to pick my train' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Find trains' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeDisabled();
    expect(screen.getByText('24-hour clock, e.g. 19:00.')).toBeInTheDocument();
  });

  it('finds trains, takes the picked one as the usual train, and saves a pair', async () => {
    const calls = routeFetch(
      { WOK: 12, WAT: 8 },
      { WOK: json(plan('W12345', 'WOK', 'WAT', '07:48')), WAT: json(plan('W54321', 'WAT', 'WOK', '17:35')) },
      () => json({ templateId: 5, returnTemplateId: 6 }),
    );
    renderWithMantine(<RegularJourneyForm />);
    fillOutbound();
    // Pre-filled from the last time used from Woking.
    await waitFor(() => expect(screen.getAllByLabelText(/^Minutes to get to the station/)[0]).toHaveValue('12'));
    // The api's next date, once it has answered.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find trains' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    await screen.findByText(/Pick the one you usually take\./);
    expect(calls()[0]![0]).toMatch(/^\/api\/Trips\/plan\?origin=WOK&destination=WAT&date=2099-01-05&results=fastest/);
    expect(calls()[0]![0]).toContain('departAfter=07%3A45%3A00');
    expect(calls()[0]![0]).toContain('count=5&direct=all');
    expect(calls()[0]![0]).not.toContain('dayOffset');
    pickOnlyTrain();
    expect(await screen.findByText('Your usual train: 07:48 Woking to London Waterloo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeEnabled();

    fireEvent.click(screen.getByRole('switch', { name: 'Add the return journey' }));
    expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeDisabled();
    // The return's own, from London Waterloo; the traveller changes it.
    await waitFor(() => expect(screen.getAllByLabelText(/^Minutes to get to the station/)[1]).toHaveValue('8'));
    fireEvent.change(screen.getAllByLabelText(/^Minutes to get to the station/)[1]!, { target: { value: '10' } });
    fireEvent.change(screen.getAllByLabelText('Time')[1]!, { target: { value: '17:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    await waitFor(() => expect(calls()).toHaveLength(2));
    expect(calls()[1]![0]).toContain('origin=WAT&destination=WOK');
    expect(calls()[1]![0]).toContain('results=fastest');
    expect(calls()[1]![0]).toContain('count=5');
    await screen.findByText(/17:35/);
    pickOnlyTrain();
    await screen.findByText('Your usual train back: 17:35 London Waterloo to Woking');

    fireEvent.click(screen.getByRole('radio', { name: 'Pick my usual train for me' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save regular journey' }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/journeys/regular'));
    const [url, init] = calls()[2]!;
    expect(url).toBe('/api/JourneyTemplates');
    const body = JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      mode: 'plan',
      originCrs: 'WOK',
      destinationCrs: 'WAT',
      target: { kind: 'depart_after', time: '07:45', dayOffset: 0 },
      daysOfWeek: 31,
      defaultMatchMode: 'auto',
      stationBufferMinutes: 12,
      usualItinerary: { legs: [expect.objectContaining({ trainUid: 'W12345', departs: '07:48', atocCode: 'SW' })] },
      return: {
        target: { kind: 'depart_after', time: '17:30', dayOffset: 0 },
        usualItinerary: { legs: [expect.objectContaining({ trainUid: 'W54321' })] },
        stationBufferMinutes: 10,
      },
    });
  });

  it('starts from a plan handed over by Plan a journey', async () => {
    window.sessionStorage.setItem(
      'ds:regular-journey-draft',
      JSON.stringify({
        at: Date.now(),
        originCrs: 'WOK',
        destinationCrs: 'WAT',
        target: { kind: 'arrive_by', time: '08:30', dayOffset: 0 },
        planOptions: { maxChanges: 1 },
        usualItinerary: { legs: [{ kind: 'train', trainUid: 'W12345', departs: '07:48' }] },
        usualSummary: '07:48 Woking to London Waterloo',
      }),
    );
    const calls = routeFetch({}, {}, () => json({ templateId: 5, returnTemplateId: null }));
    renderWithMantine(<RegularJourneyForm />);
    expect(await screen.findByText('Your usual train: 07:48 Woking to London Waterloo')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Arrive by' })).toBeChecked();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save regular journey' }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/journeys/regular'));
    const body = JSON.parse(String(calls()[0]![1]!.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      planOptions: { maxChanges: 1 },
      target: { kind: 'arrive_by', time: '08:30' },
      // Nothing used from Woking before: no leave-by.
      stationBufferMinutes: null,
      skipBankHolidays: true,
    });
    expect(window.sessionStorage.getItem('ds:regular-journey-draft')).toBeNull();
  });

  it('says how many changes the plans have when the search had a limit', async () => {
    const train = (trainUid: string) => ({ kind: 'train', trainUid, departs: '07:48' });
    window.sessionStorage.setItem(
      'ds:regular-journey-draft',
      JSON.stringify({
        at: Date.now(),
        originCrs: 'WOK',
        destinationCrs: 'WAT',
        target: { kind: 'arrive_by', time: '08:30', dayOffset: 0 },
        planOptions: { maxChanges: 0 },
        usualItinerary: { legs: [train('W12345'), train('W12346')] },
        usualSummary: '07:48 Woking to London Waterloo',
      }),
    );
    routeFetch({}, {}, () => json({}));
    renderWithMantine(<RegularJourneyForm />);
    const rest = 'can have up to 1 train change, because your usual train has 1. You asked for none.';
    expect(await screen.findByText(`Each day's plan ${rest}`)).toBeInTheDocument();
    // The way back has no limit.
    fireEvent.click(screen.getByRole('switch', { name: 'Add the return journey' }));
    expect(screen.getByText(`Each day's plan for the way there ${rest}`)).toBeInTheDocument();
  });

  const DRAFT = JSON.stringify({
    at: Date.now(),
    originCrs: 'WOK',
    destinationCrs: 'WAT',
    target: { kind: 'depart_after', time: '07:45', dayOffset: 0 },
    planOptions: null,
    usualItinerary: { legs: [{ kind: 'train', trainUid: 'W12345', departs: '07:48' }] },
    usualSummary: '07:48 Woking to London Waterloo',
  });

  it('skips bank holidays by default, naming whose, with a link to change it', async () => {
    window.sessionStorage.setItem('ds:regular-journey-draft', DRAFT);
    routeFetch({}, {}, () => json({ templateId: 5, returnTemplateId: null }), 'scotland');
    renderWithMantine(<RegularJourneyForm />);
    expect(screen.getByRole('switch', { name: 'Skip bank holidays' })).toBeChecked();
    expect(await screen.findByText(/^Scotland bank holidays\./)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change' })).toHaveAttribute(
      'href',
      '/account/preferences#bank-holidays-heading',
    );
    expect(screen.queryByRole('combobox', { name: /Whose bank holidays/ })).toBeNull();
  });

  it('asks whose bank holidays once, inline, and saves the answer first', async () => {
    window.sessionStorage.setItem('ds:regular-journey-draft', DRAFT);
    const calls = routeFetch({}, {}, () => json({ templateId: 5, returnTemplateId: null }), null);
    renderWithMantine(<RegularJourneyForm />);
    const select = await screen.findByRole('combobox', { name: /Whose bank holidays/ });
    expect(select).toHaveValue('England and Wales');
    fireEvent.click(select);
    fireEvent.click(await screen.findByRole('option', { name: 'Northern Ireland' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save regular journey' }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/journeys/regular'));
    expect(calls().map(([url]) => url)).toEqual(['/api/preferences/bank-holiday-division', '/api/JourneyTemplates']);
    expect(JSON.parse(String(calls()[0]![1]!.body))).toEqual({ division: 'northern-ireland' });
    expect(JSON.parse(String(calls()[1]![1]!.body))).toMatchObject({ skipBankHolidays: true });
  });

  it('with the switch off, asks nothing and saves the journey without skipping', async () => {
    window.sessionStorage.setItem('ds:regular-journey-draft', DRAFT);
    const calls = routeFetch({}, {}, () => json({ templateId: 5, returnTemplateId: null }), null);
    renderWithMantine(<RegularJourneyForm />);
    // The inline question, until the switch goes off.
    await screen.findByRole('combobox', { name: /Whose bank holidays/ });
    fireEvent.click(screen.getByRole('switch', { name: 'Skip bank holidays' }));
    expect(screen.queryByRole('combobox', { name: /Whose bank holidays/ })).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save regular journey' }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/journeys/regular'));
    expect(calls().map(([url]) => url)).toEqual(['/api/JourneyTemplates']);
    expect(JSON.parse(String(calls()[0]![1]!.body))).toMatchObject({ skipBankHolidays: false });
  });

  it('saves a route with no days as a saved route', async () => {
    window.sessionStorage.setItem('ds:regular-journey-draft', DRAFT);
    const calls = routeFetch({}, {}, () => json({ templateId: 5, returnTemplateId: null }), 'scotland');
    renderWithMantine(<RegularJourneyForm />);
    await screen.findByText('Your usual train: 07:48 Woking to London Waterloo');
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']) {
      fireEvent.click(screen.getByRole('checkbox', { name: day }));
    }
    expect(
      screen.getByText('No days: a saved route. Start a journey from it whenever you travel.'),
    ).toBeInTheDocument();
    // Its trains come from the next day of any day of the week, with no
    // dates to preview.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeEnabled());
    expect(screen.queryByText(/^Next dates: /)).toBeNull();
    const previews = vi
      .mocked(fetch)
      .mock.calls.filter(([input]) => String(input).endsWith('/preview-dates'))
      .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
    expect(previews.at(-1)).toMatchObject({ daysOfWeek: 127, skipBankHolidays: false });
    fireEvent.click(screen.getByRole('button', { name: 'Save regular journey' }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/journeys/regular'));
    const saved = calls().find(([url]) => url === '/api/JourneyTemplates');
    expect(JSON.parse(String(saved![1]!.body))).toMatchObject({ mode: 'plan', daysOfWeek: null });
  });

  it("shows the api's refusal when saving fails", async () => {
    window.sessionStorage.setItem(
      'ds:regular-journey-draft',
      JSON.stringify({
        at: Date.now(),
        originCrs: 'WOK',
        destinationCrs: 'WAT',
        target: { kind: 'depart_after', time: '07:45', dayOffset: 0 },
        planOptions: null,
        usualItinerary: { legs: [{ kind: 'train', trainUid: 'W12345', departs: '07:48' }] },
        usualSummary: null,
      }),
    );
    routeFetch({}, {}, () => new Response('', { status: 500 }));
    renderWithMantine(<RegularJourneyForm />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save regular journey' }));
    expect(await screen.findByText("Couldn't save this regular journey. Try again.")).toBeInTheDocument();
  });

  it('previews the next dates from the api, and asks again when the days or the switch change', async () => {
    routeFetch({}, {}, () => json({}));
    renderWithMantine(<RegularJourneyForm />);
    expect(
      await screen.findByText('Next dates: Mon 5 Jan, Tue 6 Jan (bank holiday), Wed 7 Jan and Thu 8 Jan.'),
    ).toBeInTheDocument();
    const previews = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([input]) => String(input).endsWith('/preview-dates'))
        .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
    expect(previews()).toEqual([{ daysOfWeek: 31, startsOn: null, endsOn: null, skipBankHolidays: true, count: 4 }]);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sat' }));
    await waitFor(() => expect(previews()).toHaveLength(2));
    expect(previews()[1]).toMatchObject({ daysOfWeek: 63 });
    fireEvent.click(screen.getByRole('switch', { name: 'Skip bank holidays' }));
    await waitFor(() => expect(previews()).toHaveLength(3));
    expect(previews()[2]).toMatchObject({ daysOfWeek: 63, skipBankHolidays: false });
  });

  it('asks to log in for the dates, and says why trains cannot be found yet', async () => {
    routeFetch(
      {},
      {},
      () => json({}),
      'england-and-wales',
      () => new Response('', { status: 401 }),
    );
    renderWithMantine(<RegularJourneyForm />);
    fillOutbound();
    expect(await screen.findByText('Log in to see the dates this runs on.')).toBeInTheDocument();
    expect(screen.getByText('Log in to find trains for your days.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Find trains' })).toBeDisabled();
  });

  it('says when no chosen day comes before the end date', async () => {
    routeFetch(
      {},
      {},
      () => json({}),
      'england-and-wales',
      () => json({ nextDate: null, upcomingDates: [] }),
    );
    renderWithMantine(<RegularJourneyForm />);
    fillOutbound();
    expect(await screen.findAllByText('None of the chosen days is before the end date.')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Find trains' })).toBeDisabled();
  });

  it('offers no repeat options unless the api has them on', () => {
    routeFetch({}, {}, () => json({}));
    renderWithMantine(<RegularJourneyForm />);
    expect(screen.queryByRole('combobox', { name: 'Repeats' })).toBeNull();
    expect(screen.queryByText('Repeats')).toBeNull();
  });

  it('repeats every other week from this week or next, and previews and saves that', async () => {
    window.sessionStorage.setItem('ds:regular-journey-draft', DRAFT);
    const calls = routeFetch({}, {}, () => json({ templateId: 5, returnTemplateId: null }));
    renderWithMantine(<RegularJourneyForm recurrenceEnabled />);
    fireEvent.click(screen.getByRole('combobox', { name: 'Repeats' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Every other week' }));
    expect(screen.getByRole('radio', { name: 'Starting this week' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Starting next week' }));
    const previews = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([input]) => String(input).endsWith('/preview-dates'))
        .map(([, init]) => JSON.parse(String(init?.body)) as Record<string, unknown>);
    await waitFor(() => expect(previews().at(-1)).toMatchObject({ intervalWeeks: 2 }));
    const anchor = String(previews().at(-1)!.anchorWeek);
    // A Monday, next week's.
    expect(new Date(`${anchor}T12:00:00Z`).getUTCDay()).toBe(1);
    expect(anchor > londonToday()).toBe(true);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save regular journey' }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/journeys/regular'));
    const saved = calls().find(([url]) => url === '/api/JourneyTemplates');
    expect(JSON.parse(String(saved![1]!.body))).toMatchObject({
      daysOfWeek: 31,
      intervalWeeks: 2,
      anchorWeek: anchor,
    });
  });

  it('runs on chosen dates only, and needs one', async () => {
    window.sessionStorage.setItem('ds:regular-journey-draft', DRAFT);
    routeFetch({}, {}, () => json({ templateId: 5, returnTemplateId: null }));
    renderWithMantine(<RegularJourneyForm recurrenceEnabled />);
    fireEvent.click(screen.getByRole('combobox', { name: 'Repeats' }));
    fireEvent.click(await screen.findByRole('option', { name: 'On dates I choose' }));
    expect(screen.queryByRole('checkbox', { name: 'Mon' })).toBeNull();
    expect(screen.getByText('Choose at least one date.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeDisabled();
  });

  /** The radio of the train option leaving at `departs`. */
  function trainAt(departs: string) {
    return screen.getByRole('radio', { name: new RegExp(`^${departs}`) });
  }

  const MORNING: [string, string, string][] = [
    ['W0748', '07:48', '08:20'],
    ['W0803', '08:03', '08:35'],
    ['W0818', '08:18', '08:50'],
    ['W0833', '08:33', '09:05'],
    ['W0848', '08:48', '09:20'],
  ];
  const LATER: [string, string, string][] = [
    ['W0903', '09:03', '09:35'],
    ['W0918', '09:18', '09:50'],
  ];

  it('keeps the code of a station that a search for its name did not find', async () => {
    mockFoundNames = [['WOK', 'Woking']];
    try {
      routeFetch({}, { WOK: () => json(trains(MORNING)) }, () => json({ templateId: 5, returnTemplateId: null }));
      renderWithMantine(<RegularJourneyForm />);
      fillOutbound();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Find trains' })).toBeEnabled());
      fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
      await screen.findByText(/Pick the one you usually take\./);
      fireEvent.click(trainAt('08:03'));
      expect(await screen.findByText('Your usual train: 08:03 Woking to WAT')).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(/unnamed/i);
    } finally {
      mockFoundNames = FOUND_NAMES;
    }
  });

  it("uses the names the trains' answer came with", async () => {
    const named = { ...trains(MORNING), stationNames: { WOK: 'Woking by answer', WAT: 'Waterloo by answer' } };
    routeFetch({}, { WOK: () => json(named) }, () => json({ templateId: 5, returnTemplateId: null }));
    renderWithMantine(<RegularJourneyForm />);
    fillOutbound();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find trains' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    await screen.findByText(/Pick the one you usually take\./);
    fireEvent.click(trainAt('08:03'));
    expect(
      await screen.findByText('Your usual train: 08:03 Woking by answer to Waterloo by answer'),
    ).toBeInTheDocument();
  });

  it('lists five trains in departure order, pages earlier and later, and keeps the usual one picked', async () => {
    const calls = routeFetch(
      {},
      {
        WOK: (url) => {
          if (url.includes('departAfter=08%3A49')) return json(trains(LATER));
          if (url.includes('departAfter=09%3A19')) return json(trains([]));
          return json(trains(MORNING));
        },
      },
      () => json({ templateId: 5, returnTemplateId: null }),
    );
    renderWithMantine(<RegularJourneyForm />);
    fillOutbound();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find trains' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    await screen.findByText(/Pick the one you usually take\./);
    const shown = MORNING.map(([, departs]) => trainAt(departs));
    expect(shown).toHaveLength(5);
    fireEvent.click(trainAt('08:03'));
    expect(await screen.findByText('Your usual train: 08:03 Woking to London Waterloo')).toBeInTheDocument();
    expect(trainAt('08:03')).toBeChecked();
    expect(trainAt('07:48')).not.toBeChecked();

    // Later: a minute after the last one shown left.
    fireEvent.click(screen.getByRole('button', { name: 'Later trains' }));
    await screen.findByRole('radio', { name: /^09:03/ });
    const later = calls().at(-1)![0];
    expect(later).toContain('results=fastest');
    expect(later).toContain('departAfter=08%3A49%3A00');
    expect(later).toContain('count=5&direct=all');
    expect(later).not.toContain('arriveBy');
    expect(screen.queryByRole('radio', { name: /^08:03/ })).not.toBeInTheDocument();
    // Still the usual train.
    expect(screen.getByText('Your usual train: 08:03 Woking to London Waterloo')).toBeInTheDocument();

    // Earlier: arriving a minute before the first one shown arrived. The
    // usual train is picked again in the new list.
    fireEvent.click(screen.getByRole('button', { name: 'Earlier trains' }));
    await screen.findByRole('radio', { name: /^08:03/ });
    const earlier = calls().at(-1)![0];
    expect(earlier).toContain('arriveBy=09%3A34%3A00');
    expect(earlier).toContain('count=5&direct=all');
    expect(earlier).not.toContain('departAfter');
    expect(trainAt('08:03')).toBeChecked();

    // Past the last train of the day: the list stays, and says so.
    fireEvent.click(screen.getByRole('button', { name: 'Later trains' }));
    await screen.findByRole('radio', { name: /^09:18/ });
    fireEvent.click(screen.getByRole('button', { name: 'Later trains' }));
    expect(await screen.findByText('No later trains that day.')).toBeInTheDocument();
    expect(trainAt('09:18')).toBeInTheDocument();
  });

  it('opens a chosen route with a change, and none in its place on the next page', async () => {
    const changing = (rows: [string, string, string][]) => {
      const plan = trains(rows);
      plan.segments[0]!.itineraries.forEach((itinerary, i) => {
        const [uid, departs, arrives] = rows[i]!;
        const leg = (from: string, to: string, times: object) =>
          plannedTrainLeg({
            trainUid: `${uid}${to}`,
            serviceDate: '2099-01-05',
            originCrs: from,
            destinationCrs: to,
            scheduledDeparture: `${departs}:00`,
            scheduledArrival: `${arrives}:00`,
            ...times,
          });
        itinerary.legs = [
          leg('WOK', 'SUR', { scheduledArrival: `${departs}:30` }),
          leg('SUR', 'WAT', { scheduledDeparture: `${arrives}:00` }),
        ];
      });
      return plan;
    };
    routeFetch({}, { WOK: (url) => json(changing(url.includes('departAfter=08%3A49') ? LATER : MORNING)) }, () =>
      json({ templateId: 5, returnTemplateId: null }),
    );
    renderWithMantine(<RegularJourneyForm />);
    fillOutbound();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find trains' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    await screen.findByText(/Pick the one you usually take\./);
    const opened = () => screen.getAllByRole('button', { name: /^Details/, expanded: true });
    fireEvent.click(trainAt('07:48'));
    expect(opened()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Later trains' }));
    await screen.findByRole('radio', { name: /^09:03/ });
    expect(screen.queryByRole('button', { name: /^Details/, expanded: true })).not.toBeInTheDocument();
  });

  it("can't take a route without a train as the usual one", async () => {
    const tram = trains(MORNING.slice(0, 2));
    tram.segments[0]!.itineraries[1] = TRAM_ONLY;
    routeFetch({}, { WOK: json(tram) }, () => json({}));
    renderWithMantine(<RegularJourneyForm />);
    fillOutbound();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find trains' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    expect(await screen.findByText("This route has no train, so it can't be your usual train.")).toBeInTheDocument();
    expect(trainAt('08:14')).toBeDisabled();
    expect(trainAt('07:48')).toBeEnabled();
  });

  it('shows the usual train from Plan a journey picked among the trains found', async () => {
    window.sessionStorage.setItem(
      'ds:regular-journey-draft',
      JSON.stringify({
        at: Date.now(),
        originCrs: 'WOK',
        destinationCrs: 'WAT',
        target: { kind: 'depart_after', time: '07:45', dayOffset: 0 },
        planOptions: { preferOperator: 'SW', maxChanges: 1 },
        // Planned on another day: the service date doesn't matter.
        usualItinerary: {
          legs: [
            { kind: 'train', trainUid: 'w0803', serviceDate: '2098-12-01', departs: '08:03', departsDayOffset: 0 },
          ],
        },
        usualSummary: '08:03 Woking to London Waterloo',
      }),
    );
    const calls = routeFetch({}, { WOK: json(trains(MORNING)) }, () => json({ templateId: 5, returnTemplateId: null }));
    renderWithMantine(<RegularJourneyForm />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Find other trains' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Find other trains' }));
    await screen.findByText(/Pick the one you usually take\./);
    expect(trainAt('08:03')).toBeChecked();
    expect(trainAt('08:18')).not.toBeChecked();
    // The other options in the plan apply; "prefer" only labels an option, so
    // it isn't asked for.
    const search = calls()[0]![0];
    expect(search).toContain('maxChanges=1');
    expect(search).not.toContain('preferOperator');
  });

  it('offers no different time on some days unless the api has it on', () => {
    routeFetch({}, {}, () => json({}));
    renderWithMantine(<RegularJourneyForm />);
    expect(screen.queryByRole('switch', { name: /Different time on some days/ })).toBeNull();
  });

  it('takes Fridays an hour earlier, with their own train, and saves it', async () => {
    window.sessionStorage.setItem('ds:regular-journey-draft', DRAFT);
    const calls = routeFetch({}, { WOK: json(plan('W11111', 'WOK', 'WAT', '06:48')) }, () =>
      json({ templateId: 5, returnTemplateId: null }),
    );
    renderWithMantine(<RegularJourneyForm dayOverridesEnabled />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeEnabled());
    fireEvent.click(screen.getByRole('switch', { name: /Different time on some days/ }));
    // The last of the days, Friday, to start; one row can't be saved yet.
    expect(screen.getByRole('combobox', { name: 'Day' })).toHaveValue('Fridays');
    expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeDisabled();
    expect(screen.getByText('Choose a time first.')).toBeInTheDocument();
    fireEvent.change(screen.getAllByLabelText('Time')[1]!, { target: { value: '06:45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    await screen.findByText(/Pick the one you usually take\./);
    // The next Friday's trains.
    const friday = nextDateOnWeekday(londonToday(), 5);
    expect(calls()[0]![0]).toContain(`origin=WOK&destination=WAT&date=${friday}`);
    expect(calls()[0]![0]).toContain('departAfter=06%3A45%3A00');
    pickOnlyTrain();
    expect(await screen.findByText('Your usual train on Fridays: 06:48 Woking to London Waterloo')).toBeInTheDocument();

    // Every day is offered once: Monday to Thursday are left to add.
    fireEvent.click(screen.getByRole('button', { name: 'Add another day' }));
    expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove the different time on Thursdays' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save regular journey' }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/journeys/regular'));
    const saved = calls().find(([url]) => url === '/api/JourneyTemplates');
    expect(JSON.parse(String(saved![1]!.body))).toMatchObject({
      target: { kind: 'depart_after', time: '07:45' },
      dayOverrides: [
        {
          weekday: 5,
          target: { kind: 'depart_after', time: '06:45', dayOffset: 0 },
          usualItinerary: { legs: [expect.objectContaining({ trainUid: 'W11111', departs: '06:48' })] },
        },
      ],
    });
  });

  it("says that the other days have fewer changes than a weekday's own usual train", async () => {
    window.sessionStorage.setItem(
      'ds:regular-journey-draft',
      JSON.stringify({ ...(JSON.parse(DRAFT) as object), planOptions: { maxChanges: 0 } }),
    );
    const friday = plan('W11111', 'WOK', 'WAT', '06:48');
    const [way] = friday.segments[0]!.itineraries;
    way!.changeCount = 1;
    way!.legs.push(
      plannedTrainLeg({
        trainUid: 'W11112',
        serviceDate: '2099-01-05',
        originCrs: 'CLJ',
        destinationCrs: 'WAT',
        scheduledDeparture: '08:05:00',
        scheduledArrival: '08:20:00',
        operator: 'SW',
      }),
    );
    routeFetch({}, { WOK: json(friday) }, () => json({}));
    renderWithMantine(<RegularJourneyForm dayOverridesEnabled />);
    expect(await screen.findByText("Each day's plan has no train changes.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: /Different time on some days/ }));
    // Nothing differs until that day has its train.
    expect(screen.getByText("Each day's plan has no train changes.")).toBeInTheDocument();
    fireEvent.change(screen.getAllByLabelText('Time')[1]!, { target: { value: '06:45' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    await screen.findByText(/Pick the one you usually take\./);
    pickOnlyTrain();
    expect(
      await screen.findByText(
        'The plan on Fridays can have up to 1 train change, because your usual train that day has 1.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("The other days' plans have no train changes.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('switch', { name: 'Add the return journey' }));
    expect(screen.getByText("The other days' plans for the way there have no train changes.")).toBeInTheDocument();

    // With only Fridays left there are no other days.
    for (const day of ['Mon', 'Tue', 'Wed', 'Thu']) fireEvent.click(screen.getByRole('checkbox', { name: day }));
    expect(screen.getByText(/^The plan on Fridays can have up to 1 train change/)).toBeInTheDocument();
    expect(screen.queryByText(/^(The other days' plans|Each day's plan)/)).toBeNull();
  });

  it('sends no different time when the switch is off', async () => {
    window.sessionStorage.setItem('ds:regular-journey-draft', DRAFT);
    const calls = routeFetch({}, {}, () => json({ templateId: 5, returnTemplateId: null }));
    renderWithMantine(<RegularJourneyForm dayOverridesEnabled />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save regular journey' })).toBeEnabled());
    fireEvent.click(screen.getByRole('switch', { name: /Different time on some days/ }));
    fireEvent.click(screen.getByRole('switch', { name: /Different time on some days/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save regular journey' }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/journeys/regular'));
    const saved = calls().find(([url]) => url === '/api/JourneyTemplates');
    expect(JSON.parse(String(saved![1]!.body))).not.toHaveProperty('dayOverrides');
  });
});
