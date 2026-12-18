import { defineConfig, devices } from '@playwright/test';

// The browser's zone for the e2e projects: London's, as the specs and the seed
// date their fixtures (e2e/dates.ts, fixtures/seed.sql), so a spec that reads
// the page's own clock agrees with them whatever zone the runner is in. Not the
// visual project, whose baselines were made in the container's UTC and whose
// clock is fixed anyway.
const LONDON = { timezoneId: 'Europe/London' } as const;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: [['html', { outputFolder: 'e2e-report', open: 'never' }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: /visual\.spec\.ts|a11y-(mobile|firefox)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], ...LONDON },
    },
    // Gecko only, and only for the nav spec. Nav layout is the one thing
    // in this suite whose correctness is font-metric dependent: the same
    // bar markup measured 1112px in Chromium and 1079px in Firefox inside
    // the same 1100px container, so it wrapped in one engine and not the
    // other (see e2e/nav.spec.ts's own header for the full set of
    // measurements). A Chromium-only check would have called that fixed
    // or broken depending purely on which browser it ran in.
    //
    // Scoped with `testMatch` rather than added as a second full project
    // on purpose: everything else here (the axe sweep especially) is
    // engine-independent and slow, and doubling the suite to re-assert it
    // would buy nothing.
    {
      name: 'firefox-nav',
      testMatch: /nav\.spec\.ts/,
      use: { ...devices['Desktop Firefox'], ...LONDON },
    },
    // axe on a phone (Pixel 7 emulation at 390px wide), where the nav is
    // a drawer and layouts reflow. Only the mobile spec: the desktop project
    // already runs everything else, and the phone-specific layout is what
    // this adds.
    {
      name: 'chromium-mobile',
      testMatch: /a11y-mobile\.spec\.ts/,
      use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, ...LONDON },
    },
    // axe in Gecko over the main routes (e2e/a11y-firefox.spec.ts).
    {
      name: 'firefox-a11y',
      testMatch: /a11y-firefox\.spec\.ts/,
      use: { ...devices['Desktop Firefox'], ...LONDON },
    },
    // Visual regression screenshots (e2e/visual.spec.ts). Run on its own
    // with `--project=visual`, and only inside the pinned Playwright
    // container that scripts/visual-tests.py starts: the baselines are
    // only comparable when the fonts and renderer are the same, which is
    // why the snapshot paths below carry no platform suffix. See
    // docs/style-guide.md, "Visual regression".
    {
      name: 'visual',
      testMatch: /visual\.spec\.ts/,
      // One worker: the pages share one api and `next start`, and a
      // contended server can return a page before a slow fetch finishes.
      fullyParallel: false,
      snapshotPathTemplate: '{testDir}/visual-baselines/{arg}{ext}',
      use: { ...devices['Desktop Chrome'], serviceWorkers: 'block' },
      expect: {
        // A full-page capture of the longest pages (/lines at 1366px) takes
        // a few seconds per attempt, and Playwright takes two to check the
        // page has settled; the default 5s isn't enough.
        timeout: 30_000,
        toHaveScreenshot: {
          // `threshold` is the per-pixel colour tolerance (0 to 1, YIQ):
          // 0.2 is Playwright's default and absorbs anti-aliasing noise.
          // `maxDiffPixelRatio` 0.01 lets up to 1% of pixels differ, which
          // a one-off glyph or a shifted badge exceeds, so a real layout or
          // colour change still fails.
          threshold: 0.2,
          maxDiffPixelRatio: 0.01,
        },
      },
    },
  ],
  ...(process.env.E2E_BASE_URL
    ? {}
    : {
        webServer: {
          command: 'npm run dev',
          url: 'http://localhost:3000',
          reuseExistingServer: !process.env.CI,
        },
      }),
});
