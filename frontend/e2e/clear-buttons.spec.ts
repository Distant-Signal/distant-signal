import { expect, test, type Page } from '@playwright/test';
import { gotoOk } from './a11y-helpers';

// The clear button inside a field is at least 24px square (WCAG 2.5.8) and
// stays inside its field. One of each kind: a station field's and a list
// search's own button, and the one Mantine draws in a `clearable` field.

test.use({ viewport: { width: 390, height: 844 } });

async function expectClearButton(page: Page, name: string) {
  const button = page.getByLabel(name, { exact: true });
  await expect(button).toBeVisible();
  const box = await button.evaluate((element) => {
    const own = element.getBoundingClientRect();
    const field = element.closest('.mantine-Input-wrapper')!.getBoundingClientRect();
    return {
      width: own.width,
      height: own.height,
      inside: own.top >= field.top && own.bottom <= field.bottom && own.left >= field.left && own.right <= field.right,
    };
  });
  expect(box.width, name).toBeGreaterThanOrEqual(24);
  expect(box.height, name).toBeGreaterThanOrEqual(24);
  expect(box.inside, name).toBe(true);
}

test('a station field', async ({ page }) => {
  await gotoOk(page, '/track?mode=pick');
  const origin = page.getByRole('combobox', { name: 'Origin station' });
  await origin.fill('MKC');
  await origin.blur();
  await expectClearButton(page, 'Clear Origin station');
});

test('a list search', async ({ page }) => {
  await gotoOk(page, '/lines');
  await page.getByRole('textbox', { name: 'Find a line' }).fill('a');
  await expectClearButton(page, 'Clear search');
});

test('a filter that can be cleared', async ({ page }) => {
  await gotoOk(page, '/incidents?operator=SW');
  await page.getByRole('button', { name: /^Filters/ }).click();
  await expectClearButton(page, 'Clear operator filter');
});
