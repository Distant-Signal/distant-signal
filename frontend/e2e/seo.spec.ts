import { test, expect } from '@playwright/test';
import { SHARED_JOURNEY_TOKEN } from './a11yRoutes';
import { testTrackingId } from '../test/apiDefaults';

// SEO phase 1 against the real app: the sitemap, a station page's canonical
// URL and structured data, the case redirect for station codes, and the
// live link-preview images.
const CRS = process.env.E2E_REAL_STATION_CRS ?? 'KGX';
const INCIDENT_ID = process.env.E2E_REAL_INCIDENT_ID ?? 'E879EB6C791C470AB6C2A7458AE68C3B';
const LINE_ID = process.env.E2E_REAL_LINE_ID ?? 'lner-ecml';
const TRAIN_UID = process.env.E2E_TRAIN_UID ?? 'W12345';
const TRAIN_DATE = process.env.E2E_TRAIN_DATE ?? '2026-09-17';

test('/sitemap.xml lists public pages and none of the short-lived ones', async ({ request }) => {
  const response = await request.get('/sitemap.xml');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toMatch(/xml/);
  expect(response.headers()['cache-control']).toBe(
    'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400, stale-if-error=604800',
  );
  const body = await response.text();
  expect(body).toContain('<urlset');
  expect(body).toMatch(new RegExp(`<loc>[^<]*/stations/${CRS}</loc>`));
  expect(body).toMatch(/<loc>[^<]*\/lines<\/loc>/);
  expect(body).toMatch(/<loc>[^<]*\/trains<\/loc>/);
  // The seed's island of Ireland pages, a corridor id's slash encoded.
  expect(body).toMatch(/<loc>[^<]*\/island-of-ireland<\/loc>/);
  expect(body).toMatch(/<loc>[^<]*\/island-of-ireland\/ni-railways\/stations\/nir-bangor<\/loc>/);
  expect(body).toMatch(/<loc>[^<]*\/island-of-ireland\/iarnrod-eireann\/lines\/DUB-DRO%2FDUN<\/loc>/);
  expect(body).not.toMatch(/<loc>[^<]*\/trains\?/);
  expect(body).not.toMatch(/<loc>[^<]*\/train\//);
  expect(body).not.toMatch(/<loc>[^<]*\/incidents\/[^<]/);
  expect(body).not.toMatch(/<loc>[^<]*\/history/);
});

test('the Trains section names the bare /trains as its canonical URL, whatever the search', async ({ page }) => {
  await page.goto('/trains?station=ZFA&date=2099-01-05');
  await expect(page).toHaveTitle('Trains · Distant Signal');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', /\/trains$/);
  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    'content',
    'Timetables for every station: departures, arrivals, trains between two stations, or one train by headcode or UID.',
  );
});

test('a lower-case station code redirects permanently to the upper-case page', async ({ request }) => {
  const response = await request.get(`/stations/${CRS.toLowerCase()}`, { maxRedirects: 0 });
  expect(response.status()).toBe(308);
  expect(response.headers().location).toMatch(new RegExp(`/stations/${CRS}$`));
});

// Live link previews (lib/livePreview.ts): each page lists its own card,
// versioned by its state, and the card is served as a cacheable PNG.
const LIVE_PREVIEWS: [page: string, missing: string, description: RegExp][] = [
  [`/incidents/${INCIDENT_ID}`, '/incidents/NO-SUCH-INCIDENT', /^(Disruption|Planned work)/],
  [`/lines/${LINE_ID}`, '/lines/no-such-line', /^Live status, disruption/],
  // The generic line, or "Name (CRS): served by ..." once the station's data has facts.
  [`/stations/${CRS}`, '/stations/ZZZ', /^(Disruption, accessibility and departures for |[^:]+ \([A-Z]{3}\): )/],
  // The public train page (the seed's train); a session-only
  // `/train/by-id/...` page has no card of its own.
  [`/train/${TRAIN_UID}/${TRAIN_DATE}`, '/train/ZZ9999/2099-01-01', /: calling points, platforms and live running\.$/],
];

for (const [path, missing, description] of LIVE_PREVIEWS) {
  test(`${path} lists its own live preview image, served and cacheable`, async ({ page, request }) => {
    await page.goto(path);
    const url = await page.locator('meta[property="og:image"]').getAttribute('content');
    expect(url).toMatch(new RegExp(`${path}/card\\.png\\?v=[0-9a-f]{8}$`));
    await expect(page.locator('meta[property="og:image:alt"]')).toHaveAttribute('content', /on Distant Signal$/);
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute('content', url!);
    await expect(page.locator('meta[property="og:description"]')).toHaveAttribute('content', description);

    const response = await request.get(new URL(url!).pathname + new URL(url!).search);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toBe('image/png');
    expect(response.headers()['cache-control']).toMatch(/public/);
    const png = await response.body();
    expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);

    expect((await request.get(`${missing}/card.png`)).status()).toBe(404);
  });
}

// A train isn't here: its loading skeleton is sent, with a 200, before the
// page knows (issue #578).
for (const path of ['/stations/ZZ9', '/lines/nonexistent-line-slug', '/incidents/NO-SUCH-INCIDENT']) {
  test(`${path} answers 404`, async ({ request }) => {
    expect((await request.get(path)).status()).toBe(404);
  });
}

test('a tracked train, readable only with its owner session, keeps the site-wide preview image', async ({ page }) => {
  // Anonymous, as a chat app unfurls it: the login prompt, never a card.
  await page.goto(`/train/by-id/${testTrackingId(Number(process.env.E2E_TRACKING_ID ?? '1'))}`);
  await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/opengraph-image\.png$/);
});

test('a station page names its canonical URL and describes itself as structured data', async ({ page }) => {
  await page.goto(`/stations/${CRS}?utm_source=x`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en-GB');
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', new RegExp(`/stations/${CRS}$`));
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', new RegExp(`/stations/${CRS}$`));
  const jsonLd = await page.locator('script[type="application/ld+json"]').first().textContent();
  const data = JSON.parse(jsonLd ?? '[]') as { '@type': string; identifier?: string }[];
  expect(data[0]).toMatchObject({ '@type': 'TrainStation', identifier: CRS });
  expect(data[1]?.['@type']).toBe('BreadcrumbList');
});

// Capability-token pages (lib/sharedJourneyPreview.ts, lib/groupInvitePreview.ts):
// anyone holding the link gets a card, no search engine gets the page, and a
// token that does not resolve keeps the site card.
const GROUP_INVITE_TOKEN = process.env.E2E_GROUP_INVITE_TOKEN;
const TOKEN_PREVIEWS: [name: string, path: string | undefined][] = [
  ['a shared journey', `/journeys/shared/${SHARED_JOURNEY_TOKEN}`],
  ['a group invite', GROUP_INVITE_TOKEN ? `/groups/join/${GROUP_INVITE_TOKEN}` : undefined],
];

for (const [name, path] of TOKEN_PREVIEWS) {
  test(`${name} lists its own card, is noindex and never leaks into the sitemap`, async ({ page, request }) => {
    test.skip(!path, 'set the fixture token for this link');
    await page.goto(path!);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /nofollow/);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', /Distant Signal$/);
    await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary_large_image');
    const url = await page.locator('meta[property="og:image"]').getAttribute('content');
    expect(url).toMatch(new RegExp(`${path}/card\\.png\\?v=[0-9a-f]{8}$`));

    const response = await request.get(new URL(url!).pathname + new URL(url!).search);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toBe('image/png');
    // Stored by no CDN, so a revoked link's card goes with the next fetch.
    expect(response.headers()['cache-control']).toBe('private, no-store');
    expect(response.headers()['x-robots-tag']).toBe('noindex');
    const png = await response.body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);

    const sitemap = await (await request.get('/sitemap.xml')).text();
    expect(sitemap).not.toContain('/journeys');
    expect(sitemap).not.toContain('/groups');
  });
}

test('an unknown share or invite token keeps the site card, noindexed, and has no card image', async ({
  page,
  request,
}) => {
  for (const path of ['/journeys/shared/no-such-token', '/groups/join/no-such-token']) {
    await page.goto(path);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', /\/opengraph-image\.png$/);
    const card = await request.get(`${path}/card.png`);
    expect(card.status()).toBe(404);
    expect(card.headers()['x-robots-tag']).toBe('noindex');
    // Stored by no CDN, so nothing outlives a revoked link.
    expect(card.headers()['cache-control']).toBe('private, no-store');
  }
});

test('robots.txt lets link-preview fetchers read share and invite links and nobody else', async ({ request }) => {
  const text = await (await request.get('/robots.txt')).text();
  const groups = text.split('\n\n');
  const slack = groups.find((group) => group.includes('User-Agent: Slackbot'));
  expect(slack).toContain('Allow: /journeys/shared/');
  expect(slack).toContain('Allow: /groups/join/');
  // Every card is listed with `?v=`, which `/*?` would otherwise block.
  expect(slack).toContain('Allow: /*/card.png');
  const star = groups.find((group) => group.startsWith('User-Agent: *'));
  expect(star).not.toContain('Allow: /journeys/shared/');
  expect(star).toContain('Disallow: /journeys/');
});

test('responses carry the hardening headers, and card images stay fetchable cross-origin', async ({ request }) => {
  const home = (await request.get('/')).headers();
  expect(home['permissions-policy']).toContain('camera=()');
  expect(home['cross-origin-opener-policy']).toBe('same-origin');
  expect(home['cross-origin-resource-policy']).toBe('same-site');
  expect(home['x-powered-by']).toBeUndefined();

  const card = (await request.get('/stations/ZZZ/card.png')).headers();
  expect(card['cross-origin-resource-policy']).toBe('cross-origin');
});
