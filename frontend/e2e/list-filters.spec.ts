import { test, expect, type Page } from '@playwright/test';
import { settleTransitions, waitUntilHydrated } from './a11y-helpers';
import { logInAs } from './missFixtures';
import { brokenWords, cutText, setTextSize } from './narrow';

// The compact search and filters bar (components/ListFilterBar.tsx) beyond
// /lines (see e2e/lines.spec.ts for that page): /incidents and /trains,
// which search the api live, the search-only bars on /operators and a tram
// network's stops, the issue list's filters on a line page, and the history
// pages, which replace the URL rather than push. Every page keeps its state
// in the URL, so each test reloads and checks it is still there.

const REAL_LINE_ID = process.env.E2E_REAL_LINE_ID ?? 'lner-ecml';
const REAL_STATION_CRS = process.env.E2E_REAL_STATION_CRS ?? 'KGX';
const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
const PHONE = { width: 390, height: 844 };

/** Waits for what was just opened to stop moving, which it starts to a frame or
 * two after it is drawn. A press on a field that is still moving can go down on
 * it and up on something else, and be lost. */
async function stopsMoving(page: Page) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await settleTransitions(page);
}

/** Opens the Filters panel, on a phone a sheet that slides up. */
async function openFilters(page: Page) {
  const trigger = page.getByRole('button', { name: 'Filters' });
  await waitUntilHydrated(trigger);
  await trigger.click();
  const panel = page.getByRole('dialog', { name: 'Filters' });
  await expect(panel).toBeVisible();
  await stopsMoving(page);
}

test.describe('/incidents', () => {
  test('searches as you type, counts the matches and keeps it all in the URL', async ({ page }) => {
    await page.goto('/incidents?period=all');
    const search = page.getByRole('textbox', { name: 'Find an incident' });
    await expect(page.getByRole('link', { name: /Signalling problems between London Kings Cross/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Search' })).toHaveCount(0);

    // One request per settled search, not per keystroke, and never a server
    // re-render of the page (which refetched every line and operator).
    const searches: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/incidents') searches.push(url.search);
      // A server render of the page itself; nav links' prefetches don't count.
      const headers = request.headers();
      if (url.pathname === '/incidents' && headers.rsc && !headers['next-router-prefetch']) searches.push('RSC');
    });
    await search.pressSequentially('signal', { delay: 30 });
    await expect(page.getByRole('status').filter({ hasText: '1 incident matches.' })).toHaveCount(1);
    await expect(page.getByRole('link', { name: /Planned engineering work/ })).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]q=signal(&|$)/);
    expect(searches.filter((entry) => entry === 'RSC')).toHaveLength(0);
    expect(searches.filter((entry) => entry.includes('q=')).length).toBeLessThanOrEqual(2);

    await openFilters(page);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await dialog.getByText('Cleared', { exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeVisible();
    await expect(dialog.getByText('No incidents match these filters.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Filters' })).toBeFocused();
    await expect(page).toHaveURL(/[?&]state=cleared(&|$)/);

    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Find an incident' })).toHaveValue('signal');
    await expect(page.getByTestId('list-filter-count')).toHaveText('2');
    await expect(page.getByRole('status').filter({ hasText: 'No incidents match.' })).toHaveCount(1);

    await page.getByRole('button', { name: 'Show the last 30 days' }).click();
    await expect(page.getByRole('textbox', { name: 'Find an incident' })).toHaveValue('');
    await expect(page).toHaveURL(/\/incidents$/);
  });

  test('Back from an incident restores the search', async ({ page }) => {
    await page.goto('/incidents?period=all');
    await page.getByRole('textbox', { name: 'Find an incident' }).fill('engineering');
    await expect(page).toHaveURL(/[?&]q=engineering(&|$)/);
    await page.getByRole('link', { name: /Planned engineering work/ }).click();
    await expect(page).toHaveURL(/\/incidents\/FIXTURE-INCIDENT-ENDED/);
    await page.goBack();
    await expect(page.getByRole('textbox', { name: 'Find an incident' })).toHaveValue('engineering');
    await expect(page.getByRole('link', { name: /Planned engineering work/ })).toBeVisible();
  });

  // 2026-10-20: planned work whose only validity window is next week is
  // Upcoming, not Active, in the list, its Status filter and its page.
  test('places planned work that has not started under Upcoming, not Active', async ({ page }) => {
    const row = page.getByRole('link', { name: /Buses replace trains between Middlesbrough and Saltburn/ });
    await page.goto('/incidents?period=all&state=active');
    await expect(page.getByRole('link', { name: /Signalling problems between London Kings Cross/ })).toBeVisible();
    await expect(row).toHaveCount(0);

    await page.goto('/incidents?period=all&state=upcoming');
    await expect(row).toBeVisible();
    await expect(page.locator('[data-incident-state="upcoming"]')).toHaveCount(1);
    await expect(page.locator('[data-incident-state="active"]')).toHaveCount(0);

    await row.click();
    await expect(page).toHaveURL(/\/incidents\/FIXTURE-INCIDENT-UPCOMING/);
    await expect(page.locator('[data-incident-state="upcoming"]')).toBeVisible();
    await expect(page.getByText(/^Not in effect yet: starts /)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Currently affects' })).toHaveCount(0);
  });

  test('filters by cause, says how many have none, and keeps it in the URL', async ({ page }) => {
    const signalling = page.getByRole('link', { name: /Signalling problems between London Kings Cross/ });
    await page.goto('/incidents?period=all');
    await expect(signalling).toBeVisible();
    await openFilters(page);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await dialog.getByRole('combobox', { name: 'Cause' }).click();
    await page.getByRole('option', { name: 'Signal or communications fault' }).click();
    await expect(page).toHaveURL(/[?&]cause=signal_failure(&|$)/);

    await page.reload();
    await expect(signalling).toBeVisible();
    await expect(page.getByText('Cause: Signal or communications fault')).toBeVisible();
    await expect(page.getByRole('link', { name: /Planned engineering work/ })).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: /no known cause\.$/ })).toHaveCount(1);

    await page.goto('/incidents?period=all&cause=none');
    await expect(page.getByRole('link', { name: /Buses replace trains between Middlesbrough/ })).toBeVisible();
    await expect(signalling).toHaveCount(0);
    await expect(page.getByText(/^Cause: /)).toHaveCount(0);
  });

  // The seed's fixture-owner has one custom line, My Fixture Commute (King's
  // Cross and Euston, LNER).
  test('filters by a custom line, which only its owner can use from the link', async ({ page, context }) => {
    test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to a raw distant_signal_session value');
    await logInAs(context, SESSION_COOKIE ?? '');
    await page.goto('/incidents?period=all');
    await openFilters(page);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await dialog.getByRole('combobox', { name: /^Line/ }).click();
    await expect(dialog.getByText('Your custom lines')).toBeVisible();
    await dialog.getByRole('option', { name: 'My Fixture Commute' }).click();
    await page.keyboard.press('Escape');

    await expect(page.getByText(/^Incidents on your custom line My Fixture Commute, matched by/)).toBeVisible();
    await expect(page.getByRole('link', { name: /Signalling problems between London Kings Cross/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Buses replace trains between Middlesbrough/ })).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]line=saved-[0-9a-f]{16}(&|$)/);
    expect(page.url()).not.toMatch(/commute/i);
    await expect(page).toHaveTitle(/^Incidents: a custom line/);
    await page.reload();
    await expect(page.getByRole('link', { name: /Signalling problems between London Kings Cross/ })).toBeVisible();

    // With a cause too: what it leaves out is counted on the line alone.
    const shared = page.url();
    await page.goto(`${shared}&cause=signal_failure`);
    await expect(page.getByRole('link', { name: /Signalling problems between London Kings Cross/ })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: '1 incident matches.' })).toHaveCount(1);
    await expect(page.getByText(/no known cause/)).toHaveCount(0);
    await page.goto('/incidents?period=all&cause=signal_failure');
    await expect(page.getByRole('status').filter({ hasText: /no known cause\.$/ })).toHaveCount(1);
    await page.goto(shared);

    // Somebody else, and a line that was never there: the same page.
    await context.clearCookies();
    for (const line of [new URL(page.url()).searchParams.get('line'), 'custom-fixture-commute', 'custom-nobody']) {
      await page.goto(`/incidents?period=all&line=${line}`);
      await expect(page.getByText("Couldn't find that custom line")).toBeVisible();
      await expect(page.getByText(/My Fixture Commute/)).toHaveCount(0);
    }
  });

  test('on a phone the filters are a bottom sheet', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/incidents');
    await openFilters(page);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box!.width).toBeGreaterThan(PHONE.width - 2);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});

// The button that closes the panel stays on screen however short the window,
// and so does each field once it has focus.
for (const [name, path, viewport] of [
  ['/incidents on a laptop', '/incidents', { width: 1366, height: 768 }],
  ['/incidents on a phone on its side', '/incidents', { width: 844, height: 390 }],
  ['/incidents on a small phone', '/incidents', { width: 320, height: 568 }],
  ['/lines on a phone on its side', '/lines', { width: 844, height: 390 }],
  ['/lines in a short window', '/lines', { width: 1366, height: 490 }],
] as const) {
  test(`${name}: the filters' button is on screen and covers no field`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(path);
    await openFilters(page);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    const show = dialog.getByRole('button', { name: /^(Show|Close)/ }).last();
    await expect(show).toBeInViewport({ ratio: 1 });

    const fields = dialog.locator('input:not([type="hidden"]):visible, select:visible');
    const count = await fields.count();
    expect(count).toBeGreaterThan(0);
    const last = fields.nth(count - 1);
    await last.focus();
    await expect(show).toBeInViewport({ ratio: 1 });
    const foot = (await dialog.locator('.listFilterFoot').boundingBox())!;
    await expect
      .poll(async () => {
        const box = (await last.boundingBox())!;
        return box.y + box.height;
      })
      .toBeLessThanOrEqual(foot.y);

    // A chip's radio has no size of its own; its label is what is seen.
    const chip = dialog.getByRole('radio').last();
    await chip.focus();
    await expect
      .poll(async () => chip.evaluate((el: HTMLInputElement) => el.labels![0]!.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(foot.y);
  });
}

for (const path of ['/lines', '/incidents']) {
  test(`${path}: with 200% text on a small phone, the filters don't scroll sideways`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(path);
    await setTextSize(page, 200);
    await openFilters(page);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await expect(dialog.getByRole('button', { name: /^(Show|Close)/ }).last()).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    expect(await cutText(dialog.locator('.mantine-Chip-label'))).toEqual([]);
  });
}

test('a chosen cause is as wide as its label and cross', async ({ page }) => {
  await page.goto('/incidents?period=all&cause=points_failure');
  await openFilters(page);
  const pill = page.getByRole('dialog', { name: 'Filters' }).locator('.mantine-Pill-root');
  await expect(pill).toBeVisible();
  const spare = await pill.evaluate(
    (el) => el.getBoundingClientRect().right - el.querySelector('.mantine-Pill-remove')!.getBoundingClientRect().right,
  );
  expect(Math.abs(spare)).toBeLessThanOrEqual(1);
});

// Mantine hides an open list once its field is out of sight. In a panel it
// vanished under the finger of anyone scrolling to its end. On its side,
// /lines has too few fields to scroll one away.
const SMALL_PHONE = { screen: 'a small phone with 200% text', viewport: { width: 320, height: 568 }, text: 200 };
const ON_ITS_SIDE = { screen: 'a phone on its side', viewport: { width: 844, height: 390 }, text: 100 };
for (const { path, field, screen, viewport, text } of [
  { path: '/lines', field: 'Operator', ...SMALL_PHONE },
  { path: '/trains', field: 'Operator (optional)', ...SMALL_PHONE },
  { path: '/trains', field: 'Operator (optional)', ...ON_ITS_SIDE },
  { path: '/incidents', field: 'Cause', ...SMALL_PHONE },
  { path: '/incidents', field: 'Cause', ...ON_ITS_SIDE },
]) {
  test(`${path}: on ${screen}, an open list stays when its field scrolls away`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(path === '/trains' ? `/trains?station=${REAL_STATION_CRS}` : path);
    await setTextSize(page, text);
    await openFilters(page);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    if (path === '/trains') {
      await dialog.getByRole('button', { name: /Advanced options/ }).click();
      await expect(dialog.getByRole('combobox', { name: 'Starts at' })).toBeVisible();
    }
    const combobox = dialog.getByRole('combobox', { name: field, exact: true });
    await combobox.click();
    const option = dialog.getByRole('option').first();
    await expect(option).toBeVisible();
    await combobox.evaluate((el) => {
      const sheet = el.closest('.listFilterSheet')!;
      sheet.scrollTop += el.getBoundingClientRect().bottom - sheet.getBoundingClientRect().top + 20;
    });
    await expect(combobox).not.toBeInViewport();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(option).toBeVisible();
  });
}

for (const { path, field, screen, viewport, text } of [
  { path: `/trains?station=${REAL_STATION_CRS}`, field: 'Date (optional)', ...SMALL_PHONE },
  {
    path: `/trains?station=${REAL_STATION_CRS}`,
    field: 'Date (optional)',
    screen: 'a laptop',
    viewport: { width: 1366, height: 768 },
    text: 100,
  },
  { path: '/incidents?period=custom', field: 'From', ...SMALL_PHONE },
]) {
  test(`${path}: on ${screen}, a day can be picked once the date field scrolls away`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto(path);
    await setTextSize(page, text);
    await openFilters(page);
    const panel = page.getByRole('dialog', { name: 'Filters' });
    if (path.startsWith('/trains')) {
      // Enough fields for the laptop's panel to scroll.
      await panel.getByRole('button', { name: /Advanced options/ }).click();
      await expect(panel.getByRole('combobox', { name: 'Starts at' })).toBeVisible();
    }
    const date = panel.getByRole('button', { name: field, exact: true });
    await date.click();
    const days = panel.locator('[data-dates-dropdown] table button:not([disabled])');
    await expect(days.first()).toBeVisible();
    await date.evaluate((el) => {
      const scroller = el.closest('.listFilterSheet, .listFilterPanelScroll')!;
      scroller.scrollTop += el.getBoundingClientRect().bottom - scroller.getBoundingClientRect().top + 20;
    });
    await expect(date).not.toBeInViewport();
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(days.last()).toBeVisible();
    await days.last().click();
    await expect(days).toHaveCount(0);
    await expect(panel).toBeVisible();
    await expect(page).toHaveURL(path.startsWith('/trains') ? /[?&]date=/ : /[?&]from=/);
  });
}

// The first Escape closes only what is open in the panel, and the field it
// came from has focus again; the second closes the panel.
const ESCAPE_FIELDS = [
  { path: '/lines', lists: ['Operator'], calendars: [] },
  {
    path: `/trains?station=${REAL_STATION_CRS}`,
    lists: [
      'Operator (optional)',
      'Starts at',
      'Previously calls at (in order)',
      'Previously stops at (in order)',
      'Terminates at',
      'Call at (in order)',
      'Pass through (in order)',
      'Avoid completely',
      "Don't stop at",
    ],
    calendars: ['Date (optional)'],
  },
  { path: '/incidents?period=custom', lists: ['Operator', 'Line', 'Cause'], calendars: ['From', 'To'] },
];
for (const [layout, viewport] of [
  ['on a phone', PHONE],
  ['on a wide screen', { width: 1366, height: 768 }],
] as const) {
  for (const { path, lists, calendars } of ESCAPE_FIELDS) {
    for (const [name, isCalendar] of [
      ...lists.map((list) => [list, false] as const),
      ...calendars.map((calendar) => [calendar, true] as const),
    ]) {
      test(`${path} ${layout}: Escape closes ${name}, then the panel`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto(path);
        const trigger = page.getByRole('button', { name: 'Filters' });
        await openFilters(page);
        const panel = page.getByRole('dialog', { name: 'Filters' });
        const advanced = panel.getByRole('button', { name: /Advanced options/ });
        const field = panel.getByRole(isCalendar ? 'button' : 'combobox', { name, exact: true });
        if (path.startsWith('/trains')) {
          await advanced.click();
          // The sheet grows upwards, and its fields move with it.
          await stopsMoving(page);
        }
        await field.click();
        // A station's list opens once something is typed.
        if ((await field.getAttribute('placeholder'))?.match(/station|Paddington/)) await field.fill('lon');
        const open = isCalendar ? panel.locator('[data-dates-dropdown] table') : panel.getByRole('option');
        await expect(open.first()).toBeVisible();
        if (isCalendar) await expect(panel.locator('[data-dates-dropdown] :focus')).toHaveCount(1);

        await page.keyboard.press('Escape');
        await expect(open).toHaveCount(0);
        await expect(field).toBeFocused();
        await expect(panel).toBeVisible();

        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
        await expect(trigger).toBeFocused();
      });
    }
  }
}

for (const [layout, viewport] of [
  ['on a phone', PHONE],
  ['on a wide screen', { width: 1366, height: 768 }],
] as const) {
  test(`${layout}, Escape before a calendar has the focus closes the calendar, not the panel`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/incidents?period=custom');
    await openFilters(page);
    const panel = page.getByRole('dialog', { name: 'Filters' });
    const field = panel.getByRole('button', { name: 'To', exact: true });
    await expect(field).toBeVisible();
    // From inside the page: the calendar takes the focus sooner than a test can press a key.
    await field.evaluate((button) => {
      new MutationObserver((_, observer) => {
        if (!document.querySelector('[data-dates-dropdown]')) return;
        observer.disconnect();
        button.dataset.pressed = String(document.activeElement === button);
        button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      }).observe(document, { childList: true, subtree: true });
    });
    await field.click();
    await expect(field).toHaveAttribute('data-pressed', 'true');
    await expect(panel.locator('[data-dates-dropdown]')).toHaveCount(0);
    await expect(field).toBeFocused();
    await expect(panel).toBeVisible();
  });
}

test('Escape on a button inside a field closes the panel', async ({ page }) => {
  await page.goto(`/trains?station=${REAL_STATION_CRS}&time=09:00`);
  const trigger = page.getByRole('button', { name: 'Filters' });
  await openFilters(page);
  const panel = page.getByRole('dialog', { name: 'Filters' });
  await panel
    .getByRole('button', { name: /clear.*earliest departure/i })
    .first()
    .focus();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('with 200% text on a small phone, several causes and their open list are all readable', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/incidents?period=all&cause=signal_failure,track_fault,emergency_services_incident,none');
  await setTextSize(page, 200);
  await openFilters(page);
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  await expect(dialog.locator('.mantine-Pill-root')).toHaveCount(4);
  await dialog.getByRole('combobox', { name: 'Cause' }).click();
  const options = dialog.getByRole('option');
  await expect(options).toHaveCount(21);
  expect(await cutText(dialog.locator('.mantine-Pill-label'))).toEqual([]);
  expect(await cutText(options)).toEqual([]);
  expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  // The list stays when its field is scrolled out of sight.
  const lastPill = dialog.locator('.mantine-Pill-root').last();
  await options.first().evaluate((el) => {
    const sheet = el.closest('.listFilterSheet')!;
    const list = el.closest('.mantine-MultiSelect-dropdown')!;
    sheet.scrollTop += list.getBoundingClientRect().top - sheet.getBoundingClientRect().top + 40;
  });
  await expect(lastPill).not.toBeInViewport();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(options.first()).toBeVisible();
  // An option at the end of the list can be reached and picked.
  await options.filter({ hasText: 'Operating problem' }).click();
  await expect(dialog.locator('.mantine-Pill-root')).toHaveCount(5);
  await expect(page).toHaveURL(/operational_incident/);
});

test('with 200% text on a small phone, a chip that matches nothing stays in sight', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/lines?q=zzzz');
  await setTextSize(page, 200);
  await openFilters(page);
  const dialog = page.getByRole('dialog', { name: 'Filters' });
  const chip = dialog.getByRole('radio').last();
  await chip.focus();
  await page.keyboard.press('Space');
  await expect(chip).toBeChecked();
  await expect(dialog.getByText('No lines match these filters.')).toBeAttached();
  const show = dialog.getByRole('button', { name: 'Close' }).last();
  await expect(show).toBeInViewport({ ratio: 1 });
  expect(await brokenWords(dialog.locator('.listFilterFoot'))).toEqual([]);
  const foot = (await dialog.locator('.listFilterFoot').boundingBox())!;
  await expect
    .poll(async () => chip.evaluate((el: HTMLInputElement) => el.labels![0]!.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(foot.y);
});

test.describe('/trains', () => {
  test('shows the full form until the first search, then the compact bar', async ({ page }) => {
    await page.goto('/trains');
    await expect(page.getByRole('button', { name: /^Advanced options/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Filters' })).toHaveCount(0);

    await page.getByRole('combobox', { name: 'Station' }).fill(REAL_STATION_CRS);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Search' }).click();

    await expect(page.getByRole('button', { name: 'Filters' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Advanced options/ })).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`[?&]station=${REAL_STATION_CRS}(&|$)`));
  });

  test('applies a filter live and keeps it through a reload', async ({ page }) => {
    await page.goto(`/trains?station=${REAL_STATION_CRS}`);
    const searches: string[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/api/trains/search') searches.push(url.search);
      // A server render of the page itself; nav links' prefetches don't count.
      const headers = request.headers();
      if (url.pathname === '/trains' && headers.rsc && !headers['next-router-prefetch']) searches.push('RSC');
    });
    await openFilters(page);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    await dialog.getByLabel('Earliest departure (optional)').fill('09:00');
    await expect(page).toHaveURL(/[?&]time=09%3A00(&|$)/);
    await expect.poll(() => searches.some((entry) => entry.includes('from=09%3A00'))).toBe(true);
    expect(searches).not.toContain('RSC');
    await expect(page.getByTestId('list-filter-count')).toHaveText('1');

    await page.reload();
    // Its name and code: the bare code shows only until the name has loaded.
    await expect(page.getByRole('combobox', { name: 'Station' })).toHaveValue(new RegExp(`\\(${REAL_STATION_CRS}\\)$`));
    await expect(page.getByTestId('list-filter-count')).toHaveText('1');
  });

  // The seed's ZFX trains on 2099-01-05 (e2e/fixtures/seed.sql): c2c at
  // 22:30 and at 00:30 after midnight, and one with no operator at 23:00.
  test('filters by operator, across midnight into the rest of the train day', async ({ page }) => {
    await page.goto('/trains?station=ZFX&date=2099-01-05&time=22:00&until=01:30&operator=CC');
    const evening = page.getByRole('list', { name: 'Trains' });
    await expect(evening.getByRole('link', { name: /^22:30 to / })).toBeVisible();
    const afterMidnight = page.getByRole('list', { name: 'After midnight, Tue 6 Jan' });
    await expect(afterMidnight.getByRole('link', { name: /^00:30 \(next day\) to / })).toBeVisible();
    await expect(page.getByRole('link', { name: /^23:00 to / })).toHaveCount(0);

    await openFilters(page);
    const dialog = page.getByRole('dialog', { name: 'Filters' });
    // The picked operator's pill (its option in the closed list is hidden).
    await expect(dialog.getByText('CC · c2c').first()).toBeVisible();
    // 01:30 is before 22:00, so it can only be the next morning.
    await expect(dialog.getByRole('checkbox', { name: 'Next day, Tue 6 Jan' }).nth(1)).toBeChecked();

    // Without the operator, the 23:00 joins them.
    await dialog.getByRole('combobox', { name: 'Operator (optional)' }).press('Backspace');
    await expect(page).not.toHaveURL(/[?&]operator=/);
    await expect(page.getByRole('link', { name: /^23:00 to / })).toBeVisible();
  });
});

test.describe('search-only lists', () => {
  test('/operators filters its cards and keeps the search through a reload', async ({ page }) => {
    await page.goto('/operators');
    const cards = page.locator('main a[href^="/operators/"]');
    // The seed's one TOC, c2c (see e2e/fixtures/seed.sql).
    await expect(page.getByRole('link', { name: 'History for c2c' })).toBeVisible();
    const before = await cards.count();
    await page.getByRole('textbox', { name: 'Find an operator' }).fill('zzzz');
    await expect(page.getByRole('status').filter({ hasText: 'No operators match.' })).toHaveCount(1);
    await expect(cards).toHaveCount(0);
    await expect(page).toHaveURL(/[?&]q=zzzz(&|$)/);
    await expect(page).toHaveTitle('Operators: "zzzz" · Distant Signal');

    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Find an operator' })).toHaveValue('zzzz');
    await page.getByRole('button', { name: 'Show all operators' }).click();
    await expect(cards).toHaveCount(before);
  });

  test("a tram network's A to Z has Find a stop", async ({ page }) => {
    await page.goto('/transit/metrolink/stops');
    await page.getByRole('textbox', { name: 'Find a stop' }).fill('picc');
    const stops = page.getByRole('list', { name: 'Stops' }).locator('a[href^="/transit/metrolink/stops/"]');
    await expect(stops).toHaveCount(1);
    await expect(stops.first()).toHaveText('Piccadilly');
    await expect(page).toHaveURL(/[?&]q=picc(&|$)/);
    await page.reload();
    await expect(stops).toHaveCount(1);
  });
});

test.describe('issue list', () => {
  test("keeps the line page's tab in the URL under its own key", async ({ page }) => {
    await page.goto(`/lines/${REAL_LINE_ID}?dir=up`);
    await page
      .getByText(/^Upcoming \(/)
      .first()
      .click();
    await expect(page).toHaveURL(/[?&]issueTab=upcoming(&|$)/);
    await expect(page).toHaveURL(/[?&]dir=up(&|$)/);
    await page.reload();
    await expect(page.getByRole('radio', { name: /^Upcoming/ }).first()).toBeChecked();
  });

  test("the line page's train links keep the issue filters", async ({ page }) => {
    // c2c: the seed gives it an empty train population, so "Trains on this
    // line" draws its links. It has nothing wrong, so its issue list has no
    // filters to click: the filter set after load is written to the URL the
    // way the list writes it (useUrlFilterSync).
    await page.goto('/lines/c2c?tflIssueTab=ended');
    // Retried: Next.js only follows `replaceState` once it has hydrated.
    const byRoute = page.getByRole('navigation', { name: 'Group trains' }).getByRole('link', { name: 'By route' });
    await expect(async () => {
      await page.evaluate(() => {
        const url = new URL(window.location.href);
        url.searchParams.set('issueSeverity', '6');
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      });
      await expect(byRoute).toHaveAttribute('href', /[?&]issueSeverity=6(&|#)/, { timeout: 1000 });
    }).toPass();
    await byRoute.click();
    await expect(page).toHaveURL(/[?&]view=routes(&|#|$)/);
    await expect(page).toHaveURL(/[?&]tflIssueTab=ended(&|#|$)/);
    await expect(page).toHaveURL(/[?&]issueSeverity=6(&|#|$)/);

    await page.getByRole('link', { name: 'Later trains' }).filter({ visible: true }).click();
    await expect(page).toHaveURL(/[?&]at=\d\d%3A\d\d(&|#|$)/);
    await expect(page).toHaveURL(/[?&]view=routes(&|#|$)/);
    await expect(page).toHaveURL(/[?&]issueSeverity=6(&|#|$)/);

    // The station picker is a GET form: its hidden inputs carry them too.
    await page.getByText('Pick stations').click();
    const from = page.getByRole('combobox', { name: 'From' });
    await from.selectOption({ index: 1 });
    await page.getByRole('combobox', { name: 'To' }).selectOption({ index: 2 });
    await page.getByRole('button', { name: 'Show trains' }).click();
    await expect(page).toHaveURL(/[?&]from=[A-Z]{3}(&|#|$)/);
    await expect(page).toHaveURL(/[?&]tflIssueTab=ended(&|#|$)/);
    await expect(page).toHaveURL(/[?&]issueSeverity=6(&|#|$)/);
  });
});

test.describe('history pages', () => {
  test('changing the period replaces the URL, so Back leaves the page', async ({ page }) => {
    await page.goto(`/lines/${REAL_LINE_ID}`);
    await page.goto(`/lines/${REAL_LINE_ID}/history`);
    // 7 days is the default: pick 30, then back to 7.
    await page.getByText('30 days', { exact: true }).click();
    await expect(page).toHaveURL(/[?&]range=30d(&|$)/);
    await page.getByText('7 days', { exact: true }).click();
    await expect(page).toHaveURL(/[?&]range=7d(&|$)/);
    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/lines/${REAL_LINE_ID}$`));
  });
});
