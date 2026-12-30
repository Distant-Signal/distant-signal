import type { LoginOption } from './loginHref';

/** Which log-in button was pressed last in this browser, so the log-in page
 * can say so (`LogInPrompt`): using another can start a separate account. Only
 * the option's name is kept, and never sent anywhere. It is the button that
 * was pressed, not proof of how the login was made, so the page says no more
 * than that.
 *
 * "Staff sign-in" is never kept: the reminder is there to prevent a second
 * account by accident. Pressing it forgets the option kept before
 * (`LogInPrompt`), which would no longer be the last one.
 *
 * A press doesn't count until it has led to a login. It is noted for this tab
 * only, and settled by the next page this tab loads (`BrowserSecretsGuard`,
 * which knows whether the visitor is logged in): kept if they are, dropped
 * if they came back without logging in.
 *
 * Logging out keeps it, because that is when it helps; deleting the account
 * removes it (`DeleteAccountButton`). Every function here is quiet when
 * storage is blocked: the log-in page then gives its ordinary advice. Both
 * keys are listed on the cookies page. */
export const LAST_LOGIN_OPTION_KEY = 'ds-last-login-option';
export const PRESSED_LOGIN_OPTION_KEY = 'ds-pressed-login-option';

export type RememberedOption = Exclude<LoginOption, 'staff'>;

const BUTTON_TEXTS: Readonly<Record<LoginOption, string>> = {
  discord: 'Continue with Discord',
  google: 'Continue with Google',
  microsoft: 'Continue with Microsoft',
  staff: 'Staff sign-in',
};

/** An option's button on the log-in page. */
export function loginButtonText(option: LoginOption): string {
  return BUTTON_TEXTS[option];
}

function asRememberedOption(value: string | null): RememberedOption | null {
  return value !== null && value !== 'staff' && Object.hasOwn(BUTTON_TEXTS, value) ? (value as RememberedOption) : null;
}

export function noteLoginOptionPressed(option: RememberedOption): void {
  try {
    sessionStorage.setItem(PRESSED_LOGIN_OPTION_KEY, option);
  } catch {
    // Storage is blocked.
  }
}

/** Keeps or drops the option pressed in this tab, if any. */
export function settlePressedLoginOption(signedIn: boolean): void {
  try {
    const pressed = asRememberedOption(sessionStorage.getItem(PRESSED_LOGIN_OPTION_KEY));
    sessionStorage.removeItem(PRESSED_LOGIN_OPTION_KEY);
    if (signedIn && pressed !== null) localStorage.setItem(LAST_LOGIN_OPTION_KEY, pressed);
  } catch {
    // Storage is blocked.
  }
}

export function lastLoginOption(): RememberedOption | null {
  try {
    return asRememberedOption(localStorage.getItem(LAST_LOGIN_OPTION_KEY));
  } catch {
    return null;
  }
}

export function forgetLastLoginOption(): void {
  try {
    localStorage.removeItem(LAST_LOGIN_OPTION_KEY);
    sessionStorage.removeItem(PRESSED_LOGIN_OPTION_KEY);
  } catch {
    // Storage is blocked.
  }
}
