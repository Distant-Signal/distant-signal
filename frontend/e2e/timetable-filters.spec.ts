import { expect, test } from '@playwright/test';
import { gotoOk } from './a11y-helpers';
import { clippedOrOverflowing, cutText, PHONE_WIDTHS } from './narrow';

// A line's timetable filters are two to a row on a phone, so the first train
// isn't pushed down by a ragged stack of controls. The seed publishes c2c's
// timetable, with no trains.

for (const width of PHONE_WIDTHS) {
  test(`line timetable filters at ${width}px: three even rows, nothing cut off`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await gotoOk(page, '/lines/c2c/timetable');
    const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Show timetable' }) });
    const controls = form.locator('select, input:not([type="hidden"]), button[type="submit"]');
    await expect(controls).toHaveCount(6);
    const tops = await controls.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().bottom)));
    expect(new Set(tops).size).toBe(3);
    expect(await cutText(form.getByRole('button', { name: 'Show timetable' }))).toEqual([]);
    expect(await clippedOrOverflowing(page)).toEqual([]);
  });
}
