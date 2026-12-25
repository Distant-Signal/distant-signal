import { NotFoundPage } from '@/components/NotFoundPage';
import { LoginControl } from '@/components/LoginControl';
import { getSessionOrLoggedOut } from '@/lib/api';

// An async Server Component like any other route file; `not-found.tsx` just receives no route params.
// `getSession()`'s use of `next/headers` `cookies()` opts this segment into dynamic rendering, as it
// does for every other page here that calls it.
export default async function LineNotFound() {
  // Anonymous vs. signed-in changes what this page offers: a session that
  // lapsed while looking at an owner-only route (e.g. `/lines/[id]/edit`)
  // collapses to this same 404 -- see `[id]/page.tsx`'s own "never confirm
  // or deny a private line's existence" rationale -- so an anonymous
  // visitor specifically gets a way back to log in, without this page
  // claiming the line does or doesn't exist. A failed session check
  // degrades to showing the link: an extra "Log in" offered to someone
  // already signed in is harmless, where hiding it from someone genuinely
  // logged out strands them. `getSessionOrLoggedOut()` (`lib/api.ts`) is
  // what does the degrading -- it still logs the failure first, since a
  // failed check here is never a confirmed "not logged in".
  const session = await getSessionOrLoggedOut();
  const isAnonymous = !session.authenticated;

  return (
    <NotFoundPage
      title="Line not found"
      cause="No line matches that ID."
      wayOut={{ href: '/lines', label: 'Browse all lines' }}
    >
      {isAnonymous && <LoginControl underline="always">Log in</LoginControl>}
    </NotFoundPage>
  );
}
