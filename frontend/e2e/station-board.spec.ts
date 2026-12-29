import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { scanPageBothSchemes, waitUntilHydrated } from './a11y-helpers';

// The station board on the seed's Boardfield (seed.sql, "The station board"):
// the departures and arrivals boards the api serves with STATION_BOARD_ENABLED,
// every platform and status state, the Departures/Arrivals switch, the operator
// picker, and the folded sections under the board.
//
// Needs the api started with STATION_BOARD_ENABLED=true and that seed, as CI's
// e2e job has them (it sets E2E_BOARD_STATION_CRS). With the variable set, an
// api that serves no board FAILS these tests: a board that is silently off
// would otherwise skip every one of them and leave the page uncovered. With it
// unset they skip against an api without the board.
//
// The seed's rows are timed from the seeding, so the times are never written
// here: a row's times are checked against what the api answers for it, and its
// places, platforms, operators and status words against the seed.
//
// Not covered here: a platformStatus this build does not know. The page is
// rendered by the frontend server, which the browser cannot stand a stub
// between and the api, so that case (it crashed the page once) is covered by
// lib/stationBoard.test.ts and components/StationBoard.test.tsx; the seed's
// "likely" rows run the same server render against the real api.

const CRS = process.env.E2E_BOARD_STATION_CRS ?? 'ZBD';
const NAME = 'Boardfield';
const BOARD_REQUIRED = process.env.E2E_BOARD_STATION_CRS !== undefined;

type Kind = 'departures' | 'arrivals';

interface ApiRow {
  uid: string;
  serviceDate: string;
  scheduled: string;
  expected: string | null;
  platform: string | null;
  platformStatus: string;
  platformBasis?: string | null;
  status: string;
  isCancelled: boolean;
  cancelReason: string | null;
  operator: string | null;
  originName?: string | null;
  destinationName?: string | null;
}

interface ApiBoard {
  name: string | null;
  departures: ApiRow[];
  arrivals?: ApiRow[];
}

async function apiBoard(request: APIRequestContext, kind: Kind, operator?: string) {
  const params = new URLSearchParams({ limit: '10' });
  if (kind === 'arrivals') params.set('board', 'arrivals');
  if (operator !== undefined) params.set('operator', operator);
  return request.get(`/api/stations/${CRS}/board?${params.toString()}`);
}

async function boardRows(request: APIRequestContext, kind: Kind): Promise<ApiRow[]> {
  const response = await apiBoard(request, kind);
  expect(response.status(), 'the api serves the station board').toBe(200);
  const body = (await response.json()) as ApiBoard;
  return kind === 'arrivals' ? (body.arrivals ?? []) : body.departures;
}

test.beforeEach(async ({ request }) => {
  const response = await apiBoard(request, 'departures');
  if (BOARD_REQUIRED) {
    expect(response.status(), 'the api answers the seed station board (STATION_BOARD_ENABLED, seed.sql)').toBe(200);
  } else {
    test.skip(response.status() !== 200, 'the api serves no station board');
  }
});

const COLUMNS = { time: 0, place: 1, operator: 2, platform: 3, status: 4 } as const;

function boardRowsOf(page: Page): Locator {
  return page.locator('#board tbody tr');
}

function cellOf(row: Locator, column: keyof typeof COLUMNS): Locator {
  return row.locator('td').nth(COLUMNS[column]);
}

/** What one row must show. `platform` is the words a screen reader gets, and
 * `note` the qualifier shown beside the platform (none for a confirmed one). */
interface Want {
  uid: string;
  place: string;
  operator: 'SW' | 'SN';
  platform: string;
  note: 'expected' | 'likely' | 'possible' | 'booked' | null;
  status: RegExp;
  tone: 'good' | 'neutral' | 'mild' | 'late' | 'severe';
  api: { platformStatus: string; platformBasis: string | null; status: string };
}

const DEPARTURES: Want[] = [
  {
    uid: 'E2EBD01',
    place: 'Boardwick',
    operator: 'SW',
    platform: 'Platform 4',
    note: null,
    status: /On time/,
    tone: 'good',
    api: { platformStatus: 'confirmed', platformBasis: null, status: 'onTime' },
  },
  {
    uid: 'E2EBD02',
    place: 'Chart Harbour',
    operator: 'SN',
    platform: 'Platform 5, expected',
    note: 'expected',
    status: /Exp \d\d:\d\d.*Expected \d\d:\d\d.*, 4 minutes late/,
    tone: 'mild',
    api: { platformStatus: 'expected', platformBasis: null, status: 'delayed' },
  },
  {
    uid: 'E2EBD03',
    place: 'Dunmere',
    operator: 'SW',
    platform: 'Platform 7, likely',
    note: 'likely',
    status: /Exp \d\d:\d\d.*Expected \d\d:\d\d.*, 12 minutes late/,
    tone: 'late',
    api: { platformStatus: 'likely', platformBasis: 'inbound', status: 'delayed' },
  },
  {
    uid: 'E2EBD04',
    place: 'Boardwick',
    operator: 'SN',
    platform: 'Platform 2, booked',
    note: 'booked',
    status: /Exp \d\d:\d\d.*Expected \d\d:\d\d.*, 35 minutes late.*35 min late/,
    tone: 'severe',
    api: { platformStatus: 'booked', platformBasis: null, status: 'delayed' },
  },
  {
    uid: 'E2EBD05',
    place: 'Chart Harbour',
    operator: 'SW',
    platform: 'No platform information',
    note: null,
    status: /Cancelled/,
    tone: 'severe',
    api: { platformStatus: 'none', platformBasis: null, status: 'cancelled' },
  },
  {
    uid: 'E2EBD06',
    place: 'Dunmere',
    operator: 'SN',
    platform: 'Platform 3B, likely',
    note: 'likely',
    status: /On time/,
    tone: 'good',
    api: { platformStatus: 'likely', platformBasis: 'booked', status: 'onTime' },
  },
  {
    uid: 'E2EBD07',
    place: 'Boardwick',
    operator: 'SW',
    platform: 'To be announced',
    note: null,
    status: /Booked/,
    tone: 'neutral',
    api: { platformStatus: 'toBeAnnounced', platformBasis: null, status: 'booked' },
  },
  {
    uid: 'E2EBD08',
    place: 'Chart Harbour',
    operator: 'SN',
    platform: 'No platform information',
    note: null,
    status: /Booked/,
    tone: 'neutral',
    api: { platformStatus: 'none', platformBasis: null, status: 'booked' },
  },
  {
    uid: 'E2EBD09',
    place: 'Dunmere',
    operator: 'SW',
    platform: 'Platform 8, expected',
    note: 'expected',
    status: /Delayed/,
    tone: 'mild',
    api: { platformStatus: 'expected', platformBasis: null, status: 'delayed' },
  },
];

const ARRIVALS: Want[] = [
  {
    uid: 'E2EBA01',
    place: 'Boardwick',
    operator: 'SW',
    platform: 'Platform 3',
    note: null,
    status: /On time/,
    tone: 'good',
    api: { platformStatus: 'confirmed', platformBasis: null, status: 'onTime' },
  },
  {
    uid: 'E2EBA02',
    place: 'Chart Harbour',
    operator: 'SN',
    platform: 'Platform 2, expected',
    note: 'expected',
    status: /Exp \d\d:\d\d.*Expected \d\d:\d\d.*, 6 minutes late/,
    tone: 'mild',
    api: { platformStatus: 'expected', platformBasis: null, status: 'delayed' },
  },
  {
    uid: 'E2EBA03',
    place: 'Boardwick',
    operator: 'SN',
    platform: 'No platform information',
    note: null,
    status: /Cancelled/,
    tone: 'severe',
    api: { platformStatus: 'none', platformBasis: null, status: 'cancelled' },
  },
  {
    uid: 'E2EBA04',
    place: 'Dunmere',
    operator: 'SW',
    platform: 'Platform 5, booked',
    note: 'booked',
    status: /Exp \d\d:\d\d.*Expected \d\d:\d\d.*, 20 minutes late.*20 min late/,
    tone: 'late',
    api: { platformStatus: 'booked', platformBasis: null, status: 'delayed' },
  },
  {
    uid: 'E2EBA05',
    place: 'Chart Harbour',
    operator: 'SN',
    platform: 'No platform information',
    note: null,
    status: /Booked/,
    tone: 'neutral',
    api: { platformStatus: 'none', platformBasis: null, status: 'booked' },
  },
  {
    uid: 'E2EBA06',
    place: 'Boardwick',
    operator: 'SW',
    platform: 'Platform 1, possible',
    note: 'possible',
    status: /On time/,
    tone: 'good',
    api: { platformStatus: 'likely', platformBasis: 'booked', status: 'onTime' },
  },
  {
    uid: 'E2EBA07',
    place: 'Dunmere',
    operator: 'SN',
    platform: 'To be announced',
    note: null,
    status: /Exp \d\d:\d\d.*Expected \d\d:\d\d.*, 31 minutes late.*31 min late/,
    tone: 'severe',
    api: { platformStatus: 'toBeAnnounced', platformBasis: null, status: 'delayed' },
  },
];

async function expectRows(page: Page, request: APIRequestContext, kind: Kind, wants: Want[]) {
  const apiRows = await boardRows(request, kind);
  // The api's own word for each row, so a seed that stops producing a state
  // fails here with the state named, not as a vague missing word.
  expect(
    apiRows.map((r) => [r.uid, r.platformStatus, r.platformBasis ?? null, r.status]),
    'the api board for the seed',
  ).toEqual(wants.map((w) => [w.uid, w.api.platformStatus, w.api.platformBasis, w.api.status]));

  const rows = boardRowsOf(page);
  await expect(rows).toHaveCount(wants.length);
  for (const [index, want] of wants.entries()) {
    const row = rows.nth(index);
    const api = apiRows[index]!;
    await expect(cellOf(row, 'time'), `${want.uid} time`).toContainText(api.scheduled);
    await expect(cellOf(row, 'place'), `${want.uid} place`).toContainText(want.place);
    await expect(cellOf(row, 'operator'), `${want.uid} operator`).toHaveText(`Operator ${want.operator}`);
    await expect(cellOf(row, 'platform'), `${want.uid} platform`).toContainText(want.platform);
    const status = cellOf(row, 'status');
    await expect(status, `${want.uid} status`).toContainText(want.status);
    await expect(status.locator('[data-tone]'), `${want.uid} tone`).toHaveAttribute('data-tone', want.tone);
    if (api.expected !== null && want.status.source.startsWith('Exp ')) {
      await expect(status, `${want.uid} expected time`).toContainText(`Exp ${api.expected}`);
    }
    if (api.isCancelled) {
      // The reason, when Darwin gave a known code.
      if (api.cancelReason !== null) await expect(status).toContainText(api.cancelReason);
      await expect(cellOf(row, 'time').locator('span').first(), 'a cancelled time is struck through').toHaveCSS(
        'text-decoration-line',
        'line-through',
      );
    }
    // The qualifier is a word on the page, not only in the spoken text.
    if (want.note !== null) {
      await expect(
        cellOf(row, 'platform').getByText(want.note, { exact: true }),
        `${want.uid} qualifier`,
      ).toBeVisible();
    }
  }
}

test.describe('the departures board', () => {
  test('shows every platform and status state', async ({ page, request }) => {
    const response = await page.goto(`/stations/${CRS}`);
    expect(response?.status()).toBe(200);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(`${NAME} (${CRS})`);
    await expect(page.getByRole('heading', { level: 2, name: `Departures from ${NAME}` })).toBeVisible();
    await expectRows(page, request, 'departures', DEPARTURES);
  });

  test('shows no live-data note while the feed is flowing', async ({ page, request }) => {
    // The api's STATION_BOARD_LIVE_STALE_NOTE is the api's own setting, so the
    // seeded stack cannot turn the note on: the note's text and as-of time are
    // covered by components/LiveDataNote.test.tsx. This checks the field the
    // api serves and that the page shows no note while it is true.
    const response = await apiBoard(request, 'departures');
    const body = (await response.json()) as { liveDataAvailable: boolean };
    expect(body.liveDataAvailable).toBe(true);
    await page.goto(`/stations/${CRS}`);
    await expect(page.locator('#board')).toBeVisible();
    await expect(page.locator('[data-live-data-note]')).toHaveCount(0);
  });

  test('has the columns, the update time and the credit', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    await expect(page.getByRole('columnheader')).toHaveText(['Time', 'Destination', 'Operator', 'Platform', 'Status']);
    const board = page.locator('#board');
    await expect(board.getByText(/^Updated \d\d:\d\d$/)).toBeVisible();
    await expect(board.locator('[data-nre-credit]')).toContainText('powered by NationalRail');
    await expect(board.getByRole('link', { name: 'powered by NationalRail' })).toHaveAttribute(
      'href',
      'https://www.nationalrail.co.uk',
    );
  });

  // Liberation Sans, the usual Arial on Linux and in CI, kerns "11" and no
  // other pair of digits: a board seeded an hour before 11:00 had a narrower
  // Time column than its visual baseline.
  test('the columns stay put whatever hour the times read', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    await waitUntilHydrated(page.locator('#board table'));
    const columnsAt = (time: string) =>
      page.locator('#board table').evaluate((table, text) => {
        for (const cell of table.querySelectorAll('tbody td:first-child > span')) cell.textContent = text;
        return [...table.querySelectorAll('th')].map((th) => th.getBoundingClientRect().left);
      }, time);
    const usual = await columnsAt('10:00');
    expect(usual.length).toBeGreaterThan(1);
    expect(await columnsAt('11:11')).toEqual(usual);
  });

  test('says once that a likely platform is a guess', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    await expect(
      page
        .locator('#board')
        .getByText('A platform marked likely or possible is our best guess and can change shortly before departure.'),
    ).toHaveCount(1);
  });

  test('"Later trains" is the train search for the station', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    await expect(page.locator('#board').getByRole('link', { name: 'Later trains' })).toHaveAttribute(
      'href',
      `/trains?station=${CRS}`,
    );
  });

  test('a platform the station hides is never on the page', async ({ page, request }) => {
    const response = await apiBoard(request, 'departures');
    expect(await response.text()).not.toMatch(/\b9[ZY]\b/);
    await page.goto(`/stations/${CRS}`);
    await expect(page.locator('#board')).not.toContainText(/9Z|9Y/);
  });

  test('status colours differ by severity', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    const tones = { good: 2, neutral: 2, mild: 2, late: 1, severe: 2 };
    const colours = new Map<string, string>();
    for (const [tone, count] of Object.entries(tones)) {
      const statuses = page.locator(`#board [data-tone="${tone}"]`);
      await expect(statuses).toHaveCount(count);
      colours.set(tone, await statuses.first().evaluate((el) => getComputedStyle(el).color));
    }
    expect(new Set([colours.get('good'), colours.get('late'), colours.get('severe')]).size).toBe(3);
  });
});

// Each row is one link to its train's page for the row's service date,
// stretched over the whole row.
test.describe('the rows link to their trains', () => {
  for (const kind of ['departures', 'arrivals'] as const) {
    test(`a ${kind} row links to /train/<uid>/<date> and the whole row opens it`, async ({ page, request }) => {
      const api = (await boardRows(request, kind)).find((row) => !row.isCancelled);
      expect(api, `the seed has an uncancelled ${kind} row`).toBeDefined();
      const path = kind === 'arrivals' ? `/stations/${CRS}?board=arrivals` : `/stations/${CRS}`;
      await page.goto(path);
      const index = (await boardRows(request, kind)).findIndex((row) => row.uid === api!.uid);
      const row = boardRowsOf(page).nth(index);
      const href = `/train/${api!.uid}/${api!.serviceDate}`;
      await expect(row.getByRole('link')).toHaveCount(1);
      await expect(row.getByRole('link')).toHaveAttribute('href', href);
      await expect(row.getByRole('link')).toHaveAccessibleName(/: view train$/);
      // The platform cell is not the link, but the link's overlay covers it:
      // forced, as Playwright would otherwise wait for the cell to be hit.
      await waitUntilHydrated(row.getByRole('link'));
      await cellOf(row, 'platform').click({ force: true });
      await expect(page).toHaveURL(new RegExp(`${href}$`));
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    });
  }

  test('a cancelled row links too', async ({ page, request }) => {
    const rows = await boardRows(request, 'departures');
    const index = rows.findIndex((row) => row.isCancelled);
    test.skip(index < 0, 'the seed has no cancelled departure');
    await page.goto(`/stations/${CRS}`);
    await expect(boardRowsOf(page).nth(index).getByRole('link')).toHaveAttribute(
      'href',
      `/train/${rows[index]!.uid}/${rows[index]!.serviceDate}`,
    );
  });
});

test.describe('the arrivals board', () => {
  test('shows every platform and status state', async ({ page, request }) => {
    await page.goto(`/stations/${CRS}?board=arrivals`);
    await expect(page.getByRole('heading', { level: 2, name: `Arrivals at ${NAME}` })).toBeVisible();
    await expect(page.getByRole('columnheader')).toHaveText(['Time', 'From', 'Operator', 'Platform', 'Status']);
    await expectRows(page, request, 'arrivals', ARRIVALS);
  });

  test('"Later trains" is the arrivals search for the station', async ({ page }) => {
    await page.goto(`/stations/${CRS}?board=arrivals`);
    await expect(page.locator('#board').getByRole('link', { name: 'Later trains' })).toHaveAttribute(
      'href',
      `/trains?station=${CRS}&board=arrivals`,
    );
  });
});

test.describe('the Departures and Arrivals switch', () => {
  test('two links, the current one marked', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    const nav = page.getByRole('navigation', { name: 'Board type' });
    await expect(nav.getByRole('link')).toHaveText(['Departures', 'Arrivals']);
    await expect(nav.getByRole('link', { name: 'Departures' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Arrivals' })).not.toHaveAttribute('aria-current', /.*/);
    await expect(nav.getByRole('link', { name: 'Departures' })).toHaveAttribute('href', `/stations/${CRS}#board`);
    await expect(nav.getByRole('link', { name: 'Arrivals' })).toHaveAttribute(
      'href',
      `/stations/${CRS}?board=arrivals#board`,
    );
  });

  test('Arrivals opens the arrivals board and Departures goes back', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    const nav = page.getByRole('navigation', { name: 'Board type' });
    await waitUntilHydrated(nav.getByRole('link', { name: 'Arrivals' }));
    await nav.getByRole('link', { name: 'Arrivals' }).click();
    await expect(page).toHaveURL(new RegExp(`/stations/${CRS}\\?board=arrivals#board$`));
    await expect(page.getByRole('heading', { level: 2, name: `Arrivals at ${NAME}` })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'Arrivals' })).toHaveAttribute('aria-current', 'page');
    await expect(nav.getByRole('link', { name: 'Departures' })).not.toHaveAttribute('aria-current', /.*/);

    await nav.getByRole('link', { name: 'Departures' }).click();
    await expect(page).toHaveURL(new RegExp(`/stations/${CRS}#board$`));
    await expect(page.getByRole('heading', { level: 2, name: `Departures from ${NAME}` })).toBeVisible();
  });

  test('any other ?board= is the departures board', async ({ page }) => {
    await page.goto(`/stations/${CRS}?board=nonsense`);
    await expect(page.getByRole('heading', { level: 2, name: `Departures from ${NAME}` })).toBeVisible();
  });
});

test.describe('the operator picker', () => {
  test('lists the operators on the board, once each, by code', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    const picker = page.getByRole('combobox', { name: 'Operator' });
    await expect(picker).toHaveValue('');
    await expect(picker.locator('option')).toHaveText(['All operators', 'Operator SN', 'Operator SW']);
  });

  test('choosing an operator filters the board', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    await page.getByRole('combobox', { name: 'Operator' }).selectOption('SN');
    await page.getByRole('button', { name: 'Show' }).click();
    await expect(page).toHaveURL(new RegExp(`/stations/${CRS}\\?operator=SN#board$`));
    await expect(page.getByRole('heading', { level: 2, name: `Departures from ${NAME}, Operator SN` })).toBeVisible();
    const rows = boardRowsOf(page);
    await expect(rows).toHaveCount(4);
    for (const row of await rows.all()) await expect(cellOf(row, 'operator')).toHaveText('Operator SN');
    // The picker still offers every operator, to get back.
    const picker = page.getByRole('combobox', { name: 'Operator' });
    await expect(picker).toHaveValue('SN');
    await expect(picker.locator('option')).toHaveText(['All operators', 'Operator SN', 'Operator SW']);
  });

  test('?operator= filters, and the switch keeps it', async ({ page }) => {
    await page.goto(`/stations/${CRS}?operator=SW`);
    await expect(boardRowsOf(page)).toHaveCount(5);
    const arrivals = page.getByRole('navigation', { name: 'Board type' }).getByRole('link', { name: 'Arrivals' });
    await expect(arrivals).toHaveAttribute('href', `/stations/${CRS}?operator=SW&board=arrivals#board`);

    await page.goto(`/stations/${CRS}?operator=SW&board=arrivals`);
    await expect(page.getByRole('heading', { level: 2, name: `Arrivals at ${NAME}, Operator SW` })).toBeVisible();
    const rows = boardRowsOf(page);
    await expect(rows).toHaveCount(3);
    for (const row of await rows.all()) await expect(cellOf(row, 'operator')).toHaveText('Operator SW');
  });

  test('"All operators" goes back to the whole board', async ({ page }) => {
    await page.goto(`/stations/${CRS}?operator=SN`);
    await page.getByRole('combobox', { name: 'Operator' }).selectOption('');
    await page.getByRole('button', { name: 'Show' }).click();
    await expect(page).toHaveURL(new RegExp(`/stations/${CRS}\\?operator=#board$`));
    await expect(boardRowsOf(page)).toHaveCount(DEPARTURES.length);
  });

  test('an operator the api does not know falls back to the whole board', async ({ page }) => {
    await page.goto(`/stations/${CRS}?operator=ZZ`);
    await expect(page.getByRole('heading', { level: 2, name: `Departures from ${NAME}` })).toBeVisible();
    await expect(boardRowsOf(page)).toHaveCount(DEPARTURES.length);
    await expect(page.getByRole('combobox', { name: 'Operator' })).toHaveValue('');
    await expect(page.getByRole('option', { name: 'All operators' })).toBeAttached();
  });

  test('a malformed operator is no filter', async ({ page }) => {
    await page.goto(`/stations/${CRS}?operator=sn`);
    await expect(boardRowsOf(page)).toHaveCount(DEPARTURES.length);
    await expect(page.getByRole('combobox', { name: 'Operator' })).toHaveValue('');
  });
});

test.describe('the sections under the board', () => {
  const FOLDS = [
    { title: `About ${NAME}`, link: 'About', target: '#about' },
    { title: `Trains from ${NAME} today`, link: 'Trains today', target: '#timetable' },
    { title: 'Sample stats by operator', link: 'Stats', target: '#stats' },
    { title: 'Accessibility & facilities', link: 'Accessibility & facilities', target: '#accessibility' },
  ] as const;

  const toggle = (page: Page, title: string) => page.getByRole('button', { name: title, exact: true });

  test('are closed, with their content in the page', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    for (const fold of FOLDS) {
      const button = toggle(page, fold.title);
      await expect(button, fold.title).toHaveAttribute('aria-expanded', 'false');
      const panel = page.locator(`#${(await button.getAttribute('aria-controls')) ?? 'missing'}`);
      await expect(panel, `${fold.title} panel`).toBeHidden();
      // In the DOM while closed, for a search engine.
      await expect(panel.locator(fold.target), `${fold.title} content`).toBeAttached();
    }
  });

  test('a button opens and closes each', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    for (const fold of FOLDS) {
      const button = toggle(page, fold.title);
      await waitUntilHydrated(button);
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator(fold.target), fold.title).toBeVisible();
      await button.click();
      await expect(button).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator(fold.target)).toBeHidden();
    }
  });

  for (const fold of FOLDS) {
    test(`${fold.target} in the address opens ${fold.title}`, async ({ page }) => {
      await page.goto(`/stations/${CRS}${fold.target}`);
      await expect(toggle(page, fold.title)).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator(fold.target)).toBeVisible();
      // And only that one.
      for (const other of FOLDS.filter((f) => f !== fold)) {
        await expect(toggle(page, other.title)).toHaveAttribute('aria-expanded', 'false');
      }
    });

    test(`"On this page", ${fold.link}, opens ${fold.title}`, async ({ page }) => {
      await page.goto(`/stations/${CRS}`);
      await waitUntilHydrated(toggle(page, fold.title));
      const nav = page.getByRole('navigation', { name: 'On this page' });
      const link = nav.getByRole('link', { name: fold.link, exact: true });
      await expect(link).toHaveAttribute('href', fold.target);
      await link.click();
      await expect(toggle(page, fold.title)).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator(fold.target)).toBeVisible();
    });
  }

  test('"On this page" keeps the board and the disruptions as plain links', async ({ page }) => {
    await page.goto(`/stations/${CRS}`);
    const nav = page.getByRole('navigation', { name: 'On this page' });
    await expect(nav.getByRole('link', { name: 'Departures', exact: true })).toHaveAttribute('href', '#board');
    await expect(nav.getByRole('link', { name: 'Disruptions', exact: true })).toHaveAttribute('href', '#disruptions');
  });
});

test.describe('accessibility', () => {
  // The route sweeps (a11yRoutes.ts, a11y-helpers.ts) scan the board pages
  // closed, in the desktop and phone projects; the folded content is hidden
  // from axe, so this opens it.
  for (const [name, path] of [
    ['departures', `/stations/${CRS}`],
    ['arrivals', `/stations/${CRS}?board=arrivals`],
    ['one operator', `/stations/${CRS}?operator=SN`],
  ] as const) {
    test(`the ${name} board, every section open, in both colour schemes`, async ({ page }) => {
      await page.goto(path);
      const buttons = page.locator('[data-station-fold] button[aria-expanded]');
      await waitUntilHydrated(buttons.first());
      for (const button of await buttons.all()) await button.click();
      for (const button of await buttons.all()) await expect(button).toHaveAttribute('aria-expanded', 'true');
      const { violations } = await scanPageBothSchemes(page);
      expect(
        violations,
        JSON.stringify(
          violations.map((v) => ({
            scheme: v.scheme,
            id: v.id,
            help: v.help,
            nodes: v.nodes.map((n) => ({ target: n.target, html: n.html })),
          })),
          null,
          2,
        ),
      ).toEqual([]);
    });
  }
});

// The track form's departure picker lists the same board (the api's `/board`,
// the whole network) rather than the sampled LDBWS one, with the board's own
// platform and status words. The seeded stack has no sampled board for
// Boardfield, so rows here can only have come from `/board`.
test.describe('the departure picker on the track form', () => {
  // `?origin=` opens the form in its time-window mode; the picker belongs to
  // "I know the train".
  async function openPicker(page: Page) {
    await page.goto(`/track?origin=${CRS}`);
    const mode = page.getByRole('radio', { name: 'I know the train' });
    await waitUntilHydrated(mode);
    await page.getByText('I know the train', { exact: true }).click();
    await expect(mode).toBeChecked();
  }

  test('lists the board with its own words and no sampled-board gap notes', async ({ page, request }) => {
    const rows = await boardRows(request, 'departures');
    await openPicker(page);
    const list = page.locator('[data-departure-picker-rows]');
    await expect(list).toBeVisible();
    // Every row is a card; a cancelled one is flat (no button).
    const pickable = rows.filter((row) => !row.isCancelled).length;
    await expect(list.getByRole('button')).toHaveCount(pickable);
    await expect(list.getByText('Booked').first()).toBeVisible();
    await expect(list.getByText(/Platform \w+ (likely|possible)/).first()).toBeVisible();
    await expect(page.locator('[data-board-gap-notes]')).toHaveCount(0);
    await expect(page.getByText(/Showing the scheduled timetable instead/)).toHaveCount(0);
  });

  test('picking a row fills the form', async ({ page }) => {
    await openPicker(page);
    const first = page.locator('[data-departure-picker-rows]').getByRole('button').first();
    await waitUntilHydrated(first);
    await first.click();
    await expect(page.getByRole('combobox', { name: /Destination station/ })).not.toHaveValue('');
  });

  test('has no accessibility violations in both colour schemes', async ({ page }) => {
    await openPicker(page);
    await expect(page.locator('[data-departure-picker-rows]')).toBeVisible();
    const { violations } = await scanPageBothSchemes(page);
    expect(violations.map((v) => `${v.scheme}: ${v.id}`)).toEqual([]);
  });
});

// Midnightfield (seed.sql, "A board whose rows pass midnight at any hour"):
// fixed clock times, so its rows carry the next date's "+1" at any hour. The
// reflow and axe sweeps in a11y-environments.spec.ts and a11yRoutes.ts rely on
// that, and would pass silently on a board without one. Just after London's
// midnight the api also serves the previous date's rows still inside its 15
// minute window, ahead of the new date's, so this finds rows by their times
// and never by position or count.
test('the midnight board shows its next-day times with a +1', async ({ page }) => {
  const response = await page.goto('/stations/ZBM');
  expect(response?.status()).toBe(200);
  const rows = boardRowsOf(page);
  const times = page.locator('#board tbody tr td:first-child');
  // 23:50 is on the board's own date, delayed to a time on the next one.
  await expect(times.filter({ hasText: /^23:50$/ }).first()).toBeVisible();
  await expect(rows.filter({ hasText: '23:50' }).first()).toContainText('Exp 00:10+1');
  // 00:10 and 00:25 are the next date's.
  for (const time of ['00:10', '00:25']) {
    await expect(times.filter({ hasText: `${time}+1` }).first()).toContainText('(next day)');
  }
  await expect(page.locator('#board').getByText('Exp 00:45+1').first()).toBeVisible();
});
