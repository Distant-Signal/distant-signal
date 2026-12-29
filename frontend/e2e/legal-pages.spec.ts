import { test, expect, type Page } from '@playwright/test';
import { SOURCE_CODE_URL } from '../lib/sourceCode';
import { openNavDrawer, waitForSessionNav } from './navDrawer';

test('/attribution renders every required data-source credit', async ({ page }) => {
  await page.goto('/attribution');
  await expect(page.getByRole('heading', { level: 1, name: 'Data sources and licences' })).toBeVisible();
  const main = page.locator('main');
  await expect(main.getByText('Powered by TfL Open Data')).toBeVisible();
  await expect(
    main.getByRole('link', {
      name: 'Contains Information of Network Rail Infrastructure Limited licensed under the following licence',
    }),
  ).toBeVisible();
  await expect(main.getByText(/^Source: RSP/)).toBeVisible();
  await expect(main.getByRole('link', { name: 'CC BY 4.0' })).toBeVisible();
  await expect(
    main.getByLabel(/^Translink/).getByText(/Contains public sector information licensed under the/),
  ).toBeVisible();
  // The tram network's credit, shown while the api serves it (the
  // frontend-e2e job sets API_TRANSIT_NETWORKS=metrolink).
  const metrolink = main.getByLabel(/^Manchester Metrolink/);
  await expect(metrolink.getByText(/Contains public sector information licensed under the/)).toBeVisible();
  await expect(metrolink.getByText(/Metrolink is a trademark of Transport for Greater Manchester/)).toBeVisible();
});

// The footer is in the root layout, so any page shows it. /attribution is
// used because it needs no backend data to render.
test('the footer links to /attribution', async ({ page }) => {
  await page.goto('/attribution');
  const footerNav = page.getByRole('contentinfo').getByRole('navigation', { name: 'Site information' });
  await expect(footerNav.getByRole('link', { name: 'Data sources and licences' })).toHaveAttribute(
    'href',
    '/attribution',
  );
});

// AGPL-3.0 section 13: every page links the source, and the api lists the
// running images' commits (none here: the e2e api runs without the chart).
test('the footer links the source code, and /api/version answers', async ({ page, request }) => {
  await page.goto('/attribution');
  const footerNav = page.getByRole('contentinfo').getByRole('navigation', { name: 'Site information' });
  await expect(footerNav.getByRole('link', { name: 'Source code (opens in a new tab)' })).toHaveAttribute(
    'href',
    SOURCE_CODE_URL,
  );
  const response = await request.get('/api/version');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ images: [] });
});

const LEGAL_PAGES_RENDERED = process.env.LEGAL_PAGES_PREVIEW === 'true' || process.env.LEGAL_PAGES_PUBLISHED === 'true';

// "Send feedback" opens the Contact page, whose first section gives the
// address: from the menu on a phone and from the footer at any width.
test.describe('send feedback', () => {
  test.skip(!LEGAL_PAGES_RENDERED, 'the Contact page is off');

  async function expectFeedback(page: Page) {
    await expect(page).toHaveURL(/\/contact$/);
    const main = page.locator('main');
    await expect(main.getByRole('heading', { level: 2 }).first()).toHaveText('Send feedback');
    const email = main.locator('a[href*="subject="]');
    await expect(email).toHaveAttribute('href', /^mailto:[^?]+\?subject=Distant%20Signal%20feedback$/);
    await expect(email).toBeInViewport();
  }

  for (const [width, height] of [
    [390, 844],
    [1366, 768],
  ] as const) {
    test(`from the footer at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/attribution');
      await page.getByRole('contentinfo').getByRole('link', { name: 'Send feedback' }).click();
      await expectFeedback(page);
    });
  }

  test('from the menu on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/attribution');
    const drawer = await openNavDrawer(page);
    await drawer.getByRole('link', { name: 'Send feedback' }).click();
    await expect(drawer).toBeHidden();
    await expectFeedback(page);
  });
});

test.describe('send feedback, logged in', () => {
  const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
  test.skip(!LEGAL_PAGES_RENDERED || !SESSION_COOKIE, 'needs the Contact page and a seeded session');

  test('is the last link in the account menu', async ({ page, context }) => {
    await context.addCookies([
      {
        name: 'distant_signal_session',
        value: SESSION_COOKIE!,
        url: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
      },
    ]);
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/attribution');
    await waitForSessionNav(page);
    await page
      .getByRole('navigation', { name: 'Main', exact: true })
      .getByRole('button', { name: /, account menu for / })
      .click();
    const links = page.getByRole('menu').getByRole('menuitem').and(page.locator('a'));
    await expect(links.last()).toHaveText('Send feedback');
    await expect(links.last()).toHaveAttribute('href', '/contact');
  });
});

test.describe('draft legal pages', () => {
  for (const path of ['/privacy', '/terms', '/cookies', '/contact']) {
    test(`${path} ${LEGAL_PAGES_RENDERED ? 'renders' : '404s while unpublished'}`, async ({ page }) => {
      const response = await page.goto(path);
      if (LEGAL_PAGES_RENDERED) {
        expect(response?.status()).toBe(200);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      } else {
        expect(response?.status()).toBe(404);
        await expect(
          page.getByRole('navigation', { name: 'Site information' }).getByRole('link', { name: 'Privacy' }),
        ).toHaveCount(0);
      }
    });
  }
});
