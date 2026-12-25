import type { Metadata } from 'next';
import { NotFoundPage } from '@/components/NotFoundPage';

export const metadata: Metadata = {
  title: 'Page not found',
  robots: { index: false },
};

/** The app-wide 404, for any URL no route matches. Without it Next falls
 * back to its own built-in "404 | This page could not be found." screen:
 * inline-styled, off-theme, and with no way back into the app. A segment's
 * own not-found page still takes over inside it. */
export default function NotFound() {
  return (
    <NotFoundPage
      title="Page not found"
      cause="There's no page at this address. The link may be mistyped, or the page may have moved."
    />
  );
}
