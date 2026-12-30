import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { clearBrowserAccountData, forgetThisDevicePush } from '@/lib/browserAccountData';
import { resetPendingDeletes, scheduleDelete } from '@/lib/pendingDeletes';
import { useLogout } from './useLogout';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('@/lib/browserAccountData', () => ({
  clearBrowserAccountData: vi.fn(),
  forgetThisDevicePush: vi.fn(),
}));

const LOGIN_SERVICE_URL = 'https://sso.example.invalid/log-out/';

describe('useLogout', () => {
  const calls: string[] = [];

  beforeEach(() => {
    calls.length = 0;
    refresh.mockClear();
    vi.mocked(forgetThisDevicePush).mockImplementation(async () => {
      calls.push('forget push');
    });
    vi.mocked(clearBrowserAccountData).mockImplementation(() => {
      calls.push('clear storage');
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        calls.push(`fetch ${url}`);
        return new Response(null, { status: 204 });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // The api's logout keeps push subscriptions: the device is forgotten
  // first, while the session can still authorise that.
  it('stops this device push before ending the session, then clears and refreshes', async () => {
    const { result } = renderHook(() => useLogout());
    await act(() => result.current.logout());
    expect(calls).toEqual(['forget push', 'fetch /api/auth/logout', 'clear storage']);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(result.current.loggingOut).toBe(false);
  });

  it('first finishes a delete that could still be undone, while there is a session', async () => {
    scheduleDelete({ kind: 'journey', id: 'j_1', message: 'Journey deleted' });
    const { result } = renderHook(() => useLogout());
    await act(() => result.current.logout());
    expect(calls).toEqual(['fetch /api/Journeys/j_1', 'forget push', 'fetch /api/auth/logout', 'clear storage']);
    resetPendingDeletes();
  });

  // The api may have ended the session and only its answer been lost. The page
  // sends someone who is still logged in to the home page.
  it.each([
    ['its answer is lost', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the api refuses', () => Promise.resolve(new Response(null, { status: 503 }))],
  ])('clears, and says that the login service may remember this browser, when %s', async (_name, answer) => {
    vi.stubGlobal('location', { replace: (url: string) => calls.push(`leave to ${url}`) });
    vi.mocked(fetch).mockImplementation(answer);
    const { result } = renderHook(() => useLogout());
    await act(() => result.current.logout());
    expect(calls).toEqual(['forget push', 'clear storage', 'leave to /logged-out?login-service=unreachable']);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('clears and stays on the page when there is no connection to load another with', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const replace = vi.fn();
    vi.stubGlobal('location', { replace });
    vi.mocked(fetch).mockRejectedValue(new TypeError('Failed to fetch'));
    const { result } = renderHook(() => useLogout());
    await act(() => result.current.logout());
    expect(clearBrowserAccountData).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(result.current.loggingOut).toBe(false);
  });

  it.each([
    ['goes to the login service', true, LOGIN_SERVICE_URL],
    ['goes to our own page when the login service does not answer', false, '/logged-out?login-service=unreachable'],
  ])('%s, once the session and the browser data are gone', async (_name, loginServiceReachable, destination) => {
    vi.stubGlobal('location', { replace: (url: string) => calls.push(`leave to ${url}`) });
    vi.mocked(fetch).mockImplementation(async (url) => {
      calls.push(`fetch ${String(url)}`);
      return Response.json({ loginServiceLogoutUrl: LOGIN_SERVICE_URL, loginServiceReachable });
    });
    const { result } = renderHook(() => useLogout());
    await act(() => result.current.logout());
    expect(calls).toEqual(['forget push', 'fetch /api/auth/logout', 'clear storage', `leave to ${destination}`]);
    expect(refresh).not.toHaveBeenCalled();
    // The page is on its way elsewhere: the button doesn't come back.
    expect(result.current.loggingOut).toBe(true);
  });
});
