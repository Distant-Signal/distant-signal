'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Accordion,
  AccordionControl,
  AccordionItem,
  AccordionPanel,
  Alert,
  Box,
  Button,
  Card,
  Group,
  Stack,
  Text,
  Title,
} from '@mantine/core';
import { ButtonSpinner, LoadingText } from './LoadingText';
import { StateBadge } from './StateBadge';
import { formatDateTime } from '@/lib/dateFormat';
import { describeFailure, failureFromResponse } from '@/lib/failure';
import { useOperatorNames } from './OperatorNamesContext';
import { BOOKED_BADGE, fateBadge, revisionLegLine, revisionTitle } from '@/lib/journeyBreak';
import { answerStands, samePlan } from '@/lib/journeyPlan';
import { postSave, type LastSave } from '@/lib/saveAttempt';
import type { ReplanResult, Revision, RevisionsResponse } from '@/lib/types';

const DISCLOSURE_STYLES = {
  item: { border: 'none', backgroundColor: 'transparent' },
  control: { padding: 0, paddingBlock: 'var(--mantine-spacing-xs)' },
  chevron: { marginInlineEnd: 'var(--mantine-spacing-xs)' },
  panel: { paddingInlineStart: 0 },
  content: { paddingInline: 0 },
} as const;

/** How long the page is given to load what a plan gone back to changes. */
const SETTLE_MS = 3000;

/** What a person moves the page with. */
const MOVES = ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const;

/** "Earlier plans (2)" at the end of the journey page, for the owner (spec
 * §8.2): collapsed, and read from `GET .../revisions` only when opened, then again
 * when the journey has another plan. Each plan before the current one
 * lists its legs with what became of
 * them ("Cancelled", "Missed", "Not used"), the booked plan badged
 * "Booked", and a go-back action while its trains still work, unless it is
 * the plan in use. */
export function EarlierPlans({ journeyId, revisionCount }: { journeyId: string; revisionCount: number }) {
  const [revisions, setRevisions] = useState<Revision[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  // Only the latest read counts.
  const reads = useRef(0);
  const [error, setError] = useState<string | null>(null);
  // A plan was just gone back to: the button pressed is gone, so the message
  // takes focus.
  const [isBack, setIsBack] = useState(false);
  const backRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const said = backRef.current;
    if (!isBack || !said) return;
    said.focus();
    // The page above it refreshes and loads its trains, which moves it. It is
    // kept in view until then, or until the person moves the page themselves.
    const observer = new ResizeObserver(() => {
      if (said === document.activeElement) said.scrollIntoView({ block: 'nearest' });
    });
    observer.observe(document.body);
    const stop = () => {
      clearTimeout(settled);
      observer.disconnect();
      for (const move of MOVES) window.removeEventListener(move, stop, true);
    };
    const settled = setTimeout(stop, SETTLE_MS);
    for (const move of MOVES) window.addEventListener(move, stop, { capture: true, passive: true });
    return stop;
  }, [isBack]);

  const listed = revisions?.length === revisionCount;
  // Going back reads the list itself, so by the time the page has the new count
  // the list has it too. Any other change leaves the list, and what it says is
  // back, out of date.
  const onCount = useEffectEvent(() => {
    if (!open || listed) return;
    setIsBack(false);
    void load();
  });
  // eslint-disable-next-line react-hooks/set-state-in-effect -- shows the read this effect starts, and takes back what it makes untrue
  useEffect(() => onCount(), [revisionCount]);

  async function load() {
    reads.current += 1;
    const read = reads.current;
    const isLatest = () => read === reads.current;
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/Journeys/${journeyId}/revisions`);
      if (!response.ok) {
        if (isLatest()) setError(describeFailure('load', 'earlier plans', response.status));
        return;
      }
      const body = (await response.json()) as RevisionsResponse;
      if (isLatest()) setRevisions(body.revisions);
    } catch {
      if (isLatest()) setError(describeFailure('load', 'earlier plans'));
    } finally {
      if (isLatest()) setLoading(false);
    }
  }

  const earlier = Math.max(revisionCount - 1, 0);
  if (earlier === 0) return null;

  return (
    <Accordion
      chevronPosition="left"
      keepMounted={false}
      styles={DISCLOSURE_STYLES}
      order={2}
      onChange={(value) => {
        setOpen(value !== null);
        if (value === null) setIsBack(false);
        else if (!listed) {
          setRevisions(null);
          void load();
        }
      }}
    >
      <AccordionItem value="earlier-plans">
        <AccordionControl>Earlier plans ({earlier})</AccordionControl>
        <AccordionPanel>
          {loading && revisions === null && (
            <Box role="status" aria-busy="true">
              <LoadingText>Loading earlier plans</LoadingText>
            </Box>
          )}
          {error && (
            <Text c="var(--ds-color-error-text)" role="alert">
              {error}
            </Text>
          )}
          {revisions !== null && (
            <Stack gap="sm">
              {isBack && (
                // Not a status: it takes focus, which reads it out.
                <Alert
                  color="green"
                  variant="light"
                  title="Your earlier plan is back."
                  className="ds-scroll-margin"
                  ref={backRef}
                  role="group"
                  tabIndex={-1}
                />
              )}
              {/* Newest first: the first is the plan the page shows. */}
              {revisions.slice(1).map((revision) => (
                <EarlierPlan
                  key={revision.revisionNo}
                  journeyId={journeyId}
                  revision={revision}
                  inUse={revisions[0] !== undefined && samePlan(revision, revisions[0])}
                  onBack={setIsBack}
                  onChanged={load}
                />
              ))}
            </Stack>
          )}
        </AccordionPanel>
      </AccordionItem>
    </Accordion>
  );
}

/** One earlier plan: its heading and when it was made, its legs with
 * their fates, and a go-back action when it can be. */
function EarlierPlan({
  journeyId,
  revision,
  inUse,
  onBack,
  onChanged,
}: {
  journeyId: string;
  revision: Revision;
  /** The journey has it now. */
  inUse: boolean;
  /** Says whether a plan was gone back to; `false` as one is tried. */
  onBack: (isBack: boolean) => void;
  /** Reads the plans again. */
  onChanged: () => Promise<void>;
}) {
  const operatorNames = useOperatorNames();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const lastRevert = useRef<LastSave['current']>(null);
  const [error, setError] = useState<string | null>(null);

  async function revert() {
    setBusy(true);
    setError(null);
    onBack(false);
    try {
      const tried = lastRevert.current;
      const path = `/api/Journeys/${journeyId}/revisions/${revision.revisionNo}/revert`;
      const response = await postSave(lastRevert, path, {});
      if (!response.ok) {
        setError(await failureFromResponse('go back to', 'this plan', response));
        setBusy(false);
        return;
      }
      const result = (await response.json()) as ReplanResult;
      const stands = await answerStands(journeyId, tried, lastRevert, result);
      lastRevert.current = null;
      if (!stands) {
        setError("This journey has changed since you first tried that. It's shown above as it is now.");
      }
      // The refresh keeps this list, which has the plan just left to add.
      await onChanged();
      router.refresh();
      setBusy(false);
      if (stands) onBack(true);
    } catch {
      setError(describeFailure('go back to', 'this plan'));
      setBusy(false);
    }
  }

  return (
    <Card withBorder padding="sm" data-revision={revision.revisionNo}>
      <Stack gap="xs">
        <Group gap="xs" wrap="wrap">
          <Title order={3} size="sm">
            {revisionTitle(revision)}
          </Title>
          {revision.reason === 'booked' && <StateBadge tone={BOOKED_BADGE.tone}>{BOOKED_BADGE.label}</StateBadge>}
          <Text size="xs" c="dimmed">
            {formatDateTime(revision.createdAt)}
          </Text>
        </Group>
        <Stack gap={4} component="ul" className="ds-plain-list">
          {revision.legs.map((leg, index, legs) => {
            const fate = fateBadge(leg.fate);
            return (
              <Group key={leg.position} component="li" gap="xs" wrap="wrap">
                <Text size="sm">
                  {revisionLegLine(leg, operatorNames, { previous: legs[index - 1], next: legs[index + 1] })}
                </Text>
                {fate && <StateBadge tone={fate.tone}>{fate.label}</StateBadge>}
              </Group>
            );
          })}
        </Stack>
        {revision.canRevert && !inUse && (
          <Group>
            <Button
              size="sm"
              variant="default"
              onClick={() => void revert()}
              disabled={busy}
              {...(busy && { leftSection: <ButtonSpinner /> })}
            >
              {busy ? 'Going back' : 'Go back to this plan'}
            </Button>
          </Group>
        )}
        {error && (
          <Text c="var(--ds-color-error-text)" role="alert">
            {error}
          </Text>
        )}
      </Stack>
    </Card>
  );
}
