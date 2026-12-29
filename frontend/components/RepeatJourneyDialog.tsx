'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Button, Group, Loader, Modal, Stack, Text, Title } from '@mantine/core';
import { TimeInput } from '@mantine/dates';
import { DateInput } from './LazyDateFields';
import { LoginControl } from './LoginControl';
import { PlanOptionRow } from './PlanOptionRow';
import { TextLink } from './TextLink';
import { PICKER_DATE_FORMAT } from '@/lib/dateFormat';
import { describeFailure, failureFromResponse } from '@/lib/failure';
import { laterOptionsText, repeatPath, repeatReasonText, unsupportedText, type RepeatMode } from '@/lib/journeyRepeat';
import { londonToday } from '@/lib/londonWallClock';
import { DELETED_SINCE, journeyIsGone, newSaveKey, savedNothing, type SaveKey } from '@/lib/saveAttempt';
import { planOptionDay, planOptionHasTrain, planOptionLegBodies, summarisePlanOption } from '@/lib/regularPlan';
import type { ItineraryRequest, JourneyRepeat, MoveJourneyRequest, RegularPlanOption } from '@/lib/types';

type Loaded =
  | { state: 'loading' }
  | { state: 'failed'; message: string }
  | { state: 'login' }
  | { state: 'loaded'; plan: JourneyRepeat };

/** What saving one option is called. */
interface SaveCopy {
  action: string;
  verb: string;
}

const COPY: Record<RepeatMode, { title: string; login: string; train: SaveCopy; noTrain: SaveCopy }> = {
  repeat: {
    title: 'Track this journey again',
    login: 'Log in to track this journey again',
    train: { action: 'Track this journey', verb: 'track' },
    // With no train there is nothing to track, as in the planner.
    noTrain: { action: 'Save this journey', verb: 'save' },
  },
  move: {
    title: 'Move this journey',
    login: 'Log in to move this journey',
    train: { action: 'Move to these trains', verb: 'move' },
    noTrain: { action: 'Move to this route', verb: 'move' },
  },
};

/** "Track this journey again" and "Move this journey": the same route on
 * the day and from the time chosen, the same trains where they still run
 * (`GET /Journeys/{id}/repeat`), shown before anything is saved. Tracking
 * again starts on today if the first train is still to leave, else
 * tomorrow; a move on the journey's own day. The time starts as the first
 * train's. Tracking again saves a new journey (`POST
 * /Journeys/itinerary`) and opens it; moving replaces this journey's legs
 * (`POST /Journeys/{id}/move`). A journey we can't plan again links to
 * Track a train instead (`trackHref`). */
export function RepeatJourneyDialog({
  journeyId,
  mode,
  customName,
  trackHref,
  initialDate = null,
  opened,
  onClose,
}: {
  journeyId: string;
  mode: RepeatMode;
  /** The journey's own name, kept on the new journey. */
  customName: string | null;
  /** "Track a train" pre-filled from the journey, `null` when there is
   * nothing to pre-fill. */
  trackHref: string | null;
  /** The day to plan first: a move starts on the journey's own day;
   * tracking again on the api's default. */
  initialDate?: string | null;
  opened: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const copy = COPY[mode];
  const headingId = useId();
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState('');
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [saving, setSaving] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveLogin, setSaveLogin] = useState(false);
  // Tracking again: each save's key, by the body it sends.
  const saveKeys = useRef(new Map<string, SaveKey>());

  const plan = useCallback(
    async (askDate: string | null, askTime: string | null) => {
      setLoaded({ state: 'loading' });
      setSaveError(null);
      try {
        const response = await fetch(repeatPath(journeyId, mode, askDate, askTime));
        if (response.status === 401) {
          setLoaded({ state: 'login' });
          return;
        }
        if (!response.ok) {
          setLoaded({ state: 'failed', message: describeFailure('plan', 'this journey again', response.status) });
          return;
        }
        const body = (await response.json()) as JourneyRepeat;
        setDate(body.date);
        setTime(body.time);
        setLoaded({ state: 'loaded', plan: body });
      } catch {
        setLoaded({ state: 'failed', message: describeFailure('plan', 'this journey again') });
      }
    },
    [journeyId, mode],
  );

  useEffect(() => {
    if (!opened) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first plan loads when the dialog opens
    void plan(initialDate, null);
  }, [opened, plan, initialDate]);

  const saveCopy = (option: RegularPlanOption) => (planOptionHasTrain(option) ? copy.train : copy.noTrain);

  async function save(option: RegularPlanOption, index: number) {
    const { action, verb } = saveCopy(option);
    setSaving(index);
    setSaveError(null);
    setSaveLogin(false);
    const legs = planOptionLegBodies(option);
    const body = JSON.stringify((customName ? { customName, legs } : { legs }) satisfies ItineraryRequest);
    const attempt = saveKeys.current.get(body) ?? newSaveKey();
    saveKeys.current.set(body, attempt);
    const retried = attempt.mayBeSaved;
    // Until an answer says otherwise.
    attempt.mayBeSaved = true;
    try {
      const response =
        mode === 'repeat'
          ? await fetch('/api/Journeys/itinerary', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.key },
              body,
            })
          : await fetch(`/api/Journeys/${journeyId}/move`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ legs } satisfies MoveJourneyRequest),
            });
      if (!retried && savedNothing(response.status)) saveKeys.current.delete(body);
      if (response.status === 401) {
        setSaveLogin(true);
        setSaving(null);
        return;
      }
      if (!response.ok) {
        setSaveError(await failureFromResponse(verb, 'this journey', response));
        setSaving(null);
        return;
      }
      if (mode === 'repeat') {
        const saved = (await response.json()) as { journeyPublicId: string };
        saveKeys.current.delete(body);
        if (retried && (await journeyIsGone(saved.journeyPublicId))) {
          setSaveError(`${DELETED_SINCE} Press "${action}" to save it again.`);
          setSaving(null);
          return;
        }
        router.push(`/journeys/${saved.journeyPublicId}`);
      } else {
        setSaving(null);
        onClose();
        router.refresh();
      }
    } catch {
      setSaveError(describeFailure(verb, 'this journey'));
      setSaving(null);
    }
  }

  const loadedPlan = loaded.state === 'loaded' ? loaded.plan : null;
  // Nor during a save: its error would show beside trains it isn't about.
  const searchDisabled = loaded.state === 'loading' || saving !== null;
  // No choice, but ways there that leave later: offered all the same.
  const laterText = loadedPlan && laterOptionsText(loadedPlan);
  const options = loadedPlan ? [...(loadedPlan.choice ? [loadedPlan.choice] : []), ...loadedPlan.alternatives] : [];
  const optionsText = loadedPlan && (laterText ?? repeatReasonText(loadedPlan.reason));

  return (
    <Modal opened={opened} onClose={onClose} title={copy.title}>
      <Stack gap="md">
        {loadedPlan?.status !== 'unsupported' && (
          <Stack gap="xs">
            <Group gap="sm" align="flex-end" wrap="wrap">
              <DateInput
                label="Date"
                valueFormat={PICKER_DATE_FORMAT}
                value={date}
                onChange={setDate}
                minDate={londonToday()}
                disabled={searchDisabled}
              />
              <TimeInput
                label="Time"
                value={time}
                onChange={(event) => setTime(event.currentTarget.value)}
                disabled={searchDisabled}
              />
              <Button variant="default" onClick={() => void plan(date, time)} disabled={searchDisabled}>
                Find trains
              </Button>
            </Group>
            {loadedPlan?.originalTime && (
              <Text size="xs" c="dimmed">
                Your first departure was at {loadedPlan.originalTime}.
              </Text>
            )}
          </Stack>
        )}
        {loaded.state === 'loading' && (
          <Group gap="xs">
            <Loader size="sm" />
            <Text size="sm">Finding trains</Text>
          </Group>
        )}
        {loaded.state === 'failed' && <Alert color="red">{loaded.message}</Alert>}
        {loaded.state === 'login' && <LoginControl underline="always">{copy.login}</LoginControl>}
        {loadedPlan?.status === 'pending' && !laterText && (
          <Text size="sm">The timetable for that day isn&apos;t out yet. Try an earlier date.</Text>
        )}
        {loadedPlan?.status === 'no_service' && !laterText && (
          <Text size="sm">There&apos;s no way to make this journey that day. Try another date or time.</Text>
        )}
        {loadedPlan?.status === 'unsupported' && (
          <Stack gap="xs">
            <Text size="sm">{unsupportedText(loadedPlan.unsupported)}</Text>
            {trackHref && mode === 'repeat' && (
              <TextLink href={trackHref} underline="always">
                Track a train instead
              </TextLink>
            )}
          </Stack>
        )}
        {loadedPlan && options.length > 0 && (
          <Stack gap="xs" component="section" aria-labelledby={headingId}>
            <Title order={3} size="sm" id={headingId}>
              {laterText ? 'Leaving later' : options.every(planOptionHasTrain) ? 'Trains' : 'Routes'}
            </Title>
            {optionsText && (
              <Text size="sm" {...(laterText ? {} : { c: 'dimmed' })}>
                {optionsText}
              </Text>
            )}
            {options.map((option, index) => (
              <PlanOptionRow
                key={`${option.departure}-${index}`}
                summary={summarisePlanOption(option)}
                day={planOptionDay(option, loadedPlan.date)}
                note={planOptionHasTrain(option) ? undefined : "It has no train, so we can't track it live."}
                actionLabel={saveCopy(option).action}
                busy={saving === index}
                disabled={saving !== null && saving !== index}
                onAction={() => void save(option, index)}
              />
            ))}
          </Stack>
        )}
        {saveLogin && <LoginControl underline="always">{copy.login}</LoginControl>}
        {saveError && <Alert color="red">{saveError}</Alert>}
      </Stack>
    </Modal>
  );
}
