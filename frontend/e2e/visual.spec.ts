import { test, expect, type BrowserContext, type Page } from '@playwright/test';
// Types only (erased): scripts/visual-tests.py ships this spec into its
// container with nothing but @playwright/test beside it.
import type {
  PlannerOperatorCatalogue,
  TripPlanItinerary,
  TripPlanLeg,
  TripPlanResponse,
  TripPlanTransitLeg,
} from '../lib/types';
import type * as Api from '../lib/api-types';

// Visual regression screenshots of the main pages, at phone (390px) and
// desktop (1366px) widths, in the light and dark schemes, and of a few key
// pages on a small phone and a phone on its side.
//
// Runs only in the `visual` Playwright project (playwright.config.ts), and
// only inside the pinned Playwright container started by
// `scripts/visual-tests.py`, so the fonts and the renderer match between a
// developer's machine and CI. Run outside that container, every screenshot
// differs by font hinting alone. See docs/style-guide.md, "Visual
// regression", for how to run it and how to update the baselines.
//
// Deterministic by construction:
//  - the data is frontend/e2e/fixtures/seed.sql, the same seed the
//    frontend-e2e job uses;
//  - the browser's clock is fixed (FIXED_NOW), and every element whose
//    text depends on the server's wall clock is masked (VOLATILE below);
//  - animations and transitions are disabled, the caret is hidden and
//    reduced motion is emulated;
//  - the colour scheme is forced through `colorScheme` emulation. A fresh
//    context has no saved Mantine scheme in localStorage, so the app's
//    `defaultColorScheme="auto"` follows the emulated media query;
//  - service workers are blocked (playwright.config.ts) so a cached shell
//    can't stand in for the page.

const REAL_LINE_ID = process.env.E2E_REAL_LINE_ID ?? 'lner-ecml';
const REAL_STATION_CRS = process.env.E2E_REAL_STATION_CRS ?? 'KGX';
// The seed's Boardfield, a station with a board in every state (seed.sql,
// "The station board"; the api's STATION_BOARD_ENABLED).
const BOARD_STATION_CRS = process.env.E2E_BOARD_STATION_CRS ?? 'ZBD';
const TRAIN_UID = process.env.E2E_TRAIN_UID ?? 'W12345';
const TRAIN_DATE = process.env.E2E_TRAIN_DATE ?? '2026-09-17';
const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
// The seed's unresolved pin (no timetable, no report), its planned train
// (W77777 in 2099) and its journey with an untracked walk before that train
// (frontend/e2e/fixtures/seed.sql). Ids by insert order on a fresh database.
const TRACKING_ID = process.env.E2E_TRACKING_ID ?? '1';
const PLANNED_TRACKING_ID = process.env.E2E_PLANNED_TRACKING_ID ?? '3';
const JOURNEY_ID = process.env.E2E_JOURNEY_ID ?? '1';
// The seed gives each journey the public id 'j_' and its id as 32 hex digits
// (the same as test/apiDefaults.ts's testPublicId, which the visual container
// does not mount).
const testPublicId = (id: number) => `j_${id.toString(16).padStart(32, '0')}`;
const testTrackingId = (id: number) => `t_${id.toString(16).padStart(32, '0')}`;
const testLegId = (id: number) => `l_${id.toString(16).padStart(32, '0')}`;
// The seed's group, with trains and journeys shared into it by both users.
const GROUP_ID = process.env.E2E_GROUP_ID ?? 'fixture-group-1';
const GROUP_INVITE_TOKEN = process.env.E2E_GROUP_INVITE_TOKEN ?? 'fixture-invite-token-123456789';

// The seed's `fixture-miss` user (seed.sql, "The missed-train flow and the
// group dialogs"): journey 900401 with a finished leg inside its miss
// window, and two groups, the owner alone and the owner with a second
// member. Its own session, so no earlier page changes.
const MISS_SESSION_COOKIE = 'fixture-miss-session-token-0123456789abcdef';
const MISSED_JOURNEY = testPublicId(900401);
const SOLO_GROUP = 'fixture-solo-group';
const PAIR_GROUP = 'fixture-pair-group';

// The seed's `fixture-pruned` user (seed.sql, "Pruned train legs"): three
// journeys whose trains were pruned, one leg each. Its own session, so no
// earlier page changes.
const PRUNED_SESSION_COOKIE = 'fixture-pruned-session-token-0123456789abcdef';
// The seed's `fixture-cancelled` user: one journey, on a cancelled train.
const CANCELLED_SESSION_COOKIE = 'fixture-cancelled-session-token-0123456789abcdef';

/** The browser's "now": midday on the seed's service date, in UK summer
 * time. Only the client's clock is fixed; the server's isn't (see VOLATILE). */
const FIXED_NOW = new Date('2026-09-17T11:00:00Z');

const PAGES: [name: string, path: string][] = [
  ['home', '/'],
  // Logged in: the seed's 2099 journey under "Upcoming journeys" at the top,
  // then its pins. Its trains tracked on their own are on past days, so
  // travelled, and left to /journeys; there is no "Tracked trains" list.
  // No journey of the seed's is under way at any server time, so there is
  // no "Current journey" here (home-journeys.spec.ts covers it).
  ['home-logged-in', '/'],
  ['status', '/status'],
  ['lines', '/lines'],
  ['line', `/lines/${REAL_LINE_ID}`],
  // One page at each of `PageColumn`'s widths, and one a visitor arrives at
  // from an invite: a form, prose, and prose with tables and code.
  ['line-new', '/lines/new'],
  ['group-join', `/groups/join/${GROUP_INVITE_TOKEN}`],
  ['attribution', '/attribution'],
  ['developers', '/developers'],
  ['stations', '/stations'],
  ['station', `/stations/${REAL_STATION_CRS}`],
  // The station board, departures and arrivals: the seed's rows are an hour
  // on from the seeding, so the times are masked (volatile) and the rest, the
  // places, platforms, operators, status words and icons, is fixed.
  ['station-board', `/stations/${BOARD_STATION_CRS}`],
  ['station-board-arrivals', `/stations/${BOARD_STATION_CRS}?board=arrivals`],
  // A platform group's board (the seed's Quayside Central, "Station board and
  // search states"): its members' rows labelled "Crossrail platforms" and
  // "Other platforms", a booked row whose time has passed ("No live
  // information"), a row with no operator ("Unknown operator") and the line
  // saying there are more trains. Its first row is timed from the seeding, so
  // it is gone from a stack shot more than 15 minutes after it.
  ['station-board-group', '/stations/ZQP'],
  // A member's board, with its link to the group's.
  ['station-board-member', '/stations/ZQX'],
  ['trains', '/trains'],
  // After a search: the compact bar, with Station in its search slot.
  ['trains-searched', `/trains?station=${REAL_STATION_CRS}`],
  // The Trains section's arrivals board and headcode lookup (DS-192), on
  // the seed's W62001.
  ['trains-arrivals', '/trains?station=ZFC&board=arrivals&date=2099-01-05'],
  ['trains-headcode', '/trains?headcode=2Z42&date=2099-01-05'],
  ['train', `/train/${TRAIN_UID}/${TRAIN_DATE}`],
  // A train cut short (DS-181): the seed's W81181, cancelled en route at
  // York with a reason, Edinburgh struck through.
  ['train-part-cancelled', '/train/W81181/2099-01-06'],
  ['incidents', '/incidents'],
  // The plan form in each timing mode (2026-10-19), restored from the URL;
  // the seed's /plan timetable codes. The time and date fields are masked.
  ['plan', '/plan?origin=ZEA&destination=ZEC&date=2026-09-17&departAfter=08:00'],
  ['plan-arrive-by', '/plan?origin=ZEA&destination=ZEC&date=2026-09-17&arriveBy=09:00'],
  // Plan a journey, logged out, on "I know my route" (DS-194 merged New
  // journey into it): at 390px its three ways to start are stacked so none
  // is cut short, with the train form and the other ways to start below.
  ['plan-known', '/plan?mode=known'],
  ['account', '/account'],
  // Logged out, the same address explains logging in: every "Log in" opens it.
  ['login', '/account?return_to=%2Fjourneys'],
  // Tracked-train states and an untracked leg (spec
  // 2026-10-20-untracked-legs-and-tracked-train-states-design.md): a train
  // not in the timetable, a planned train, and a journey with a walk.
  ['train-no-timetable', `/train/by-id/${testTrackingId(Number(TRACKING_ID))}`],
  ['train-planned', `/train/by-id/${testTrackingId(Number(PLANNED_TRACKING_ID))}`],
  ['journey', `/journeys/${testPublicId(Number(JOURNEY_ID))}`],
  // Legs whose train was pruned (DS-648), logged in as `fixture-pruned`: a
  // kept copy with its outcome, a kept copy with none ("No live record"),
  // none at all ("unavailable"), the journeys list over them and the train
  // page of the first leg's kept copy.
  ['journey-pruned-outcome', `/journeys/${testPublicId(900501)}`],
  ['journey-pruned-timetable', `/journeys/${testPublicId(900502)}`],
  ['journey-pruned-unavailable', `/journeys/${testPublicId(900503)}`],
  ['journeys-pruned', '/journeys'],
  // A cancelled train's card, logged in as `fixture-cancelled`: its badge
  // and reason, under the title on a phone and at the row's end on a laptop.
  ['journeys-cancelled', '/journeys'],
  ['train-pruned', '/train/E2EPR1/2026-08-12'],
  // Open to everyone: logged out it is the appearance settings and one log
  // in prompt, logged in the account sections too.
  ['preferences', '/account/preferences'],
  ['preferences-logged-in', '/account/preferences'],
  // Every notification setting (DS-153), logged in: the seed user's
  // defaults, no device with push on.
  ['notifications', '/account/notifications'],
  // The Journeys page's Upcoming and Past lists, logged in: the seed's tracked trains and its
  // planned three-leg journey, named end to end (docs/style-guide.md,
  // "Journey names").
  ['journeys', '/journeys'],
  // Regular journeys (regular journeys design §4.6), logged in: the seed's
  // pair as one card, its "Next:" date masked. And the form to make one.
  ['regular-journeys', '/journeys/regular'],
  ['regular-journey-new', '/journeys/regular/new'],
  // A journey of the seed's regular journey with the day's suggested train
  // (regular journeys design §6.6), logged in.
  ['regular-journey-day', `/journeys/${testPublicId(900203)}`],
  // A group's shared trains and journeys, logged in as its owner: a live
  // train, a planned one, a timetabled bus, a journey whose train is
  // planned and a walk-and-Tube journey (2026-10-20: the owner's own
  // badge words on group rows).
  ['group', `/groups/${GROUP_ID}`],
  // Tram pages (the seed's metrolink network; API_TRANSIT_NETWORKS in the
  // frontend-e2e job). Dated, so the board and timetable don't follow the
  // server's clock.
  ['transit-network', '/transit/metrolink'],
  // A disruption's own page (the seed's E2E-S1 on the Blue Line).
  ['transit-incident', '/transit/metrolink/incidents/E2E-S1'],
  ['transit-stops', '/transit/metrolink/stops'],
  ['transit-line', '/transit/metrolink/lines/blue?date=2026-09-17'],
  ['transit-stop', '/transit/metrolink/stops/9400ZZMAPIC?date=2026-09-17'],
  ['transit-timetable', '/transit/metrolink/lines/blue/timetable?date=2026-09-17&direction=outbound&from=07:00'],
  // The TfL network (the TfL transit design): its lines by mode and the
  // National Rail lines it links, and a Tube line's frequency summary.
  // The line pages are dated, so their frequency doesn't follow the
  // server's clock (a run crossing midnight saw no trains "today").
  ['transit-tfl', '/transit/tfl'],
  ['transit-tfl-line', '/transit/tfl/lines/victoria?date=2026-09-17'],
  // A line with a branch (the seed's DLR, from Tower Gateway): the route
  // strip with the branch hung off the stop it joins.
  ['transit-tfl-branch', '/transit/tfl/lines/dlr?date=2026-09-17'],
  // A TfL stop's live arrivals (DS-136): the seed's King's Cross St. Pancras,
  // whose board scripts/tfl-arrivals-stub.py answers relative to the
  // server's clock, so each train's expected time is masked; its "2 min"
  // stays put.
  // Dated, so its timetable's board doesn't follow the server's clock.
  ['tfl-stop', '/tfl/stops/940GZZLUKSX?date=2026-09-17'],
  // An Iarnród Éireann train from the board history (the seed's A101):
  // its delay, last report and calling points (2026-11-05 train tracking
  // design, §9).
  ['ireland-train', '/island-of-ireland/iarnrod-eireann/trains/A101/2026-09-17'],
];

/** Pages whose timetable search the shot answers with a 404, "no timetable
 * published for the day". The seed publishes tomorrow's and the day after's
 * fixture timetables (journey-repeat.spec.ts), so a stack seeded before London
 * midnight and shot after it has today's published, and the real api then
 * answers 200 with no trains instead: a different page from the baseline's.
 * The page's "unpublished" state is what the baseline is of, so it is asked
 * for here, whatever day the stack was seeded. */
const UNPUBLISHED_TIMETABLE_PAGES: ReadonlySet<string> = new Set(['trains-searched']);

/** The pages shot with the seed's session cookie (E2E_SESSION_COOKIE). */
const LOGGED_IN_PAGES: ReadonlySet<string> = new Set([
  'home-logged-in',
  'account',
  'preferences-logged-in',
  'notifications',
  'journeys',
  'regular-journeys',
  'regular-journey-day',
  'group',
  'train-no-timetable',
  'train-planned',
  'journey',
]);

/** The pages shot with the `fixture-pruned` session instead. */
const PRUNED_PAGES: ReadonlySet<string> = new Set([
  'journey-pruned-outcome',
  'journey-pruned-timetable',
  'journey-pruned-unavailable',
  'journeys-pruned',
  'train-pruned',
]);

const WIDTHS = [390, 1366] as const;
const SCHEMES = ['light', 'dark'] as const;

/** A small phone, and a phone on its side. */
const SMALL_SCREENS = [
  [320, 568],
  [844, 390],
] as const;
/** The pages shot at `SMALL_SCREENS`: some of `PAGES`, and Track a train's
 * form. */
const SMALL_SCREEN_NAMES: ReadonlySet<string> = new Set(['status', 'station-board', 'journey', 'journeys', 'group']);
const SMALL_SCREEN_PAGES: typeof PAGES = [
  ...PAGES.filter(([name]) => SMALL_SCREEN_NAMES.has(name)),
  ['track', '/track'],
];

/** Regions whose content depends on the server's wall clock or the time the
 * stack was seeded, not on the code under test. Each is painted over with a
 * solid box in the screenshot, so a layout change around it still shows.
 *  - relative and absolute "Updated ..." / "... ago" freshness text
 *    (LastUpdated, DataFreshnessInfo): rendered from fetch times;
 *  - date-and-time stamps ("12 Oct 2026, 17:32"): the seed dates incident
 *    and status rows relative to NOW(), so they move with every seeding.
 *    A railway time on its own ("10:00") or a date on its own is fixture
 *    data and stays visible;
 *  - date and time inputs: the trains and incidents search forms default
 *    to the server's today;
 *  - the trains date field's hint ("Search a day from 6 Oct 2026 to 20 Oct
 *    2026."): the searchable range is the server's, around its own today,
 *    while the browser's today is FIXED_NOW;
 *  - a group's invite link expiry ("Expires 27 Oct 2026."): the seed
 *    dates it a week after the seeding;
 *  - a TfL arrival's expected time ("Expected 10:02"): the TfL stub
 *    answers relative to the server's clock;
 *  - a regular journey's next date ("Weekdays · Next: 21 Sep 2026"), its
 *    next dates' chips and the form's preview of them: the api works
 *    them out from the server's today;
 *  - a leave-by's countdown ("in 12 min"): the time to it, whose first
 *    render is the server's and then the browser's. "Leave by 06:20"
 *    stays visible;
 *  - the station board's times: its rows are timed from the seeding (the
 *    time column, and a delayed train's "Exp 10:09"). Its places, platforms,
 *    operators, status words and "35 min late" stay visible. */
function volatile(page: Page) {
  return [
    page.getByText(/\b(updated|last updated|fetched)\b.*\d/i),
    page.getByText(/\b\d+ (min|hr|days?) ago\b|\bjust now\b/),
    page.getByText(/\b\d{1,2} [A-Z][a-z]{2,3} \d{4}, \d{1,2}:\d{2}\b/),
    page.getByText(/^(Search (a|a different|a later|an earlier) day\b|Only .* can be searched\.)/),
    // A regular journey's next date follows the server's today.
    page.getByText(/^Next: \d{1,2} [A-Z][a-z]{2} \d{4}$/),
    // So do its next dates' chips and the form's preview of them.
    page.locator('[data-upcoming-date], [data-dates-preview]'),
    // A leave-by's countdown runs to its time from the clock.
    page.getByText(/^in \d+ (h|min)\b/),
    // The group's invite link expiry: the seed sets it a week after seeding.
    page.getByText(/^Expires \d{1,2} [A-Z][a-z]{2,3} \d{4}\.$/),
    page.locator('.mantine-DatePickerInput-input, .mantine-TimeInput-input, input[type="date"], input[type="time"]'),
    // A TfL arrival's expected time and where the train is: the stub sets
    // them from the server's clock.
    page.locator('[data-arrival-details]'),
    // The station board's booked times and a delayed train's expected one.
    page.locator('#board tbody td:first-child'),
    page.getByText(/^Exp \d{2}:\d{2}/),
  ];
}

/** Disable Mantine's transitions and every CSS animation, on top of the
 * screenshot's own `animations: 'disabled'`, which only finishes animations
 * already running at capture time.
 *
 * It also hides the station board's "+1" (a time on the next date), which
 * the board has on the rows past London's midnight: a stack seeded in the last
 * hour or so of the day has some, and each is a few pixels of width the
 * masked time and status cells then take from their columns, so the shot
 * differed from the baseline's by the whole table's layout. The board's own
 * "+1" is covered by station-board.spec.ts and the 320px reflow check on the
 * seed's Midnightfield. */
const NO_MOTION_CSS = `*, *::before, *::after {
  transition: none !important;
  animation: none !important;
  caret-color: transparent !important;
}
#board [class*="nextDay"] {
  display: none !important;
}`;

function sessionCookie(value: string) {
  const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
  return {
    name: 'distant_signal_session',
    value,
    domain: base.hostname,
    path: '/',
    expires: -1,
    httpOnly: true,
    secure: base.protocol === 'https:',
    sameSite: 'Lax' as const,
  };
}

/** A planned route across Manchester for the tram itinerary shots: a
 * train into MAN, a walk to Piccadilly's tram stop, the tram (or its
 * replacement bus) to Victoria, a walk to MCV and a train on. `GET
 * /Trips/plan` is answered here, so the shots need no tram timetable in the
 * seed, and the replacement bus needs no closure. */
function tramPlan(ride: 'tram' | 'replacementBus'): TripPlanResponse {
  const train = (
    trainUid: string,
    originCrs: string,
    destinationCrs: string,
    dep: string,
    arr: string,
  ): TripPlanLeg => ({
    kind: 'train',
    trainUid,
    serviceDate: '2026-09-17',
    originCrs,
    destinationCrs,
    scheduledDeparture: dep,
    scheduledArrival: arr,
    departureDayOffset: 0,
    arrivalDayOffset: 0,
    workingDeparture: dep,
    workingArrival: arr,
    workingDepartureDayOffset: 0,
    workingArrivalDayOffset: 0,
    bookedDeparturePlatform: null,
    bookedArrivalPlatform: null,
    publicDeparture: dep,
    publicArrival: arr,
    publicDepartureDayOffset: 0,
    publicArrivalDayOffset: 0,
    operator: null,
    headcode: null,
    serviceMode: 'train',
    liveTracking: true,
  });
  const walk = (
    originCrs: string | null,
    destinationCrs: string | null,
    stop: { id: string; name: string },
    towardsStop: boolean,
  ) => ({
    kind: 'transfer' as const,
    mode: 'WALK',
    originCrs,
    destinationCrs,
    minutes: 6,
    transitWalk: { network: 'metrolink', stop, towardsStop, walkMinutes: 4, estimated: true },
  });
  const piccadilly = { id: '9400ZZMAPIC', name: 'Piccadilly' };
  const victoria = { id: '9400ZZMAVIC', name: 'Victoria' };
  const transit: TripPlanTransitLeg = {
    kind: 'transit',
    network: 'metrolink',
    serviceMode: ride,
    liveTracking: false,
    realtime: false,
    serviceDate: '2026-09-17',
    scheduledDeparture: ride === 'tram' ? '07:44:00' : '07:45:00',
    scheduledArrival: ride === 'tram' ? '07:52:00' : '08:01:00',
    departureDayOffset: 0,
    arrivalDayOffset: 0,
    line: ride === 'tram' ? { id: 'metrolink:blue', name: 'Blue Line', colour: '#1f6fb5' } : null,
    headsign: ride === 'tram' ? 'Bury' : 'Victoria',
    originCrs: null,
    destinationCrs: null,
    originStop: { ...piccadilly, platform: ride === 'tram' ? 'To Bury' : null },
    destinationStop: { ...victoria, platform: null },
    ...(ride === 'tram' ? { headwayMinutes: 6 } : {}),
    notices:
      ride === 'tram'
        ? [
            {
              kind: 'disruption',
              lineId: 'metrolink:blue',
              severity: 9,
              description: 'Minor Delays',
              message: 'Disruption reported on the Blue Line',
              reason: 'Delays between Piccadilly and Eccles',
            },
          ]
        : [],
  };
  const itinerary: TripPlanItinerary = {
    accessChangeCount: 0,
    continuesPreviousTrain: false,
    legs: [
      train('E2EVT1', 'SPT', 'MAN', '07:00:00', '07:30:00'),
      walk('MAN', null, piccadilly, true),
      transit,
      walk(null, 'MCV', victoria, false),
      train('E2EVT2', 'MCV', 'LDS', '08:10:00', '09:00:00'),
    ],
    changeCount: 2,
    totalDurationMinutes: 120,
    scheduledOnly: true,
  };
  return {
    results: 'fastest',
    maxChanges: 2,
    arriveBy: null,
    departAfter: null,
    serviceDates: ['2026-09-17'],
    avoid: [],
    avoidStop: [],
    avoidChange: [],
    via: [],
    stationGroups: {},
    operator: [],
    avoidOperator: [],
    preferOperator: [],
    operatorGroups: {},
    operatorsNotRunning: [],
    segments: [
      {
        originCrs: 'SPT',
        destinationCrs: 'LDS',
        itineraries: [itinerary],
        cappedByMaxChanges: false,
        departAfter: null,
        arriveBy: null,
        noResultReason: null,
      },
    ],
    journeys: [],
    transitNotices: [],
    provisional: false,
    provisionalFrom: '2099-01-01',
  };
}

/** The sheet's other ways to a missed train, as `GET .../alternatives`
 * answers them, with fixed times so the sheet's text never moves: two
 * trains from the seed's fixture stations. `arrived` says whether the leg's
 * train reached its destination (the soft confirm asks first). */
function missedAlternatives(arrived: boolean): Api.SuggestionSet {
  const train = (uid: string, dep: string, arr: string): Extract<Api.ReplanSuggestionLeg, { kind: 'train' }> => ({
    kind: 'train',
    trainUid: uid,
    serviceDate: '2026-09-17',
    originCrs: 'ZXA',
    originName: 'Fixture Hollow',
    destinationCrs: 'ZXB',
    destinationName: 'Fixture Wharf',
    departure: dep,
    arrival: arr,
    scheduledDeparture: dep,
    scheduledArrival: arr,
    operator: 'SW',
    operatorName: 'South Western Railway',
    platform: null,
    cancelled: false,
  });
  const suggestion = (
    id: string,
    uid: string,
    dep: string,
    arr: string,
    extra: Partial<Api.ReplanSuggestion>,
  ): Api.ReplanSuggestion => ({
    id,
    departure: dep,
    arrival: arr,
    changeCount: 0,
    delayMinutes: null,
    throughLegId: 17,
    throughLegPublicId: testLegId(17),
    rejoinsLegId: null,
    rejoinsLegPublicId: null,
    legs: [train(uid, dep, arr)],
    cost: 10,
    fit: null,
    fitLabel: null,
    fitReason: null,
    picks: [],
    pickLabels: [],
    card: true,
    ...extra,
  });
  return {
    generatedAt: '2026-09-17T09:50:00Z',
    fingerprint: '',
    fromLegId: 17,
    fromLegPublicId: testLegId(17),
    originCrs: 'ZXA',
    originName: 'Fixture Hollow',
    destinationCrs: 'ZXB',
    destinationName: 'Fixture Wharf',
    departAfter: '2026-09-17T09:50:00Z',
    bookedArrival: null,
    hint: "Ask station staff if there are any. If you have an Advance ticket, you'll likely need a new one. Check before you board.",
    trigger: {
      legId: 17,
      legPublicId: testLegId(17),
      departure: '2026-09-17T09:35:00Z',
      originName: 'Fixture Hollow',
      destinationName: 'Fixture Wharf',
      trainDestinationName: 'Fixture Wharf',
    },
    suggestions: [
      suggestion('s1', 'E2EMS2', '2026-09-17T10:05:00Z', '2026-09-17T10:20:00Z', {
        picks: ['recommended', 'fastest'],
        pickLabels: ['Recommended', 'Fastest'],
      }),
      suggestion('s2', 'E2EMS3', '2026-09-17T11:05:00Z', '2026-09-17T11:20:00Z', {}),
    ],
    stale: false,
    leg: { departed: true, arrived },
  };
}

/** Opens the missed-train sheet on the seed's finished leg, with the api's
 * answer to its load fixed: `alternatives` for the other ways, or a refusal.
 * The page behind is the real one; only the sheet is shot. */
async function openMissedSheet(
  page: Page,
  answer: { alternatives: Api.SuggestionSet } | { refusal: string },
): Promise<void> {
  await page.route('**/api/Journeys/*/legs/*/alternatives?*', (route) =>
    'alternatives' in answer
      ? route.fulfill({ json: answer.alternatives })
      : route.fulfill({ status: 409, contentType: 'text/plain; charset=utf-8', body: answer.refusal }),
  );
  await page.clock.setFixedTime(FIXED_NOW);
  await page.goto(`/journeys/${MISSED_JOURNEY}`, { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: NO_MOTION_CSS });
  await page.evaluate(() => document.fonts.ready);
  // "I missed this train" under the fixed (past) clock, "I missed this one"
  // under the real one: either opens the same sheet.
  await page
    .locator('#main-content')
    .getByRole('button', { name: /^I missed this (train|one)$/ })
    .click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

/** A page of the seed's groups, logged in as `fixture-miss`, with the
 * button's dialog open. */
async function openGroupDialog(page: Page, path: string, button: string, title: string): Promise<void> {
  await page.clock.setFixedTime(FIXED_NOW);
  await page.goto(path, { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: NO_MOTION_CSS });
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('button', { name: button }).click();
  await expect(page.getByRole('dialog', { name: title })).toBeVisible();
}

/** Two pages of a plain search's departures, one of each thing a card can say:
 * direct and on time, a slower direct train it overtakes, a change with a
 * late train, a cancelled train, and two changes after a walk. */
function departuresPlan(): TripPlanResponse {
  const live = (fields: Partial<Api.LegLive>): Api.LegLive => ({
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
  const train = (
    from: string,
    to: string,
    dep: string,
    arr: string,
    operator: string,
    state?: Api.LegLive,
    platforms: [departs: string, arrives: string] | null = null,
  ) => ({
    ...(tramPlan('tram').segments[0]!.itineraries[0]!.legs[0] as Extract<TripPlanLeg, { kind: 'train' }>),
    trainUid: `V${dep.replace(':', '')}${from}`,
    originCrs: from,
    destinationCrs: to,
    scheduledDeparture: `${dep}:00`,
    scheduledArrival: `${arr}:00`,
    publicDeparture: `${dep}:00`,
    publicArrival: `${arr}:00`,
    operator,
    bookedDeparturePlatform: platforms?.[0] ?? null,
    bookedArrivalPlatform: platforms?.[1] ?? null,
    ...(state && { live: state }),
  });
  const walk = { kind: 'transfer' as const, mode: 'WALK', originCrs: 'SPT', destinationCrs: 'MAN', minutes: 14 };
  const options: [departs: string, arrives: string, minutes: number, changes: number, legs: TripPlanLeg[]][] = [
    ['07:05', '08:52', 107, 0, [train('SPT', 'LDS', '07:05', '08:52', 'NT', live({}), ['3', '9'])]],
    ['07:12', '08:29', 77, 0, [train('SPT', 'LDS', '07:12', '08:29', 'TP', live({ platform: '4' }), ['2', '16'])]],
    [
      '07:36',
      '08:54',
      78,
      1,
      [
        train(
          'SPT',
          'MAN',
          '07:30',
          '07:41',
          'NT',
          live({ status: 'Late', delayMinutes: 6, arrivalDelayMinutes: 6, reason: 'a points failure' }),
          ['2', '5'],
        ),
        train('MAN', 'LDS', '07:55', '08:54', 'TP', live({}), ['14', '16']),
      ],
    ],
    [
      '07:42',
      '08:59',
      77,
      0,
      [
        train(
          'SPT',
          'LDS',
          '07:42',
          '08:59',
          'TP',
          live({
            status: 'Cancelled',
            cancelled: true,
            delayMinutes: null,
            arrivalDelayMinutes: null,
            reason: 'a shortage of train crew',
          }),
        ),
      ],
    ],
    [
      '07:50',
      '09:48',
      118,
      1,
      [
        walk,
        train('MAN', 'MCV', '08:14', '08:20', 'NT'),
        { ...train('MCV', 'LDS', '08:31', '09:48', 'NT'), serviceMode: 'replacementBus' as const, liveTracking: false },
      ],
    ],
  ];
  return {
    ...tramPlan('tram'),
    count: 3,
    resumeFrom: { time: '07:51:00', dayOffset: 0 },
    segments: [
      {
        ...tramPlan('tram').segments[0]!,
        itineraries: options.map(([, , totalDurationMinutes, changeCount, legs]) => ({
          legs,
          changeCount,
          accessChangeCount: 0,
          totalDurationMinutes,
          continuesPreviousTrain: false,
        })),
      },
    ],
    journeys: options.map(([departs, arrives, totalDurationMinutes, changeCount]) => ({
      changeCount,
      accessChangeCount: 0,
      departure: { time: `${departs}:00`, dayOffset: 0 },
      arrival: { time: `${arrives}:00`, dayOffset: 0 },
      totalDurationMinutes,
    })),
  };
}

/** Two routes named by the plan itself: a change between the two platforms of
 * London St Pancras International, which have a code each, and one at a
 * station with no name. Only Compare options' routes come with labels, as from
 * the api. */
function namedPlan(results: 'fastest' | 'options'): TripPlanResponse {
  const base = departuresPlan();
  const [first] = base.segments[0]!.itineraries[0]!.legs as Extract<TripPlanLeg, { kind: 'train' }>[];
  const train = (from: string, to: string, dep: string, arr: string): TripPlanLeg => ({
    ...first!,
    trainUid: `N${dep.replace(':', '')}${from}`,
    originCrs: from,
    destinationCrs: to,
    scheduledDeparture: `${dep}:00`,
    scheduledArrival: `${arr}:00`,
    publicDeparture: `${dep}:00`,
    publicArrival: `${arr}:00`,
  });
  const walk = { kind: 'transfer' as const, mode: 'WALK', originCrs: 'SPL', destinationCrs: 'STP', minutes: 5 };
  const routes: [departs: string, arrives: string, minutes: number, legs: TripPlanLeg[]][] = [
    ['07:12', '10:20', 188, [train('BTN', 'SPL', '07:12', '08:31'), walk, train('STP', 'LEI', '09:02', '10:20')]],
    ['07:30', '10:55', 205, [train('BTN', 'ZZU', '07:30', '09:05'), train('ZZU', 'LEI', '09:20', '10:55')]],
  ];
  const labels = [[{ kind: 'fastest' as const }], [{ kind: 'alternative' as const, viaCrs: 'ZZU' }]];
  return {
    ...base,
    results,
    stationNames: {
      BTN: 'Brighton',
      LEI: 'Leicester',
      SPL: 'London St Pancras International',
      STP: 'London St Pancras International',
    },
    segments: [
      {
        ...base.segments[0]!,
        originCrs: 'BTN',
        destinationCrs: 'LEI',
        itineraries: routes.map(([, , totalDurationMinutes, legs], i) => ({
          ...base.segments[0]!.itineraries[0]!,
          legs,
          changeCount: 1,
          totalDurationMinutes,
          ...(results === 'options' && { labels: labels[i] }),
        })),
      },
    ],
    journeys: routes.map(([departs, arrives, totalDurationMinutes]) => ({
      changeCount: 1,
      accessChangeCount: 0,
      departure: { time: `${departs}:00`, dayOffset: 0 },
      arrival: { time: `${arrives}:00`, dayOffset: 0 },
      totalDurationMinutes,
    })),
  };
}

/** What the api answers Compare options' `count=5` with: the fastest train,
 * another train company's, a route with a change, and two later departures. */
function comparePlan(): TripPlanResponse {
  const base = departuresPlan();
  const [slow, fast, changing] = base.segments[0]!.itineraries as [
    TripPlanItinerary,
    TripPlanItinerary,
    TripPlanItinerary,
  ];
  /** `fast`'s next train. */
  const later = (uid: string, departs: string, arrives: string): TripPlanItinerary => ({
    ...fast,
    legs: fast.legs.map((leg) =>
      leg.kind === 'train'
        ? {
            ...leg,
            trainUid: uid,
            scheduledDeparture: departs,
            scheduledArrival: arrives,
            publicDeparture: departs,
            publicArrival: arrives,
          }
        : leg,
    ),
  });
  // A company with a long name, as the card and its badge have to fit it.
  const other = {
    ...slow,
    legs: slow.legs.map((leg) => (leg.kind === 'train' ? { ...leg, operator: 'LM' } : leg)),
  };
  type Option = [itinerary: TripPlanItinerary, departs: string, arrives: string, label: Api.OptionLabel];
  const options: Option[] = [
    [fast, '07:12:00', '08:29:00', { kind: 'fastest' }],
    [other, '07:05:00', '08:52:00', { kind: 'otherOperator', operators: ['LM'] }],
    [changing, '07:36:00', '08:54:00', { kind: 'alternative', viaCrs: 'MAN' }],
    [later('E2ECO4', '07:42:00', '08:59:00'), '07:42:00', '08:59:00', { kind: 'laterTrain' }],
    [later('E2ECO5', '08:12:00', '09:29:00'), '08:12:00', '09:29:00', { kind: 'laterTrain' }],
  ];
  const { resumeFrom: _resumeFrom, ...plan } = base;
  return {
    ...plan,
    results: 'options',
    count: 5,
    segments: [
      {
        ...base.segments[0]!,
        itineraries: options.map(([itinerary, , , label]) => ({ ...itinerary, labels: [label] })),
      },
    ],
    journeys: options.map(([itinerary, departs, arrives, label]) => ({
      changeCount: itinerary.changeCount,
      accessChangeCount: 0,
      departure: { time: departs, dayOffset: 0 },
      arrival: { time: arrives, dayOffset: 0 },
      totalDurationMinutes: itinerary.totalDurationMinutes,
      labels: [label],
    })),
  };
}

/** `plan` with only its journeys `from` to `to`. */
const slicePlan = (plan: TripPlanResponse, from: number, to: number): TripPlanResponse => ({
  ...plan,
  count: 3,
  segments: plan.segments.map((segment) => ({ ...segment, itineraries: segment.itineraries.slice(from, to) })),
  journeys: plan.journeys.slice(from, to),
});

/** Names the operators of `comparePlan` in the catalogue that the page's data
 * (`__next_f`) comes with. The seed names none of them, as /operators would list
 * any it did. Edited in the browser: `route.fetch` can't reach the site from
 * the container of scripts/visual-tests.py. */
async function nameOperators(page: Page) {
  const named: PlannerOperatorCatalogue['operators'] = [
    { code: 'LM', name: 'London Northwestern Railway' },
    { code: 'NT', name: 'Northern' },
    { code: 'TP', name: 'TransPennine Express' },
  ];
  await page.addInitScript(
    (entries) => {
      const withNames = (chunk: unknown): unknown =>
        Array.isArray(chunk)
          ? chunk.map((part: unknown) =>
              typeof part === 'string'
                ? part.replace(/"planOperators":\{.*?"operators":\[/s, (start) => `${start}${entries},`)
                : part,
            )
          : chunk;
      const data: unknown[] = [];
      // Next puts its own `push` in place once it has loaded.
      let push: (...chunks: unknown[]) => number = Array.prototype.push;
      Object.defineProperty(data, 'push', {
        get:
          () =>
          (...chunks: unknown[]) =>
            push.apply(data, chunks.map(withNames)),
        set: (next: typeof push) => {
          push = next;
        },
      });
      Object.assign(window, { __next_f: data });
    },
    JSON.stringify(named).slice(1, -1),
  );
}

/** Searches from Stockport to Leeds on /plan, answered by each of `answers` in
 * turn. */
async function mockPlan(page: Page, ...answers: TripPlanResponse[]) {
  await page.route('**/api/Trips/plan?*', (route) => route.fulfill({ json: answers.shift() }));
  await page.route('**/api/stations?*', (route) => {
    const code = (new URL(route.request().url()).searchParams.get('q') ?? '').toUpperCase();
    const name = TRAM_PLAN_STATIONS[code];
    return route.fulfill({ json: name ? [{ code, name }] : [] });
  });
  await page.clock.setFixedTime(FIXED_NOW);
  await page.goto(
    `/plan?origin=SPT&destination=LDS&date=2026-09-17&departAfter=07:00&results=${answers[0]!.results === 'options' ? 'options' : 'fastest'}`,
    { waitUntil: 'networkidle' },
  );
  await page.addStyleTag({ content: NO_MOTION_CSS });
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('button', { name: 'Find routes' }).click();
}

/** `departuresPlan`'s results, with the third departure chosen. */
async function showDepartures(page: Page) {
  const plan = departuresPlan();
  await mockPlan(
    page,
    { ...slicePlan(plan, 0, 3), resumeFrom: { time: '07:37:00', dayOffset: 0 } },
    slicePlan(plan, 3, 5),
  );
  const cards = page.locator('[data-plan-entry]');
  await expect(cards).toHaveCount(3);
  await page.getByRole('button', { name: 'Later routes' }).click();
  await expect(cards).toHaveCount(5);
  await expect(cards.nth(2).locator('[data-departure-summary]')).toContainText('Change at Manchester Piccadilly');
  await expect(cards.nth(4).locator('[data-departure-summary]')).toContainText('Board at 08:14');
  // Chosen, so open, with its change; the rest closed.
  await cards.nth(2).getByRole('radio').check({ force: true });
  await expect(cards.nth(2).locator('[data-departure-details]')).toBeVisible();
  await page.mouse.move(0, 0);
  return cards.first().locator('xpath=../..');
}

/** Station names for the tram plan's codes (`getStationNames` searches
 * each code). */
const TRAM_PLAN_STATIONS: Record<string, string> = {
  SPT: 'Stockport',
  MAN: 'Manchester Piccadilly',
  MCV: 'Manchester Victoria',
  LDS: 'Leeds',
};

/** Opens a page with its session and fixed answers, and shoots the
 * whole page as `<file>.png`. */
async function shootPage(page: Page, context: BrowserContext, name: string, path: string, file: string) {
  if (LOGGED_IN_PAGES.has(name)) {
    test.skip(!SESSION_COOKIE, 'E2E_SESSION_COOKIE is unset');
    await context.addCookies([sessionCookie(SESSION_COOKIE!)]);
  }
  if (PRUNED_PAGES.has(name)) {
    test.skip(!SESSION_COOKIE, 'E2E_SESSION_COOKIE is unset (no seeded stack)');
    await context.addCookies([sessionCookie(PRUNED_SESSION_COOKIE)]);
  }
  if (name === 'journeys-cancelled') {
    test.skip(!SESSION_COOKIE, 'E2E_SESSION_COOKIE is unset (no seeded stack)');
    await context.addCookies([sessionCookie(CANCELLED_SESSION_COOKIE)]);
  }
  if (UNPUBLISHED_TIMETABLE_PAGES.has(name)) {
    await page.route('**/api/trains/search?*', (route) =>
      route.fulfill({ status: 404, contentType: 'text/plain', body: 'no timetable published' }),
    );
  }
  // The Lines table drops the api's "no trains today" when it is about
  // another day than the browser's, and the api's day is the real one.
  await page.clock.setFixedTime(name === 'lines' ? new Date() : FIXED_NOW);
  await page.goto(path, { waitUntil: 'networkidle' });
  await page.addStyleTag({ content: NO_MOTION_CSS });
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('h1').first()).toBeVisible();

  await expect(page).toHaveScreenshot(`${file}.png`, {
    fullPage: true,
    animations: 'disabled',
    caret: 'hide',
    mask: volatile(page),
  });
}

// The key pages on a small phone and on a phone on its side, where rows wrap
// and little fits above the fold. Light only: the shots above cover colour.
for (const [width, height] of SMALL_SCREENS) {
  test.describe(`light ${width}x${height}`, () => {
    test.use({ colorScheme: 'light', contextOptions: { reducedMotion: 'reduce' }, viewport: { width, height } });

    test('plan-departures', async ({ page }) => {
      const results = await showDepartures(page);
      await expect(results).toHaveScreenshot(`plan-departures-light-${width}x${height}.png`, {
        animations: 'disabled',
        caret: 'hide',
      });
    });

    for (const [name, path] of SMALL_SCREEN_PAGES) {
      test(name, async ({ page, context }) => {
        await shootPage(page, context, name, path, `${name}-light-${width}x${height}`);
      });
    }
  });
}

for (const scheme of SCHEMES) {
  for (const width of WIDTHS) {
    test.describe(`${scheme} ${width}px`, () => {
      test.use({
        colorScheme: scheme,
        contextOptions: { reducedMotion: 'reduce' },
        viewport: { width, height: width < 600 ? 844 : 900 },
      });

      for (const [name, path] of PAGES) {
        test(name, async ({ page, context }) => {
          await shootPage(page, context, name, path, `${name}-${scheme}-${width}`);
        });
      }

      // Preferences with a pride flag saved: the page and nav stripes, the
      // line under the site name, the sparkles around the wordmark and the
      // picker's preview. Sparkles float, so this relies on the reduced
      // motion above holding them still and visible.
      test('preferences-pride', async ({ page }) => {
        await page.addInitScript(() => {
          localStorage.setItem('pride-mode', 'trans');
        });
        await page.clock.setFixedTime(FIXED_NOW);
        await page.goto('/account/preferences', { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: NO_MOTION_CSS });
        await page.evaluate(() => document.fonts.ready);
        await expect(page.locator('main .prideSparkle')).toHaveCount(3);

        await expect(page).toHaveScreenshot(`preferences-pride-${scheme}-${width}.png`, {
          fullPage: true,
          animations: 'disabled',
          caret: 'hide',
          mask: volatile(page),
        });
      });

      // The /lines search and filters bar (components/ListFilterBar.tsx) in
      // the two states the full-page shot above can't show: stuck to the
      // top after scrolling, and with the filters open (a popover from
      // `sm` up, a bottom sheet below). Viewport shots, not full page: both
      // states are about what is on screen.
      for (const [state, open] of [
        ['lines-scrolled', false],
        ['lines-filters-open', true],
      ] as const) {
        test(state, async ({ page }) => {
          await page.clock.setFixedTime(FIXED_NOW);
          await page.goto('/lines', { waitUntil: 'networkidle' });
          await page.addStyleTag({ content: NO_MOTION_CSS });
          await page.evaluate(() => document.fonts.ready);
          if (open) {
            await page.getByRole('button', { name: 'Filters' }).click();
            await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible();
          } else {
            await page.evaluate(() => window.scrollTo(0, 1200));
            await expect(page.locator('.listFilterBar')).toHaveAttribute('data-stuck', 'true');
          }

          await expect(page).toHaveScreenshot(`${state}-${scheme}-${width}.png`, {
            animations: 'disabled',
            caret: 'hide',
            mask: volatile(page),
          });
        });
      }

      // The /incidents filters panel open (a popover from `sm` up, a bottom
      // sheet below): the tallest panel, with its chip rows and the priority
      // range. Viewport shot, as for /lines.
      test('incidents-filters-open', async ({ page }) => {
        await page.clock.setFixedTime(FIXED_NOW);
        await page.goto('/incidents', { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: NO_MOTION_CSS });
        await page.evaluate(() => document.fonts.ready);
        await page.getByRole('button', { name: 'Filters' }).click();
        await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible();

        // No mask: the only clock-dependent text, the incidents' timestamps,
        // is under the panel at both widths, and masks are painted on top.
        await expect(page).toHaveScreenshot(`incidents-filters-open-${scheme}-${width}.png`, {
          animations: 'disabled',
          caret: 'hide',
        });
      });

      // A planned route with a tram leg, and one with a replacement bus
      // (transit trip planning §11.3): the itinerary card alone.
      for (const ride of ['tram', 'replacementBus'] as const) {
        const shot = ride === 'tram' ? 'plan-tram' : 'plan-replacement-bus';
        test(shot, async ({ page }) => {
          await page.route('**/api/Trips/plan?*', (route) => route.fulfill({ json: tramPlan(ride) }));
          await page.route('**/api/stations?*', (route) => {
            const code = (new URL(route.request().url()).searchParams.get('q') ?? '').toUpperCase();
            const name = TRAM_PLAN_STATIONS[code];
            return route.fulfill({ json: name ? [{ code, name }] : [] });
          });
          await page.clock.setFixedTime(FIXED_NOW);
          await page.goto('/plan?origin=SPT&destination=LDS&date=2026-09-17&departAfter=07:00', {
            waitUntil: 'networkidle',
          });
          await page.addStyleTag({ content: NO_MOTION_CSS });
          await page.evaluate(() => document.fonts.ready);
          await page.getByRole('button', { name: 'Find routes' }).click();
          const card = page.locator('[data-plan-entry]').first();
          await expect(card.getByText('Scheduled times, not live')).toBeVisible();
          await expect(card.getByText('Manchester Piccadilly', { exact: true }).first()).toBeVisible();
          await page.mouse.move(0, 0);

          await expect(card).toHaveScreenshot(`${shot}-${scheme}-${width}.png`, {
            animations: 'disabled',
            caret: 'hide',
          });
        });
      }

      // Two pages of a plain search's departures, the third chosen.
      test('plan-departures', async ({ page }) => {
        const results = await showDepartures(page);
        await expect(results).toHaveScreenshot(`plan-departures-${scheme}-${width}.png`, {
          animations: 'disabled',
          caret: 'hide',
        });
      });

      // The names a plan comes with, on the cards with both open, and in
      // Compare options.
      for (const results of ['fastest', 'options'] as const) {
        const shot = results === 'fastest' ? 'plan-station-names' : 'plan-station-names-options';
        test(shot, async ({ page }) => {
          await mockPlan(page, namedPlan(results));
          const cards = page.locator('[data-plan-entry]');
          await expect(cards).toHaveCount(2);
          if (results === 'fastest')
            await cards
              .nth(1)
              .getByRole('button', { name: /^Details/ })
              .click();
          await cards.nth(0).getByRole('radio').check({ force: true });
          await page.mouse.move(0, 0);
          await expect(cards.first().locator('xpath=../..')).toHaveScreenshot(`${shot}-${scheme}-${width}.png`, {
            animations: 'disabled',
            caret: 'hide',
          });
        });
      }

      // "Compare options": three routes that differ, the first chosen and the
      // third with its Details open, then two later departures.
      test('plan-options', async ({ page }) => {
        await nameOperators(page);
        await mockPlan(page, comparePlan());
        const cards = page.locator('[data-plan-entry]');
        await expect(cards).toHaveCount(5);
        const later = page.locator('[data-apart-trains]');
        await expect(later.getByRole('heading', { name: 'Later departures' })).toBeVisible();
        await expect(cards.nth(1).getByText('With London Northwestern Railway')).toBeVisible();
        await expect(cards.nth(2).getByText('Via Manchester Piccadilly')).toBeVisible();
        await cards
          .nth(2)
          .getByRole('button', { name: /^Details/ })
          .click();
        await cards.nth(0).getByRole('radio').check({ force: true });
        await page.mouse.move(0, 0);
        await expect(cards.first().locator('xpath=../..')).toHaveScreenshot(`plan-options-${scheme}-${width}.png`, {
          animations: 'disabled',
          caret: 'hide',
        });
      });

      // The /stations "Use my location" results
      // (app/stations/NearbyStationList.tsx), which only exist after the
      // click. The location is mocked and so is the lookup, with five
      // stations (the seed has two with coordinates) so a long name wraps
      // at 390px. A shot of the results block alone.
      test('stations-nearby', async ({ page, context }) => {
        await context.grantPermissions(['geolocation']);
        await context.setGeolocation({ latitude: 51.53, longitude: -0.13 });
        await page.route('**/api/stations/nearby?*', (route) =>
          route.fulfill({
            json: [
              { code: 'EUS', name: 'London Euston', distanceKm: 0.32 },
              { code: 'KGX', name: 'London Kings Cross', distanceKm: 0.44 },
              { code: 'STP', name: 'London St Pancras International', distanceKm: 0.51 },
              { code: 'ZFD', name: 'Farringdon', distanceKm: 1.62 },
              { code: 'MYB', name: 'London Marylebone', distanceKm: 12.04 },
            ] satisfies Api.NearbyStation[],
          }),
        );
        await page.clock.setFixedTime(FIXED_NOW);
        await page.goto('/stations', { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: NO_MOTION_CSS });
        await page.evaluate(() => document.fonts.ready);
        await page.getByRole('button', { name: 'Use my location' }).click();
        const list = page.getByRole('list', { name: 'Nearest stations' });
        await expect(list.getByRole('link')).toHaveCount(5);
        // The mouse rests on nothing, so no row is in its hover state.
        await page.mouse.move(0, 0);

        await expect(list.locator('xpath=..')).toHaveScreenshot(`stations-nearby-${scheme}-${width}.png`, {
          animations: 'disabled',
          caret: 'hide',
        });
      });

      // The station field's dropdown on a search that finds stops with no
      // National Rail station: the Metro, Underground and Bus badges (the
      // seed's Embermead, Emberquay and Emberburn). The dropdown alone.
      test('station-field-modes', async ({ page }) => {
        await page.clock.setFixedTime(FIXED_NOW);
        await page.goto('/stations', { waitUntil: 'networkidle' });
        await page.addStyleTag({ content: NO_MOTION_CSS });
        await page.evaluate(() => document.fonts.ready);
        const options = page.getByRole('listbox', { name: 'Station name or code' }).getByRole('option');
        // Typed once the field is live: text typed before hydration is lost.
        await expect(async () => {
          await page.getByRole('combobox', { name: 'Station name or code' }).fill('ember');
          await expect(options).toHaveCount(3, { timeout: 2_000 });
        }).toPass();
        await page.mouse.move(0, 0);

        await expect(page.getByRole('listbox', { name: 'Station name or code' }).locator('xpath=..')).toHaveScreenshot(
          `station-field-modes-${scheme}-${width}.png`,
          { animations: 'disabled', caret: 'hide' },
        );
      });

      // The missed-train sheet (DS-534, the missed-train redesign) and the
      // owner's leave and delete dialogs, as logged-in dialog shots. The
      // sheet's load is answered here with fixed trains and times (the real
      // ones follow the server's clock); the dialog alone is shot, so the
      // page behind it, which does, stays out. Nothing is taken or deleted.
      const MISSED_SHEETS: [name: string, run: (page: Page) => Promise<void>][] = [
        [
          // The train ran to its destination: asked once whether they got on.
          'missed-sheet-confirm',
          async (page) => {
            await openMissedSheet(page, { alternatives: missedAlternatives(true) });
            await expect(page.getByText('This train has already reached Fixture Wharf.')).toBeVisible();
          },
        ],
        [
          // The other ways, with where the search starts.
          'missed-sheet-list',
          async (page) => {
            await openMissedSheet(page, { alternatives: missedAlternatives(false) });
            await expect(page.getByText('Searching from Fixture Hollow')).toBeVisible();
          },
        ],
        [
          'missed-sheet-chooser',
          async (page) => {
            await openMissedSheet(page, { alternatives: missedAlternatives(false) });
            await page.getByRole('button', { name: "I'm somewhere else" }).click();
            await expect(page.getByRole('combobox', { name: "Station you're at" })).toBeVisible();
          },
        ],
        [
          'missed-sheet-window-closed',
          async (page) => {
            await openMissedSheet(page, { refusal: "It's too late to change this journey." });
            await expect(page.getByRole('link', { name: 'Plan a journey' })).toBeVisible();
          },
        ],
        [
          // After taking a train: the plan is saved and Undo is offered.
          'missed-sheet-taken',
          async (page) => {
            await page.route('**/api/Journeys/*/legs/*/replace', (route) =>
              route.fulfill({
                json: {
                  journeyId: 900401,
                  journeyPublicId: MISSED_JOURNEY,
                  revisionNo: 2,
                  newLegIds: [18],
                  newLegPublicIds: [testLegId(18)],
                  undoRevisionNo: 1,
                } satisfies Api.ReplaceResponse,
              }),
            );
            await openMissedSheet(page, { alternatives: missedAlternatives(false) });
            await page
              .getByRole('button', { name: /^Take this one/ })
              .first()
              .click();
            await expect(page.getByText('You can undo this until your new train leaves.')).toBeVisible();
          },
        ],
      ];
      for (const [name, run] of MISSED_SHEETS) {
        test(name, async ({ page, context }) => {
          test.skip(!SESSION_COOKIE, 'E2E_SESSION_COOKIE is unset (no seeded stack)');
          await context.addCookies([sessionCookie(MISS_SESSION_COOKIE)]);
          await run(page);
          await page.mouse.move(0, 0);
          await expect(page.getByRole('dialog')).toHaveScreenshot(`${name}-${scheme}-${width}.png`, {
            animations: 'disabled',
            caret: 'hide',
          });
        });
      }

      const GROUP_DIALOGS: [name: string, path: string, button: string, title: string][] = [
        // The sole owner leaving a group is deleting it.
        ['group-leave-sole-owner', `/groups/${SOLO_GROUP}`, 'Leave group', 'Delete this group?'],
        // An owner leaving a group with another member: who takes over.
        ['group-leave-owner', `/groups/${PAIR_GROUP}`, 'Leave group', 'Leave this group?'],
        ['group-delete', `/groups/${PAIR_GROUP}`, 'Delete group', 'Delete Fixture Pair?'],
      ];
      for (const [name, path, button, title] of GROUP_DIALOGS) {
        test(name, async ({ page, context }) => {
          test.skip(!SESSION_COOKIE, 'E2E_SESSION_COOKIE is unset (no seeded stack)');
          await context.addCookies([sessionCookie(MISS_SESSION_COOKIE)]);
          await openGroupDialog(page, path, button, title);
          await page.mouse.move(0, 0);
          await expect(page.getByRole('dialog', { name: title })).toHaveScreenshot(`${name}-${scheme}-${width}.png`, {
            animations: 'disabled',
            caret: 'hide',
          });
        });
      }
    });
  }
}
