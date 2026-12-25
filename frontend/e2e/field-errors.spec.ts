import { expect, test, type Locator } from '@playwright/test';
import { gotoOk, sessionState } from './a11y-helpers';
import { largeTextProblems, setTextSize } from './narrow';

// A refused submit says what is wrong under the field itself and takes the
// reader there, on a phone where the button is a screen below the field.

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

test.use({ viewport: { width: 320, height: 568 } });

async function expectFieldError(field: Locator, message: string | RegExp) {
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(message);
  await expect(field).toBeInViewport();
}

test('a new custom line without a name goes back to the Name field', async ({ page }) => {
  await gotoOk(page, '/lines/new');
  await page.getByRole('button', { name: 'Create line' }).click();
  await expectFieldError(page.getByRole('textbox', { name: 'Name' }), 'Enter a name.');

  // The station field shares its row with Add, error or not.
  const station = (await page.getByRole('combobox', { name: 'Add station' }).boundingBox())!;
  const add = (await page.getByRole('button', { name: 'Add', exact: true }).boundingBox())!;
  expect(Math.abs(station.y - add.y)).toBeLessThanOrEqual(2);
});

test('with 200% text, Add goes under the station field, which keeps its width', async ({ page }) => {
  await gotoOk(page, '/lines/new');
  await setTextSize(page, 200);
  const name = page.getByRole('textbox', { name: 'Name' });
  await name.fill('Commute');
  await page.getByRole('button', { name: 'Create line' }).click();
  const field = page.getByRole('combobox', { name: 'Add station' });
  await expectFieldError(field, 'Add at least two stations.');
  await expect(page.getByText('Add at least two stations.')).toBeInViewport();

  const station = (await field.boundingBox())!;
  const add = (await page.getByRole('button', { name: 'Add', exact: true }).boundingBox())!;
  expect(add.y).toBeGreaterThanOrEqual(station.y + station.height);
  expect(station.width).toBeCloseTo((await name.boundingBox())!.width, 0);
  expect(await largeTextProblems(page)).toEqual([]);
});

test('a save that fails is announced, and the button has focus again', async ({ page }) => {
  await page.route('**/api/lines', (route) =>
    route.request().method() === 'POST' ? route.fulfill({ status: 500, body: '' }) : route.continue(),
  );
  await gotoOk(page, '/lines/new');
  await page.getByRole('textbox', { name: 'Name' }).fill('Commute');
  for (const code of ['KGX', 'EUS']) {
    await page.getByRole('combobox', { name: 'Add station' }).fill(code);
    await page.getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('button', { name: new RegExp(`^Remove .*${code}`) })).toBeVisible();
  }
  const save = page.getByRole('button', { name: 'Create line' });
  await save.click();
  await expect(page.getByRole('alert').filter({ hasText: "Couldn't save this line" })).toBeVisible();
  await expect(save).toBeFocused();
});

test('tracking a train without an origin goes back to the origin field', async ({ page }) => {
  await gotoOk(page, '/track?mode=pick');
  await page.getByRole('button', { name: 'Track this train' }).click();
  await expectFieldError(page.getByRole('combobox', { name: 'Origin station' }), /^Pick an origin station/);
});

test('a time window without a time goes to the times', async ({ page }) => {
  await gotoOk(page, '/track?mode=window&origin=KGX&destination=EUS');
  await page.getByRole('button', { name: 'Search for a train' }).click();
  await expectFieldError(page.getByLabel('Earliest departure (optional)'), /Enter at least one of these four times\./);
});

test.describe('the note that a custom line needs an account', () => {
  test('is shown to a logged-out visitor', async ({ page }) => {
    await gotoOk(page, '/lines/new');
    await expect(page.getByText(/needs a Distant Signal account/)).toBeVisible();
  });

  test.describe('logged in', () => {
    test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to a raw distant_signal_session value');
    if (SESSION_COOKIE) test.use({ storageState: sessionState(SESSION_COOKIE) });

    test('is not shown', async ({ page }) => {
      await gotoOk(page, '/lines/new');
      await expect(page.getByRole('button', { name: 'Create line' })).toBeVisible();
      await expect(page.getByText(/needs a Distant Signal account/)).toHaveCount(0);
    });
  });
});
