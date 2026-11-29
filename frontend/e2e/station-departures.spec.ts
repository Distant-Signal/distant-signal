import { test, expect } from '@playwright/test';

// The station page shows no departure board of its own: its "Departures"
// link and the call to action where the board used to be both go to the
// train search, pre-filled with the station.

const REAL_STATION_CRS = process.env.E2E_REAL_STATION_CRS ?? 'KGX';
// The field shows the bare code, then "London Kings Cross (KGX)" once the
// search has looked the name up.
const STATION_FIELD_VALUE = new RegExp(`^(${REAL_STATION_CRS}|.+ \\(${REAL_STATION_CRS}\\))$`);

test.describe('station page departures', () => {
  test('"Departures" opens the train search with the station filled in', async ({ page }) => {
    await page.goto(`/stations/${REAL_STATION_CRS}`);
    await expect(page.getByRole('button', { name: 'Scheduled departures' })).toHaveCount(0);

    // With a board on the page (the api answers one even for a station with
    // no trains), the "On this page" link jumps to it and the board's own
    // "Later trains" link goes to the search; with none, "Departures" goes there.
    const onThisPage = page.getByRole('navigation', { name: 'On this page' });
    const later = page.getByRole('link', { name: 'Later trains' });
    if ((await later.count()) > 0) {
      await expect(onThisPage.getByRole('link', { name: 'Departures' })).toHaveAttribute('href', '#board');
      await later.click();
    } else {
      await onThisPage.getByRole('link', { name: 'Departures' }).click();
    }

    await expect(page).toHaveURL(new RegExp(`/trains\\?station=${REAL_STATION_CRS}$`));
    await expect(page.getByRole('combobox', { name: 'Station' })).toHaveValue(STATION_FIELD_VALUE);
  });

  test('the call to action goes to the same search, from the keyboard too', async ({ page }) => {
    await page.goto(`/stations/${REAL_STATION_CRS}#departures`);
    const cta = page.getByRole('link', { name: /^See departures from / });
    await expect(cta).toHaveAttribute('href', `/trains?station=${REAL_STATION_CRS}`);

    await cta.focus();
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(new RegExp(`/trains\\?station=${REAL_STATION_CRS}$`));
    await expect(page.getByRole('combobox', { name: 'Station' })).toHaveValue(STATION_FIELD_VALUE);
  });
});
