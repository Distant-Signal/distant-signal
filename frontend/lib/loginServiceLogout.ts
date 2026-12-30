import { safeEndSessionUrl } from './logoutEverywhere';

/** What logging out leaves to do at our login service, which remembers a
 * browser for longer than a visit: left alone, the next person at a shared
 * computer gets into the account by pressing one button. */
export type LoginServiceLogout =
  /** The api leaves the login service alone: there is nothing more to do. */
  | { kind: 'none' }
  /** Send the browser here. It comes back to `/logged-out`. */
  | { kind: 'go'; url: string }
  /** The login service doesn't answer: it may still remember this browser. */
  | { kind: 'unreachable' };

/** The api refused (its `status`), or its answer never came (none). The
 * session may have ended all the same: an answer can be lost on the way. */
export interface LogoutFailure {
  kind: 'failed';
  status?: number;
}

/** Where the login service sends the browser back to, and where the site
 * goes by itself when the login service doesn't answer. */
export const LOGGED_OUT_PATH = '/logged-out';
export const LOGIN_SERVICE_PARAM = 'login-service';
export const LOGIN_SERVICE_UNREACHABLE_HREF = `${LOGGED_OUT_PATH}?${LOGIN_SERVICE_PARAM}=unreachable`;

/** Logs this browser out of Distant Signal, and reads what the api says about
 * the login service. Safe to repeat with no session. */
export async function requestLogout(): Promise<LoginServiceLogout | LogoutFailure> {
  let response: Response;
  try {
    response = await fetch('/api/auth/logout', { method: 'POST' });
  } catch {
    return { kind: 'failed' };
  }
  if (!response.ok) return { kind: 'failed', status: response.status };
  if (response.status === 204) return { kind: 'none' };
  let body: { loginServiceLogoutUrl?: unknown; loginServiceReachable?: unknown } | null;
  try {
    body = (await response.json()) as typeof body;
  } catch {
    body = null;
  }
  const url = safeEndSessionUrl(body?.loginServiceLogoutUrl);
  return url !== null && body?.loginServiceReachable === true ? { kind: 'go', url } : { kind: 'unreachable' };
}

/** Leaves for another page once logged out, in place of the page the person
 * was on. If Back brings that page up as the browser kept it, it is loaded
 * again, so that the next person doesn't see the account on it. */
export function leaveLoggedOut(url: string): void {
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) window.location.reload();
  });
  window.location.replace(url);
}
