'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { clearBrowserAccountData, forgetThisDevicePush } from '@/lib/browserAccountData';
import {
  leaveLoggedOut,
  LOGIN_SERVICE_UNREACHABLE_HREF,
  requestLogout,
  type LoginServiceLogout,
  type LogoutFailure,
} from '@/lib/loginServiceLogout';
import { settlePendingDeletes } from '@/lib/pendingDeletes';

/** The log-out action, as a hook rather than as a component — the
 * counterpart to `useLoginHref.ts`, and for the same reason: the control
 * that offers it is a `Menu.Item` inside `AccountMenu`, not a standalone
 * `Button`, so the behaviour has to be separable from any one piece of
 * chrome. (It previously lived in a `LogoutButton` component, removed
 * when the account menu became the nav's only log-out surface.)
 *
 * Posts to the same-origin `/api/*` proxy (see `app/api/[...path]/route.ts`)
 * rather than `lib/api.ts` — this runs in the browser and cannot reach the
 * `api` service directly (same reasoning as `PinToggle`/
 * `DeleteLineButton`). `/auth/logout` is idempotent even with no session,
 * and ends the Distant Signal session before anything else, whatever state
 * the login service is in.
 *
 * Then the browser goes to the login service, which forgets it and sends it
 * back to `/logged-out`. Only this browser is logged out: other devices and
 * connected apps carry on ("Log out everywhere" is for those). If the login
 * service doesn't answer, `/logged-out` says so and offers to try again. It
 * does so too when the request failed, as the session may be over with only
 * the answer lost; someone who is still logged in goes on to the home page.
 * If the api has nothing to do there, or this device is offline and couldn't
 * load another page, `router.refresh()` re-renders the nav's server-side
 * session check, which shows whether the session survived.
 *
 * DQ5 (FE-3): also clears the browser-held MCP tokens and Anthropic key
 * (`clearBrowserAccountData`), whatever the request's outcome, so the next
 * person to log in on this browser can't use the previous user's grant.
 * And stops this device's push notifications (`forgetThisDevicePush`),
 * which the api's logout leaves in place, so the next person on a shared
 * device doesn't get the previous user's alerts. A journey or train still
 * in its undo window is deleted first (`settlePendingDeletes`). */
export function useLogout() {
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  async function logout() {
    setLoggingOut(true);
    let next: LoginServiceLogout | LogoutFailure = { kind: 'failed' };
    try {
      // First, while the session still exists to authorise the deletes.
      await settlePendingDeletes();
      await forgetThisDevicePush();
      next = await requestLogout();
    } catch {
      // Swallowed deliberately, not ignored: every caller wires this
      // straight to an `onClick`, so a rejection here is a promise
      // nothing is awaiting. It counts as a failed request below.
    }
    clearBrowserAccountData();
    // Still "logging out" in these two: the page is on its way elsewhere.
    if (next.kind === 'go') {
      leaveLoggedOut(next.url);
      return;
    }
    if (next.kind === 'unreachable' || (next.kind === 'failed' && navigator.onLine)) {
      leaveLoggedOut(LOGIN_SERVICE_UNREACHABLE_HREF);
      return;
    }
    setLoggingOut(false);
    router.refresh();
  }

  return { logout, loggingOut };
}
