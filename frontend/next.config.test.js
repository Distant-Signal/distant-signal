import { describe, it, expect } from 'vitest';
import nextConfig from './next.config.mjs';

// Finding 6 of the 2026-09-24 security review: this app kept a billable
// Anthropic API key and MCP OAuth tokens in localStorage
// (lib/anthropicKey.ts, lib/mcpOAuthProvider.ts) with NO
// Content-Security-Policy on the page at all -- a future XSS could read
// them and exfiltrate to any origin. `next.config.mjs`'s `headers()` now
// adds one; this is a plain `.js` test file (not `.ts`) deliberately --
// `tsconfig.json` has `allowJs: false` and no declaration for
// `next.config.mjs`, so a `.ts` test importing it directly wouldn't
// resolve under `tsc --noEmit`, and `.js`/`.mjs` files are outside that
// config's own `include` globs anyway (only `**/*.ts`/`**/*.tsx`).
// Vitest's `include` glob does cover plain `.js` test files, unlike
// `.mjs` ones -- see vitest.config.ts's own comment on why `.spec.ts` was
// excluded; the same glob (`**/*.test.{ts,tsx,js,jsx}`) is why this file
// is named `.test.js`, not `.test.mjs`.
//
// Since Repeater Signal L7 the page policy is per request (proxy.ts,
// lib/csp.ts, tested in lib/csp.test.ts and proxy.test.ts). What stays here
// is the static policy for the paths proxy.ts skips.
describe('next.config.mjs static Content-Security-Policy headers', () => {
  // `headers` is optional on NextConfig; this config always defines it.
  async function headerEntries() {
    if (!nextConfig.headers) throw new Error('next.config.mjs defines no headers()');
    return nextConfig.headers();
  }

  /** @param {string} source */
  async function cspFor(source) {
    const entries = await headerEntries();
    const values = entries
      .filter((entry) => entry.source === source)
      .flatMap((entry) => entry.headers)
      .filter((h) => h.key === 'Content-Security-Policy')
      .map((h) => h.value);
    expect(values).toHaveLength(1);
    return values[0];
  }

  it('still carries the /sw.js no-cache rule (regression)', async () => {
    const entries = await headerEntries();
    const sw = entries.find((entry) => entry.source === '/sw.js');
    expect(sw?.headers).toContainEqual({
      key: 'Content-Security-Policy',
      value: /** @type {unknown} */ (expect.any(String)),
    });
    expect(sw?.headers).toContainEqual({ key: 'Cache-Control', value: 'no-cache' });
  });

  it('no longer sets a catch-all CSP, which would stack a nonce-less policy on every page', async () => {
    const entries = await headerEntries();
    const sources = entries
      .filter((entry) => entry.headers.some((h) => h.key === 'Content-Security-Policy'))
      .map((entry) => entry.source)
      .sort();
    expect(sources).toEqual([
      '/:path*/card.png',
      '/:path*/opengraph-image',
      '/:path*/opengraph-image-:hash',
      '/api/:path*',
      '/offline.html',
      '/sw-cache-rules.js',
      '/sw.js',
    ]);
  });

  it('gives the service worker scripts no inline script', async () => {
    for (const source of ['/sw.js', '/sw-cache-rules.js']) {
      const csp = await cspFor(source);
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain('unsafe-inline');
      expect(csp).toContain("connect-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toContain('*');
    }
  });

  it("keeps 'unsafe-inline' only for the static offline page, which renders nothing request-derived", async () => {
    const csp = await cspFor('/offline.html');
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("object-src 'none'");
    expect(csp).not.toContain('*');
  });

  it.each(['/api/:path*', '/:path*/card.png', '/:path*/opengraph-image', '/:path*/opengraph-image-:hash'])(
    'locks %s responses down completely',
    async (source) => {
      const csp = await cspFor(source);
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
    },
  );
});

describe('next.config.mjs redirects', () => {
  // DS-194: New journey merged into Plan a journey. No query in the
  // destination, so Next passes the old URL's query (`?mode=`,
  // `?fromTflStop=`) through untouched.
  it('sends /journeys/new to /plan for good, keeping its query', async () => {
    if (!nextConfig.redirects) throw new Error('next.config.mjs defines no redirects()');
    const entries = await nextConfig.redirects();
    expect(entries.filter((entry) => entry.source.startsWith('/journeys/new'))).toEqual([
      { source: '/journeys/new', destination: '/plan', permanent: true },
    ]);
    expect(entries.filter((entry) => entry.source.startsWith('/plan'))).toEqual([]);
  });

  it.each(['/track/mine', '/track/tickets'])(
    'sends the old %s page to /journeys for good, in one hop',
    async (path) => {
      if (!nextConfig.redirects) throw new Error('next.config.mjs defines no redirects()');
      const entries = await nextConfig.redirects();
      expect(entries.filter((entry) => entry.source === path)).toEqual([
        { source: path, destination: '/journeys', permanent: true },
      ]);
    },
  );

  it('leaves /track/mine/add-ticket and /journeys itself unredirected', async () => {
    if (!nextConfig.redirects) throw new Error('next.config.mjs defines no redirects()');
    const entries = await nextConfig.redirects();
    const sources = entries.map((entry) => entry.source);
    expect(sources).not.toContain('/track/mine/add-ticket');
    expect(sources).not.toContain('/journeys');
    // The one parameterised source, for links sent before 22 Oct 2026, takes
    // digits or an `r_` id only, so it can't catch `/track/mine` or anything under it.
    const parameterised = sources.filter((source) => source.includes(':') || source.includes('*'));
    expect(parameterised).toEqual([
      '/journeys/templates/:id(\\d+|r_[0-9a-f]+)',
      '/track/:trackingId(\\d+|t_[0-9a-f]+)',
    ]);
  });

  // A login cancelled at the login service comes back to the home page.
  it('sends a failed login on the home page to the log-in page, and only that', async () => {
    if (!nextConfig.redirects) throw new Error('next.config.mjs defines no redirects()');
    const entries = await nextConfig.redirects();
    expect(entries.filter((entry) => entry.source === '/')).toEqual([
      {
        source: '/',
        has: [{ type: 'query', key: 'login', value: 'failed' }],
        destination: '/account',
        permanent: false,
      },
    ]);
  });

  it('sends the old journey templates pages to Regular journeys for good', async () => {
    if (!nextConfig.redirects) throw new Error('next.config.mjs defines no redirects()');
    const entries = await nextConfig.redirects();
    expect(entries.filter((entry) => entry.source.startsWith('/journeys/templates'))).toEqual([
      { source: '/journeys/templates', destination: '/journeys/regular', permanent: true },
      { source: '/journeys/templates/:id(\\d+|r_[0-9a-f]+)', destination: '/journeys/regular/:id', permanent: true },
    ]);
  });

  it('sends the old numeric /track/{id} push links to the train page', async () => {
    if (!nextConfig.redirects) throw new Error('next.config.mjs defines no redirects()');
    const entries = await nextConfig.redirects();
    expect(entries).toContainEqual({
      source: '/track/:trackingId(\\d+|t_[0-9a-f]+)',
      destination: '/train/by-id/:trackingId',
      permanent: true,
    });
  });
});

// A shared journey link or group invite carries its bearer token in the
// path; with no Referrer-Policy anywhere, a request from such a page sent
// it on in a Referer.
describe('next.config.mjs Referrer-Policy headers', () => {
  /** @param {string} source */
  async function policiesFor(source) {
    if (!nextConfig.headers) throw new Error('next.config.mjs defines no headers()');
    const entries = await nextConfig.headers();
    return entries.flatMap((entry, index) =>
      entry.source === source
        ? entry.headers.filter((h) => h.key === 'Referrer-Policy').map((h) => ({ index, value: h.value }))
        : [],
    );
  }

  it('states strict-origin-when-cross-origin for every path', async () => {
    expect(await policiesFor('/:path*')).toEqual([{ index: 0, value: 'strict-origin-when-cross-origin' }]);
  });

  it.each(['/journeys/shared/:token*', '/groups/join/:token*'])(
    'sends no referrer at all from %s, later than the site-wide entry so it wins',
    async (source) => {
      const [policy] = await policiesFor(source);
      expect(policy?.value).toBe('no-referrer');
      expect(policy?.index).toBeGreaterThan(0);
    },
  );
});

// Cloudflare's Browser Cache TTL overrides an origin `max-age=0` (Next's
// default for public/ files), so each static class states its own lifetime.
// /robots.txt and /sitemap.xml have their own edge rules (DS-170), tested below.
describe('next.config.mjs static Cache-Control headers', () => {
  /** @param {string} source */
  async function cacheControlFor(source) {
    if (!nextConfig.headers) throw new Error('next.config.mjs defines no headers()');
    const entries = await nextConfig.headers();
    const values = entries
      .filter((entry) => entry.source === source)
      .flatMap((entry) => entry.headers)
      .filter((h) => h.key === 'Cache-Control')
      .map((h) => h.value);
    expect(values).toHaveLength(1);
    return values[0];
  }

  it.each(['/sw.js', '/sw-cache-rules.js'])('revalidates %s on every use', async (source) => {
    expect(await cacheControlFor(source)).toBe('no-cache');
  });

  it('keeps the offline page short-lived', async () => {
    expect(await cacheControlFor('/offline.html')).toBe('public, max-age=300');
  });

  it.each([
    '/icon-192.png',
    '/icon-512.png',
    '/icon-maskable-512.png',
    '/opengraph-image.png',
    '/icon.svg',
    '/apple-icon.png',
    '/manifest.webmanifest',
  ])('caches un-hashed %s for a day with a week of stale-while-revalidate', async (source) => {
    expect(await cacheControlFor(source)).toBe('public, max-age=86400, stale-while-revalidate=604800');
  });

  it('sets no Cache-Control on pages or the api, and none on /_next/static (Next makes it immutable)', async () => {
    if (!nextConfig.headers) throw new Error('next.config.mjs defines no headers()');
    const entries = await nextConfig.headers();
    const sources = entries
      .filter((entry) => entry.headers.some((h) => h.key === 'Cache-Control'))
      .map((entry) => entry.source);
    expect(sources).not.toContain('/api/:path*');
    expect(sources.some((s) => s.startsWith('/_next') || s.includes(':path'))).toBe(false);
  });

  it('lets the edge keep robots.txt for a day and serve it stale while the origin rolls', async () => {
    expect(await cacheControlFor('/robots.txt')).toBe(
      'public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400, stale-if-error=604800',
    );
  });

  it('keeps the sitemap at the edge for an hour only, so a thin fallback copy heals quickly', async () => {
    expect(await cacheControlFor('/sitemap.xml')).toBe(
      'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=604800',
    );
  });
});

describe('next.config.mjs hardening headers', () => {
  /** @param {string} source @param {string} key */
  async function valueFor(source, key) {
    if (!nextConfig.headers) throw new Error('next.config.mjs defines no headers()');
    const entries = await nextConfig.headers();
    return entries
      .filter((e) => e.source === source)
      .flatMap((e) => e.headers)
      .filter((h) => h.key === key)
      .map((h) => h.value);
  }

  it('hides the framework header', () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it('sets the policies on every path, keeping geolocation for the app itself', async () => {
    const [pp] = await valueFor('/:path*', 'Permissions-Policy');
    for (const feature of ['camera=()', 'microphone=()', 'payment=()', 'usb=()', 'geolocation=(self)']) {
      expect(pp).toContain(feature);
    }
    expect(await valueFor('/:path*', 'Cross-Origin-Opener-Policy')).toEqual(['same-origin']);
    expect(await valueFor('/:path*', 'Cross-Origin-Resource-Policy')).toEqual(['same-site']);
  });

  it.each(['/:path*/card.png', '/:path*/opengraph-image', '/:path*/opengraph-image-:hash', '/opengraph-image.png'])(
    'leaves %s fetchable from other origins (link previews)',
    async (source) => {
      expect(await valueFor(source, 'Cross-Origin-Resource-Policy')).toEqual(['cross-origin']);
    },
  );
});

describe('page titles', () => {
  it('come with the page for every browser, so a refresh never leaves it without one', () => {
    const browser =
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
    expect(nextConfig.htmlLimitedBots?.test(browser)).toBe(true);
  });
});
