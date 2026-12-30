import { expect, type Locator, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Shared by the a11y-*.spec.ts files, which re-run accessibility.spec.ts's
// idea in other environments (a phone, Firefox, a 320px-wide viewport,
// reduced motion, forced colours). accessibility.spec.ts stays the full route
// and sub-state sweep; these cover the main routes only, so the list below is
// deliberately short and is not meant to track every route in app/.

/** The tags every axe scan in the e2e specs runs: WCAG 2.0 to 2.2 A and AA,
 * plus axe's best-practice rules. Spelled out so a library upgrade cannot
 * quietly change what is checked. */
export const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

export const REAL_LINE_ID = process.env.E2E_REAL_LINE_ID ?? 'gwr-main-line';
export const REAL_STATION_CRS = process.env.E2E_REAL_STATION_CRS ?? 'PAD';
export const REAL_INCIDENT_ID = process.env.E2E_REAL_INCIDENT_ID ?? 'E879EB6C791C470AB6C2A7458AE68C3B';
/** The seed's station with a board (see a11yRoutes.ts). */
export const BOARD_STATION_CRS = process.env.E2E_BOARD_STATION_CRS ?? 'ZBD';
/** The seed's platform group and one of its members (see a11yRoutes.ts). */
export const GROUP_BOARD_CRS = 'ZQP';
export const MEMBER_BOARD_CRS = 'ZQX';
/** The seed's Midnightfield: a board whose rows carry "+1" at any hour (see
 * a11yRoutes.ts). */
export const MIDNIGHT_BOARD_CRS = 'ZBM';
export const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

/** Core anonymous routes: the main pages and their common variants. */
export const CORE_ROUTES: [name: string, path: string][] = [
  ['/', '/'],
  ['/status', '/status'],
  ['/lines', '/lines'],
  ['a line', `/lines/${REAL_LINE_ID}`],
  ['a line history', `/lines/${REAL_LINE_ID}/history`],
  ['a line timetable', `/lines/${REAL_LINE_ID}/timetable`],
  ['/stations', '/stations'],
  ['a station', `/stations/${REAL_STATION_CRS}`],
  ['a station board', `/stations/${BOARD_STATION_CRS}`],
  ['a station arrivals board', `/stations/${BOARD_STATION_CRS}?board=arrivals`],
  ['a station board past midnight', `/stations/${MIDNIGHT_BOARD_CRS}`],
  ['a group station board', `/stations/${GROUP_BOARD_CRS}`],
  ['a group member board', `/stations/${MEMBER_BOARD_CRS}`],
  ['an incident', `/incidents/${REAL_INCIDENT_ID}`],
  ['/incidents', '/incidents'],
  ['/trains', '/trains'],
  ['/track', '/track'],
  ['/plan', '/plan'],
  ['/plan (train form)', '/plan?mode=known'],
  ['/journeys (login prompt)', '/journeys'],
  ['/transit/metrolink', '/transit/metrolink'],
  ['/island-of-ireland', '/island-of-ireland'],
  ['/attribution', '/attribution'],
  ['/developers', '/developers'],
  ['a 404', '/this-route-does-not-exist'],
];

/** Core routes whose logged-in DOM differs from the anonymous one. */
export const CORE_LOGGED_IN_ROUTES: [name: string, path: string][] = [
  ['/', '/'],
  ['/lines', '/lines'],
  ['a station', `/stations/${REAL_STATION_CRS}`],
  ['/plan', '/plan'],
  ['/journeys', '/journeys'],
  ['/groups', '/groups'],
  ['/account/notifications', '/account/notifications'],
];

/** The routes the Firefox run covers. */
export const MAIN_ROUTES: [name: string, path: string][] = [
  ['/', '/'],
  ['/lines', '/lines'],
  ['a line', `/lines/${REAL_LINE_ID}`],
  ['/stations', '/stations'],
  ['a group station board', `/stations/${GROUP_BOARD_CRS}`],
  ['/plan', '/plan'],
];

/** The session cookie as a storage state; see accessibility.spec.ts's
 * `sessionState` for why it is not `Secure` over http. */
export function sessionState(value: string) {
  const base = new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000');
  return {
    cookies: [
      {
        name: 'distant_signal_session',
        value,
        domain: base.hostname,
        path: '/',
        expires: -1,
        httpOnly: true,
        secure: base.protocol === 'https:',
        sameSite: 'Lax' as const,
      },
    ],
    origins: [],
  };
}

export async function gotoOk(page: Page, path: string) {
  const response = await page.goto(path);
  // Next's error shell is itself accessible, so a 500 would pass axe.
  // The deliberate 404 routes are fine.
  expect(response?.status() ?? 0, `${path} returned a server error`).toBeLessThan(500);
  // Next streams a route's loading skeleton (no h1) before its content, and
  // `goto` can resolve first: audit the real page, not the placeholder.
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeAttached();
}

/** Waits until React has hydrated `element`: it carries a `__reactProps$`
 * key once it is live. `page.goto` can resolve before that, and a key press
 * or focus on a control that is not live yet does nothing (a tooltip that
 * opens on focus never opens). */
export async function waitUntilHydrated(element: Locator) {
  await expect
    .poll(() => element.evaluate((node) => Object.keys(node).some((key) => key.startsWith('__reactProps$'))), {
      message: 'the control to be hydrated',
    })
    .toBe(true);
}

/** Waits for the CSS transitions running now to end. A colour-scheme switch
 * starts some (clickable cards' background, SegmentedControl labels), and
 * axe reads colours half way between the light and dark values while they
 * run, failing color-contrast with shades neither scheme uses. Only
 * transitions: an infinite animation (a loader) would never finish. */
export async function settleTransitions(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
}

/** Scans the whole page (nav and footer included) in the current colour
 * scheme. Prefer this over `.include('main')`: chrome regressions then fail
 * every spec that reaches the page. */
export async function scanPage(page: Page, waived: string[] = []) {
  await settleTransitions(page);
  const builder = new AxeBuilder({ page }).withTags(AXE_TAGS);
  return (waived.length ? builder.disableRules(waived) : builder).analyze();
}

/** Scans the page once per colour scheme, for states that exist only after
 * an interaction (so the route sweep cannot reach them) and are set up once.
 * Violations carry the scheme they were found in. Leaves the emulation reset.
 * `waived` are axe rules left out, each with its reason where it is passed. */
export async function scanPageBothSchemes(page: Page, waived: string[] = []) {
  const violations = [];
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    // Mantine follows `prefers-color-scheme` live; wait until it has.
    await expect(page.locator('html')).toHaveAttribute('data-mantine-color-scheme', scheme);
    const results = await scanPage(page, waived);
    violations.push(...results.violations.map((v) => ({ ...v, scheme })));
  }
  await page.emulateMedia({ colorScheme: null });
  return { violations };
}

export async function expectNoViolations(page: Page) {
  const results = await scanPage(page);
  expect(
    results.violations,
    JSON.stringify(
      results.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.map((n) => ({ target: n.target, html: n.html, why: n.failureSummary })),
      })),
      null,
      2,
    ),
  ).toEqual([]);
}
