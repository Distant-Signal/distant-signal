import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { REFRESH_INTERVAL_MS } from '../lib/refresh';
import { scanPageBothSchemes, sessionState } from './a11y-helpers';

// /account while the session check fails. The frontend server makes that
// check, out of the browser's reach, so this runs a second one on the same
// build, whose api is a proxy to the real one that can fail just the check.

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;
const API = new URL(process.env.API_BASE_URL ?? 'http://127.0.0.1:8080');
const FRONTEND = join(__dirname, '..');
// `npm run dev` has no build. CI always has one, so there it must not skip.
const NO_BUILD = !process.env.CI && !existsSync(join(FRONTEND, '.next', 'BUILD_ID'));

let checkFails = false;
let proxy: Server | undefined;
let frontend: ChildProcess | undefined;
let base: string;

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

const failed = (page: Page) => page.getByText("Couldn't log you in. Try again.");
const unchecked = (page: Page) => page.getByText("Couldn't check whether you're logged in. Try again.");

test.describe('/account when the session check fails', () => {
  test.skip(NO_BUILD, 'needs `npm run build`');
  test.skip(!SESSION_COOKIE, 'set E2E_SESSION_COOKIE to the seed session');
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    proxy = createServer((req, res) => {
      if (checkFails && req.url === '/public/auth/session') {
        res.writeHead(503).end();
        return;
      }
      const onward = httpRequest(
        { host: API.hostname, port: API.port, path: req.url, method: req.method, headers: req.headers },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        },
      );
      onward.on('error', () => res.writeHead(502).end());
      req.pipe(onward);
    });
    const apiPort = await listen(proxy);
    const spare = createServer();
    const port = await listen(spare);
    await new Promise((resolve) => spare.close(resolve));

    // The seed session's cookie is for the usual server's host.
    base = `http://${new URL(process.env.E2E_BASE_URL ?? 'http://localhost:3000').hostname}:${port}`;
    frontend = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '-p', String(port)], {
      cwd: FRONTEND,
      env: { ...process.env, NODE_ENV: 'production', API_BASE_URL: `http://127.0.0.1:${apiPort}` },
      stdio: 'ignore',
    });
    await expect
      .poll(async () => (await fetch(`${base}/attribution`).catch(() => null))?.status, { timeout: 25_000 })
      .toBe(200);
  });

  test.beforeEach(() => {
    checkFails = true;
  });

  test.afterAll(async () => {
    // Either is unset when `beforeAll` failed early, whose error should show.
    frontend?.kill();
    proxy?.closeAllConnections();
    await new Promise<unknown>((resolve) => (proxy ? proxy.close(resolve) : resolve(undefined)));
  });

  test.describe('with a session', () => {
    test.use({ storageState: SESSION_COOKIE ? sessionState(SESSION_COOKIE) : undefined });

    test('says so, tries again when asked, and goes on by itself once the check works', async ({ page }) => {
      await page.clock.install();
      await page.goto(`${base}/account?return_to=%2Fattribution`);
      await expect(unchecked(page)).toBeVisible();
      await expect(page).toHaveTitle(/^Account & data/);
      await expect(page.getByRole('link', { name: 'Continue with Discord' })).toHaveCount(0);
      expect((await scanPageBothSchemes(page)).violations).toEqual([]);

      // Still failing: the same page again, neither a loop nor a log-in.
      const reloaded = page.waitForEvent('load');
      await page.getByRole('link', { name: 'Try again' }).click();
      await reloaded;
      await expect(unchecked(page)).toBeVisible();
      await expect(page).toHaveURL(`${base}/account?return_to=%2Fattribution`);

      checkFails = false;
      await page.clock.runFor(REFRESH_INTERVAL_MS + 1000);
      await expect(page).toHaveURL(`${base}/attribution`);
    });
  });

  test('keeps a failed login on the page when the check works again', async ({ page, context }) => {
    // A session that has ended: only the check can tell.
    await context.addCookies([{ name: 'distant_signal_session', value: 'ended', url: base }]);
    await page.clock.install();
    await page.goto(`${base}/account?login=failed`);
    await expect(unchecked(page)).toBeVisible();
    await expect(failed(page)).toBeVisible();
    await expect(page).toHaveURL(`${base}/account`);

    checkFails = false;
    await page.clock.runFor(REFRESH_INTERVAL_MS + 1000);
    await expect(page.getByRole('heading', { level: 1, name: 'Log in or sign up' })).toBeVisible();
    await expect(unchecked(page)).toHaveCount(0);
    await expect(failed(page)).toBeVisible();
  });

  test('offers the log-in to a visitor with no session cookie all the same', async ({ page }) => {
    await page.goto(`${base}/account?return_to=%2Fattribution`);
    await expect(page.getByRole('link', { name: 'Continue with Discord' })).toBeVisible();
    await expect(unchecked(page)).toHaveCount(0);
  });
});
