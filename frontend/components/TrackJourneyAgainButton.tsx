'use client';

import { useImperativeHandle, useState, type Ref } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@mantine/core';
import type { ConfirmActionButtonHandle } from './ConfirmActionButton';
import { RepeatJourneyDialog } from './RepeatJourneyDialog';
import { canPlanAgain, hasTrainLeg, repeatActionName } from '@/lib/journeyRepeat';
import { trackAgainHref } from '@/lib/trackAgainPrefill';
import type { JourneyDetail } from '@/lib/types';

/** "Track this journey again", or "Save this journey again" for one with no
 * train. For the owner and anyone the journey is
 * shared with in a group, it plans the whole route again, every leg, on a
 * day and time they choose, preferring the same trains, and shows the
 * ways there before saving a new journey (`RepeatJourneyDialog`). A visitor
 * through a share link has no account to save to, and a journey we can't
 * plan again (an Irish train, a ride with no timetable) keeps the older link:
 * Track a train pre-filled from the first train leg
 * (`lib/trackAgainPrefill.ts`). Renders nothing when there is nothing to
 * start from. */
export function TrackJourneyAgainButton({
  journey,
  viaShareLink = false,
  ref,
  hideTrigger = false,
}: {
  journey: JourneyDetail;
  /** Opened through a share link, with no session. */
  viaShareLink?: boolean;
  ref?: Ref<ConfirmActionButtonHandle> | undefined;
  /** Renders no button; the caller opens it through the ref
   * (`JourneyActionsMenu`). */
  hideTrigger?: boolean | undefined;
}) {
  const router = useRouter();
  const [opened, setOpened] = useState(false);
  const href = trackAgainHref(journey);
  const hasTrain = hasTrainLeg(journey.legs);
  const plansAgain = !viaShareLink && canPlanAgain(journey);

  function start() {
    if (plansAgain) setOpened(true);
    else if (href !== null) router.push(href);
  }
  useImperativeHandle(ref, () => ({ open: start }));

  if (!plansAgain && (href === null || hideTrigger)) return null;

  if (!plansAgain) {
    return (
      <Button variant="default" size="xs" onClick={start}>
        Track this journey again
      </Button>
    );
  }
  return (
    <>
      {!hideTrigger && (
        <Button variant="default" size="xs" onClick={start}>
          {repeatActionName(hasTrain)}
        </Button>
      )}
      <RepeatJourneyDialog
        journeyId={journey.publicId}
        mode="repeat"
        customName={journey.customName}
        hasTrain={hasTrain}
        trackHref={href}
        opened={opened}
        onClose={() => setOpened(false)}
      />
    </>
  );
}
