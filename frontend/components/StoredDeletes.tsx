'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { resendStoredDeletes, setDeletesAccount } from '@/lib/pendingDeletes';

/** Tells `lib/pendingDeletes.ts` whose session this is, and has it send again
 * the deletes that the page before may not have finished. Mounted once,
 * beside the nav, with the session the nav was rendered with. Renders
 * nothing.
 *
 * `accountId` is `null` when nobody is logged in, which drops what was
 * stored, and `undefined` when the session check failed: then nothing is
 * sent or dropped, and the next page tries again. */
export function StoredDeletes({ accountId }: { accountId: string | null | undefined }) {
  const router = useRouter();
  useEffect(() => {
    setDeletesAccount(accountId);
    if (typeof accountId !== 'string') return;
    const resend = (kept: boolean) => resendStoredDeletes(() => router.refresh(), kept);
    resend(false);
    // Back to a page the browser had kept as it was: what it sent as it was
    // left may have been dropped, and no page has loaded since.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) resend(true);
    };
    window.addEventListener('pageshow', onPageShow);
    return () => window.removeEventListener('pageshow', onPageShow);
  }, [accountId, router]);
  return null;
}
