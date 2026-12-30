'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Alert, Box, Button, Group, Loader, Modal, Stack, Text, Title, VisuallyHidden } from '@mantine/core';
import { TimeInput } from '@mantine/dates';
import { DateInput } from './LazyDateFields';
import { LoginControl } from './LoginControl';
import { PlanOptionRow } from './PlanOptionRow';
import { TextLink } from './TextLink';
import { PICKER_DATE_FORMAT } from '@/lib/dateFormat';
import { describeFailure, failureFromResponse } from '@/lib/failure';
import {
  laterOptionsText,
  noServiceText,
  pendingText,
  planWithoutLimitHref,
  repeatActionName,
  repeatPath,
  repeatReasonText,
  unsupportedText,
  type RepeatMode,
} from '@/lib/journeyRepeat';
import { journeyHasLegs, movedPlan } from '@/lib/journeyPlan';
import { londonToday } from '@/lib/londonWallClock';
import { postSave, type LastSave } from '@/lib/saveAttempt';
import { planOptionDay, planOptionHasTrain, planOptionLegBodies, summarisePlanOption } from '@/lib/regularPlan';
import { movedWithoutTimetableNote, timetableNotSavedNote } from '@/lib/tripPlanSave';
import type {
  ItineraryRequest,
  ItineraryResponse,
  JourneyRepeat,
  MoveJourneyRequest,
  RegularPlanOption,
  ReplanResult,
} from '@/lib/types';

type Loaded =
  | { state: 'loading' }
  | { state: 'failed'; message: string }
  | { state: 'login' }
  | { state: 'loaded'; plan: JourneyRepeat };

/** What saving one option is called. */
interface SaveCopy {
  action: string;
  verb: string;
  done: string;
}

/** A save that has more to say than the journey's page does. */
interface SavedNotice {
  title: string;
  note: string;
  /** The new journey's page; `null` when this one was moved. */
  href: string | null;
}

const COPY: Record<RepeatMode, { train: SaveCopy; noTrain: SaveCopy }> = {
  repeat: {
    train: { action: 'Track this journey', verb: 'track', done: 'Journey tracked' },
    // With no train there is nothing to track, as in the planner.
    noTrain: { action: 'Save this journey', verb: 'save', done: 'Journey saved' },
  },
  move: {
    train: { action: 'Move to these trains', verb: 'move', done: 'Journey moved' },
    noTrain: { action: 'Move to this route', verb: 'move', done: 'Journey moved' },
  },
};

/** The failure is under the ways there, and an opening dialog gives it focus
 * without scrolling to it. */
function showFailure(element: HTMLElement | null) {
  element?.scrollIntoView({ block: 'nearest' });
}

/** "Track this journey again" and "Move this journey": the same route on
 * the day and from the time chosen, the same trains where they still run
 * (`GET /Journeys/{id}/repeat`), shown before anything is saved. Tracking
 * again starts on today if the first train is still to leave, else
 * tomorrow; a move on the journey's own day. The time starts as the first
 * train's. Tracking again saves a new journey (`POST
 * /Journeys/itinerary`) and opens it; moving replaces this journey's legs
 * (`POST /Journeys/{id}/move`), every one of them, so when the journey is
 * changed elsewhere with the move open its trains are asked for again. When a
 * ride's timetable couldn't be saved with it, a notice says so. A journey we
 * can't plan again links to Track a train instead (`trackHref`). One of only
 * Tube, DLR or tram rides (`hasTrain`) is said to have routes, not trains, and
 * to be saved again, not tracked. A status line says each answer once. */
export function RepeatJourneyDialog({
  journeyId,
  mode,
  customName,
  hasTrain,
  trackHref,
  initialDate = null,
  plan: journeyNow = null,
  opened,
  onClose,
}: {
  journeyId: string;
  mode: RepeatMode;
  /** The journey's own name, kept on the new journey. */
  customName: string | null;
  /** The journey has a train (`hasTrainLeg`). */
  hasTrain: boolean;
  /** "Track a train" pre-filled from the journey, `null` when there is
   * nothing to pre-fill. */
  trackHref: string | null;
  /** The day to plan first: a move starts on the journey's own day;
   * tracking again on the api's default. */
  initialDate?: string | null;
  /** The journey to move, as the page has it now (`journeyPlan`). */
  plan?: string | null;
  opened: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const copy = COPY[mode];
  const title = mode === 'move' ? 'Move this journey' : repeatActionName(hasTrain);
  const login = `Log in to ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
  const ways = hasTrain ? 'trains' : 'routes';
  const headingId = useId();
  const [date, setDate] = useState<string | null>(null);
  const [time, setTime] = useState('');
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [saving, setSaving] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveLogin, setSaveLogin] = useState(false);
  const [savedNotice, setSavedNotice] = useState<SavedNotice | null>(null);
  // Apart from `opened`, as the dialog may be closed before the answer.
  const [noticeOpen, setNoticeOpen] = useState(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  // Likewise a save that fails once the dialog is closed opens it again.
  const [failureOpen, setFailureOpen] = useState(false);
  // The button pressed is gone. The dialog may be scrolled down to where it
  // was, past the notice's title.
  useEffect(() => {
    const notice = noticeRef.current;
    if (!savedNotice || !notice) return;
    notice.focus({ preventScroll: true });
    const dialog = notice.closest('[role="dialog"]');
    if (dialog) dialog.scrollTop = 0;
  }, [savedNotice]);
  // Each option's last save, by what it sends. A move keeps only its latest:
  // the first of two answered again would hide that the second replaced it.
  const saves = useRef(new Map<string, LastSave>());
  // The journey that the trains shown were found for, and as each move tried
  // leaves it: any of them can happen with its answer lost.
  const [plannedFor, setPlannedFor] = useState(journeyNow);
  const [tried, setTried] = useState<readonly string[]>([]);
  const [changedSinceTried, setChangedSinceTried] = useState(false);
  const changed =
    mode === 'move' &&
    (changedSinceTried || (journeyNow !== plannedFor && !tried.includes(journeyNow ?? ''))) &&
    saving === null;
  const latest = useRef(journeyNow);
  const searchedFor = useRef(journeyNow);
  const openedNow = useRef(opened);
  useEffect(() => {
    latest.current = journeyNow;
    openedNow.current = opened;
  }, [journeyNow, opened]);

  const plan = useCallback(
    async (askDate: string | null, askTime: string | null) => {
      setLoaded({ state: 'loading' });
      setSaveError(null);
      // Until the page shows the journey changed, a move tried before this
      // search may still turn out to have happened.
      if (latest.current !== searchedFor.current) setTried([]);
      searchedFor.current = latest.current;
      setPlannedFor(latest.current);
      setChangedSinceTried(false);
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
    // The journey may have been changed since a move was tried.
    if (mode === 'move') saves.current.clear();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- each opening starts afresh, with its first plan
    setSavedNotice(null);
    setNoticeOpen(false);
    setFailureOpen(false);
    void plan(initialDate, null);
  }, [opened, mode, plan, initialDate]);

  const saveCopy = (option: RegularPlanOption) => (planOptionHasTrain(option) ? copy.train : copy.noTrain);

  async function save(option: RegularPlanOption, index: number) {
    const { verb, done } = saveCopy(option);
    setSaving(index);
    setSaveError(null);
    setSaveLogin(false);
    const legs = planOptionLegBodies(option);
    const id = JSON.stringify(legs);
    if (mode === 'move' && !saves.current.has(id)) saves.current.clear();
    const lastSave = saves.current.get(id) ?? { current: null };
    saves.current.set(id, lastSave);
    const retried = lastSave.current !== null;
    if (mode === 'move') setTried((before) => [...before, movedPlan(legs)]);
    try {
      const response =
        mode === 'repeat'
          ? await postSave(
              lastSave,
              '/api/Journeys/itinerary',
              (customName ? { customName, legs } : { legs }) satisfies ItineraryRequest,
            )
          : await postSave(lastSave, `/api/Journeys/${journeyId}/move`, { legs } satisfies MoveJourneyRequest);
      if (response.status === 401) {
        setSaveLogin(true);
        saveFailed();
        return;
      }
      if (!response.ok) {
        setSaveError(await failureFromResponse(verb, 'this journey', response));
        saveFailed();
        return;
      }
      if (mode === 'repeat') {
        const saved = (await response.json()) as ItineraryResponse;
        lastSave.current = null;
        const href = `/journeys/${saved.journeyPublicId}`;
        const note = timetableNotSavedNote(legs, saved.legs);
        if (note) {
          setSaving(null);
          showNotice({ title: done, note, href });
        } else {
          router.push(href);
        }
      } else {
        const moved = (await response.json()) as ReplanResult;
        const stands = !retried || (await journeyHasLegs(journeyId, moved.newLegPublicIds));
        lastSave.current = null;
        const note = movedWithoutTimetableNote(legs, moved);
        setSaving(null);
        if (!stands) {
          setChangedSinceTried(true);
          saveFailed();
        } else if (note) showNotice({ title: done, note, href: null });
        else close();
        router.refresh();
      }
    } catch {
      setSaveError(describeFailure(verb, 'this journey'));
      saveFailed();
    }
  }

  function findAgain() {
    // Another go at a move from before the change would only get its answer.
    if (changed) saves.current.clear();
    void plan(date, time);
  }

  const loadedPlan = loaded.state === 'loaded' ? loaded.plan : null;
  // Nor during a save: its error would show beside trains it isn't about.
  const searchDisabled = loaded.state === 'loading' || saving !== null;
  // No choice, but ways there that leave later: offered all the same.
  const laterText = loadedPlan && laterOptionsText(loadedPlan, hasTrain);
  const options = loadedPlan ? [...(loadedPlan.choice ? [loadedPlan.choice] : []), ...loadedPlan.alternatives] : [];
  // Said only beside a train: a journey that never had one isn't expected to
  // be followed live.
  const mayTrack = hasTrain || options.some(planOptionHasTrain);
  const allTrains = options.every(planOptionHasTrain);
  // An answer with no way there, in the status line and on the page.
  const emptyText = (() => {
    if (!loadedPlan || laterText) return null;
    switch (loadedPlan.status) {
      case 'pending':
        return pendingText(loadedPlan.missing, hasTrain);
      case 'no_service':
        return noServiceText(loadedPlan);
      case 'unsupported':
        return unsupportedText(loadedPlan.unsupported);
      default:
        return null;
    }
  })();
  const optionsText = loadedPlan && (laterText ?? repeatReasonText(loadedPlan));

  function showNotice(notice: SavedNotice) {
    setSavedNotice(notice);
    setNoticeOpen(true);
  }

  function saveFailed() {
    setSaving(null);
    if (!openedNow.current) setFailureOpen(true);
  }

  function close() {
    setFailureOpen(false);
    onClose();
  }

  function closeNotice() {
    setNoticeOpen(false);
    onClose();
  }

  const focusFirst = failureOpen ? { tabIndex: -1, 'data-autofocus': true, ref: showFailure } : {};

  if (savedNotice) {
    return (
      <Modal opened={noticeOpen} onClose={closeNotice} title={title}>
        <Stack gap="md">
          {/* Not an alert: it takes focus, which reads it out. */}
          <Alert color="green" title={savedNotice.title} ref={noticeRef} role="group" tabIndex={-1} data-autofocus>
            {savedNotice.note}
          </Alert>
          <Group>
            {savedNotice.href ? (
              <Button component={Link} href={savedNotice.href}>
                View journey
              </Button>
            ) : (
              <Button onClick={closeNotice}>Done</Button>
            )}
          </Group>
        </Stack>
      </Modal>
    );
  }

  return (
    <Modal opened={opened || failureOpen} onClose={close} title={title}>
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
              <Button variant="default" onClick={findAgain} disabled={searchDisabled}>
                Find {ways}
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
            <Text size="sm">Finding {ways}</Text>
          </Group>
        )}
        {loaded.state === 'failed' && <Alert color="red">{loaded.message}</Alert>}
        {loaded.state === 'login' && <LoginControl underline="always">{login}</LoginControl>}
        {/* Always there, for its words to be read out as they come; out of the
            layout unless they show. */}
        <Box role="status" pos={emptyText ? undefined : 'absolute'}>
          {emptyText && <Text size="sm">{emptyText}</Text>}
          {options.length > 0 && (
            <VisuallyHidden>
              {options.length} {allTrains ? 'train' : 'route'}
              {options.length === 1 ? '' : 's'} found{laterText ? ', leaving later' : ''}.
            </VisuallyHidden>
          )}
        </Box>
        {loadedPlan?.status === 'unsupported' && trackHref && hasTrain && mode === 'repeat' && (
          <TextLink href={trackHref} underline="always">
            Track a train instead
          </TextLink>
        )}
        {mode === 'repeat' &&
          loadedPlan?.status === 'no_service' &&
          loadedPlan.changeLimit != null &&
          loadedPlan.search &&
          options.length === 0 && (
            <TextLink href={planWithoutLimitHref(loadedPlan, loadedPlan.search)} underline="always">
              Plan this route with more changes
            </TextLink>
          )}
        {changed && (
          <Alert color="yellow" {...focusFirst}>
            This journey has changed since we found these {ways}. Find {ways} again before you move it.
          </Alert>
        )}
        {loadedPlan && !changed && options.length > 0 && (
          <Stack gap="xs" component="section" aria-labelledby={headingId}>
            <Title order={3} size="sm" id={headingId}>
              {laterText ? 'Leaving later' : allTrains ? 'Trains' : 'Routes'}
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
                note={
                  mayTrack && !planOptionHasTrain(option) ? "It has no train, so we can't track it live." : undefined
                }
                actionLabel={saveCopy(option).action}
                busy={saving === index}
                disabled={saving !== null && saving !== index}
                onAction={() => void save(option, index)}
              />
            ))}
          </Stack>
        )}
        {saveLogin && (
          <Box {...focusFirst}>
            <LoginControl underline="always">{login}</LoginControl>
          </Box>
        )}
        {saveError && !changed && (
          <Alert color="red" {...focusFirst}>
            {saveError}
          </Alert>
        )}
      </Stack>
    </Modal>
  );
}
