'use client';

import { useState } from 'react';
import { Alert, Button, Text } from '@mantine/core';
import { AlternativesSheet } from './AlternativesSheet';
import { useJourneyPast } from './MissedOfferContext';
import { breakTitle } from '@/lib/journeyBreak';
import { legDepartureInstant } from '@/lib/journeyLegChaining';
import { recheckNote } from '@/lib/legRecheck';
import { legRef } from '@/lib/publicId';
import type { JourneyLegDetail } from '@/lib/types';

/** After the owner changes a leg's train, and a later leg has a train: an
 * offer to look at the rest of the journey again. It changes nothing:
 * "Re-check the rest of your journey" opens the other ways from the first
 * later train leg (`GET .../legs/{id}/alternatives?cause=choice`, the sheet
 * every "Find another way" uses), and only taking one of them changes the
 * journey. What it says about the change onto the next leg is the api's own
 * judgement (`next.connection`, read after the change). Dismissible. */
export function LegRecheckOffer({
  journeyId,
  from,
  next,
  onDismiss,
}: {
  journeyId: string;
  /** The first later leg with a train: where the other ways start. */
  from: JourneyLegDetail;
  /** The leg right after the changed one, whose `connection` is judged. */
  next: JourneyLegDetail | undefined;
  onDismiss: () => void;
}) {
  const [opened, setOpened] = useState(false);
  const journeyPast = useJourneyPast();
  const note = recheckNote(next);
  const fallbackTitle = breakTitle({
    departure: legDepartureInstant(from),
    trainDestinationName: from.trackedTrainState?.scheduleDestinationName ?? null,
    legDestinationName: from.destinationName,
    stationName: null,
    cause: null,
  });
  return (
    <>
      <Alert
        color={note?.warn ? 'yellow' : 'grape'}
        title="Train changed"
        withCloseButton
        closeButtonLabel="Dismiss"
        onClose={onDismiss}
        role="status"
      >
        <Text size="sm" mb="xs">
          {note ? `${note.text} ` : ''}
          Your later trains are as you left them. Check whether they still work.
        </Text>
        <Button size="xs" variant="light" onClick={() => setOpened(true)}>
          Re-check the rest of your journey
        </Button>
      </Alert>
      <AlternativesSheet
        journeyId={journeyId}
        mode={{ kind: 'alternatives', legId: legRef(from), cause: 'choice' }}
        opened={opened}
        onClose={() => setOpened(false)}
        fallbackTitle={fallbackTitle}
        journeyPast={journeyPast}
      />
    </>
  );
}
