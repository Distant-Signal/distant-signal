'use client';

import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Stack } from '@mantine/core';
import { LoginControl } from './LoginControl';
import { FORM_CONTENT_WIDTH } from './PageColumn';
import { useNeedsLogin } from './useNeedsLogin';
import {
  newUntrackedLegDraft,
  UntrackedLegFields,
  untrackedDraftRequest,
  type UntrackedLegDraft,
} from './UntrackedLegFields';
import { describeFailure, failureFromResponse } from '@/lib/failure';
import { londonToday } from '@/lib/londonWallClock';
import { postSave, type LastSave } from '@/lib/saveAttempt';
import type { CreateJourneyResponse, TransitMode } from '@/lib/types';

/** Where an untracked first leg starts when the page was opened from a TfL
 * stop's "Add as a journey leg" (`/plan?fromTflStop=...`). */
export interface UntrackedLegOrigin {
  stopId: string;
  name: string;
  mode: TransitMode;
}

/** Starts a journey with an untracked leg (a Tube ride, a bus, a walk) on
 * `/plan`: the "Tube, bus or walk" option (spec
 * docs/superpowers/specs/2026-10-20-untracked-legs-and-tracked-train-states-design.md
 * §2.3), for a trip that begins away from the railway. `POST /Journeys`
 * with `mode: "untracked"`, then hands the new journey to `onCreated`, as
 * `TrackTrainForm` and `PlanTripFlow` do for a first train leg. */
export function UntrackedLegStartForm({
  onCreated,
  onSavingChange,
  origin,
}: {
  onCreated: (result: CreateJourneyResponse) => void;
  /** A save started or ended. Unmounted during one, this would lose its
   * failure. */
  onSavingChange?: ((saving: boolean) => void) | undefined;
  /** Pre-fills the mode and the From stop. */
  origin?: UntrackedLegOrigin | null | undefined;
}) {
  const [draft, setDraft] = useState<UntrackedLegDraft>(() => {
    const fresh = newUntrackedLegDraft({ date: londonToday() });
    return origin
      ? { ...fresh, transitMode: origin.mode, originName: origin.name, originStopId: origin.stopId }
      : fresh;
  });
  const [submitting, setSubmitting] = useState(false);
  const lastSave = useRef<LastSave['current']>(null);
  useEffect(() => {
    onSavingChange?.(submitting);
    return () => onSavingChange?.(false);
  }, [submitting, onSavingChange]);
  const [error, setError] = useState<string | null>(null);
  const needsLoginState = useNeedsLogin();
  const request = untrackedDraftRequest(draft);

  async function handleSubmit() {
    if (request === null) return;
    setSubmitting(true);
    setError(null);
    needsLoginState.reset();
    try {
      const response = await postSave(lastSave, '/api/Journeys', { leg: request });
      if (!response.ok) {
        if (response.status === 401) {
          needsLoginState.markNeedsLogin();
        } else {
          setError(await failureFromResponse('add', 'this leg', response));
        }
        setSubmitting(false);
        return;
      }
      const result = (await response.json()) as CreateJourneyResponse;
      lastSave.current = null;
      setSubmitting(false);
      onCreated(result);
    } catch {
      setError(describeFailure('add', 'this leg'));
      setSubmitting(false);
    }
  }

  return (
    <Stack gap="sm" maw={FORM_CONTENT_WIDTH}>
      <UntrackedLegFields draft={draft} onChange={setDraft} />
      {error && <Alert color="red">{error}</Alert>}
      {needsLoginState.needsLogin && <LoginControl underline="always">Log in to start a journey</LoginControl>}
      <Button onClick={handleSubmit} disabled={request === null} loading={submitting} className="ds-self-start">
        Start journey
      </Button>
    </Stack>
  );
}
