import { expect, type Page } from '@playwright/test';
import { settleTransitions, waitUntilHydrated } from './a11y-helpers';

/** Waits for what was just opened to stop moving, which it starts to a frame or
 * two after it is drawn. A press on a field that is still moving can go down on
 * it and up on something else, and be lost. */
export async function stopsMoving(page: Page) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await settleTransitions(page);
}

/** Opens the Filters panel, on a phone a sheet that slides up. */
export async function openFilters(page: Page) {
  const trigger = page.getByRole('button', { name: 'Filters' });
  await waitUntilHydrated(trigger);
  await trigger.click();
  const panel = page.getByRole('dialog', { name: 'Filters' });
  await expect(panel).toBeVisible();
  await stopsMoving(page);
}
