'use client';

import { useImperativeHandle, useState, type Ref } from 'react';
import { Alert, Button, Stack } from '@mantine/core';
import type { ConfirmActionButtonHandle } from './ConfirmActionButton';
import { describeFailure } from '@/lib/failure';

/** "Download calendar file": this journey as a one-off `.ics` file
 * (`GET /Journeys/{id}/calendar.ics`, ds-api's docs/calendar-feed.md).
 *
 * Fetches the file and then saves it, instead of linking to it, so a
 * failure (the journey is gone, the feed is off, the api is down) shows
 * "Couldn't download the calendar file." and never saves an error body as
 * `journey-N.ics`. It is a copy, not the subscription: Preferences has the
 * live feed. */

/** How long the saved file's blob URL outlives the click. */
export const REVOKE_DELAY_MS = 1000;

export function DownloadCalendarButton({
  journeyId,
  ref,
  hideTrigger = false,
  onBusyChange,
}: {
  journeyId: string;
  ref?: Ref<ConfirmActionButtonHandle> | undefined;
  /** Renders no button; the caller opens it through the ref
   * (`JourneyActionsMenu`). */
  hideTrigger?: boolean | undefined;
  /** The download started or ended, for a caller that renders its own
   * trigger. */
  onBusyChange?: ((busy: boolean) => void) | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    // The menu can still be opened meanwhile, so a second press is refused.
    if (busy) return;
    setBusy(true);
    onBusyChange?.(true);
    setError(null);
    try {
      const response = await fetch(`/api/Journeys/${journeyId}/calendar.ics`);
      if (!response.ok) {
        setError(describeFailure('download', 'the calendar file', response.status));
        return;
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = `journey-${journeyId}.ics`;
      document.body.append(link);
      link.click();
      link.remove();
      // Not revoked here: WebKit has aborted a download whose blob URL was
      // revoked straight after `click()`.
      setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
    } catch {
      setError(describeFailure('download', 'the calendar file'));
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  useImperativeHandle(ref, () => ({ open: () => void download() }));

  // From a menu there is only a failure to show, on a row of its own in the
  // page's header.
  if (hideTrigger) {
    return (
      error && (
        <Alert color="red" className="pageHeaderNote">
          {error}
        </Alert>
      )
    );
  }
  return (
    <Stack gap="xs" align="flex-start">
      <Button variant="default" size="xs" onClick={() => void download()} loading={busy}>
        Download calendar file
      </Button>
      {error && <Alert color="red">{error}</Alert>}
    </Stack>
  );
}
