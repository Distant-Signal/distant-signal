import { test, expect, type Page } from '@playwright/test';

// Task 1.1 (docs/superpowers/sdd/2026-09-17-ux-fixes-phase1-crosscutting):
// `<main>` (app/layout.tsx's `<Container component="main" size="lg" px={0}
// style={{ flex: 1 }}>`) used to shrink-wrap to its own content's width
// instead of matching the nav's Container immediately above it (`<Container
// size="lg" px={0}>`, now in components/AppNavBar.tsx -- byte-for-byte
// the same `size`/
// `px`), so a page's content edge drifted away from the nav's on every
// route whose content didn't happen to measure exactly 1140px wide (the
// `lg` breakpoint). Confirmed against the installed
// `node_modules/@mantine/core/styles/Container.css`: the
// `[data-strategy='block']` rule this renders under sets only `max-width`
// + `margin-inline: auto`, no `width`. A flex item with `width: auto`
// normally stretches to fill the cross axis (`body`'s `display: flex;
// flex-direction: column` defaults `align-items` to `normal`, which
// computes to `stretch`), but per the Flexbox spec that stretch is skipped
// whenever the item's cross-axis margins are auto -- exactly what
// `margin-inline: auto` produces here -- falling back to shrink-to-fit
// sizing instead (verified against a live dev server: pre-fix, `<main>`
// measured a different width per route -- 1008px on `/`, 824px on
// `/train/[uid]/[date]`, 225px on `/groups/[id]` at 1440px viewport width
// -- tracking each page's own content rather than the nav's 1140px). This
// is also why `align-self: stretch` alone would NOT have fixed it: the
// same auto-margin carve-out suppresses an explicit `stretch` too. The fix
// (layout.tsx) adds `w="100%"` to give the Container an explicit,
// non-auto width, which `max-width: 1140px` then clamps identically to the
// nav's, with `margin-inline: auto` centering the clamped box the same
// way on both.
//
// This spec is the regression net: it asserts `<main>`'s bounding box
// matches the nav Container's exactly, so a future edit that drops
// `w="100%"` (or otherwise reintroduces shrink-wrap) fails a real,
// rendered-DOM assertion rather than drifting silently.
//
// Route selection and the `E2E_TRAIN_UID`/`E2E_TRAIN_DATE`/`E2E_GROUP_ID`
// skip pattern mirror e2e/accessibility.spec.ts's own (see that file's
// top-of-file comment for the full rationale -- a train UID/date pair has
// no stable fixture to default to, and a group id is account-specific).
const TRAIN_UID = process.env.E2E_TRAIN_UID;
const TRAIN_DATE = process.env.E2E_TRAIN_DATE;
const GROUP_ID = process.env.E2E_GROUP_ID;

async function expectMainMatchesNavWidth(page: Page) {
  // By role, not `nav[aria-label="Main"]`: while the session check streams
  // in, React holds the finished bar in a `<div hidden>` beside the
  // logged-out fallback (app/layout.tsx's `<Suspense>`), so a CSS locator
  // briefly matches two Containers. The hidden one is out of the
  // accessibility tree; e2e/nav.spec.ts's `mainNav` says more.
  await expect(page.getByRole('navigation', { name: 'Main', exact: true })).toBeVisible();
  await expect(page.locator('main.mantine-Container-root')).toBeVisible();

  // Both boxes in one `evaluate`: the same swap can detach the bar between
  // two separate measurements.
  const boxes = await page.evaluate(() => {
    const box = (selector: string) => {
      const rect = document.querySelector(selector)?.getBoundingClientRect();
      return rect && { x: rect.x, width: rect.width };
    };
    return {
      navBox: box('nav[aria-label="Main"]:not([hidden] *) > .mantine-Container-root'),
      mainBox: box('main.mantine-Container-root'),
    };
  });
  const { navBox, mainBox } = boxes;
  if (!navBox || !mainBox) {
    throw new Error('Could not measure the nav Container or <main> -- one of them did not render.');
  }

  // Same box, not just same width: a Container that stretched but lost its
  // `margin-inline: auto` centering would still fail here, since its left
  // edge (`x`) would no longer line up with the nav's.
  expect(mainBox.width, 'main width should equal the nav Container width').toBeCloseTo(navBox.width, 0);
  expect(mainBox.x, 'main left edge should equal the nav Container left edge').toBeCloseTo(navBox.x, 0);
}

test.describe('narrow pages start at the left edge of the page container (desktop 1440x900)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  const textLeft = (page: Page) =>
    page.locator('main h1').evaluate((heading) => Math.round(heading.getBoundingClientRect().left));

  for (const [path, width] of [
    ['/lines/new', 'form'],
    ['/groups/new', 'form'],
    ['/track', 'form'],
    ['/account/preferences', 'form'],
    ['/attribution', 'reading'],
    ['/connect-claude', 'reading'],
    ['/developers', 'reference'],
  ] as const) {
    test(path, async ({ page }) => {
      await page.goto('/status');
      const left = await textLeft(page);
      await page.goto(path);
      await expect(page.locator(`main [data-page-width="${width}"]`)).toHaveCount(1);
      expect(await textLeft(page)).toBe(left);
    });
  }
});

test('a full stop after an outside link stays on the line of its icon', async ({ page }) => {
  await page.goto('/attribution');
  let checked = 0;
  // Widths a few pixels apart, so that some line ends at almost every link.
  for (let width = 320; width <= 660; width += 10) {
    await page.setViewportSize({ width, height: 900 });
    const result = await page.locator('main a [data-external-link-marker]').evaluateAll((markers) => {
      const alone: string[] = [];
      let count = 0;
      for (const marker of markers) {
        const link = marker.closest('a')!;
        const after = link.nextSibling;
        if (!(after instanceof Text) || !/^[.,)]/.test(after.data)) continue;
        count += 1;
        const range = document.createRange();
        range.setStart(after, 0);
        range.setEnd(after, 1);
        const icon = marker.querySelector('svg')!.getBoundingClientRect();
        if (range.getBoundingClientRect().top > icon.bottom) alone.push(link.textContent);
      }
      return { alone, count };
    });
    expect(result.alone, `at ${width}px`).toEqual([]);
    checked += result.count;
  }
  expect(checked).toBeGreaterThan(0);
});

test('a reading page has about 70 characters a line', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/privacy');
  // Characters over lines, for the paragraphs of body text long enough for
  // the short last line not to matter.
  const perLine = await page.locator('main p').evaluateAll((paragraphs) =>
    paragraphs
      .filter((p) => p.textContent.length > 250 && getComputedStyle(p).fontSize === '16px')
      .map((p) => {
        const lines = p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight);
        return p.textContent.length / (lines - 0.5);
      }),
  );
  expect(perLine.length).toBeGreaterThan(0);
  const average = perLine.reduce((sum, value) => sum + value, 0) / perLine.length;
  expect(average).toBeGreaterThan(62);
  expect(average).toBeLessThan(80);
});

test.describe('<main> width matches the nav Container (desktop 1440x900)', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('/', async ({ page }) => {
    await page.goto('/');
    await expectMainMatchesNavWidth(page);
  });

  test('/train/[uid]/[date]', async ({ page }) => {
    test.skip(
      !TRAIN_UID || !TRAIN_DATE,
      'set E2E_TRAIN_UID and E2E_TRAIN_DATE (YYYY-MM-DD) to a schedule that is live right now',
    );
    await page.goto(`/train/${TRAIN_UID}/${TRAIN_DATE}`);
    await expectMainMatchesNavWidth(page);
  });

  test('/groups/[id]', async ({ page }) => {
    test.skip(
      !GROUP_ID,
      'set E2E_GROUP_ID to a group id (the page renders a content column either way -- logged in or not)',
    );
    await page.goto(`/groups/${GROUP_ID}`);
    await expectMainMatchesNavWidth(page);
  });
});

/** The left edge of the one element `selector` matches. */
async function contentLeft(page: Page, selector: string): Promise<number> {
  return page.locator(selector).evaluate((root) => root.getBoundingClientRect().left);
}

test.describe('the footer lines up with the page content', () => {
  // A phone, the usual laptop, and two screens wider than the column.
  for (const width of [390, 1366, 1920, 3440]) {
    test(`${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/plan');
      await expect(page.getByRole('contentinfo')).toBeVisible();
      const heading = await contentLeft(page, 'main h1');
      const links = await contentLeft(page, 'footer nav[aria-label="Site information"]');
      expect(links).toBeCloseTo(heading, 0);
      // The rule above it still spans the window.
      const footer = await page.locator('footer.siteFooter').boundingBox();
      expect(footer?.width).toBeCloseTo(await page.evaluate(() => document.documentElement.clientWidth), 0);
    });
  }
});
