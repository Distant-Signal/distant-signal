import { expect, test, type Locator } from '@playwright/test';
import { gotoOk, sessionState } from './a11y-helpers';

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
  const station = await page.getByRole('combobox', { name: 'Add station' }).boundingBox();
  const add = await page.getByRole('button', { name: 'Add', exact: true }).boundingBox();
  expect(Math.abs((station?.y ?? 0) - (add?.y ?? 999))).toBeLessThanOrEqual(2);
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
