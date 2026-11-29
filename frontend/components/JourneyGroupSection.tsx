'use client';

import { useState } from 'react';
import { Alert, Button, Select, Stack, Title } from '@mantine/core';
import { useNeedsLogin } from './useNeedsLogin';
import { LoginControl } from './LoginControl';
import { useGroupSummaries } from '@/lib/useGroupSummaries';
import { describeFailure, failureFromResponse } from '@/lib/failure';

/** The group half of the journey share popup: pick one of the viewer's own
 * groups and share this journey into it, after the fact (including a second
 * group), the journey-level analogue of `AddToGroupButton.tsx`.
 *
 * Sourced from `useGroupSummaries()`; renders nothing for a viewer in zero
 * groups (an anonymous visitor, a group-less user, or a failed fetch, all
 * treated alike), so the popup is then just the link section.
 *
 * The POST is NOT best-effort: sharing IS the point of the click, so a
 * failure is shown. */
export function JourneyGroupSection({ journeyId }: { journeyId: string }) {
  const { groups } = useGroupSummaries();
  const [selected, setSelected] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [addedGroupName, setAddedGroupName] = useState<string | null>(null);
  const needsLoginState = useNeedsLogin();

  if (groups.length === 0) {
    return null;
  }

  async function handleShare() {
    if (!selected) return;
    setSubmitting(true);
    setError(null);
    setAddedGroupName(null);
    needsLoginState.reset();
    try {
      const response = await fetch(`/api/groups/${selected}/journeys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ journeyId }),
      });
      if (!response.ok) {
        if (response.status === 401) {
          needsLoginState.markNeedsLogin();
        } else {
          setError(await failureFromResponse('share', 'this journey', response));
        }
        setSubmitting(false);
        return;
      }
      const group = groups.find((g) => g.id === selected);
      setAddedGroupName(group?.name ?? 'the group');
      setSelected(null);
      setSubmitting(false);
    } catch {
      setError(describeFailure('share', 'this journey'));
      setSubmitting(false);
    }
  }

  return (
    <Stack gap="xs">
      <Title order={3} fz="sm">
        Group
      </Title>
      <Select
        label="Group"
        placeholder="Pick one"
        data={groups.map((group) => ({ value: group.id, label: group.name }))}
        value={selected}
        onChange={setSelected}
      />
      {addedGroupName && <Alert color="green">Added to {addedGroupName}.</Alert>}
      {error && <Alert color="red">{error}</Alert>}
      {needsLoginState.needsLogin && <LoginControl underline="always">Log in to share this journey</LoginControl>}
      <Button onClick={handleShare} disabled={!selected} loading={submitting}>
        Share
      </Button>
    </Stack>
  );
}
