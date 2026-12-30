/** The two addresses of logging in.
 *
 * Every "Log in" control opens `LOGIN_PAGE_PATH` first: logged out, the
 * account page says what an account gives you, what works without one and
 * which accounts you can use (`LogInPrompt`). Its buttons, one for each way
 * of logging in, go on to `/api/auth/login`, which starts that one at the
 * login service. Both carry `return_to`, the page to come back to. */
export const LOGIN_PAGE_PATH = '/account';

export function loginPageHref(returnTo: string): string {
  return `${LOGIN_PAGE_PATH}?return_to=${encodeURIComponent(returnTo)}`;
}

/** The ways of logging in the api takes by name. */
export type LoginOption = 'discord' | 'google' | 'microsoft' | 'staff';

/** The api validates `return_to` again before it redirects anywhere. Without
 * an `option`, the login service asks which one to use. */
export function loginRedirectHref(returnTo: string, option?: LoginOption): string {
  const href = `/api/auth/login?return_to=${encodeURIComponent(returnTo)}`;
  return option === undefined ? href : `${href}&with=${option}`;
}

/** Where the log-in page's own buttons go. Its `return_to` is the log-in
 * page again, which sends a logged-in visitor straight on to `returnTo`: the
 * api adds `login=failed` to `return_to` when a login fails, and this is the
 * page that says so. An address too long to wrap like that is passed as it
 * is, so the way back is kept. */
export function loginContinueHref(returnTo: string, option?: LoginOption): string {
  const viaLoginPage = returnTo === LOGIN_PAGE_PATH ? null : safeReturnTo(loginPageHref(returnTo));
  return loginRedirectHref(viaLoginPage ?? returnTo, option);
}

/** The api refuses a longer `return_to` (`validate_return_to`), in bytes. */
const MAX_RETURN_TO_BYTES = 2048;

/** Whether a path is the api's. One that can't be decoded is no page either,
 * so it counts too. */
function isApiPath(pathname: string): boolean {
  try {
    return /^\/+api(\/|$)/i.test(decodeURIComponent(pathname));
  } catch {
    return true;
  }
}

/** A `return_to` from a URL, if it is a path on this site; `null` for
 * anything else: another site, `//host`, a path that resolves to one
 * (`/.//host`), a backslash or a control character that a browser would
 * read as one, a repeated parameter, or more than the api takes. Nor is the
 * api's own `/api/`, however it is spelled: it has no pages, and a made-up
 * link could start a login by being sent on to one. */
export function safeReturnTo(value: string | string[] | undefined | null): string | null {
  if (typeof value !== 'string') return null;
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  if (/[\\\p{Cc}]/u.test(value)) return null;
  if (new TextEncoder().encode(value).length > MAX_RETURN_TO_BYTES) return null;
  const { pathname } = new URL(value, 'http://return-to.invalid');
  if (pathname.startsWith('//')) return null;
  return isApiPath(pathname) ? null : value;
}
