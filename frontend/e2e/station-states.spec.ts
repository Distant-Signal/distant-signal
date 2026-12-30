import { test, expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { londonDate } from './dates';
import { scanPageBothSchemes } from './a11y-helpers';

// Station board and search states that had unit tests only, on the seed's
// made-up Quayside stations (seed.sql, "Station board and search states with
// no seeded page of their own"), against the real api:
//
//  - a platform group's board (ZQP): the member rows' labels ("Crossrail
//    platforms" from a member's name, "Other platforms" for a member that has
//    none), a row with no operator ("Unknown operator") and the line under the
//    board when there are more trains (`hasMore`);
//  - a booked row whose time has passed ("No live information"), on the board of
//    Evermoor (ZQE), which has a train every five minutes;
//  - a member's board (ZQX) and its link to the group's;
//  - the mode badge (Metro, Underground, Bus) on a station search result that
//    is not a National Rail station, in the dropdown /stations shares with
//    every station field.
//
// Run at a desktop and a phone width: the board's table reflows (the operator
// moves under the destination) and the dropdown narrows.
//
// Not covered here: "Couldn't load departures." and "Couldn't load the
// timetable." on the station page. The page reads both on the server, which
// the browser cannot stand a stub between and the api (as station-board.spec.ts
// says of an unknown platformStatus), and the seeded api answers both. They
// are covered by app/stations/[crs]/page.test.tsx.
//
// Needs the api started with STATION_BOARD_ENABLED=true and that seed, as
// CI's e2e job has them. As in station-board.spec.ts, with
// E2E_BOARD_STATION_CRS set an api that serves no board FAILS these tests.

const GROUP = 'ZQP';
const MEMBER = 'ZQX';
const EVERY_FIVE_MINUTES = 'ZQE';
const BOARD_REQUIRED = process.env.E2E_BOARD_STATION_CRS !== undefined;
const MORE_TRAINS = 'There are more trains after these. Use Later trains to see them.';

/** London's clock, `HH:MM`. */
const LONDON_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
});

interface ApiRow {
  uid: string;
  serviceDate: string;
  scheduled: string;
  dayOffset: number;
  stationCrs: string;
  stationLabel: string | null;
  operator: string | null;
  status: string;
}

interface ApiBoard {
  name: string | null;
  parentCrs?: string;
  hasMore: boolean;
  departures: ApiRow[];
}

async function apiBoard(request: APIRequestContext, crs: string) {
  return request.get(`/api/stations/${crs}/board?limit=10`);
}

async function boardOf(request: APIRequestContext, crs: string): Promise<ApiBoard> {
  const response = await apiBoard(request, crs);
  expect(response.status(), `the api serves the ${crs} board`).toBe(200);
  return (await response.json()) as ApiBoard;
}

function rowOf(page: Page, api: ApiBoard, uid: string): Locator {
  const index = api.departures.findIndex((row) => row.uid === uid);
  expect(index, `${uid} is on the api's ${api.name ?? ''} board`).toBeGreaterThanOrEqual(0);
  return page.locator('#board tbody tr').nth(index);
}

const VIEWPORTS = [
  { name: 'desktop', viewport: { width: 1366, height: 900 } },
  { name: 'phone', viewport: { width: 390, height: 844 } },
] as const;

for (const { name, viewport } of VIEWPORTS) {
  test.describe(`station states, ${name}`, () => {
    test.use({ viewport });

    test.beforeEach(async ({ request }) => {
      const response = await apiBoard(request, GROUP);
      if (BOARD_REQUIRED) {
        expect(response.status(), 'the api answers the seed group board (STATION_BOARD_ENABLED, seed.sql)').toBe(200);
      } else {
        test.skip(response.status() !== 200, 'the api serves no station board');
      }
    });

    test('a group board labels the rows at its members', async ({ page, request }) => {
      const api = await boardOf(request, GROUP);
      expect(api.parentCrs, 'a group has no parent').toBeUndefined();
      // The api's own words, so a seed that stops producing a state fails
      // here with the state named.
      const label = (uid: string) => api.departures.find((row) => row.uid === uid)?.stationLabel;
      expect(label('E2EQD01'), 'a member named for its platforms').toBe('Crossrail platforms');
      expect(label('E2EQD02'), 'a member whose name says nothing').toBeNull();
      expect(api.departures.find((row) => row.uid === 'E2EQD02')?.stationCrs).toBe('ZQY');

      await page.goto(`/stations/${GROUP}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quayside Central (ZQP)');
      await expect(page.locator('#board tbody tr')).toHaveCount(api.departures.length);
      await expect(rowOf(page, api, 'E2EQD01')).toContainText('Crossrail platforms');
      await expect(rowOf(page, api, 'E2EQD02')).toContainText('Other platforms');
      // The group's own calls carry no note.
      await expect(rowOf(page, api, 'E2EQD03')).not.toContainText('platforms');
      await expect(rowOf(page, api, 'E2EQD04')).not.toContainText('platforms');
      await expect(page.locator('#board').getByText('Crossrail platforms')).toHaveCount(1);
      await expect(page.locator('#board').getByText('Other platforms')).toHaveCount(1);
      // The member rows keep their label and link to their train.
      const member = api.departures.find((row) => row.uid === 'E2EQD01')!;
      await expect(rowOf(page, api, 'E2EQD01').getByRole('link')).toHaveAttribute(
        'href',
        `/train/E2EQD01/${member.serviceDate}`,
      );
      // A group has no group above it.
      await expect(page.getByRole('link', { name: /^See all trains at/ })).toHaveCount(0);
    });

    test('a row with no operator says so', async ({ page, request }) => {
      const api = await boardOf(request, GROUP);
      expect(api.departures.find((row) => row.uid === 'E2EQD03')?.operator ?? null, 'no operator code').toBeNull();

      await page.goto(`/stations/${GROUP}`);
      const row = rowOf(page, api, 'E2EQD03');
      // Under the destination on a phone, a column of its own from `sm`.
      await expect(row.getByText('Unknown operator')).toHaveCount(2);
      await expect(page.locator('#board').getByText('Unknown operator')).toHaveCount(2);
    });

    test('a booked row whose time has passed has no live information', async ({ page, request }) => {
      // A train every five minutes, so one has always just gone. The newest of
      // those: the api drops a booked row 15 minutes after its time.
      const now = Date.parse(`${londonDate()}T${LONDON_CLOCK.format(new Date())}Z`);
      const time = (row: ApiRow) => Date.parse(`${row.serviceDate}T${row.scheduled}Z`) + row.dayOffset * 86_400_000;
      const { departures } = await boardOf(request, EVERY_FIVE_MINUTES);
      const rows = departures.toSorted((a, b) => time(a) - time(b));
      const past = rows.findLast((row) => time(row) < now);
      const ahead = rows.findLast((row) => time(row) > now);
      expect(past?.status, 'no live word for the train that has gone').toBe('booked');
      expect(ahead?.status, 'nor for the last one shown').toBe('booked');

      await page.goto(`/stations/${EVERY_FIVE_MINUTES}`);
      const statusOf = (row: ApiRow) =>
        page
          .locator('#board tbody tr')
          .filter({ has: page.locator(`a[href="/train/${row.uid}/${row.serviceDate}"]`) })
          .locator('td')
          .nth(4);
      const status = statusOf(past!);
      await expect(status).toContainText('No live information');
      await expect(status.locator('[data-tone]')).toHaveAttribute('data-tone', 'neutral');
      await expect(status.locator('[data-icon="clock"]')).toHaveCount(1);
      // A booked row still ahead is "Booked": the word is the only difference.
      await expect(statusOf(ahead!)).toContainText('Booked');
      await expect(statusOf(ahead!)).not.toContainText('No live information');
    });

    test('says once there are more trains after the ten shown', async ({ page, request }) => {
      const api = await boardOf(request, GROUP);
      expect(api.hasMore, 'the group has more than ten trains to come').toBe(true);

      await page.goto(`/stations/${GROUP}`);
      await expect(page.locator('#board tbody tr')).toHaveCount(10);
      await expect(page.locator('#board').getByText(MORE_TRAINS)).toHaveCount(1);
      // The line points at the link below it.
      await expect(page.locator('#board').getByRole('link', { name: 'Later trains' })).toBeVisible();
      // A board with nothing more says nothing (Boardfield, the seed's other board).
      await page.goto(`/stations/${process.env.E2E_BOARD_STATION_CRS ?? 'ZBD'}`);
      await expect(page.locator('#board').getByText('Later trains')).toBeVisible();
      await expect(page.getByText(MORE_TRAINS)).toHaveCount(0);
    });

    test("a member's board links to its group's", async ({ page, request }) => {
      const api = await boardOf(request, MEMBER);
      expect(api.parentCrs, 'the member names its group').toBe(GROUP);
      expect(api.departures.map((row) => row.uid)).toEqual(['E2EQD01']);

      await page.goto(`/stations/${MEMBER}`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quayside Crossrail (ZQX)');
      const link = page.locator('#board').getByRole('link', { name: 'See all trains at Quayside Central' });
      await expect(link).toHaveAttribute('href', `/stations/${GROUP}`);
      // This board is the member's calls alone, so none is labelled.
      await expect(page.locator('#board tbody tr')).toHaveCount(1);
      await expect(page.locator('#board').getByText(/Crossrail platforms|Other platforms/)).toHaveCount(0);
      await link.click();
      await expect(page).toHaveURL(new RegExp(`/stations/${GROUP}$`), { timeout: 30_000 });
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Quayside Central (ZQP)');
    });

    test('a station search labels a stop that is not a National Rail station', async ({ page, request }) => {
      const response = await request.get('/api/stations?q=ember');
      expect(response.status()).toBe(200);
      const found = (await response.json()) as { code: string; name: string; mode?: string }[];
      expect(
        Object.fromEntries(found.map((s) => [s.code, s.mode ?? null])),
        'the api gives each unlisted stop its mode',
      ).toEqual({ ZQM: 'metro', ZQU: 'underground', ZQB: 'bus' });

      await page.goto('/stations');
      const field = page.getByRole('combobox', { name: 'Station name or code' });
      const options = page.getByRole('listbox', { name: 'Station name or code' }).getByRole('option');
      // Typed once the field is live: text typed before hydration is lost.
      await expect(async () => {
        await field.fill('ember');
        await expect(options).toHaveCount(3, { timeout: 2_000 });
      }).toPass();
      await expect(options.filter({ hasText: 'Embermead' })).toContainText('Metro');
      await expect(options.filter({ hasText: 'Emberquay' })).toContainText('Underground');
      await expect(options.filter({ hasText: 'Emberburn' })).toContainText('Bus');

      // A National Rail station (the seed's Boardfield) carries no badge.
      await field.fill('Boardfield');
      await expect(options).toHaveCount(1);
      await expect(options.first()).toContainText('Boardfield');
      for (const word of ['Metro', 'Underground', 'Bus']) {
        await expect(options.first()).not.toContainText(word);
      }

      await field.fill('ember');
      await expect(options).toHaveCount(3);
      // `region` waived as for every Mantine combobox dropdown
      // (accessibility.spec.ts, COMBOBOX_PORTAL_WAIVERS): it is portalled
      // outside the landmarks, owned by its field through `aria-controls`.
      const { violations } = await scanPageBothSchemes(page, ['region']);
      expect(violations.map((v) => `${v.scheme}: ${v.id}`)).toEqual([]);
    });
  });
}
