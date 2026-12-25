import { expect, test, type Page } from '@playwright/test';
import { testPublicId } from '../test/apiDefaults';
import {
  CORE_LOGGED_IN_ROUTES,
  CORE_ROUTES,
  expectNoViolations,
  gotoOk,
  SESSION_COOKIE,
  sessionState,
} from './a11y-helpers';
import { logInAs, MISS_SESSION_COOKIE, PAIR_GROUP } from './missFixtures';
import { clippedOrOverflowing, cutText, largeTextProblems, setTextSize } from './narrow';
import { chooseJourneyAction, journeyActionsButton } from './journeyActions';

// Accessibility under user-environment settings that change what renders:
// a 320px-wide viewport (WCAG 1.4.10 reflow: a 1280px window at 400% zoom),
// prefers-reduced-motion (2.3.3 / user expectation) and forced colours
// (Windows high contrast). Desktop Chromium only; see playwright.config.ts.

test.describe('reflow at 320px (400% zoom)', () => {
  test.use({ viewport: { width: 320, height: 256 } });
  for (const [name, path] of CORE_ROUTES) {
    test(name, async ({ page }) => {
      await gotoOk(page, path);
      await page.waitForLoadState('networkidle');
      expect(await clippedOrOverflowing(page)).toEqual([]);
    });
  }
});

// A 320px phone whose reader has doubled the browser's text size. The tables
// on these pages are still wider than that (issue #514).
const WIDE_TABLES = /^\/lines$|board/;

async function expectLargeTextFits(page: Page) {
  await setTextSize(page, 200);
  await expect(async () => {
    expect(await largeTextProblems(page)).toEqual([]);
  }).toPass({ timeout: 5_000 });
}

test.describe('reflow at 320px with 200% text', () => {
  test.use({ viewport: { width: 320, height: 800 } });
  for (const [name, path] of CORE_ROUTES.filter(([route]) => !WIDE_TABLES.test(route))) {
    test(name, async ({ page }) => {
      await gotoOk(page, path);
      await expect(page.locator('h1').first()).toBeVisible();
      await expectLargeTextFits(page);
    });
  }

  test.describe('logged in', () => {
    test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to a raw distant_signal_session value');
    if (SESSION_COOKIE) test.use({ storageState: sessionState(SESSION_COOKIE) });

    for (const [name, path] of CORE_LOGGED_IN_ROUTES.filter(([route]) => !WIDE_TABLES.test(route))) {
      test(name, async ({ page }) => {
        await gotoOk(page, path);
        await expect(page.locator('h1').first()).toBeVisible();
        await expectLargeTextFits(page);
      });
    }

    const share = (page: Page) => page.getByRole('button', { name: 'Share this journey', exact: true }).click();
    for (const [title, open] of [
      ['Add a leg to this journey', (page: Page) => chooseJourneyAction(page, 'Add a leg')],
      ['Share this journey', share],
    ] as const) {
      test(`the "${title}" dialog`, async ({ page }) => {
        await gotoOk(page, `/journeys/${testPublicId(1)}`);
        await open(page);
        await expect(page.getByRole('dialog', { name: title })).toBeVisible();
        await expectLargeTextFits(page);
      });
    }
  });

  test.describe('the open journey actions menu', () => {
    test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to a raw distant_signal_session value');
    if (SESSION_COOKIE) test.use({ storageState: sessionState(SESSION_COOKIE) });

    for (const width of [320, 390]) {
      test(`at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await gotoOk(page, `/journeys/${testPublicId(1)}`);
        await setTextSize(page, 200);
        await journeyActionsButton(page).click();
        const menu = page.getByRole('menu');
        await expect(menu.getByRole('menuitem', { name: 'Delete journey' })).toBeVisible();
        await expect(async () => {
          const box = (await menu.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width);
          expect(await cutText(menu)).toEqual([]);
          expect(await clippedOrOverflowing(page)).toEqual([]);
        }).toPass({ timeout: 5_000 });
      });
    }
  });

  test('the "Leave this group?" dialog', async ({ page, context }) => {
    await logInAs(context, MISS_SESSION_COOKIE);
    await gotoOk(page, `/groups/${PAIR_GROUP}`);
    await page.getByRole('button', { name: 'Leave group' }).click();
    await expect(page.getByRole('dialog', { name: 'Leave this group?' })).toBeVisible();
    await expectLargeTextFits(page);
  });
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  // Anything still running after the page settles that lasts longer than a
  // blink or loops forever. A loading indicator that has finished is gone by
  // then, so what is left is decoration the viewer asked not to get.
  const SHORT_MS = 100;
  for (const [name, path] of CORE_ROUTES) {
    test(name, async ({ page }) => {
      await gotoOk(page, path);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(500);
      const running = await page.evaluate((shortMs) => {
        return document
          .getAnimations()
          .filter((a) => {
            if (a.playState !== 'running') return false;
            const t = a.effect?.getComputedTiming();
            if (!t) return false;
            const total = typeof t.endTime === 'number' ? t.endTime : Infinity;
            return total > shortMs;
          })
          .map((a) => {
            const target = (a.effect as KeyframeEffect | null)?.target;
            const name =
              a instanceof CSSAnimation ? a.animationName : a instanceof CSSTransition ? a.transitionProperty : a.id;
            const where = target
              ? `${target.tagName.toLowerCase()}.${(target.getAttribute('class') ?? '').split(' ')[0]}`
              : '?';
            return `${where}: ${name}`;
          });
      }, SHORT_MS);
      expect(running, 'animations still running under prefers-reduced-motion').toEqual([]);
    });
  }
});

test.describe('forced colours', () => {
  test.use({ forcedColors: 'active' });
  // Smoke: axe's colour rules don't apply (the browser owns the colours), so
  // this catches structural problems that only show here and confirms the
  // pages still render under the emulation.
  const FORCED_ROUTES = CORE_ROUTES.filter(([name]) =>
    ['/', '/lines', 'a line', 'a station', '/plan', '/journeys (login prompt)'].includes(name),
  );
  for (const [name, path] of FORCED_ROUTES) {
    test(name, async ({ page }) => {
      await gotoOk(page, path);
      expect(await page.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(true);
      await expect(page.locator('main')).toBeVisible();
      await expectNoViolations(page);
    });
  }
});
