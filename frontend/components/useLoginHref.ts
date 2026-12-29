'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { LOGIN_PAGE_PATH, loginPageHref, safeReturnTo } from '@/lib/loginHref';

/** The href every "Log in" control uses: the page that explains logging in,
 * with the current page's path and query string as `return_to`
 * (`lib/loginHref.ts`). On that page itself the `return_to` it was opened
 * with is kept, so pressing the bar's "Log in" there doesn't lose it. A URL
 * fragment can't be captured this way (`LoginControl`). */
export function useLoginHref(): string {
  const pathname = usePathname();
  const params = useSearchParams();
  if (pathname === LOGIN_PAGE_PATH) {
    return loginPageHref(safeReturnTo(params.get('return_to')) ?? LOGIN_PAGE_PATH);
  }
  const search = params.toString();
  return loginPageHref(search ? `${pathname}?${search}` : pathname);
}
