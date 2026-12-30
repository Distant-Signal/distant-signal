import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leaveLoggedOut, requestLogout } from './loginServiceLogout';

const URL_AT_LOGIN_SERVICE = 'https://sso.example.invalid/log-out/';

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('requestLogout', () => {
  it('posts, and gives the address at a login service that answers', async () => {
    vi.mocked(fetch).mockResolvedValue(
      Response.json({ loginServiceLogoutUrl: URL_AT_LOGIN_SERVICE, loginServiceReachable: true }),
    );
    expect(await requestLogout()).toEqual({ kind: 'go', url: URL_AT_LOGIN_SERVICE });
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/auth/logout', { method: 'POST' });
  });

  it('has nothing more to do after a 204', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 204 }));
    expect(await requestLogout()).toEqual({ kind: 'none' });
  });

  // The api answered, so the session is over, but nothing says that the login
  // service has forgotten this browser. Never claim that it has.
  it.each([
    [
      'the login service does not answer',
      { loginServiceLogoutUrl: URL_AT_LOGIN_SERVICE, loginServiceReachable: false },
    ],
    ['the address is http', { loginServiceLogoutUrl: 'http://sso.example.invalid/', loginServiceReachable: true }],
    ['the address is a script', { loginServiceLogoutUrl: 'javascript:alert(1)', loginServiceReachable: true }],
    ['there is no address', { loginServiceReachable: true }],
    [
      'the reachable mark is not a boolean',
      { loginServiceLogoutUrl: URL_AT_LOGIN_SERVICE, loginServiceReachable: 'yes' },
    ],
    ['the body is null', null],
  ])('is unreachable when %s', async (_name, body) => {
    vi.mocked(fetch).mockResolvedValue(Response.json(body));
    expect(await requestLogout()).toEqual({ kind: 'unreachable' });
  });

  it('is unreachable when the body is not JSON', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('<html>', { status: 200 }));
    expect(await requestLogout()).toEqual({ kind: 'unreachable' });
  });

  it('says which way it failed when the api refuses or gives no answer', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect(await requestLogout()).toEqual({ kind: 'failed', status: 429 });
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await requestLogout()).toEqual({ kind: 'failed' });
  });
});

describe('leaveLoggedOut', () => {
  it('replaces the page, and loads it again if Back shows a kept copy', () => {
    const replace = vi.fn();
    const reload = vi.fn();
    vi.stubGlobal('location', { replace, reload });
    leaveLoggedOut(URL_AT_LOGIN_SERVICE);
    expect(replace).toHaveBeenCalledExactlyOnceWith(URL_AT_LOGIN_SERVICE);

    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: false }));
    expect(reload).not.toHaveBeenCalled();
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
