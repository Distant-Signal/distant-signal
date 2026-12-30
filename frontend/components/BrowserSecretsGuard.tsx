'use client';

import { useEffect } from 'react';
import { clearBrowserAccountData } from '@/lib/browserAccountData';
import { settlePressedLoginOption } from '@/lib/lastLoginOption';
import { migrateLegacySecrets } from '@/lib/secretStorage';

/** Keeps the visitor's browser-held secrets (their Anthropic key and the
 * chat's MCP OAuth grant, `lib/secretStorage.ts`) from outliving their
 * session. Mounted once, beside the nav, with the session the nav was
 * rendered with. Renders nothing.
 *
 * - Logged in: moves any secrets an earlier version left in `localStorage`
 *   into this tab's `sessionStorage`, so none stay at rest.
 * - Not logged in (the session expired, or the visitor logged out
 *   elsewhere): clears them. The grant is bound to the identity that
 *   approved it, so it must not carry over to the next person on a shared
 *   browser. The draft of a regular journey stays: it is made logged out
 *   too, and its form may be the page now loading.
 * - `null` (the session check itself failed, so the state is unknown):
 *   leaves everything alone, so a transient api error does not wipe the
 *   key and the chat connection.
 *
 * It also settles which log-in option this tab pressed last
 * (`lib/lastLoginOption.ts`), which needs the same answer. */
export function BrowserSecretsGuard({ signedIn }: { signedIn: boolean | null }) {
  useEffect(() => {
    if (signedIn === null) return;
    settlePressedLoginOption(signedIn);
    if (signedIn) migrateLegacySecrets();
    else clearBrowserAccountData({ keepDraft: true });
  }, [signedIn]);
  return null;
}
