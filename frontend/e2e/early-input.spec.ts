import { test, expect, type Locator, type Page } from '@playwright/test';
import { waitUntilHydrated } from './a11y-helpers';
import { logIn, SESSION_COOKIE } from './screenReaderFixtures';

// What someone fills in on a slow phone before the page is live is kept
// (lib/earlyInput.ts). The page's scripts are held back until the fields are
// filled in, then let go; the last test slows the page down instead.

/** Holds the page's scripts back; the function returned lets them through. */
async function holdScripts(page: Page): Promise<() => void> {
  let letGo = () => {};
  const held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route('**/_next/static/**/*.js*', async (route) => {
    await held;
    await route.continue();
  });
  return letGo;
}

const isLive = (field: Locator) =>
  field.evaluate((element) => Object.keys(element).some((key) => key.startsWith('__reactProps$')));

/** Opens `path` with its scripts held back, and waits for `field` to show. */
async function openHeld(page: Page, path: string, field: Locator) {
  const letGo = await holdScripts(page);
  await page.goto(path, { waitUntil: 'commit' });
  await field.waitFor();
  expect(await isLive(field)).toBe(false);
  return letGo;
}

test.describe('what is filled in before the page is live', () => {
  let errors: string[] = [];
  test.beforeEach(({ page }) => {
    errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
  });
  test.afterEach(() => {
    expect(errors).toEqual([]);
  });

  test('a station name is searched for as if just typed', async ({ page }) => {
    const from = page.getByRole('combobox', { name: 'From', exact: true });
    const letGo = await openHeld(page, '/plan', from);
    await from.click();
    await page.keyboard.type('Boardf');
    letGo();

    const option = page.getByRole('option', { name: 'ZBD · Boardfield' });
    await expect(option).toBeVisible();
    await expect(from).toHaveValue('Boardf');
    await option.click();
    await expect(from).toHaveValue(/Boardfield/);
  });

  test('a station whose field was left is taken', async ({ page }) => {
    const from = page.getByRole('combobox', { name: 'From', exact: true });
    const to = page.getByRole('combobox', { name: 'To', exact: true });
    const letGo = await openHeld(page, '/plan', from);
    await from.click();
    await page.keyboard.type('Boardfield');
    await to.click();
    await page.keyboard.type('Dunm');
    letGo();

    await expect(from).toHaveValue('Boardfield (ZBD)');
    await expect(to).toHaveValue('Dunm');
    await expect(to).toBeFocused();
    await expect(page.getByRole('option', { name: 'ZBG · Dunmere' })).toBeVisible();
  });

  test('nothing is lost of a name still being typed', async ({ page }) => {
    const from = page.getByRole('combobox', { name: 'From', exact: true });
    const letGo = await openHeld(page, '/plan', from);
    await from.click();
    await page.keyboard.type('Boar');
    letGo();
    for (const letter of 'dfield') {
      await page.keyboard.type(letter);
      await page.waitForTimeout(60);
    }
    await waitUntilHydrated(from);
    await expect(page.getByRole('option', { name: 'ZBD · Boardfield' })).toBeVisible();
    await expect(from).toHaveValue('Boardfield');
  });

  test('a list being looked through is filtered', async ({ page }) => {
    const find = page.getByRole('textbox', { name: 'Find an operator' });
    const letGo = await openHeld(page, '/operators', find);
    await find.click();
    await page.keyboard.type('no such operator');
    letGo();
    await waitUntilHydrated(find);
    await expect(find).toHaveValue('no such operator');
    await expect(page.getByRole('main')).toContainText(/No operators/i);
  });

  test.describe('logged in', () => {
    test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to the seed session');
    test.beforeEach(({ context }) => logIn(context));

    test('times count towards what a journey still needs', async ({ page }) => {
      const leaves = page.getByRole('textbox', { name: 'Leaves', exact: true });
      const arrives = page.getByRole('textbox', { name: 'Arrives', exact: true });
      const letGo = await openHeld(page, '/plan?mode=untracked', leaves);
      await leaves.fill('08:30');
      await arrives.fill('08:50');
      letGo();
      await waitUntilHydrated(leaves);
      await expect(leaves).toHaveValue('08:30');
      await expect(arrives).toHaveValue('08:50');
      await expect(page.getByRole('button', { name: 'Start journey' })).toBeEnabled();
    });

    test('a regular journey keeps its times and switch', async ({ page }) => {
      const back = page.getByRole('switch', { name: 'Add the return journey' });
      const time = page.getByRole('textbox', { name: 'Time', exact: true }).first();
      const minutes = page.getByRole('textbox', { name: 'Minutes to get to the station' }).first();
      const letGo = await openHeld(page, '/journeys/regular/new', time);
      await time.fill('08:10');
      await minutes.fill('7');
      await back.check({ force: true });
      letGo();
      // What the switch adds.
      await expect(page.getByRole('radiogroup', { name: 'Coming back' })).toBeVisible();
      await expect(back).toBeChecked();
      await expect(time).toHaveValue('08:10');
      await expect(minutes).toHaveValue('7');
    });
  });

  test('a station typed on a slowed page is kept', async ({ page, context }) => {
    test.setTimeout(90_000);
    // "Slow 4G", and a processor a quarter as fast.
    const devtools = await context.newCDPSession(page);
    await devtools.send('Network.enable');
    await devtools.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 562,
      downloadThroughput: (1.44 * 1024 * 1024) / 8,
      uploadThroughput: (675 * 1024) / 8,
    });
    await devtools.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const from = page.getByRole('combobox', { name: 'From', exact: true });
    await page.goto('/plan', { waitUntil: 'commit' });
    await from.fill('Boardf');
    expect(await isLive(from)).toBe(false);
    await waitUntilHydrated(from);
    await expect(page.getByRole('option', { name: 'ZBD · Boardfield' })).toBeVisible({ timeout: 20_000 });
    await expect(from).toHaveValue('Boardf');
  });
});
