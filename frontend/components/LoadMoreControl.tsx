'use client';

import { useEffect, useRef } from 'react';
import { Box, Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import { GatedButton } from './GatedButton';
import type { ListNoun } from './ListFilterBar';

/** `loadedMessage` for a page of `count` rows, `null` before the first. */
export function rowsLoaded(count: number | null, noun: ListNoun): string {
  return count ? `${count} more ${count === 1 ? noun.one : noun.other} loaded.` : '';
}

/** The one "Load more" footer every cursor-paginated results list in this
 * app renders below its rows -- `TrainSearchForm`, `IncidentSearchForm` and
 * the line timetable all page `nextCursor`-style keyset responses the same
 * way (fetch `limit + 1` server-side, `nextCursor` an explicit `null` on the
 * last page: see `queries::search_incidents` /
 * `queries::search_schedule_calling_point_departures`), so they share this
 * footer rather than each re-deciding what "no more rows" looks like.
 *
 * Three states, and the point of the component is that none of them is
 * silence:
 *
 * - `hasMore` -- the button, as before.
 * - end of results (`!hasMore`) -- an explicit end-of-list line instead of
 *   the button simply vanishing. A button that disappears is
 *   indistinguishable from a button that broke; the reader is told the list
 *   is complete.
 * - `failed` -- a load-more request that errored. This deliberately does NOT
 *   read as "you've reached the end": callers keep their cursor on failure
 *   (it is still valid) so the button stays for a retry, with the error
 *   named next to it. Before this component existed each caller nulled its
 *   own cursor on a failed page fetch, which silently ended pagination early
 *   and told the reader nothing.
 *
 * `endMessage` is per-caller so the copy can name what actually ran out
 * ("incidents", "scheduled departures"), matching the tone of this app's
 * other nothing-more-to-show states (e.g. the Journeys page's empty state).
 * Callers are expected to keep the shared "You've reached the end — …"
 * opening so the states read alike across pages.
 *
 * Both messages share ONE always-mounted `role="status"` live region, empty
 * while there is still a next page, rather than each being its own region
 * mounted only when it has something to say. That is deliberate on two
 * counts. A live region inserted into the DOM together with its text is
 * announced inconsistently across screen readers, whereas text inserted into
 * a region that was already there is announced reliably -- and it is the
 * "already there" case that matters, because these messages appear in
 * response to pressing "Load more". The other half is that a one-page result
 * mounts region and text together on first render, which is exactly the case
 * that should NOT be announced: nothing happened, the reader simply arrived
 * at a short list.
 *
 * Focus is never dropped: the button stays focusable while a page loads
 * (`GatedButton`), and when the last page takes it away from under the focus,
 * the focus goes to the line that says so, which stands in its place. */
export function LoadMoreControl({
  hasMore,
  loading,
  failed = false,
  onLoadMore,
  moreLabel = 'Load more',
  moreMessage = '',
  loadedMessage = '',
  endMessage,
}: {
  /** Whether the last page fetched came back with a non-null cursor. */
  hasMore: boolean;
  /** A page fetch is in flight -- drives the button's loading state. */
  loading: boolean;
  /** The last load-more attempt failed and can be retried. */
  failed?: boolean;
  onLoadMore: () => void;
  /** The button's words. */
  moreLabel?: string;
  /** Said while there is more, for a page that came back empty before the end
   * of the list. */
  moreMessage?: string;
  /** What the last press brought ("20 more incidents loaded."), for a screen
   * reader only: the rows are there to see. */
  loadedMessage?: string;
  /** End-of-results copy, e.g. "You've reached the end. No more incidents
   * match these filters." */
  endMessage: string;
}) {
  // Exactly one line, or none. A retry in flight suppresses the previous
  // failure rather than leaving a stale error sitting under a spinner --
  // which is also why callers don't need to clear their own failure flag
  // when they start a retry. "Try again" is only offered when there is
  // still a cursor to retry with; `failed` without one can't happen from
  // any caller today, but reporting the failure still beats claiming the
  // list is complete when it isn't.
  const message =
    failed && !loading
      ? `Couldn't load more results.${hasMore ? ' Try again.' : ''}`
      : !hasMore && !failed
        ? endMessage
        : hasMore && !loading
          ? moreMessage
          : '';

  const loaded = loading || failed ? '' : loadedMessage;

  const statusRef = useRef<HTMLDivElement>(null);
  const pressedRef = useRef(false);
  useEffect(() => {
    if (hasMore) return;
    // Only when nothing has it: a visitor who has moved on keeps their place.
    if (pressedRef.current && document.activeElement === document.body) {
      statusRef.current?.focus({ preventScroll: true });
    }
    pressedRef.current = false;
  }, [hasMore]);

  function handlePress() {
    pressedRef.current = true;
    onLoadMore();
  }

  return (
    <Stack gap={message ? 4 : 0}>
      {hasMore && (
        <Group>
          <GatedButton variant="default" size="xs" onClick={handlePress} busy={loading}>
            {moreLabel}
          </GatedButton>
        </Group>
      )}
      <Box role="status" aria-live="polite" ref={statusRef} tabIndex={hasMore ? undefined : -1}>
        {loaded && <VisuallyHidden>{loaded} </VisuallyHidden>}
        {message && (
          <Text size="sm" c={failed ? 'red' : 'dimmed'}>
            {message}
          </Text>
        )}
      </Box>
    </Stack>
  );
}
