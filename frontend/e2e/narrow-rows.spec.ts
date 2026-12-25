import { expect, test } from '@playwright/test';
import { gotoOk, sessionState } from './a11y-helpers';
import { brokenWords, clippedOrOverflowing, cutText, outsideRow, PHONE_WIDTHS, setTextSize, withText } from './narrow';
import { SAME_ORIGIN_HEADERS } from './sameOrigin';

// Rows of text and controls on small phones: a row without the room wraps,
// it doesn't cut its text or its buttons.

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
const GROUP_ID = process.env.E2E_GROUP_ID;

test.use({ extraHTTPHeaders: SAME_ORIGIN_HEADERS });

for (const width of PHONE_WIDTHS) {
  test.describe(`rows at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('the Track mode switch shows both options in full', async ({ page }) => {
      await gotoOk(page, '/track');
      const modes = page.getByRole('radiogroup', { name: 'How do you want to find the train?' });
      await expect(modes).toBeVisible();
      expect(await cutText(modes)).toEqual([]);
      expect(await clippedOrOverflowing(page)).toEqual([]);
    });

    test.describe('logged in', () => {
      test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to a raw distant_signal_session value');
      if (SESSION_COOKIE) test.use({ storageState: sessionState(SESSION_COOKIE) });

      test('journey cards show their whole title beside or above their badges', async ({ page }) => {
        await gotoOk(page, '/journeys');
        const rows = page.locator('[data-status-row]');
        await expect(rows.first()).toBeVisible();
        expect(await cutText(rows)).toEqual([]);
        expect(await brokenWords(rows)).toEqual([]);
        expect(await clippedOrOverflowing(page)).toEqual([]);
      });

      test('group names and shared journey names of one long word are whole', async ({ page }) => {
        const word = 'Llanfairpwllgwyngyllgogerychwyrndrobwll';
        for (const path of ['/groups', ...(GROUP_ID ? [`/groups/${GROUP_ID}`] : [])]) {
          await gotoOk(page, path);
          const titles = page.locator('[data-status-row] [data-card-primary]');
          await expect(titles.first()).toBeVisible();
          await withText(titles, word, async () => {
            expect(await cutText(page.locator('[data-status-row]'))).toEqual([]);
            expect(await outsideRow(page.locator('[data-status-row]'))).toEqual([]);
          });
        }
      });

      test("a group's member count stays on one line beside a long name", async ({ page }) => {
        await gotoOk(page, '/groups');
        const row = page.locator('[data-status-row]').first();
        const name = 'The Cholmondeley family and friends Christmas rail expedition';
        await withText(row.getByRole('link'), name, async () => {
          const lines = await row.getByText(/^\d+ members?$/).evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return new Set(Array.from(range.getClientRects(), (rect) => Math.round(rect.top))).size;
          });
          expect(lines).toBe(1);
          expect(await clippedOrOverflowing(page)).toEqual([]);
        });
      });

      test("a group owner's member buttons show their whole label", async ({ page }) => {
        test.skip(!GROUP_ID, 'set E2E_GROUP_ID to a group the session user owns');
        await gotoOk(page, `/groups/${GROUP_ID}`);
        const members = page.locator('.groupMemberRow');
        await expect(members.getByRole('button', { name: /remove/i }).first()).toBeVisible();
        expect(await cutText(members)).toEqual([]);
        expect(await clippedOrOverflowing(page)).toEqual([]);
      });

      test("a regular journey's fields show their whole value", async ({ page }) => {
        const created = await page.request.post('/api/JourneyTemplates', {
          data: {
            mode: 'manual',
            customName: 'Narrow fields e2e',
            legs: [{ originCrs: 'KGX', destinationCrs: 'EUS', departFrom: '08:55', departTo: '09:05' }],
          },
        });
        expect(created.ok()).toBe(true);
        const { templatePublicId } = (await created.json()) as { templatePublicId: string };
        try {
          await gotoOk(page, `/journeys/regular/${templatePublicId}`);
          const from = page.getByRole('combobox', { name: 'From station' });
          await expect(from).toHaveValue('London Kings Cross (KGX)');
          expect(await cutText(page.locator('main input'))).toEqual([]);
          expect(await clippedOrOverflowing(page)).toEqual([]);
        } finally {
          await page.request.delete(`/api/JourneyTemplates/${templatePublicId}`);
        }
      });
    });
  });
}

// A reader's larger text: a row still shows its whole title, which often ends
// with the date, and nothing in it runs past the card.
for (const [width, percent] of [
  [320, 125],
  [390, 150],
  [320, 200],
] as const) {
  test.describe(`rows at ${width}px with ${percent}% text`, () => {
    test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to a raw distant_signal_session value');
    test.use({ viewport: { width, height: 800 } });
    if (SESSION_COOKIE) test.use({ storageState: sessionState(SESSION_COOKIE) });

    test('journey titles and badges are whole', async ({ page }) => {
      await gotoOk(page, '/journeys');
      const titles = page.locator('[data-status-row] [data-card-primary]');
      await expect(titles.first()).toBeVisible();
      await setTextSize(page, percent);
      await withText(titles, 'London Kings Cross (KGX) to Wolverhampton (WVH), 24 Sep 2026', async () => {
        expect(await cutText(page.locator('[data-status-row]'))).toEqual([]);
        // The "From <group>" badges, outside the row.
        expect(await cutText(page.locator('[data-clickable-card] [data-state-badge]'))).toEqual([]);
      });
    });

    test("a group's member count and role stay inside the card", async ({ page }) => {
      await gotoOk(page, '/groups');
      const row = page.locator('[data-status-row]').first();
      await setTextSize(page, percent);
      await withText(row.getByText(/members?$/), '12 members', async () => {
        expect(await outsideRow(row)).toEqual([]);
      });
    });
  });
}

// The seed's `fixture-cancelled` user has one journey, on a train cancelled
// before it left, so the delay a part-cancelled one shows is added here.
test.describe('a cancelled row with a delay, 200% text', () => {
  test.skip(!SESSION_COOKIE, 'E2E_SESSION_COOKIE is unset (no seeded stack)');
  test.use({ storageState: sessionState('fixture-cancelled-session-token-0123456789abcdef') });
  for (const width of [320, 390]) {
    test(`both badges are whole at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await gotoOk(page, '/journeys');
      const group = page.locator('[data-row-cancellation]');
      await expect(group).toBeVisible();
      await setTextSize(page, 200);
      const headline = group.locator('.mantine-Badge-label').first();
      await withText(headline, 'Terminates at Peterborough', async () => {
        await group.evaluate((el) => {
          if (el.querySelector('[data-added]')) return;
          const badge = el.querySelector('[data-state-badge]')!;
          const delay = badge.cloneNode(true) as HTMLElement;
          delay.setAttribute('data-added', '');
          delay.setAttribute('data-delay-badge', '');
          delay.removeAttribute('data-state-badge');
          delay.querySelector('.mantine-Badge-label')!.textContent = '12 min late';
          badge.after(delay);
        });
        expect(await cutText(group.locator('.mantine-Badge-root'))).toEqual([]);
        expect(await outsideRow(page.locator('[data-status-row]'))).toEqual([]);
        await expect(group.locator('[data-added]')).toBeVisible();
      });
    });
  }
});
