'use client';

import type { Ref } from 'react';
import { ConfirmActionButton, type ConfirmActionButtonHandle } from './ConfirmActionButton';
import { DELETES } from '@/lib/pendingDeletes';

/** Direct, one-click "delete this journey" action on `/journeys/[id]`
 * (feature request: "journeys should be mutable ... you should be able to
 * ... delete parts or even the whole journey"). Before this component
 * existed, the ONLY way to remove a whole journey was
 * `RemoveJourneyLegButton` repeated once per leg -- `journeys::delete_leg`
 * (`crates/api/src/data/journeys.rs`) only incidentally deletes the whole
 * `journeys` row when the removed leg happened to be the last one
 * remaining. A traveller who wanted to abandon an entire multi-leg journey
 * had no single action for it; this is that action, backed by the new
 * `DELETE /Journeys/{journeyId}`
 * (`crates/api/src/routes/journeys.rs::delete_journey` ->
 * `crates/api/src/data/journeys.rs::delete_journey`), which removes the
 * journey and every one of its legs in one statement (the schema's own
 * `journey_legs.journey_id ... ON DELETE CASCADE`, plus everything that in
 * turn cascades from THAT -- see that data function's own doc comment for
 * the full FK accounting).
 *
 * Deletes via the same-origin `/api/*` proxy, same as every other
 * Client-Component mutation in this codebase (`RemoveJourneyLegButton`,
 * `DeleteTrainButton`, ...) -- this is a Client Component and cannot reach
 * the `api` service directly.
 *
 * Rendered only for `journey.isOwner` (`app/journeys/[id]/page.tsx`) --
 * `delete_journey` 404s "doesn't exist" and "exists but isn't yours"
 * identically (never `403`), so offering this to a non-owning
 * shared-group viewer would only ever produce a dead end, same reasoning
 * as every other owner-only control on that page (`AddJourneyLegButton`,
 * `ShareJourneyControl`, `SaveAsTemplateButton`).
 *
 * Confirm-modal shape (`Modal` + `useDisclosure` + `useNeedsLogin`,
 * `aria-label="Confirm delete journey"` on the modal's own action button
 * so it has a distinct accessible name from this component's trigger once
 * both are in the DOM) is the SAME established pattern
 * `RemoveJourneyLegButton`/`DeleteTrainButton` already use for every other
 * destructive action in this codebase -- deliberately not a bare
 * `window.confirm`.
 *
 * On success, always navigates to `/journeys` -- unlike
 * `RemoveJourneyLegButton` (which only redirects when the removed leg was
 * the journey's LAST one, and otherwise stays on the page and refreshes),
 * this action always makes `/journeys/{journeyId}` itself 404 on a
 * refresh, so there is nothing to refresh back to. `/journeys` is the
 * same "back to my trains & journeys" destination this page's own
 * existing back-link already points to. */
export function DeleteJourneyButton({
  journeyId,
  ref,
  hideTrigger,
}: {
  journeyId: string;
  ref?: Ref<ConfirmActionButtonHandle> | undefined;
  /** Renders no button; the caller opens it through the ref
   * (`JourneyActionsMenu`). */
  hideTrigger?: boolean | undefined;
}) {
  return (
    <ConfirmActionButton
      ref={ref}
      hideTrigger={hideTrigger}
      label="Delete journey"
      actionName="delete journey"
      title="Delete this journey?"
      request={() => fetch(DELETES.journey.url(journeyId), { method: 'DELETE' })}
      failure={DELETES.journey.failure}
      loginPrompt="Log in to delete this journey"
      deferred={{
        kind: 'journey',
        id: journeyId,
        message: 'Journey deleted',
        afterSchedule: (router) => router.push('/journeys'),
      }}
    >
      This removes every leg on this journey. You can undo for a few seconds, then it cannot be undone.
    </ConfirmActionButton>
  );
}
