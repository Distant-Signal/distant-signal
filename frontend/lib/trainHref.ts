/** A train's public page: `/train/{uid}/{serviceDate}`, the same address the
 * search results and the line page link to. `serviceDate` is the day the
 * service runs on (`YYYY-MM-DD`), which for a call after midnight is the
 * day before the clock's, never the call's own date. */
export function trainHref(uid: string, serviceDate: string): string {
  return `/train/${encodeURIComponent(uid)}/${serviceDate}`;
}
