/** The skip just made on a regular journey, kept while the page refreshes.
 *
 * When that refresh fails (a dropped connection), Next.js loads the whole page
 * again, and the "Skipped 10 Nov 2026." message with its "Undo" would be gone
 * though the date is skipped. So the skip is noted in this tab until the
 * refresh is done, and the button that finds its note after a load shows the
 * message again. */
export const KEPT_SKIP_KEY = 'ds:kept-skip';

/** Older than this it is no longer news. */
const KEPT_FOR_MS = 5 * 60_000;

export interface Skip {
  dates: string[];
  templateIds: string[];
}

interface KeptSkip extends Skip {
  /** The regular journey whose button made it. */
  of: string;
  at: number;
}

export function keepSkip(of: string, skip: Skip): void {
  try {
    const kept: KeptSkip = { ...skip, of, at: Date.now() };
    window.sessionStorage.setItem(KEPT_SKIP_KEY, JSON.stringify(kept));
  } catch {
    // Storage blocked: a failed refresh loses the message, as before.
  }
}

/** The skip kept for `of`, once: reading it removes it. Another regular
 * journey's is left for its own button. */
export function takeSkip(of: string): Skip | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(KEPT_SKIP_KEY) ?? 'null') as KeptSkip | null;
    if (kept?.of !== of) return null;
    forgetSkip();
    return Date.now() - kept.at < KEPT_FOR_MS ? { dates: kept.dates, templateIds: kept.templateIds } : null;
  } catch {
    return null;
  }
}

export function forgetSkip(): void {
  try {
    window.sessionStorage.removeItem(KEPT_SKIP_KEY);
  } catch {
    // Storage blocked: nothing was kept.
  }
}
