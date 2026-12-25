import { expect, test, type Locator, type Page } from '@playwright/test';
import { gotoOk } from './a11y-helpers';
import { brokenWords, clippedOrOverflowing, cutText, PHONE_WIDTHS, setTextSize } from './narrow';

// A line's timetable filters: whole choices on a phone, and as few rows as
// that allows. The seed publishes c2c's timetable, with no trains and no
// station names, so the tests write long ones in.

const LONG_NAME = 'London Fenchurch Street';

/** The filters, with a station of a long name chosen as From and To. */
async function openFilters(page: Page): Promise<Locator> {
  await gotoOk(page, '/lines/c2c/timetable');
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Show timetable' }) });
  await chooseStations(form, LONG_NAME);
  return form;
}

/** Chooses a station as From and To, and gives it this name. */
async function chooseStations(form: Locator, stationName: string): Promise<void> {
  for (const label of ['From', 'To']) {
    const field = form.getByRole('combobox', { name: label, exact: true });
    await field.selectOption({ index: 1 });
    await field.evaluate((select: HTMLSelectElement, name) => {
      select.selectedOptions[0]!.text = name;
    }, stationName);
  }
}

/** Chosen options wider than their select, which cuts them off. Their text
 * isn't in the page's, so it is measured. */
async function cutChoices(form: Locator): Promise<string[]> {
  return form.locator('select').evaluateAll((selects) =>
    (selects as HTMLSelectElement[]).flatMap((select) => {
      const style = getComputedStyle(select);
      const context = document.createElement('canvas').getContext('2d')!;
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const text = select.selectedOptions[0]?.text ?? '';
      const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      return context.measureText(text).width > room ? [text] : [];
    }),
  );
}

for (const width of PHONE_WIDTHS) {
  test(`line timetable filters at ${width}px: five rows, nothing cut off`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const form = await openFilters(page);
    const controls = form.locator('select, input:not([type="hidden"]), button[type="submit"]');
    await expect(controls).toHaveCount(6);
    const bottoms = await controls.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().bottom)));
    expect(new Set(bottoms).size).toBe(5);
    expect(await cutChoices(form)).toEqual([]);
    expect(await cutText(form.getByRole('button', { name: 'Show timetable' }))).toEqual([]);
    expect(await clippedOrOverflowing(page)).toEqual([]);
  });

  test(`line timetable filters at ${width}px with 200% text: the button's words stay whole`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const form = await openFilters(page);
    await setTextSize(page, 200);
    await expect(async () => {
      const button = form.getByRole('button', { name: 'Show timetable' });
      expect(await brokenWords(button)).toEqual([]);
      expect(await cutText(button)).toEqual([]);
      expect(await clippedOrOverflowing(page)).toEqual([]);
    }).toPass({ timeout: 5_000 });
  });
}

test('line timetable filters on a laptop: one row, the button on one line', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  const form = await openFilters(page);
  expect(await cutChoices(form)).toEqual([]);
  const controls = form.locator('select, input:not([type="hidden"]), button[type="submit"]');
  await expect(controls).toHaveCount(6);
  const bottoms = await controls.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().bottom)));
  expect(new Set(bottoms).size).toBe(1);
  const lines = await form.getByText('Show timetable', { exact: true }).evaluate((label) => {
    const range = document.createRange();
    range.selectNodeContents(label.firstChild!);
    return range.getClientRects().length;
  });
  expect(lines).toBe(1);
});

test("the line page's station picker on a laptop: a longer name isn't cut off", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await gotoOk(page, '/lines/c2c');
  await page.getByText('Pick stations').click();
  const form = page.locator('form').filter({ has: page.getByRole('button', { name: 'Show trains' }) });
  await expect(form).toBeVisible();
  await chooseStations(form, 'Chafford Hundred Lakeside');
  expect(await cutChoices(form)).toEqual([]);
});
