import { expect, test } from '@playwright/test';
import { gotoOk } from './a11y-helpers';
import { brokenWords, clippedOrOverflowing, cutText, outsideRow, setTextSize } from './narrow';

// The Status page's five counts on phones: small enough that the lines to
// watch start in the first screen, with every label whole.

for (const [width, height] of [
  [320, 568],
  [390, 844],
  [600, 960],
] as const) {
  test(`the counts leave room for the lines to watch at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto('/status');
    const tiles = page.locator('[data-status-tile]');
    await expect(tiles).toHaveCount(5);

    const heading = await page.getByRole('heading', { name: 'Lines to watch' }).boundingBox();
    const top = (await tiles.first().boundingBox())?.y ?? 0;
    expect(heading).not.toBeNull();
    expect((heading?.y ?? 0) + (heading?.height ?? 0)).toBeLessThan(height);
    expect((heading?.y ?? 0) - top).toBeLessThan(200);

    // Two over three: both rows full.
    const rows = await tiles.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    expect(rows.filter((y) => y === rows[0])).toHaveLength(2);
    expect(rows.filter((y) => y === rows[4])).toHaveLength(3);

    const cut = await tiles.evaluateAll((els) =>
      els.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
    );
    expect(cut).toEqual([]);
    for (const link of await tiles.filter({ has: page.getByRole('link') }).all()) {
      expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
}

// Larger text: fewer counts on a row, and no label cut or broken.
for (const width of [320, 390]) {
  for (const percent of [115, 130, 150, 175, 200]) {
    test(`the counts are whole at ${width}px with ${percent}% text`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await gotoOk(page, '/status');
      const tiles = page.locator('[data-status-tile]');
      await expect(tiles).toHaveCount(5);
      await setTextSize(page, percent);
      await expect(async () => {
        expect(await cutText(tiles)).toEqual([]);
        expect(await brokenWords(tiles)).toEqual([]);
        expect(await outsideRow(tiles)).toEqual([]);
        expect(await clippedOrOverflowing(page)).toEqual([]);
      }).toPass({ timeout: 5_000 });
    });
  }
}
