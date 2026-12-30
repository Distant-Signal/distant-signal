import { expect, test, type Page } from '@playwright/test';
import { gotoOk } from './a11y-helpers';

// A line whose timetable has no trains today: the seed's Heathrow Express,
// with nothing reported on it and its next train tomorrow.

const LINE = 'heathrow-express';
const BADGE = 'No trains today';
const NEXT = 'The next trains are tomorrow.';

/** The api checks the planner's timetable, and looks for the next day, in the
 * background from its first answer. */
async function searched(page: Page) {
  await expect(async () => {
    await gotoOk(page, `/lines/${LINE}`);
    await expect(page.getByRole('main').getByText(NEXT, { exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
}

test('the line page says that it has no trains, and when it next does', async ({ page }) => {
  await searched(page);
  const main = page.getByRole('main');
  await expect(main.locator('[data-status-badge]').first()).toHaveText(BADGE);
  await expect(main.getByText('No issues reported on this line.')).toBeVisible();
  await expect(main.getByText(/good service/i)).toHaveCount(0);
});

test('its timetable doesn’t blame the filters', async ({ page }) => {
  await searched(page);
  await gotoOk(page, `/lines/${LINE}/timetable`);
  const main = page.getByRole('main');
  await expect(main.getByText(/^No trains today\./)).toBeVisible();
  await expect(main.getByText(/match/)).toHaveCount(0);
});

test('a line that the two timetables disagree about says nothing of the kind', async ({ page }) => {
  await searched(page);
  await gotoOk(page, '/lines/c2c');
  await expect(page.getByRole('main').locator('[data-status-badge]').first()).toHaveText('Good service');
  await expect(page.getByText(BADGE)).toHaveCount(0);
});

test('the lists count it apart from the good ones', async ({ page }) => {
  await searched(page);
  await gotoOk(page, '/lines');
  await page.getByLabel('Find a line').fill('Heathrow Express');
  await expect(page.getByRole('main').getByText(BADGE, { exact: true }).first()).toBeVisible();
  await gotoOk(page, '/status');
  await expect(page.getByText(/(1 has|\d+ have) no trains today\./)).toBeVisible();
});
