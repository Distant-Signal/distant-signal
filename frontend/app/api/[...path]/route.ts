import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { clientIpFromHeaders, REAL_IP_HEADER } from '@/lib/clientIp';
import { getSiteOrigin } from '@/lib/siteOrigin';
import { BUILD_ID_HEADER } from '@/lib/buildId';
import { recordApiBuild } from '@/lib/buildMix';
import { MIN_BUILD_HEADER } from '@/lib/buildEpoch';
import { configuredMinBuild } from '@/lib/minBuild';
import { createLogger } from '@/lib/logger';
import {
  isPublicCacheCandidate,
  lockDown,
  publicCacheCeilingFor,
  publicCacheEnabled,
  publicCacheHeadersFor,
} from '@/lib/proxyPublicCache';

// Client Components can't read `API_BASE_URL` (server-only env var, not
// inlined into the browser bundle unless prefixed `NEXT_PUBLIC_`), so
// browser-initiated mutations (pinning, creating a custom line) can't call
// the `api` service directly. This catch-all proxies same-origin `/api/*`
// requests from the browser to `${API_BASE_URL}/public/*` server-side —
// since the browser only ever talks to this Next.js origin, no CORS
// relaxation on the `api` service is needed for these write endpoints.
//
// The OIDC login flow (`/auth/login`, `/auth/callback`) also runs through
// this proxy, which adds two more requirements beyond a plain body/status
// passthrough: the session/login-state cookies named by
// `FORWARDED_COOKIE_NAMES` below must reach `api` (so `/auth/session` and
// `/auth/callback` can read whichever of the two the browser is holding --
// NOT the whole incoming `Cookie` header verbatim; see that constant's own
// doc comment for why only these two: the browser's other cookies have no business reaching
// the api), and every `Set-Cookie` `api` sends back must
// reach the browser unmodified (so it can store the session cookie
// `/auth/callback` and `/auth/logout` set). `/auth/login` and
// `/auth/callback` also respond with `3xx` redirects that must be handed
// back to the *browser* to follow — the browser has to be the one that
// hits the SSO server's authorization endpoint, using its own
// cookies/session with that server, rather than have this Next.js server's
// own `fetch` call follow the redirect transparently and hand the browser
// whatever the final destination returned instead. `redirect: 'manual'`
// below disables `fetch`'s default auto-follow so those redirects (and
// their `Set-Cookie`s) can be forwarded as-is.
// Backend prefixes this proxy is allowed to reach. `/public/...` is the
// existing, general-purpose authenticated-mutation scope (preferences,
// custom lines, auth). `/Train/...` was added for individual train
// tracking (`POST /Train/track`,
// docs/superpowers/specs/2026-08-29-train-tracking-frontend-design.md)
// -- that route is mounted directly on the backend's root
// router (`crates/api/src/main.rs`'s `.merge(routes::train::router())`),
// not nested under `/public`, the same way `/StopPoint/...`/`/Line/...`
// aren't. `/Journeys/...` was added the same way for journey tracking
// (`POST /Journeys`, `GET /Journeys/mine`, `GET /Journeys/{id}`,
// `GET /Journeys/{id}/legs/{id}/candidates`,
// `POST /Journeys/{id}/legs/{id}/train`,
// docs/superpowers/plans/2026-09-22-journey-tracking-phase1-single-leg-migration-plan.md)
// -- `routes::journeys::router()` is likewise `.merge`d onto the backend's
// root router in `crates/api/src/main.rs`, not nested under `/public`.
// `/JourneyTemplates/...` was added the same way again for durable journey
// templates (`POST /JourneyTemplates`, `GET /JourneyTemplates/mine`,
// `GET`/`PUT`/`DELETE /JourneyTemplates/{id}`,
// `POST /JourneyTemplates/{id}/materialize`,
// docs/superpowers/plans/2026-09-22-reusable-journeys-phaseB-durable-templates-plan.md)
// -- `routes::journey_templates::router()` is `.merge`d onto the backend's
// root router in `crates/api/src/main.rs` immediately after
// `routes::journeys::router()`, not nested under `/public`. `/Trips/...` was
// added the same way for dynamic trip planning (`GET /Trips/plan`,
// docs/superpowers/plans/2026-09-22-dynamic-trip-planning-phase6-frontend-integration-plan.md)
// -- `routes::trips::router()` is `.merge`d onto the backend's root router in
// `crates/api/src/main.rs` immediately after `routes::journey_templates::router()`,
// not nested under `/public`. Each prefix
// maps to how the *backend* path is actually built: everything else still
// gets `/public/` prepended (unchanged from before this list existed); a
// `Train/...`, `Journeys/...`, or `JourneyTemplates/...` request is passed
// straight through with no prefix inserted, since the backend already
// expects it bare.
const ROOT_MOUNTED_PREFIXES = new Set(['Train', 'Journeys', 'JourneyTemplates', 'Trips']);

// The two cookies this proxy's own backend routes can ever need --
// `distant_signal_session` (`SESSION_COOKIE_NAME`, matching
// `crates/api/src/auth.rs` and `lib/api.ts`'s own copy of this constant) for
// every ordinary authenticated request, and `distant_signal_login`
// (`LOGIN_STATE_COOKIE_NAME`, `crates/api/src/auth.rs`) for `GET
// /auth/callback` alone, which reads it to look up the PKCE verifier/nonce/
// csrf_state `GET /auth/login` stored server-side under it moments earlier.
//
// Forwarding the whole incoming `Cookie` header verbatim (this proxy's own
// shape until the 2026-09-26 "Repeater Signal" review, finding L5) shipped
// every OTHER cookie this origin might ever hold -- an analytics/consent
// cookie a future feature adds, say -- to the backend's own separate origin
// unconditionally, on every one of the ~50 call sites through this proxy.
// `lib/api.ts`'s own `cookieForwardInit` was already narrowed to just the
// session cookie for exactly this reason (Signal Box Audit, flib Low
// finding); this mirrors that fix here, widened by the one extra cookie this
// proxy alone needs that no SSR `fetch` in `lib/api.ts` ever does (no page
// render ever needs the short-lived, mid-login-flow state cookie).
const SESSION_COOKIE_NAME = 'distant_signal_session';
const LOGIN_STATE_COOKIE_NAME = 'distant_signal_login';
const FORWARDED_COOKIE_NAMES: readonly string[] = [SESSION_COOKIE_NAME, LOGIN_STATE_COOKIE_NAME];

/** Rebuilds a `Cookie` header value carrying only `FORWARDED_COOKIE_NAMES`
 * out of whatever the browser's own request carried -- see that constant's
 * own doc comment for why. Returns `null` (no `Cookie` header at all) when
 * neither is present, matching `cookieForwardInit`'s own "omit the header
 * entirely" shape in `lib/api.ts`.
 *
 * A plain manual split rather than a cookie-parsing dependency: a cookie
 * pair's name can't itself contain `;` or `=` (RFC 6265 §4.1.1's `cookie-av`
 * grammar), so splitting on `;` and then the FIRST `=` is exact for
 * extracting a pair's name, never a best-effort heuristic -- the value may
 * itself validly contain further `=` characters (e.g. base64url padding-free
 * output never does, but this doesn't assume that), which `slice(eq + 1)`
 * preserves whole rather than also splitting on. */
function forwardedCookieHeader(rawCookieHeader: string | null): string | null {
  if (!rawCookieHeader) return null;
  const forwarded: string[] = [];
  for (const pair of rawCookieHeader.split(';')) {
    const eq = pair.indexOf('=');
    if (eq === -1) continue;
    const name = pair.slice(0, eq).trim();
    if (FORWARDED_COOKIE_NAMES.includes(name)) {
      forwarded.push(`${name}=${pair.slice(eq + 1).trim()}`);
    }
  }
  return forwarded.length > 0 ? forwarded.join('; ') : null;
}

// Next.js decodes each catch-all segment before populating `path`, so a
// segment can legitimately contain a *decoded* `#`, `?`, or `/` (from an
// incoming `%23`, `%3F`, or `%2F`) by the time it gets here. Joining the raw
// segments with `/` and splicing that straight into a template-string URL
// (below) let a decoded `#`/`?` re-assert itself as a literal fragment/query
// separator once `new URL(...)` parsed the rejoined string -- silently
// truncating the intended pathname and turning the remainder into a
// fragment (dropped entirely) or query string, so the request could reach a
// different backend path/query than the one the segments actually named.
// Re-encoding each segment with `encodeURIComponent` before rejoining
// guarantees a decoded special character stays a literal, inert path
// character (e.g. `%23`) in the final URL instead of being reinterpreted as
// a structural separator.
function resolveTargetPath(path: string[]): string {
  const encoded = path.map(encodeURIComponent).join('/');
  const [first] = path;
  return first !== undefined && ROOT_MOUNTED_PREFIXES.has(first) ? `/${encoded}` : `/public/${encoded}`;
}

/** Every browser-initiated mutation this app makes (creating a group,
 * promoting a member, generating a share link, logging out, roughly 50 call
 * sites across the component tree) goes through this one proxy, and relies
 * on nothing but the backend's `SameSite=Lax` session cookie for CSRF
 * protection -- this proxy itself forwarded a POST/PUT/DELETE with no
 * origin verification of its own at all. `SameSite=Lax` alone is sound
 * against a fully cross-site attacker (the same reasoning
 * `crates/api/src/main.rs`'s CORS comment relies on), but not against a
 * same-site sibling subdomain or a future XSS that can issue same-site
 * fetches -- either can still ride the ambient cookie through this proxy
 * today. Mirrors the Origin check the MCP consent bridge
 * (`app/connect-claude/authorize/route.ts`, retired 2026-09-29) carried for
 * its own single state-changing POST, applied here at the shared-proxy
 * level instead: reject a non-GET request whose `Origin` header is present
 * and doesn't match this app's real public origin (`getSiteOrigin()`, not
 * `req.nextUrl.origin`: this app runs under plain `next start` with no
 * host config, so `req.nextUrl.origin` is always the bare bound host, never
 * the public origin a browser's `Origin` header carries). An ABSENT Origin
 * is let through unless `Sec-Fetch-Site` (sent by every current browser)
 * says `cross-site` or `same-site`: a non-browser API client sends neither
 * header and keeps working, and a same-origin browser request says
 * `same-origin` or `none`. Referer is not consulted (the ~50 call sites are
 * same-origin `fetch()` calls that always send Origin on a non-GET request,
 * so a Referer fallback would add complexity with no real call site to serve). */
async function hasAcceptableOriginForMutation(req: NextRequest): Promise<boolean> {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  const origin = req.headers.get('origin');
  if (origin === null) {
    // No Origin: browsers that omit it still send `Sec-Fetch-Site`, which
    // names where the request came from. A mutation from another site, or
    // a sibling subdomain (`same-site`), is refused; `same-origin`, `none`
    // and a client that sends no `Sec-Fetch-Site` at all (non-browser
    // clients, older browsers) pass as before.
    const site = req.headers.get('sec-fetch-site')?.trim().toLowerCase();
    return site !== 'cross-site' && site !== 'same-site';
  }
  const expectedOrigin = await getSiteOrigin();
  return origin === expectedOrigin;
}

/** Request headers relayed upstream as they came, for the api's usage
 * events (see where `proxy` sets them). */
export const PRIVACY_SIGNAL_HEADERS: readonly string[] = ['Sec-GPC', 'DNT'];

/** The largest request body this proxy forwards (FE-7): the api's biggest
 * per-route limit a browser can reach, the 8 MiB ticket upload
 * (`crates/api/src/routes/train.rs`'s `DefaultBodyLimit`). Anything larger
 * would be rejected upstream anyway, so it is refused here before being
 * buffered into the frontend's heap. */
export const MAX_PROXY_BODY_BYTES = 8 * 1024 * 1024;

/** How long the proxy waits on the api (FE-7), covering the upstream
 * response headers and body. Without it a hung api held every proxied
 * request open until undici's own 300 s header timeout. */
export const UPSTREAM_TIMEOUT_MS = 30_000;

/** The methods whose request body is forwarded upstream. DELETE is handled
 * separately (only a non-empty body is forwarded); GET, HEAD and anything
 * else never carry one. */
const METHODS_WITH_BODY: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH']);

/** The client IP to send upstream as `X-Real-IP` (FE-8), or null. The rule
 * (trust only a literal-IP `CF-Connecting-IP`) lives in `lib/clientIp.ts`,
 * shared with `lib/api.ts`'s server-render fetches. */
export function clientIpForUpstream(req: NextRequest): string | null {
  return clientIpFromHeaders(req.headers);
}

/** Reads a request body, refusing one larger than `MAX_PROXY_BODY_BYTES`
 * (FE-7). A declared `Content-Length` over the cap is refused before any
 * byte is read; a chunked body is counted as it streams in. */
async function readCappedBody(req: NextRequest): Promise<ArrayBuffer | 'too-large'> {
  const declared = Number(req.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_PROXY_BODY_BYTES) return 'too-large';
  if (!req.body) return new ArrayBuffer(0);
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_PROXY_BODY_BYTES) {
      await reader.cancel();
      return 'too-large';
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

/** A Referer cut to its origin, as a browser sends it under
 * `strict-origin` (`https://host/`), or null when absent or unparseable or
 * not an http(s) URL. See where `proxy` forwards it. */
export function originOfReferer(referer: string | null): string | null {
  if (!referer) return null;
  try {
    const url = new URL(referer);
    return url.protocol === 'http:' || url.protocol === 'https:' ? `${url.origin}/` : null;
  } catch {
    return null;
  }
}

/** Structural, not `instanceof Error`: the abort reason is a `DOMException`,
 * which isn't an `Error` subclass in every runtime. */
function isTimeout(err: unknown): boolean {
  const name = typeof err === 'object' && err !== null ? (err as { name?: unknown }).name : undefined;
  return name === 'TimeoutError' || name === 'AbortError';
}

function tooLarge(): NextResponse {
  return new NextResponse('request body too large', { status: 413 });
}

function upstreamFailure(err: unknown): NextResponse {
  if (isTimeout(err)) {
    return new NextResponse('upstream timed out', { status: 504 });
  }
  createLogger('app/api/proxy').error('api proxy: upstream request failed', { error: err });
  return new NextResponse('upstream unavailable', { status: 502 });
}

/** Adds `X-DS-Min-Build` when the operator set `FRONTEND_MIN_BUILD`; with it
 * unset the response is untouched (docs/frontend-min-build.md). */
async function proxy(req: NextRequest, path: string[]): Promise<NextResponse> {
  const res = await proxyUpstream(req, path);
  const min = configuredMinBuild();
  if (min !== null) res.headers.set(MIN_BUILD_HEADER, String(min));
  return res;
}

async function proxyUpstream(req: NextRequest, path: string[]): Promise<NextResponse> {
  // The opt-in shared-cache policy (lib/proxyPublicCache.ts,
  // docs/api-proxy-public-cache.md). Off by default, and then nothing below
  // that mentions it runs: the proxy is byte-for-byte what it was. On, every
  // response is `private, no-store` unless the request is an anonymous GET
  // or HEAD of an allowlisted path and the api itself answered `public`.
  // Which frontend build the call came from (counts only, lib/buildMix.ts).
  // `Sec-Fetch-Site` only splits the no-header count; it is not logged. Neither
  // header is among those relayed below, so neither reaches the api.
  recordApiBuild(req.headers.get(BUILD_ID_HEADER), req.headers.get('sec-fetch-site'));
  const cachePolicyOn = publicCacheEnabled();
  const cacheCandidate = cachePolicyOn && isPublicCacheCandidate(req.method, path, req.headers, req.nextUrl.search);
  // Every response the proxy generates itself is private, flag or no flag.
  const locked = (res: NextResponse): NextResponse => {
    lockDown(res.headers);
    return res;
  };

  if (!(await hasAcceptableOriginForMutation(req))) {
    return locked(new NextResponse('cross-site request rejected', { status: 403 }));
  }

  // Build the target as a `URL` and check the *resolved* pathname still
  // lives under one of the allowed prefixes (`/public/`, `/Train/`,
  // `/Journeys`, `/JourneyTemplates`), rather than trying to reject specific
  // traversal patterns in the raw segments. Next.js decodes catch-all
  // segments before populating `path`, so a raw join could otherwise let
  // `..` (however it got there — literal, `%2e%2e`, an embedded `%2F`,
  // etc.) escape the intended scope and reach other routes on the backend
  // host. Checking the URL parser's actual normalized output is strictly
  // stronger than enumerating every encoding trick that could produce a
  // traversal -- same check as before this prefix list existed, just
  // checked against whichever allowed prefix applies instead of one.
  const target = new URL(`${process.env.API_BASE_URL}${resolveTargetPath(path)}${req.nextUrl.search}`);
  // `POST /api/Journeys` and `POST /api/JourneyTemplates` both resolve to
  // their bare root path (no trailing segment at all, unlike every
  // `/Train/...` call this proxy has ever forwarded), so this can't just
  // check a `/Journeys/`/`/JourneyTemplates/` prefix the way `/public/` and
  // `/Train/` are checked below -- it has to accept the bare path exactly
  // too.
  const isAllowed =
    target.pathname.startsWith('/public/') ||
    target.pathname.startsWith('/Train/') ||
    target.pathname === '/Journeys' ||
    target.pathname.startsWith('/Journeys/') ||
    target.pathname === '/JourneyTemplates' ||
    target.pathname.startsWith('/JourneyTemplates/') ||
    target.pathname.startsWith('/Trips/');
  if (!isAllowed) {
    return locked(new NextResponse('invalid path', { status: 400 }));
  }

  // Forward the incoming Content-Type verbatim rather than hardcoding
  // 'application/json' -- a browser's fetch(url, { body: formData }) sets
  // its own 'multipart/form-data; boundary=...' header, and axum's
  // Multipart extractor needs that exact boundary value to parse an
  // uploaded file field at all (the ticket-upload routes this proxy
  // supports, see
  // docs/superpowers/specs/2026-08-29-journey-ticket-tracking-frontend-design.md).
  // Every existing JSON caller (PinToggle, TrackTrainForm,
  // preferences, the OIDC flow) already sets its own
  // 'Content-Type': 'application/json' header on the request it sends to
  // this proxy, so this is inert for them -- the fallback below only
  // matters for a request that somehow reaches this proxy with no
  // Content-Type header at all.
  const headers: Record<string, string> = {
    'Content-Type': req.headers.get('content-type') ?? 'application/json',
  };
  const cookie = forwardedCookieHeader(req.headers.get('cookie'));
  if (cookie) {
    headers.Cookie = cookie;
  }
  // The browser's User-Agent, so `POST /notifications/subscribe` can name
  // the device in the Notifications page's device list ("Chrome on
  // Android"; the api keeps only that label). Node's fetch would send its
  // own otherwise.
  const userAgent = req.headers.get('user-agent');
  if (userAgent) {
    headers['User-Agent'] = userAgent;
  }
  // FE-8: the client address for the api's per-IP rate limits. Never relay
  // the browser's own `X-Forwarded-For` or `X-Real-IP`: both are
  // client-controlled, and Next itself only fills `X-Forwarded-For` from
  // the socket when the client didn't send one (`??=` in base-server.js),
  // so no value on the incoming request reflects the real peer. `headers`
  // is built from scratch above, so neither incoming header reaches the
  // api; `clientIpForUpstream` supplies the one trustworthy value, if any.
  const realIp = clientIpForUpstream(req);
  if (realIp) {
    headers[REAL_IP_HEADER] = realIp;
  }
  // Forward the browser's own Origin/Referer through verbatim -- api's
  // own strict same-origin check on POST /auth/logout (2026-09-25
  // Low-severity auth-core review) reads these headers directly off the
  // request IT receives, which is THIS proxy's own server-side fetch, not
  // the browser's original request. A browser always sends Origin (and
  // usually Referer) on a same-origin POST/PUT/DELETE per the fetch spec
  // -- `hasAcceptableOriginForMutation` above already relies on exactly
  // that fact -- but Node's own `fetch` does not fabricate either header
  // on an outbound call the way a browser does, so without this the
  // backend saw neither header on every single proxied request and its
  // strict check (fails closed when both are absent) rejected every real
  // logout with a 403.
  const origin = req.headers.get('origin');
  if (origin) {
    headers.Origin = origin;
  }
  // Only the Referer's origin: every api check that reads it (logout, the
  // personal-token, calendar, connected-app and admin routes, the
  // cookie-mutation guard; `is_same_origin` in ds-api's
  // crates/api/src/auth.rs) compares origins only, and the full URL put a
  // share or invite page's bearer token (`/journeys/shared/<token>`,
  // `/groups/join/<token>`) into the api's request.
  const refererOrigin = originOfReferer(req.headers.get('referer'));
  if (refererOrigin) {
    headers.Referer = refererOrigin;
  }
  // The browser's privacy signals, Global Privacy Control (`Sec-GPC`) and
  // Do Not Track (`DNT`): `POST /public/events` drops any usage event that
  // carries either set to 1 (DS-190), as the browser side already does.
  for (const name of PRIVACY_SIGNAL_HEADERS) {
    const value = req.headers.get(name);
    if (value) {
      headers[name] = value;
    }
  }
  // The browser's `Idempotency-Key` (saving, moving or changing a
  // journey, `lib/saveAttempt.ts`): the api answers a retry with the first response only if
  // it sees the key. Only a sane one goes on (1 to 128 visible ASCII
  // characters, as the api's own check but tighter); anything else is
  // dropped, as the proxy forwards no other free-form header.
  const idempotencyKey = req.headers.get('idempotency-key')?.trim();
  if (idempotencyKey && /^[\x21-\x7e]{1,128}$/.test(idempotencyKey)) {
    headers['Idempotency-Key'] = idempotencyKey;
  }
  // A conditional GET, so a feed reader (or the edge) revalidating an Atom
  // feed (`/api/feeds/...`, docs/feeds.md) gets the api's 304.
  const ifNoneMatch = req.headers.get('if-none-match');
  if (ifNoneMatch) {
    headers['If-None-Match'] = ifNoneMatch;
  }
  // The other validator, for a publicly cacheable path only (a cache
  // revalidating by date); every other request is forwarded as before.
  const ifModifiedSince = req.headers.get('if-modified-since');
  if (cacheCandidate && ifModifiedSince) {
    headers['If-Modified-Since'] = ifModifiedSince;
  }

  const init: RequestInit = {
    method: req.method,
    headers,
    // 'manual': a 3xx response from `api` (the OIDC login/callback
    // redirects -- see this file's module doc comment) must reach the
    // *browser* as a redirect, not be followed transparently by this
    // server-side fetch call. Node's fetch (unlike a browser's) still
    // gives back a normal, readable Response for a manual redirect --
    // status in [300, 400) and a real `location` header -- rather than an
    // opaque one, so this is safe to branch on below.
    redirect: 'manual',
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  };
  // A body (and so any `duplex`, which this proxy never sets: the body is
  // always a buffered ArrayBuffer) is attached only for the methods below,
  // an allowlist rather than "everything but GET": fetch throws "Request
  // with GET/HEAD method cannot have body" otherwise, which is how a HEAD
  // reaching the GET handler used to 502 (the HEAD export now handles it,
  // and any other method this proxy is ever handed goes body-less too).
  if (METHODS_WITH_BODY.has(req.method)) {
    // arrayBuffer(), not text(): .text() decodes the incoming body as
    // UTF-8 before this function ever sees it, which is LOSSY for
    // non-UTF-8 bytes -- a .pkpass (zip) or PDF's raw bytes are binary and
    // not valid UTF-8 in general, so any invalid byte sequence becomes a
    // U+FFFD replacement character on the way through, silently
    // corrupting the file before it reaches the backend. arrayBuffer()
    // forwards the exact bytes the browser sent, with no decode/re-encode
    // step -- a JSON body round-trips identically (JSON is always valid
    // UTF-8, so this is inert for PinToggle/TrackTrainForm/preferences/
    // auth) and a binary multipart body survives byte-for-byte.
    // Read through `readCappedBody` (FE-7), which also returns an
    // ArrayBuffer.
    const body = await readCappedBody(req);
    if (body === 'too-large') return locked(tooLarge());
    init.body = body;
  } else if (req.method === 'DELETE') {
    // A DELETE normally has no body and is forwarded without one, as
    // before. `DELETE /account` is the exception: it requires an explicit
    // JSON confirmation body (UK legal audit LEG-4), so a DELETE that does
    // carry one is forwarded byte-for-byte like a POST's.
    const body = await readCappedBody(req);
    if (body === 'too-large') return locked(tooLarge());
    if (body.byteLength > 0) {
      init.body = body;
    }
  }

  let response: Response;
  try {
    response = await fetch(target, init);
  } catch (err) {
    return locked(upstreamFailure(err));
  }

  // A response can carry *multiple* Set-Cookie headers, which
  // `Headers.get()` collapses into one comma-joined string -- unusable
  // for cookies, since a cookie's own `Expires` attribute contains a
  // comma. `getSetCookie()` returns them as a proper string array.
  const setCookies = response.headers.getSetCookie();

  // 304 Not Modified is a 3xx but no redirect: it carries the ETag and
  // Cache-Control a revalidating client needs, so it takes the path below.
  if (response.status >= 300 && response.status < 400 && response.status !== 304) {
    const responseHeaders = new Headers();
    const location = response.headers.get('location');
    if (location) {
      responseHeaders.set('location', location);
    }
    for (const setCookie of setCookies) {
      responseHeaders.append('set-cookie', setCookie);
    }
    return locked(new NextResponse(null, { status: response.status, headers: responseHeaders }));
  }

  // arrayBuffer(), not text(): a binary download (Content-Disposition) must
  // survive byte-for-byte. Still under the same timeout signal (FE-7).
  let body: ArrayBuffer;
  try {
    body = await response.arrayBuffer();
  } catch (err) {
    return locked(upstreamFailure(err));
  }
  // No default type on a 304: a cache updates its stored headers from it.
  const contentType = response.headers.get('Content-Type') ?? (response.status === 304 ? null : 'application/json');
  const responseHeaders = new Headers(contentType === null ? {} : { 'Content-Type': contentType });
  // `GET /account/export` answers with an attachment filename and
  // `no-store`, so the browser saves it as a file (the "Download my data"
  // link) and nothing caches a copy of someone's personal data.
  // `X-Generated-At` is when a live departure board was polled
  // (`GET /public/stations/{crs}/departures`); its body is a bare array.
  // `X-Polled-At` and `Last-Modified` say the same of an Irish live board
  // (`GET /public/island-of-ireland/stations/{id}/departures`).
  // `Retry-After` comes with api's 503 (a dependency is unavailable, see
  // docs/api-changelog.md 2026-10-06) and 429, so a client can wait it out.
  // `ETag` comes with the Atom feeds, for the conditional GET above.
  //
  // With the cache policy on, `Cache-Control` is not relayed here: it is set
  // below, from the policy.
  // An error's `Cache-Control` is not relayed either: the api marks every
  // response to a cookie `private, no-store` (ds-api's security hardening),
  // and `no-store` on an error whose body the page never reads leaves
  // Chromium holding the request open (see the 304 note below).
  for (const name of [
    'Content-Disposition',
    ...(cachePolicyOn || response.status >= 400 ? [] : ['Cache-Control']),
    'X-Generated-At',
    'X-Polled-At',
    // The live board's labelled gaps (it may be missing later trains, or
    // refreshing has been failing); the reason and count are not shown.
    'X-Truncated-To',
    'X-Fetch-Failing-Since',
    'X-Fetch-Failure-Last-At',
    'X-Fetch-Failure-Count',
    'X-Fetch-Failure-Reason',
    'Last-Modified',
    'Retry-After',
    'ETag',
  ]) {
    const value = response.headers.get(name);
    if (value) {
      responseHeaders.set(name, value);
    }
  }
  // Policy on: a candidate's response is public only when the api said so
  // (publicCacheHeadersFor); it then carries the api's validators and `Vary`
  // and no `Set-Cookie`. Every other response is private, and keeps its
  // `Set-Cookie`s as before.
  const publicHeaders = cacheCandidate
    ? publicCacheHeadersFor(response.status, response.headers, publicCacheCeilingFor(path))
    : null;
  if (cachePolicyOn) {
    if (publicHeaders === null) {
      lockDown(responseHeaders);
    } else {
      responseHeaders.set('Cache-Control', publicHeaders.cacheControl);
      if (publicHeaders.vary) responseHeaders.set('Vary', publicHeaders.vary);
    }
  }
  // Whatever the flag: personal JSON must never be stored by a shared cache
  // or the browser's heuristics, so a response the api sent no
  // `Cache-Control` with (and that is not public under the policy) is made
  // private. An upstream value is kept as it came. Only for a success or
  // 304: an error carries no personal data, and `no-store` on one whose body
  // the page never reads (a 401 or 404 it only checks the status of) left
  // Chromium holding the request open, so Playwright's `networkidle` never
  // came (the regular journey pages' visual tests).
  if (publicHeaders === null && response.status < 400 && !responseHeaders.has('Cache-Control')) {
    lockDown(responseHeaders);
  }
  if (publicHeaders === null) {
    for (const setCookie of setCookies) {
      responseHeaders.append('set-cookie', setCookie);
    }
  }
  // Null-body statuses (204/205/304) may not carry a body on the outgoing
  // Response, not even an empty string -- see the existing PUT/DELETE
  // endpoints this handled before this change; unaffected by this edit.
  return new NextResponse(body.byteLength === 0 ? null : body, { status: response.status, headers: responseHeaders });
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}

// HEAD is proxied upstream as HEAD, with the same Origin, cookie and
// X-Real-IP handling as GET; axum answers HEAD on every GET route with the
// GET's status and headers and no body. Without this export Next falls back
// to GET with `req.method` still 'HEAD', which used to read the (empty)
// request body into `init.body`, and Node's fetch refuses a HEAD with a body,
// so every HEAD came back 502.
export async function HEAD(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await params).path);
}
