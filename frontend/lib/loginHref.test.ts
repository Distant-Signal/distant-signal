import { describe, expect, it } from 'vitest';
import { loginContinueHref, loginPageHref, loginRedirectHref, safeReturnTo } from './loginHref';

describe('login hrefs', () => {
  it('encode the page to come back to', () => {
    expect(loginPageHref('/lines/x?tab=history')).toBe('/account?return_to=%2Flines%2Fx%3Ftab%3Dhistory');
    expect(loginRedirectHref('/lines/x?tab=history')).toBe('/api/auth/login?return_to=%2Flines%2Fx%3Ftab%3Dhistory');
  });
});

describe('loginContinueHref', () => {
  it('comes back through the log-in page, which can say a login failed', () => {
    expect(loginContinueHref('/journeys')).toBe(loginRedirectHref('/account?return_to=%2Fjourneys'));
  });

  it('names the way of logging in, when one was chosen', () => {
    expect(loginContinueHref('/journeys', 'discord')).toBe(
      '/api/auth/login?return_to=%2Faccount%3Freturn_to%3D%252Fjourneys&with=discord',
    );
  });

  it('goes straight back to the log-in page when there is no other page to go to', () => {
    expect(loginContinueHref('/account')).toBe(loginRedirectHref('/account'));
  });

  it('skips the log-in page when that would be longer than the api takes', () => {
    const long = `/lines/x?${'='.repeat(1000)}`;
    expect(safeReturnTo(loginPageHref(long))).toBeNull();
    expect(loginContinueHref(long)).toBe(loginRedirectHref(long));
  });
});

describe('safeReturnTo', () => {
  it("takes up to the api's 2,048 bytes", () => {
    expect(safeReturnTo(`/${'a'.repeat(2047)}`)).not.toBeNull();
    expect(safeReturnTo(`/${'a'.repeat(2048)}`)).toBeNull();
    // Bytes, not characters: each of these is two.
    expect(safeReturnTo(`/${'é'.repeat(1024)}`)).toBeNull();
  });

  it.each(['/', '/journeys', '/lines/x?tab=history', '/apiary', '/plan?from=/api/x'])('keeps %s', (path) => {
    expect(safeReturnTo(path)).toBe(path);
  });

  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/.//evil.example',
    '/a/..//evil.example',
    '/%2e//evil.example',
    '/api',
    '/api/auth/login?reauth=1',
    '/x/../api/auth/login',
    '/%61pi/auth/login',
    '/%E0%A4%A',
    'journeys',
    '',
    undefined,
    null,
    ['/journeys', '/groups'],
  ])('refuses %j', (value) => {
    expect(safeReturnTo(value)).toBeNull();
  });
});
