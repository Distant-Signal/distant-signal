'use client';

import { useImperativeHandle, useState, type Ref } from 'react';
import { Button } from '@mantine/core';
import type { ConfirmActionButtonHandle } from './ConfirmActionButton';
import { RepeatJourneyDialog } from './RepeatJourneyDialog';
import { journeyPlan } from '@/lib/journeyPlan';
import { hasTrainLeg } from '@/lib/journeyRepeat';
import type { JourneyDetail } from '@/lib/types';

/** "Move this journey", the owner's, until the journey starts: the same
 * route on another day or at another time, every leg planned again and
 * shown before the journey is changed (`RepeatJourneyDialog`). The journey
 * keeps its name, its earlier plans and its regular journey. */
export function MoveJourneyButton({
  journeyId,
  legs,
  ref,
  hideTrigger = false,
}: {
  journeyId: string;
  /** The journey's legs as the page has them; the dialog starts on the first
   * one's day. */
  legs: JourneyDetail['legs'];
  ref?: Ref<ConfirmActionButtonHandle> | undefined;
  /** Renders no button; the caller opens it through the ref
   * (`JourneyActionsMenu`). */
  hideTrigger?: boolean | undefined;
}) {
  const serviceDate = legs[0]?.serviceDate ?? null;
  const [opened, setOpened] = useState(false);
  // The day as it was on opening. The page refreshes itself, and a move whose
  // answer was lost would otherwise start the open dialog again.
  const [startDate, setStartDate] = useState(serviceDate);
  function open() {
    setStartDate(serviceDate);
    setOpened(true);
  }
  useImperativeHandle(ref, () => ({ open }));
  return (
    <>
      {!hideTrigger && (
        <Button variant="default" size="xs" onClick={open}>
          Move this journey
        </Button>
      )}
      <RepeatJourneyDialog
        journeyId={journeyId}
        mode="move"
        customName={null}
        hasTrain={hasTrainLeg(legs)}
        trackHref={null}
        initialDate={startDate}
        plan={journeyPlan(legs)}
        opened={opened}
        onClose={() => setOpened(false)}
      />
    </>
  );
}
