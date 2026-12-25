import type { Page } from '@playwright/test';

/** Marks every train the search finds as cancelled, with a reason. */
export async function withCancelledTrains(page: Page) {
  await page.route('**/api/trains/search?*', async (route) => {
    const response = await route.fetch();
    const body = (await response.json()) as { results: { live: unknown }[] };
    for (const train of body.results) {
      train.live = {
        status: 'cancelled',
        delayMinutes: 0,
        delayProvisional: false,
        cancelled: true,
        cancelReason: 'Points failure (including no fault found)',
        lastReportedLocation: null,
      };
    }
    await route.fulfill({ response, json: body });
  });
}
