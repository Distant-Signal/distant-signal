import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  getIrelandDepartures,
  getLineStatusForMode,
  getLineStatus,
  getStopPointDisruption,
  getLineStatusHistory,
  getLineDailyStats,
  getLineHalfHourlyStats,
  getLineHourlyStats,
  getLineSixHourlyStats,
  getLineDailyCoverageStats,
  getLineHalfHourlyCoverageStats,
  getPreferences,
  getSession,
  getSessionIfKnown,
  getSessionOrLoggedOut,
  LOGGED_OUT_SESSION,
  getAllLines,
  getAllOperators,
  getAllTocs,
  getCustomLine,
  getLineDefinition,
  getLineTrains,
  getLineTrainsSummary,
  searchTrainsBetween,
  getDataFreshness,
  getHistoryRetention,
  getStationName,
  getTrackedTrainById,
  getPublicTrainByUidAndDate,
  getTrainByUidAndDateForViewer,
  getMyTrackedTrains,
  getMyReliability,
  getIncident,
  getStationSampleStats,
  getStationAccessibility,
  getSharedGroupTrains,
  getGroupCustomLines,
  getSharedGroupCustomLines,
  getJourneyByShareToken,
  getGroup,
  getGroupMembers,
  getGroupTrains,
  getGroupJourneys,
  getGroupJoinPreview,
  getOperatorDailyStats,
  getNetworkDailyStats,
  ApiNotFoundError,
  ApiBadRequestError,
  getStationBoard,
  ApiUnavailableError,
  ApiUnauthorizedError,
  API_FETCH_TIMEOUT_MS,
  SESSION_FETCH_TIMEOUT_MS,
  getPreviewGroupJoin,
  getPreviewIncident,
  getPreviewSharedJourney,
  getPreviewLineStatus,
  getPreviewLines,
  getPreviewStationName,
  getPreviewStopPointDisruption,
  getPreviewTocs,
  getPreviewTrain,
} from './api';

// `getPreferences` (and every other cookie-forwarding helper in lib/api.ts)
// reads the incoming request's cookies through `next/headers` so it can
// forward the session cookie to the backend (a Server Component's own fetch
// carries none of the browser's cookies by itself). There is no Next.js
// request context in a unit test, so `cookies()` is stubbed here;
// `incomingCookies` is what each test dials in. `.get(name)` mirrors the
// real `next/headers` `RequestCookies` API that `cookieForwardInit` now reads
// (rather than `.toString()`, the whole-jar shape it used to read) --
// parsing `incomingCookies.header` on every call keeps this stub honest about
// which single cookie a test actually set.
const incomingCookies = { header: '' };
function parseIncomingCookie(name: string): string | undefined {
  for (const part of incomingCookies.header.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    if (trimmed.slice(0, eq) === name) return trimmed.slice(eq + 1);
  }
  return undefined;
}
// The incoming request's other headers, for `apiFetch`'s X-Real-IP. `null`
// makes `headers()` throw, as it does outside a request scope.
const incomingRequest: { headers: Record<string, string> | null } = { headers: {} };
vi.mock('next/headers', () => ({
  cookies: async () => ({
    toString: () => incomingCookies.header,
    get: (name: string) => {
      const value = parseIncomingCookie(name);
      return value === undefined ? undefined : { name, value };
    },
  }),
  headers: async () => {
    if (incomingRequest.headers === null) throw new Error('`headers` was called outside a request scope');
    return new Headers(incomingRequest.headers);
  },
}));

const sampleReport = {
  $type: 'DistantSignal.LineStatusReport',
  id: 'wcml',
  name: 'West Coast Main Line',
  modeName: 'national-rail',
  operators: ['VT'],
  lineStatuses: [],
};

describe('api client', () => {
  beforeEach(() => {
    incomingCookies.header = '';
    vi.stubEnv('API_BASE_URL', 'http://test-api:8080');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([sampleReport]), { status: 200 })),
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('getLineStatusForMode fetches the correct URL with no caching', async () => {
    await getLineStatusForMode('national-rail');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/Mode/national-rail/Status',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineStatusForMode passes a comma-separated mode list through unescaped', async () => {
    await getLineStatusForMode('national-rail,tube,tram');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/Mode/national-rail,tube,tram/Status',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineStatusForMode forwards the incoming request cookies to the backend', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    await getLineStatusForMode('national-rail');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/Mode/national-rail/Status',
      expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  it('getLineStatusForMode sends no Cookie header when the visitor has no cookies at all', async () => {
    await getLineStatusForMode('national-rail');
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });

  it('getLineStatus joins multiple ids with commas and passes detail=true', async () => {
    await getLineStatus(['wcml', 'swr-alton'], true);
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml,swr-alton/Status?detail=true',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineStatus omits the detail query param when false', async () => {
    await getLineStatus(['wcml'], false);
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml/Status',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineStatus forwards the incoming request cookies to the backend', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    await getLineStatus(['wcml'], false);
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml/Status',
      expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  it('getLineStatus sends no Cookie header when the visitor has no cookies at all', async () => {
    await getLineStatus(['wcml'], false);
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });

  it('getStopPointDisruption fetches the correct URL with no caching', async () => {
    await getStopPointDisruption('WOK');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/StopPoint/WOK/Disruption?allLines=true',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getStationSampleStats fetches the correct URL with no caching', async () => {
    await getStationSampleStats('EDB');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/stations/EDB/sample-stats',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getStationAccessibility fetches the correct URL with hour caching', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ lifts: { count: 2 } }), { status: 200 })),
    );
    await expect(getStationAccessibility('EUS')).resolves.toEqual({ lifts: { count: 2 } });
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/stations/EUS/accessibility',
      expect.objectContaining({ next: { revalidate: 3600 } }),
    );
  });

  // The 404 is a meaningful application state for this route ("no stations
  // row for this CRS at all"), distinct from the 200 {} the same route
  // returns for a row that published no allowlisted keys -- the page-level
  // wrapper words the two differently, so this must not collapse into a
  // generic Error.
  // 2026-10-06: api answers 503 + Retry-After when its database is
  // unavailable; callers can tell that from a 500.
  it('throws ApiUnavailableError on a 503', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"error":"service_unavailable","retryable":true}', { status: 503 })),
    );
    await expect(getAllLines()).rejects.toBeInstanceOf(ApiUnavailableError);
  });

  it('getStationAccessibility throws ApiNotFoundError on a 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    await expect(getStationAccessibility('ZZZ')).rejects.toBeInstanceOf(ApiNotFoundError);
  });

  it('getStationBoard throws ApiBadRequestError on a 400 and asks for the board it was given', async () => {
    const fetchMock = vi.fn(async () => new Response('{"error":"bad_request"}', { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(getStationBoard('PAD', 10, 'ZZ', 'arrivals')).rejects.toBeInstanceOf(ApiBadRequestError);
    const url = String((fetchMock.mock.calls[0] as unknown[])[0]);
    expect(url).toContain('/public/stations/PAD/board?');
    expect(url).toContain('operator=ZZ');
    expect(url).toContain('board=arrivals');
  });

  it('getStationAccessibility resolves an empty object as an ordinary 200, not an error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    );
    await expect(getStationAccessibility('ZZZ')).resolves.toEqual({});
  });

  // The expected URLs below (and in the `statsFetchers` table further down)
  // carry `%3A` rather than a literal `:` in their RFC3339 instants. That is
  // `encodeURIComponent` doing its job: every caller-supplied path segment in
  // `lib/api.ts` is now encoded (see that file's "Path-segment encoding
  // invariant" note -- `from`/`to` reach these helpers from `?from=`/`?to=`
  // query params, so they are attacker-reachable text like any other id).
  // The escaping is transparent to the backend: axum's `Path` extractor
  // percent-decodes each matched segment before deserializing it, which
  // `range_routes_accept_percent_encoded_path_segments` in
  // `crates/api/src/routes/line_status.rs` asserts directly against the real
  // router rather than leaving it assumed here.
  it('getLineStatusHistory builds the correct range URL', async () => {
    await getLineStatusHistory('wcml', '2026-07-01T00:00:00Z', '2026-07-07T00:00:00Z');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml/Status/2026-07-01T00%3A00%3A00Z/to/2026-07-07T00%3A00%3A00Z',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineStatusHistory forwards the incoming request cookies to the backend', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    await getLineStatusHistory('wcml', '2026-07-01T00:00:00Z', '2026-07-07T00:00:00Z');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml/Status/2026-07-01T00%3A00%3A00Z/to/2026-07-07T00%3A00%3A00Z',
      expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  it('getLineStatusHistory sends no Cookie header when the visitor has no cookies at all', async () => {
    await getLineStatusHistory('wcml', '2026-07-01T00:00:00Z', '2026-07-07T00:00:00Z');
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });

  it('getLineDailyStats builds the correct range URL', async () => {
    const sampleStats = [
      {
        day: '2026-07-01',
        sampleCycles: 100,
        total: 150,
        delayed: 30,
        cancelled: 5,
        skipped: 2,
        avgDelayMinutes: 12.5,
        delayRate: 0.2,
        cancellationRate: 0.033,
        skipRate: 0.013,
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(sampleStats), { status: 200 })),
    );
    await getLineDailyStats('wcml', '2026-07-01', '2026-07-07');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml/Stats/2026-07-01/to/2026-07-07',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineDailyStats resolves a 200 with an array as-is', async () => {
    const sampleStats = [
      {
        day: '2026-07-01',
        sampleCycles: 100,
        total: 150,
        delayed: 30,
        cancelled: 5,
        skipped: 2,
        avgDelayMinutes: 12.5,
        delayRate: 0.2,
        cancellationRate: 0.033,
        skipRate: 0.013,
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(sampleStats), { status: 200 })),
    );
    await expect(getLineDailyStats('wcml', '2026-07-01', '2026-07-07')).resolves.toEqual(sampleStats);
  });

  it('getLineHalfHourlyStats builds the correct URL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getLineHalfHourlyStats('wcml', '2026-08-31T00:00:00.000Z', '2026-09-01T00:00:00.000Z');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml/Stats/HalfHourly/2026-08-31T00%3A00%3A00.000Z/to/2026-09-01T00%3A00%3A00.000Z',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineHourlyStats builds the correct URL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getLineHourlyStats('wcml', '2026-08-31T00:00:00.000Z', '2026-09-01T00:00:00.000Z');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml/Stats/Hourly/2026-08-31T00%3A00%3A00.000Z/to/2026-09-01T00%3A00%3A00.000Z',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineSixHourlyStats builds the correct URL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getLineSixHourlyStats('wcml', '2026-08-31T00:00:00.000Z', '2026-09-01T00:00:00.000Z');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml/Stats/SixHourly/2026-08-31T00%3A00%3A00.000Z/to/2026-09-01T00%3A00%3A00.000Z',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineDailyCoverageStats builds the correct range URL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getLineDailyCoverageStats('wcml', '2026-07-01', '2026-07-07');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml/Stats/Coverage/2026-07-01/to/2026-07-07',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineDailyCoverageStats resolves a 200 with an array as-is', async () => {
    const coverageStats = [
      {
        day: '2026-07-01',
        resolvedWindows: 40,
        total: 500,
        delayed: 20,
        cancelled: 5,
        skipped: 1,
        avgDelayMinutes: 3.1,
        delayRate: 0.04,
        cancellationRate: 0.01,
        skipRate: 0.002,
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(coverageStats), { status: 200 })),
    );
    await expect(getLineDailyCoverageStats('wcml', '2026-07-01', '2026-07-07')).resolves.toEqual(coverageStats);
  });

  it('getLineHalfHourlyCoverageStats builds the correct URL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getLineHalfHourlyCoverageStats('wcml', '2026-08-31T00:00:00.000Z', '2026-09-01T00:00:00.000Z');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Line/wcml/Stats/Coverage/HalfHourly/2026-08-31T00%3A00%3A00.000Z/to/2026-09-01T00%3A00%3A00.000Z',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  // All six `/Line/{id}/Stats/...` routes gate a `custom-` line id on the
  // caller's session (`routes::line_status::caller_may_read_line_id`), so
  // each must forward the incoming request's cookies -- otherwise the owner
  // of a private custom line gets an empty chart on their own line's
  // history page. Table-driven because the six differ only in URL.
  const statsFetchers: [string, () => Promise<unknown>, string][] = [
    [
      'getLineDailyStats',
      () => getLineDailyStats('wcml', '2026-07-01', '2026-07-07'),
      'http://test-api:8080/Line/wcml/Stats/2026-07-01/to/2026-07-07',
    ],
    [
      'getLineHalfHourlyStats',
      () => getLineHalfHourlyStats('wcml', '2026-08-31T00:00:00.000Z', '2026-09-01T00:00:00.000Z'),
      'http://test-api:8080/Line/wcml/Stats/HalfHourly/2026-08-31T00%3A00%3A00.000Z/to/2026-09-01T00%3A00%3A00.000Z',
    ],
    [
      'getLineHourlyStats',
      () => getLineHourlyStats('wcml', '2026-08-31T00:00:00.000Z', '2026-09-01T00:00:00.000Z'),
      'http://test-api:8080/Line/wcml/Stats/Hourly/2026-08-31T00%3A00%3A00.000Z/to/2026-09-01T00%3A00%3A00.000Z',
    ],
    [
      'getLineSixHourlyStats',
      () => getLineSixHourlyStats('wcml', '2026-08-31T00:00:00.000Z', '2026-09-01T00:00:00.000Z'),
      'http://test-api:8080/Line/wcml/Stats/SixHourly/2026-08-31T00%3A00%3A00.000Z/to/2026-09-01T00%3A00%3A00.000Z',
    ],
    [
      'getLineDailyCoverageStats',
      () => getLineDailyCoverageStats('wcml', '2026-07-01', '2026-07-07'),
      'http://test-api:8080/Line/wcml/Stats/Coverage/2026-07-01/to/2026-07-07',
    ],
    [
      'getLineHalfHourlyCoverageStats',
      () => getLineHalfHourlyCoverageStats('wcml', '2026-08-31T00:00:00.000Z', '2026-09-01T00:00:00.000Z'),
      'http://test-api:8080/Line/wcml/Stats/Coverage/HalfHourly/2026-08-31T00%3A00%3A00.000Z/to/2026-09-01T00%3A00%3A00.000Z',
    ],
  ];

  for (const [name, call, url] of statsFetchers) {
    it(`${name} forwards the incoming request cookies to the backend`, async () => {
      incomingCookies.header = 'distant_signal_session=abc123';
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
      );
      await call();
      expect(fetch).toHaveBeenCalledWith(
        url,
        expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
      );
    });

    it(`${name} sends no Cookie header when the visitor has no cookies at all`, async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
      );
      await call();
      const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
      expect(init.headers).toBeUndefined();
    });
  }

  it('getPreferences fetches the correct URL with no caching', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ pinnedLines: ['wcml'], pinnedStations: ['WOK'], pinnedOperators: [] }), {
            status: 200,
          }),
      ),
    );
    await getPreferences();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/preferences',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  // `/public/preferences` requires an authenticated user. A Server
  // Component's own fetch does NOT inherit the browser's cookies, so
  // without this forwarding a genuinely logged-in visitor's session would
  // be invisible to the backend and every one of these pages would render
  // unpersonalized (or, before the 401 tolerance below, not at all).
  it('getPreferences forwards the incoming request cookies to the backend', async () => {
    incomingCookies.header = 'distant_signal_session=abc123; theme=dark';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ pinnedLines: ['wcml'], pinnedStations: [], pinnedOperators: [] }), {
            status: 200,
          }),
      ),
    );
    await expect(getPreferences()).resolves.toEqual({ pinnedLines: ['wcml'], pinnedStations: [], pinnedOperators: [] });
    // Only the session cookie is forwarded -- see the dedicated
    // "forwards only the session cookie" suite below for the regression
    // this asserts (Signal Box Audit, flib Low finding: "the entire cookie
    // jar is forwarded on every SSR fetch"). `theme=dark` must NOT appear.
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/preferences',
      expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  it('getPreferences sends no Cookie header when the visitor has no cookies at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ pinnedLines: [], pinnedStations: [], pinnedOperators: [] }), { status: 200 }),
      ),
    );
    await getPreferences();
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });

  // Load-bearing for app/page.tsx, app/lines/page.tsx and
  // app/stations/[crs]/page.tsx: all three await getPreferences()
  // unguarded, so a thrown 401 would take the whole page down for every
  // anonymous visitor. "Not signed in" must degrade to "nothing pinned".
  it('getPreferences treats a 401 as no preferences rather than throwing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('no session', { status: 401 })),
    );
    await expect(getPreferences()).resolves.toEqual({
      pinnedLines: [],
      pinnedStations: [],
      pinnedOperators: [],
      silentPinnedLines: [],
      bankHolidayDivision: null,
    });
  });

  // The 401 tolerance above is deliberately narrow: a backend that is down
  // or broken must still surface as an error, not masquerade as an
  // anonymous visitor with an empty dashboard.
  it('getPreferences still throws on a non-401 failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('server error', { status: 500 })),
    );
    await expect(getPreferences()).rejects.toThrow(/500/);
  });

  // The 401 tolerance is scoped to /public/preferences alone — every other
  // endpoint routed through `fetchJson` must keep throwing on a 401.
  it('a 401 from any other endpoint still throws', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unauthorized', { status: 401 })),
    );
    await expect(getAllLines()).rejects.toThrow(/401/);
    await expect(getAllLines()).rejects.not.toBeInstanceOf(ApiNotFoundError);
  });

  it('getSession fetches the correct URL with no caching, forwarding cookies', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ authenticated: false, id: null, username: null, name: null }), { status: 200 }),
      ),
    );
    await getSession();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/auth/session',
      expect.objectContaining({ cache: 'no-store', headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  // `/public/auth/session` never 401s (an anonymous visitor gets a normal
  // 200 with `authenticated: false`), so unlike getPreferences this has no
  // special-cased status at all -- every non-ok response, including one a
  // genuine backend/DB error now produces (see OptionalAuthenticatedUser,
  // crates/api/src/auth.rs), is a real, unswallowed rejection here. This is
  // the premise `getSessionOrLoggedOut` below exists to handle -- getSession
  // itself must NOT quietly return a logged-out-shaped value on failure, or
  // there would be nothing left to distinguish.
  it('getSession rejects (does not swallow) on a 5xx', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('db error', { status: 500 })),
    );
    await expect(getSession()).rejects.toThrow(/500/);
  });

  it('getSession rejects on a network failure (fetch itself throwing)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    await expect(getSession()).rejects.toThrow('fetch failed');
  });

  it('getSessionIfKnown is logged out without asking when there is no session cookie, and null when asking fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('db error', { status: 500 })),
    );
    expect(await getSessionIfKnown()).toBe(LOGGED_OUT_SESSION);
    expect(fetch).not.toHaveBeenCalled();

    incomingCookies.header = 'distant_signal_session=abc123';
    expect(await getSessionIfKnown()).toBeNull();
  });

  // FE-1 (2026-09-27): no SSR call to `api` may wait unbounded. The fake
  // fetch below never settles on its own -- it only rejects once its signal
  // aborts, exactly like undici -- and `AbortSignal.timeout` is swapped for a
  // manually-fired signal so the test controls "time" without real waits.
  describe('request timeouts', () => {
    function hangingFetch() {
      return vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            // Like fetch: an abort rejects with the signal's reason (a DOMException).
            // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- see above
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      );
    }

    function controllableTimeout() {
      const requested: number[] = [];
      const controllers: AbortController[] = [];
      vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
        requested.push(ms);
        const controller = new AbortController();
        controllers.push(controller);
        return controller.signal;
      });
      const fire = () => {
        for (const c of controllers)
          c.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
      };
      return { requested, fire };
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('fetchJson-backed calls reject once API_FETCH_TIMEOUT_MS elapses instead of hanging', async () => {
      const { requested, fire } = controllableTimeout();
      vi.stubGlobal('fetch', hangingFetch());

      const pending = getAllLines();
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
      expect(requested).toEqual([API_FETCH_TIMEOUT_MS]);

      fire();
      await expect(pending).rejects.toMatchObject({ name: 'TimeoutError' });
    });

    it('getSession uses the tighter SESSION_FETCH_TIMEOUT_MS, and getSessionOrLoggedOut degrades on it', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { requested, fire } = controllableTimeout();
      vi.stubGlobal('fetch', hangingFetch());

      const pending = getSessionOrLoggedOut();
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
      expect(requested).toEqual([SESSION_FETCH_TIMEOUT_MS]);
      expect(SESSION_FETCH_TIMEOUT_MS).toBeLessThan(API_FETCH_TIMEOUT_MS);

      fire();
      await expect(pending).resolves.toEqual(LOGGED_OUT_SESSION);
    });

    it("keeps a caller's own signal: aborting it still aborts the request", async () => {
      controllableTimeout();
      vi.stubGlobal('fetch', hangingFetch());
      const caller = new AbortController();

      const pending = getDataFreshness({ signal: caller.signal });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
      caller.abort(new Error('caller gave up'));
      await expect(pending).rejects.toThrow('caller gave up');
    });

    it('bounds the hand-rolled fetches too, not just fetchJson (getPreferences)', async () => {
      const { requested } = controllableTimeout();
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(JSON.stringify({ pinnedLines: [], pinnedStations: [], pinnedOperators: [] }), { status: 200 }),
        ),
      );
      await getPreferences();
      expect(requested).toEqual([API_FETCH_TIMEOUT_MS]);
      expect(fetch).toHaveBeenCalledWith(
        'http://test-api:8080/public/preferences',
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      );
    });
  });

  // Every caller that used to write its own
  // `getSession().catch(() => ({ authenticated: false, ... }))` treated a
  // genuine failure to check (network error, timeout, 5xx) EXACTLY like a
  // confirmed "not logged in" response, rendering the identical logged-out UI
  // with no log and no distinct state. A real user with a valid session saw
  // themselves logged out any time the session check merely had a bad moment.
  // `getSessionOrLoggedOut` is the one place that degrading now happens, and
  // the tests below pin it: the two cases must still resolve to the same
  // UI-safe value, but only the genuine failure leaves a trace.
  describe('getSessionOrLoggedOut', () => {
    // Each test below installs its own `console.error` spy and counts its
    // calls. Since Vitest 4, `vi.spyOn` on a method that is already a spy
    // returns that same spy (with its accumulated calls) instead of wrapping
    // it afresh, so the spies must be restored between tests for each
    // test's call count to cover only its own run.
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('returns the confirmed session as-is on success, logging nothing', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(JSON.stringify({ authenticated: true, id: 'u1', username: 'a', name: 'A' }), {
              status: 200,
            }),
        ),
      );
      await expect(getSessionOrLoggedOut()).resolves.toEqual({
        authenticated: true,
        id: 'u1',
        username: 'a',
        name: 'A',
      });
      expect(consoleError).not.toHaveBeenCalled();
    });

    // A confirmed anonymous visitor is not a failure -- `getSession()`
    // resolves normally with `authenticated: false`, so this must be as
    // silent as the authenticated case above. If this ever logged too, the
    // one signal distinguishing "definitely logged out" from "we don't
    // actually know" would be worthless noise on every anonymous page load.
    it('returns a confirmed logged-out session as-is, logging nothing', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(JSON.stringify(LOGGED_OUT_SESSION), { status: 200 })),
      );
      await expect(getSessionOrLoggedOut()).resolves.toEqual(LOGGED_OUT_SESSION);
      expect(consoleError).not.toHaveBeenCalled();
    });

    // A network error must not be indistinguishable, downstream, from a real
    // logged-out visitor. It still degrades to the same safe UI value, but it
    // logs, leaving a trace.
    it('degrades to LOGGED_OUT_SESSION AND logs when getSession() rejects on a network failure', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          throw new TypeError('fetch failed');
        }),
      );
      await expect(getSessionOrLoggedOut()).resolves.toEqual(LOGGED_OUT_SESSION);
      expect(consoleError).toHaveBeenCalledTimes(1);
      expect(consoleError.mock.calls[0]![0]).toMatch(/getSession\(\) failed/);
    });

    // A genuine DB error during the session lookup propagates as a real 5xx
    // (OptionalAuthenticatedUser, crates/api/src/auth.rs) instead of silently
    // collapsing to `Ok(None)`. That only helps if the newly-visible failure is
    // surfaced instead of swallowed here.
    it('degrades to LOGGED_OUT_SESSION AND logs when the backend responds 5xx', async () => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('db error', { status: 500 })),
      );
      await expect(getSessionOrLoggedOut()).resolves.toEqual(LOGGED_OUT_SESSION);
      expect(consoleError).toHaveBeenCalledTimes(1);
    });
  });

  it('getAllLines fetches the correct URL with no caching', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getAllLines();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/lines',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getAllLines forwards the incoming request cookies to the backend', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getAllLines();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/lines',
      expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  // Final whole-branch review finding: every sibling fetch function here has
  // its own URL/caching test -- getAllOperators had none. Unauthenticated
  // and caller-identity-independent (see its own doc comment in lib/api.ts),
  // so unlike getAllLines above it must NOT forward the incoming request's
  // cookies.
  it('getAllOperators fetches the correct URL with no caching and no cookie forwarding', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getAllOperators();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/operators',
      expect.objectContaining({ cache: 'no-store' }),
    );
    const [, init] = vi.mocked(fetch).mock.calls[0]!;
    expect((init as RequestInit).headers).toBeUndefined();
  });

  it('getAllLines sends no Cookie header when the visitor has no cookies at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getAllLines();
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });

  it('getAllTocs fetches the correct URL, cached for an hour', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getAllTocs();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/tocs/all',
      expect.objectContaining({ next: { revalidate: 3600 } }),
    );
  });

  it('getCustomLine fetches the correct URL with no caching', async () => {
    const sampleLine = {
      id: 'custom-my-commute',
      name: 'My Commute',
      operators: ['SW'],
      stations: ['WOK', 'WAT'],
      headcodePrefixes: [],
      destinationCrsFilter: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(sampleLine), { status: 200 })),
    );
    await getCustomLine('custom-my-commute');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/lines/custom-my-commute',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getCustomLine forwards the incoming request cookies to the backend', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    const sampleLine = {
      id: 'custom-my-commute',
      name: 'My Commute',
      operators: ['SW'],
      stations: ['WOK', 'WAT'],
      headcodePrefixes: [],
      destinationCrsFilter: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(sampleLine), { status: 200 })),
    );
    await getCustomLine('custom-my-commute');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/lines/custom-my-commute',
      expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  it('getCustomLine sends no Cookie header when the visitor has no cookies at all', async () => {
    const sampleLine = {
      id: 'custom-my-commute',
      name: 'My Commute',
      operators: ['SW'],
      stations: ['WOK', 'WAT'],
      headcodePrefixes: [],
      destinationCrsFilter: [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(sampleLine), { status: 200 })),
    );
    await getCustomLine('custom-my-commute');
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });

  // On /lines/[id], "not logged in" and "logged in but not the owner"
  // must render identically, so both a bare
  // 401 and a genuine 404 collapse into the same ApiNotFoundError -- unlike
  // getTrackedTrainById below, which keeps them distinct.
  it('getCustomLine collapses a 401 into ApiNotFoundError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unauthorized', { status: 401 })),
    );
    await expect(getCustomLine('custom-my-commute')).rejects.toBeInstanceOf(ApiNotFoundError);
  });

  it('getCustomLine collapses a 404 into ApiNotFoundError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    await expect(getCustomLine('custom-my-commute')).rejects.toBeInstanceOf(ApiNotFoundError);
  });

  it('getLineDefinition fetches the correct URL with no caching', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ stations: ['WOK', 'WAT'], operators: ['SW'] }), { status: 200 })),
    );
    await getLineDefinition('swr-alton');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/lines/swr-alton/definition',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineDefinition forwards the incoming request cookies to the backend', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ stations: ['WOK', 'WAT'], operators: ['SW'] }), { status: 200 })),
    );
    await getLineDefinition('swr-alton');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/lines/swr-alton/definition',
      expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  it('getLineDefinition sends no Cookie header when the visitor has no cookies at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ stations: ['WOK', 'WAT'], operators: ['SW'] }), { status: 200 })),
    );
    await getLineDefinition('swr-alton');
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });

  it('getLineTrains fetches the correct URL with no date and no caching', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getLineTrains('swr-alton');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/lines/swr-alton/trains',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineTrains includes an explicit ?date= when given', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getLineTrains('swr-alton', '2026-09-22');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/lines/swr-alton/trains?date=2026-09-22',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineTrains forwards the incoming request cookies to the backend', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getLineTrains('swr-alton');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/lines/swr-alton/trains',
      expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  it('getLineTrains throws ApiNotFoundError on a 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    await expect(getLineTrains('swr-alton')).rejects.toBeInstanceOf(ApiNotFoundError);
  });

  it('getLineTrainsSummary asks for the summary view with its window, uncached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ trains: [] }), { status: 200 })),
    );
    await getLineTrainsSummary('swr-alton', {
      date: '2026-10-06',
      from: '13:30',
      to: '15:30',
      at: '14:00',
      direction: 'up',
    });
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/lines/swr-alton/trains?view=summary&date=2026-10-06&from=13%3A30&to=15%3A30&at=14%3A00&direction=up',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getLineTrainsSummary throws ApiNotFoundError on a 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    await expect(getLineTrainsSummary('swr-alton', { date: '2026-10-06' })).rejects.toBeInstanceOf(ApiNotFoundError);
  });

  it('searchTrainsBetween calls the indexed station search with stops_at', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ results: [], nextCursor: null }), { status: 200 })),
    );
    await searchTrainsBetween({
      station: 'WOK',
      stopsAt: 'WAT',
      date: '2026-10-06',
      from: '07:30',
      to: '09:30',
      limit: 60,
    });
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/trains/search?station=WOK&stops_at=WAT&date=2026-10-06&from=07%3A30&to=09%3A30&limit=60',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getDataFreshness fetches the correct URL with no caching', async () => {
    await getDataFreshness();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/freshness',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getHistoryRetention fetches the correct URL with no caching', async () => {
    await getHistoryRetention();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/history-retention',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('throws an ApiNotFoundError on a 404 response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    // Load-bearing for app/lines/[id]/page.tsx, which relies on this
    // specific subtype to distinguish "genuinely not found" (-> notFound())
    // from other failures (-> rethrown, surfaced via error.tsx) — so it's
    // not enough to just match the message, the type must be pinned too.
    await expect(getLineStatus(['not-a-line'], false)).rejects.toThrow(/404/);
    await expect(getLineStatus(['not-a-line'], false)).rejects.toBeInstanceOf(ApiNotFoundError);
  });

  it('throws a plain Error (not an ApiNotFoundError) on a non-404 non-2xx response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('server error', { status: 500 })),
    );
    await expect(getLineStatus(['wcml'], false)).rejects.toThrow(/500/);
    await expect(getLineStatus(['wcml'], false)).rejects.not.toBeInstanceOf(ApiNotFoundError);
  });

  it('throws an ApiUnauthorizedError on a 401 response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unauthorized', { status: 401 })),
    );
    // Load-bearing: when checking authentication status,
    // the caller needs to distinguish "not logged in at all" (401) from
    // "doesn't exist / isn't yours" (404), so it's not enough to just match
    // the message, the type must be pinned too.
    await expect(getLineStatus(['wcml'], false)).rejects.toThrow(/401/);
    await expect(getLineStatus(['wcml'], false)).rejects.toBeInstanceOf(ApiUnauthorizedError);
  });

  it('a 404 still throws ApiNotFoundError, unchanged', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    await expect(getLineStatus(['wcml'], false)).rejects.toThrow(/404/);
    await expect(getLineStatus(['wcml'], false)).rejects.toBeInstanceOf(ApiNotFoundError);
  });

  it('a 500 still throws a bare Error, unchanged', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('server error', { status: 500 })),
    );
    await expect(getLineStatus(['wcml'], false)).rejects.toThrow(/500/);
    await expect(getLineStatus(['wcml'], false)).rejects.not.toBeInstanceOf(ApiNotFoundError);
    await expect(getLineStatus(['wcml'], false)).rejects.not.toBeInstanceOf(ApiUnauthorizedError);
  });

  it('getStationName caches the CRS lookup rather than refetching per render', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([{ code: 'WOK', name: 'Woking' }]), { status: 200 })),
    );
    // CRS -> name is reference data that changes on the order of years, so
    // unlike the live disruption feeds this must not be `no-store`.
    await expect(getStationName('WOK')).resolves.toBe('Woking');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/stations?q=WOK',
      expect.objectContaining({ next: { revalidate: 3600 } }),
    );
  });

  it('getStationName returns null when the search has no exact match', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([{ code: 'WOF', name: 'Wolverton' }]), { status: 200 })),
    );
    await expect(getStationName('WOK')).resolves.toBeNull();
  });

  it('getTrackedTrainById fetches the correct URL with no caching', async () => {
    await getTrackedTrainById(42);
    expect(fetch).toHaveBeenCalledWith('http://test-api:8080/Train/42', expect.objectContaining({ cache: 'no-store' }));
  });

  it('getTrackedTrainById forwards the incoming request cookies to the backend', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    await getTrackedTrainById(42);
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Train/42',
      expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  it('getTrackedTrainById sends no Cookie header when the visitor has no cookies at all', async () => {
    await getTrackedTrainById(42);
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });

  it('getPublicTrainByUidAndDate fetches the correct URL with no caching', async () => {
    await getPublicTrainByUidAndDate('C21373', '2026-08-28');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Train/by-uid/C21373/2026-08-28',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  // The route is public and unscoped as of the shared-train-identity
  // change -- nothing in its response varies by caller, so forwarding a
  // session cookie would only imply otherwise. (It used to forward them,
  // back when this route was ownership-gated.)
  it('getPublicTrainByUidAndDate sends no Cookie header even when the visitor has one', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    await getPublicTrainByUidAndDate('C21373', '2026-08-28');
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });

  it('getTrackedTrainById throws ApiNotFoundError on a 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    await expect(getTrackedTrainById(999)).rejects.toBeInstanceOf(ApiNotFoundError);
  });

  it('getTrackedTrainById throws ApiUnauthorizedError specifically on a 401', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unauthorized', { status: 401 })),
    );
    await expect(getTrackedTrainById(999)).rejects.toBeInstanceOf(ApiUnauthorizedError);
  });

  it('getPublicTrainByUidAndDate throws ApiNotFoundError on a 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    await expect(getPublicTrainByUidAndDate('C21373', '2026-08-28')).rejects.toBeInstanceOf(ApiNotFoundError);
  });

  describe('getTrainByUidAndDateForViewer: anonymous first, then the viewer (DS-638)', () => {
    const url = 'http://test-api:8080/Train/by-uid/C21373/2026-08-28';
    const found = () => new Response(JSON.stringify({ trainUid: 'C21373', trainDetail: 'snapshot' }), { status: 200 });
    const missing = () => new Response('not found', { status: 404 });

    it('a live train is one anonymous call, with no cookie, even for a signed-in viewer', async () => {
      incomingCookies.header = 'distant_signal_session=abc123';
      const train = await getTrainByUidAndDateForViewer('C21373', '2026-08-28', 'tok_en-1');
      expect(train).toBeDefined();
      expect(fetch).toHaveBeenCalledTimes(1);
      const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
      expect(init.headers).toBeUndefined();
      expect(init.cache).toBe('no-store');
    });

    it('retries a 404 with the session cookie, uncached', async () => {
      incomingCookies.header = 'distant_signal_session=abc123';
      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(missing()).mockResolvedValueOnce(found()));
      const train = await getTrainByUidAndDateForViewer('C21373', '2026-08-28');
      expect(train.trainDetail).toBe('snapshot');
      expect(fetch).toHaveBeenCalledTimes(2);
      const [retryUrl, retryInit] = vi.mocked(fetch).mock.calls[1]! as [string, RequestInit];
      expect(retryUrl).toBe(url);
      expect(retryInit.cache).toBe('no-store');
      expect(retryInit.headers).toEqual({ Cookie: 'distant_signal_session=abc123' });
    });

    it('retries a 404 with the share token header when given one', async () => {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(missing()).mockResolvedValueOnce(found()));
      await getTrainByUidAndDateForViewer('C21373', '2026-08-28', 'Abc_-123');
      const retryInit = vi.mocked(fetch).mock.calls[1]![1] as RequestInit;
      expect(retryInit.headers).toEqual({ 'X-Journey-Share-Token': 'Abc_-123' });
    });

    it('never sends a malformed share token', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => missing()),
      );
      await expect(getTrainByUidAndDateForViewer('C21373', '2026-08-28', 'a b\r\nX: y')).rejects.toBeInstanceOf(
        ApiNotFoundError,
      );
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('a viewer with no credentials gets the 404 after one call', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => missing()),
      );
      await expect(getTrainByUidAndDateForViewer('C21373', '2026-08-28')).rejects.toBeInstanceOf(ApiNotFoundError);
      expect(fetch).toHaveBeenCalledTimes(1);
    });

    it('a 404 for the viewer too stays a 404', async () => {
      incomingCookies.header = 'distant_signal_session=abc123';
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => missing()),
      );
      await expect(getTrainByUidAndDateForViewer('C21373', '2026-08-28')).rejects.toBeInstanceOf(ApiNotFoundError);
      expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('does not retry a server error', async () => {
      incomingCookies.header = 'distant_signal_session=abc123';
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('boom', { status: 500 })),
      );
      await expect(getTrainByUidAndDateForViewer('C21373', '2026-08-28')).rejects.toThrow();
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  });

  it('getMyTrackedTrains fetches the correct URL, forwarding cookies, with no caching', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    await getMyTrackedTrains();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Train/mine',
      expect.objectContaining({
        cache: 'no-store',
        headers: { Cookie: 'distant_signal_session=abc123' },
      }),
    );
  });

  it('getMyTrackedTrains returns null on a 401 (not logged in)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('no session', { status: 401 })),
    );
    await expect(getMyTrackedTrains()).resolves.toBeNull();
  });

  it('getMyTrackedTrains resolves an empty array as logged-in-with-nothing-tracked, not null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    await expect(getMyTrackedTrains()).resolves.toEqual([]);
  });

  it('getMyTrackedTrains still throws on a non-401 failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('server error', { status: 500 })),
    );
    await expect(getMyTrackedTrains()).rejects.toThrow(/500/);
  });

  it('getSharedGroupTrains fetches the correct URL, forwarding cookies, with no caching', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    await getSharedGroupTrains();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/groups/shared-trains',
      expect.objectContaining({
        cache: 'no-store',
        headers: { Cookie: 'distant_signal_session=abc123' },
      }),
    );
  });

  it('getSharedGroupTrains returns null on a 401 (not logged in), matching getMyTrackedTrains', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('no session', { status: 401 })),
    );
    await expect(getSharedGroupTrains()).resolves.toBeNull();
  });

  it('getSharedGroupTrains resolves an empty array as "no groups / nothing shared", not null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    await expect(getSharedGroupTrains()).resolves.toEqual([]);
  });

  it('getSharedGroupTrains still throws on a non-401 failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('server error', { status: 500 })),
    );
    await expect(getSharedGroupTrains()).rejects.toThrow(/500/);
  });

  it('getGroupCustomLines fetches the group-scoped grant list, forwarding cookies', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    await getGroupCustomLines('group-1');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/groups/group-1/lines/custom',
      expect.objectContaining({
        cache: 'no-store',
        headers: { Cookie: 'distant_signal_session=abc123' },
      }),
    );
  });

  it('getGroupCustomLines throws on a 404 (not a member / no such group)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('no group with that id', { status: 404 })),
    );
    await expect(getGroupCustomLines('group-1')).rejects.toThrow(/404/);
  });

  it('getSharedGroupCustomLines fetches the correct URL, forwarding cookies, with no caching', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    await getSharedGroupCustomLines();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/groups/shared-custom-lines',
      expect.objectContaining({
        cache: 'no-store',
        headers: { Cookie: 'distant_signal_session=abc123' },
      }),
    );
  });

  it('getSharedGroupCustomLines returns null on a 401, matching getSharedGroupTrains', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('no session', { status: 401 })),
    );
    await expect(getSharedGroupCustomLines()).resolves.toBeNull();
  });

  it('getSharedGroupCustomLines resolves an empty array as "nothing shared", not null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    await expect(getSharedGroupCustomLines()).resolves.toEqual([]);
  });

  it('getSharedGroupCustomLines still throws on a non-401 failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('server error', { status: 500 })),
    );
    await expect(getSharedGroupCustomLines()).rejects.toThrow(/500/);
  });

  it('getMyReliability fetches the correct URL, forwarding cookies, with no caching', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"trains":[],"journeys":[]}', { status: 200 })),
    );
    await getMyReliability();
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/Journeys/reliability',
      expect.objectContaining({
        cache: 'no-store',
        headers: { Cookie: 'distant_signal_session=abc123' },
      }),
    );
  });

  it('getMyReliability returns null on a 401 (not logged in)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('no session', { status: 401 })),
    );
    await expect(getMyReliability()).resolves.toBeNull();
  });

  it('getMyReliability resolves the body as served', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"trains":[],"journeys":[]}', { status: 200 })),
    );
    await expect(getMyReliability()).resolves.toEqual({ trains: [], journeys: [] });
  });

  it('getMyReliability still throws on a non-401 failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('server error', { status: 500 })),
    );
    await expect(getMyReliability()).rejects.toThrow(/500/);
  });

  it('getIncident fetches the correct URL with no caching', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ incidentId: '123' }), { status: 200 })),
    );
    await getIncident('123');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/incidents/123',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('getIncident throws ApiNotFoundError on a 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    await expect(getIncident('does-not-exist')).rejects.toThrow(ApiNotFoundError);
  });

  it('getIncident still throws on a non-404 failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('server error', { status: 500 })),
    );
    await expect(getIncident('123')).rejects.toThrow(/500/);
  });

  // `incidentId` ultimately originates from external feed data (see
  // `incidentIdFromSource`), so it must be percent-encoded before being
  // interpolated into the URL -- otherwise a path-like value (e.g.
  // containing `/` or `..`) could resolve to an unrelated route.
  it('getIncident percent-encodes the incident id in the URL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ incidentId: '123/../lines' }), { status: 200 })),
    );
    await getIncident('123/../lines');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/incidents/123%2F..%2Flines',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  // The backend gates `currentlyAffectsLines`' private custom-line rows on
  // the caller's session, so a Server Component rendering the incident page
  // has to forward the incoming request's cookies -- otherwise the owner of
  // a custom line loses their own line from "Currently affects". Same
  // pattern (and same assertion) as `getAllLines` above.
  it('getIncident forwards the incoming request cookies to the backend', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ incidentId: '123' }), { status: 200 })),
    );
    await getIncident('123');
    expect(fetch).toHaveBeenCalledWith(
      'http://test-api:8080/public/incidents/123',
      expect.objectContaining({ headers: { Cookie: 'distant_signal_session=abc123' } }),
    );
  });

  it('getIncident sends no Cookie header when the visitor has no cookies at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ incidentId: '123' }), { status: 200 })),
    );
    await getIncident('123');
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });

  it('getJourneyByShareToken throws ApiNotFoundError on a 404', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not found', { status: 404 })),
    );
    await expect(getJourneyByShareToken('invalid-token')).rejects.toBeInstanceOf(ApiNotFoundError);
  });

  // Signal Box Audit, flib Low finding: "the entire cookie jar is forwarded
  // on every SSR fetch". Every cookie-forwarding call site in this file goes
  // through `cookieForwardInit()`, so one representative call site's own
  // multi-cookie test (plus `getPreferences`'s own copy above) stands in for
  // all of them -- the fix lives in the one shared helper, not per call site.
  it("forwards only the session cookie to the backend, never the visitor's whole cookie jar", async () => {
    incomingCookies.header = 'theme=dark; distant_signal_session=abc123; consent=1';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getAllLines();
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toEqual({ Cookie: 'distant_signal_session=abc123' });
  });

  it('sends no Cookie header when the visitor has other cookies but no session cookie', async () => {
    incomingCookies.header = 'theme=dark; consent=1';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([]), { status: 200 })),
    );
    await getAllLines();
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
  });
});

/** Security regression suite for the path-traversal class this file's
 * "Path-segment encoding invariant" note in `lib/api.ts` describes.
 *
 * The bug: these helpers took caller-supplied ids/tokens/codes straight into
 * a template literal. Their arguments come overwhelmingly from Next.js
 * dynamic route params, and Next DECODES those before a page component sees
 * them -- so a visitor requesting `/lines/..%2F..%2Fmetrics%3F` handed the
 * helper the literal string `../../metrics?`, and `fetch` then resolved the
 * URL away from the intended route entirely:
 *
 *   new URL('http://api' + '/StopPoint/' + '../../metrics?' + '/Disruption')
 *     === 'http://api/metrics?/Disruption'
 *
 * Most of these helpers also forward the visitor's own session cookie, which
 * made it a confused deputy: the frontend pod reaching the backend's
 * unauthenticated operational endpoints from inside the cluster on a
 * visitor's say-so.
 *
 * The fix is `encodeURIComponent` on every interpolated segment, so a
 * segment can only ever BE a segment. These tests assert the crafted input
 * survives as percent-encoded text in the fetched URL -- and, separately,
 * that the resulting URL still resolves to the intended path rather than
 * escaping it, which is the property that actually matters. */
describe('api client path-segment encoding (traversal regression)', () => {
  // The empirically-verified payload from the review: `..` pairs to climb out
  // of the intended route, plus a `?` to swallow whatever the helper appends
  // after the interpolation point.
  const PAYLOAD = '../../metrics?';
  const ENCODED = '..%2F..%2Fmetrics%3F';
  const BASE = 'http://test-api:8080';

  beforeEach(() => {
    incomingCookies.header = '';
    vi.stubEnv('API_BASE_URL', BASE);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([sampleReport]), { status: 200 })),
    );
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function fetchedUrl(): string {
    return vi.mocked(fetch).mock.calls[0]![0] as string;
  }

  // A representative sample across every URL-building shape in the file:
  // single-segment ids, multi-segment `{id}/…` suffixes, the comma-joined
  // multi-id route, the `{from}/to/{to}` range families, and share/join
  // tokens. `intendedPrefix` is the part of the path the crafted segment must
  // NOT be able to escape; `ownQuery` is the one the client itself sends.
  const cases: { name: string; call: () => Promise<unknown>; intendedPrefix: string; ownQuery?: string }[] = [
    {
      name: 'getStopPointDisruption',
      call: () => getStopPointDisruption(PAYLOAD),
      intendedPrefix: '/StopPoint/',
      ownQuery: '?allLines=true',
    },
    { name: 'getStationSampleStats', call: () => getStationSampleStats(PAYLOAD), intendedPrefix: '/public/stations/' },
    {
      name: 'getStationAccessibility',
      call: () => getStationAccessibility(PAYLOAD),
      intendedPrefix: '/public/stations/',
    },
    { name: 'getCustomLine', call: () => getCustomLine(PAYLOAD), intendedPrefix: '/public/lines/' },
    { name: 'getLineDefinition', call: () => getLineDefinition(PAYLOAD), intendedPrefix: '/public/lines/' },
    { name: 'getLineTrains', call: () => getLineTrains(PAYLOAD), intendedPrefix: '/public/lines/' },
    { name: 'getLineStatus', call: () => getLineStatus([PAYLOAD], false), intendedPrefix: '/Line/' },
    { name: 'getLineStatusForMode', call: () => getLineStatusForMode(PAYLOAD), intendedPrefix: '/Line/Mode/' },
    {
      name: 'getLineStatusHistory',
      call: () => getLineStatusHistory(PAYLOAD, PAYLOAD, PAYLOAD),
      intendedPrefix: '/Line/',
    },
    { name: 'getLineDailyStats', call: () => getLineDailyStats(PAYLOAD, PAYLOAD, PAYLOAD), intendedPrefix: '/Line/' },
    {
      name: 'getLineHalfHourlyStats',
      call: () => getLineHalfHourlyStats(PAYLOAD, PAYLOAD, PAYLOAD),
      intendedPrefix: '/Line/',
    },
    { name: 'getLineHourlyStats', call: () => getLineHourlyStats(PAYLOAD, PAYLOAD, PAYLOAD), intendedPrefix: '/Line/' },
    {
      name: 'getLineSixHourlyStats',
      call: () => getLineSixHourlyStats(PAYLOAD, PAYLOAD, PAYLOAD),
      intendedPrefix: '/Line/',
    },
    {
      name: 'getLineDailyCoverageStats',
      call: () => getLineDailyCoverageStats(PAYLOAD, PAYLOAD, PAYLOAD),
      intendedPrefix: '/Line/',
    },
    {
      name: 'getLineHalfHourlyCoverageStats',
      call: () => getLineHalfHourlyCoverageStats(PAYLOAD, PAYLOAD, PAYLOAD),
      intendedPrefix: '/Line/',
    },
    {
      name: 'getOperatorDailyStats',
      call: () => getOperatorDailyStats(PAYLOAD, PAYLOAD, PAYLOAD),
      intendedPrefix: '/public/operators/',
    },
    {
      name: 'getNetworkDailyStats',
      call: () => getNetworkDailyStats(PAYLOAD, PAYLOAD),
      intendedPrefix: '/public/network/stats/',
    },
    { name: 'getGroup', call: () => getGroup(PAYLOAD), intendedPrefix: '/public/groups/' },
    { name: 'getGroupMembers', call: () => getGroupMembers(PAYLOAD), intendedPrefix: '/public/groups/' },
    { name: 'getGroupTrains', call: () => getGroupTrains(PAYLOAD), intendedPrefix: '/public/groups/' },
    { name: 'getGroupCustomLines', call: () => getGroupCustomLines(PAYLOAD), intendedPrefix: '/public/groups/' },
    { name: 'getGroupJourneys', call: () => getGroupJourneys(PAYLOAD), intendedPrefix: '/public/groups/' },
    { name: 'getGroupJoinPreview', call: () => getGroupJoinPreview(PAYLOAD), intendedPrefix: '/public/groups/join/' },
    {
      name: 'getJourneyByShareToken',
      call: () => getJourneyByShareToken(PAYLOAD),
      intendedPrefix: '/Journeys/shared/',
    },
  ];

  for (const { name, call, intendedPrefix, ownQuery = '' } of cases) {
    it(`${name} percent-encodes a traversal segment instead of passing it through raw`, async () => {
      await call();
      const url = fetchedUrl();

      // The crafted text reached the backend URL only in escaped form...
      expect(url).toContain(ENCODED);
      expect(url).not.toContain(PAYLOAD);
      // ...so no un-escaped traversal or query-string-opening character from
      // the payload survives anywhere in the built URL.
      expect(url.endsWith(ownQuery)).toBe(true);
      const path = url.slice(BASE.length, url.length - ownQuery.length);
      expect(path).not.toContain('../');
      expect(path).not.toContain('?');

      // The property that actually matters: `fetch`/`URL` normalization can
      // no longer walk the request out of the route it was meant for.
      const resolved = new URL(url);
      expect(resolved.origin).toBe(BASE);
      expect(resolved.pathname.startsWith(intendedPrefix)).toBe(true);
      expect(resolved.search).toBe(ownQuery);
    });
  }

  it('leaves an ordinary id untouched (the encoding is not mangling normal URLs)', async () => {
    await getGroupMembers('abc-123');
    expect(fetchedUrl()).toBe(`${BASE}/public/groups/abc-123/members`);
  });

  // The comma in `/Line/{ids}/Status` is the route's own multi-id separator,
  // so it must survive the encoding while the ids themselves do not escape.
  it('getLineStatus keeps the comma separator meaningful while encoding each id', async () => {
    await getLineStatus(['wcml', PAYLOAD], true);
    expect(fetchedUrl()).toBe(`${BASE}/Line/wcml,${ENCODED}/Status?detail=true`);
  });
});

// The api's rate limiter keys on X-Real-IP. Server-render fetches used to
// send none, so the limiter fell back to the frontend pod's address and put
// every visitor of /train/[uid]/[date] (GET /Train/by-uid, a limited class)
// in one bucket. They now carry the visitor's CF-Connecting-IP, the same
// rule as the /api/* proxy.
describe('api client X-Real-IP forwarding', () => {
  beforeEach(() => {
    incomingCookies.header = '';
    incomingRequest.headers = {};
    vi.stubEnv('API_BASE_URL', 'http://test-api:8080');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({}), { status: 200 })),
    );
  });

  afterEach(() => {
    incomingRequest.headers = {};
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function sentHeaders(): Record<string, string> | undefined {
    const init = vi.mocked(fetch).mock.calls[0]![1] as RequestInit;
    return init.headers as Record<string, string> | undefined;
  }

  it('sends the visitor CF-Connecting-IP as X-Real-IP on GET /Train/by-uid', async () => {
    incomingRequest.headers = { 'cf-connecting-ip': '203.0.113.5' };
    await getPublicTrainByUidAndDate('C12345', '2026-10-01');
    expect(vi.mocked(fetch).mock.calls[0]![0]).toBe('http://test-api:8080/Train/by-uid/C12345/2026-10-01');
    expect(sentHeaders()).toEqual({ 'X-Real-IP': '203.0.113.5' });
  });

  it('merges X-Real-IP with the forwarded session cookie', async () => {
    incomingCookies.header = 'distant_signal_session=abc123';
    incomingRequest.headers = { 'cf-connecting-ip': '2001:db8::1' };
    await getPreferences();
    expect(sentHeaders()).toEqual({ Cookie: 'distant_signal_session=abc123', 'X-Real-IP': '2001:db8::1' });
  });

  it("never relays the visitor's own X-Real-IP or X-Forwarded-For", async () => {
    incomingRequest.headers = {
      'cf-connecting-ip': '203.0.113.5',
      'x-real-ip': '198.51.100.66',
      'x-forwarded-for': '198.51.100.77',
    };
    await getDataFreshness();
    expect(sentHeaders()).toEqual({ 'X-Real-IP': '203.0.113.5' });
  });

  it('sends no header when there is no CF-Connecting-IP, even if the client supplied its own', async () => {
    incomingRequest.headers = { 'x-real-ip': '198.51.100.66', 'x-forwarded-for': '198.51.100.77' };
    await getPublicTrainByUidAndDate('C12345', '2026-10-01');
    expect(sentHeaders()).toBeUndefined();
  });

  it('ignores a CF-Connecting-IP that is not a literal IP address', async () => {
    incomingRequest.headers = { 'cf-connecting-ip': 'not-an-ip' };
    await getPublicTrainByUidAndDate('C12345', '2026-10-01');
    expect(sentHeaders()).toBeUndefined();
  });

  it('sends no header, and still fetches, outside a request scope', async () => {
    incomingRequest.headers = null;
    await getPublicTrainByUidAndDate('C12345', '2026-10-01');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(sentHeaders()).toBeUndefined();
  });

  // Next keys its data cache on the request headers: a per-visitor IP on a
  // `revalidate` read gave every visitor their own cache entry and api call.
  it('leaves X-Real-IP off shared cached reads so every visitor shares one cache entry', async () => {
    incomingRequest.headers = { 'cf-connecting-ip': '203.0.113.5' };
    vi.mocked(fetch).mockImplementation(async () => new Response('[]', { status: 200 }));
    await getAllTocs();
    await getStationName('LWS');
    for (const [, init] of vi.mocked(fetch).mock.calls) {
      expect((init as RequestInit).next?.revalidate).toBeGreaterThan(0);
      expect((init as RequestInit).headers).toBeUndefined();
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  // A `revalidate` read answers the first request after expiry with the old
  // entry, however old: a quiet station showed an hours-old board.
  it('reads the station board uncached, never from Next data cache, with the visitor IP', async () => {
    incomingRequest.headers = { 'cf-connecting-ip': '203.0.113.5' };
    await getStationBoard('EUS', 10);
    await getStationBoard('EUS', 10, 'VT', 'arrivals');
    expect(fetch).toHaveBeenCalledTimes(2);
    for (const [, init] of vi.mocked(fetch).mock.calls) {
      expect((init as RequestInit).cache).toBe('no-store');
      expect((init as RequestInit).next).toBeUndefined();
      expect((init as RequestInit).headers).toEqual({ 'X-Real-IP': '203.0.113.5' });
    }
  });
});

// Reads for link-preview images: shared by every requester, so no cookie and
// no X-Real-IP (Next keys its data cache on the headers, and reading them
// would make the image route dynamic), cached for a minute or an hour.
describe('api client preview reads', () => {
  beforeEach(() => {
    incomingCookies.header = 'distant_signal_session=abc123';
    incomingRequest.headers = { 'cf-connecting-ip': '203.0.113.5' };
    vi.stubEnv('API_BASE_URL', 'http://test-api:8080');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([{ code: 'LWS', name: 'Lewes' }]), { status: 200 })),
    );
  });

  afterEach(() => {
    incomingCookies.header = '';
    incomingRequest.headers = {};
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([
    ['getPreviewIncident', () => getPreviewIncident('A/B'), 'http://test-api:8080/public/incidents/A%2FB', 60],
    [
      'getPreviewLineStatus',
      () => getPreviewLineStatus('lner-ecml'),
      'http://test-api:8080/Line/lner-ecml/Status?detail=true',
      60,
    ],
    [
      'getPreviewStopPointDisruption',
      () => getPreviewStopPointDisruption('LWS'),
      'http://test-api:8080/StopPoint/LWS/Disruption',
      60,
    ],
    ['getPreviewLines', () => getPreviewLines(), 'http://test-api:8080/public/lines', 3600],
    ['getPreviewTocs', () => getPreviewTocs(), 'http://test-api:8080/public/tocs/all', 3600],
    ['getPreviewStationName', () => getPreviewStationName('LWS'), 'http://test-api:8080/public/stations?q=LWS', 3600],
  ])('%s reads anonymously, with no client IP, cached', async (_name, read, url, revalidate) => {
    await read();
    const [calledUrl, init] = vi.mocked(fetch).mock.calls[0]! as [string, RequestInit & { next?: unknown }];
    expect(calledUrl).toBe(url);
    expect(init.headers).toBeUndefined();
    expect(init.next).toEqual({ revalidate });
  });

  it.each([
    ['getPreviewSharedJourney', () => getPreviewSharedJourney('ab/c'), 'http://test-api:8080/Journeys/shared/ab%2Fc'],
    ['getPreviewGroupJoin', () => getPreviewGroupJoin('ab/c'), 'http://test-api:8080/public/groups/join/ab%2Fc'],
  ])('%s reads a capability token uncached, with the client IP and no cookie', async (_name, read, url) => {
    incomingCookies.header = 'distant_signal_session=secret';
    incomingRequest.headers = { 'cf-connecting-ip': '203.0.113.5' };
    await read();
    const [calledUrl, init] = vi.mocked(fetch).mock.calls[0]! as [string, RequestInit & { next?: unknown }];
    expect(calledUrl).toBe(url);
    expect(init.cache).toBe('no-store');
    expect(init.next).toBeUndefined();
    expect(init.headers).toEqual({ 'X-Real-IP': '203.0.113.5' });
  });

  // The train read is the one limited route among them: it is marked for
  // the api's own bucket, with a constant (so one cache entry, not one per
  // visitor), and still carries no client IP or cookie.
  it('getPreviewTrain is marked for the api preview bucket, cached, with no client IP', async () => {
    await getPreviewTrain('C12345', '2026-10-01').catch(() => undefined);
    const [calledUrl, init] = vi.mocked(fetch).mock.calls[0]! as [string, RequestInit & { next?: unknown }];
    expect(calledUrl).toBe('http://test-api:8080/Train/by-uid/C12345/2026-10-01');
    expect(init.headers).toEqual({ 'X-DS-Preview': '1' });
    expect(init.next).toEqual({ revalidate: 60 });
  });

  it('getPreviewStationName matches the code exactly', async () => {
    await expect(getPreviewStationName('lws')).resolves.toBe('Lewes');
    await expect(getPreviewStationName('LEW')).resolves.toBeNull();
  });

  it('a 404 is an ApiNotFoundError, as for the pages', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 404 })),
    );
    await expect(getPreviewIncident('nope')).rejects.toBeInstanceOf(ApiNotFoundError);
  });
});

describe('getIrelandDepartures', () => {
  beforeEach(() => {
    vi.stubEnv('API_BASE_URL', 'http://test-api:8080');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  function answer(response: Response) {
    const fetchMock = vi.fn(async () => response);
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  it('reads the board by catalogue id, with its poll time, uncached', async () => {
    const fetchMock = answer(new Response('[]', { status: 200, headers: { 'X-Polled-At': '2026-11-04T09:05:03Z' } }));
    expect(await getIrelandDepartures('8220IR0132')).toEqual({ departures: [], polledAt: '2026-11-04T09:05:03Z' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://test-api:8080/public/island-of-ireland/stations/8220IR0132/departures');
    expect(init.cache).toBe('no-store');
  });

  it('has no poll time without a valid header, and no board on a 404', async () => {
    answer(new Response('[]', { status: 200, headers: { 'X-Polled-At': 'soon' } }));
    expect((await getIrelandDepartures('X'))?.polledAt).toBeNull();
    answer(new Response('nope', { status: 404 }));
    expect(await getIrelandDepartures('X')).toBeNull();
    answer(new Response('down', { status: 500 }));
    await expect(getIrelandDepartures('X')).rejects.toThrow();
  });
});
