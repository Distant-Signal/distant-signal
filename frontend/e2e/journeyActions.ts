import type { Locator, Page } from '@playwright/test';

/** The menu of the owner's actions beside a journey's name. */
export function journeyActionsButton(page: Page): Locator {
  return page.getByRole('button', { name: 'More actions for this journey' });
}

/** Opens the menu and chooses `name`. */
export async function chooseJourneyAction(page: Page, name: string): Promise<void> {
  await journeyActionsButton(page).click();
  await page.getByRole('menuitem', { name, exact: true }).click();
}
