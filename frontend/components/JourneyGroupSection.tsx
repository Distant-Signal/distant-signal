'use client';

import { useState } from 'react';
import { Alert, Badge, Button, Group, List, Select, Stack, Text, Title } from '@mantine/core';
import { GatedButton } from './GatedButton';
import { useNeedsLogin } from './useNeedsLogin';
import { LoginControl } from './LoginControl';
import { useGroupSummaries } from '@/lib/useGroupSummaries';
import { describeFailure, failureFromResponse } from '@/lib/failure';
import { tokens } from '@/lib/theme';
import type { GroupSummary, LineGroupRef } from '@/lib/types';

function sortByName(groups: LineGroupRef[]): LineGroupRef[] {
  return [...groups].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export interface JourneyGroupShares {
  /** The groups the journey is shared with, alphabetical. */
  shared: LineGroupRef[];
  /** The viewer's groups it is not shared with: the only ones to offer. */
  available: GroupSummary[];
  /** The viewer is in at least one group and the journey is in all of them. */
  allShared: boolean;
  /** Group ids with a request in flight. */
  pending: string[];
  /** A sentence for the live region, after a success. */
  message: string | null;
  error: string | null;
  needsLogin: boolean;
  share: (groupId: string) => Promise<boolean>;
  unshare: (groupId: string) => Promise<boolean>;
}

/** The group state of the journey share popup: which groups the journey is
 * already in (`sharedWithGroups`, the owner's own view on the journey), which
 * of the viewer's groups it could still go into, and share and unshare with
 * both applied at once and put back when the request fails.
 *
 * Lives above the popup, as `useJourneyShareLink` does, so a change is still
 * there when the popup is reopened. A new `sharedWithGroups` from a refresh
 * replaces the local list unless a request is still in flight. */
export function useJourneyGroupShares({
  journeyId,
  sharedWithGroups,
}: {
  journeyId: string;
  sharedWithGroups: LineGroupRef[];
}): JourneyGroupShares {
  const { groups } = useGroupSummaries();
  const [shared, setShared] = useState<LineGroupRef[]>(sortByName(sharedWithGroups));
  const [pending, setPending] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const needsLoginState = useNeedsLogin();

  const propKey = sharedWithGroups.map((group) => group.id).join(',');
  const [seenKey, setSeenKey] = useState(propKey);
  if (propKey !== seenKey && pending.length === 0) {
    setSeenKey(propKey);
    setShared(sortByName(sharedWithGroups));
  }

  const sharedIds = new Set(shared.map((group) => group.id));
  const available = groups.filter((group) => !sharedIds.has(group.id));

  function nameOf(groupId: string): string {
    return groups.find((g) => g.id === groupId)?.name ?? shared.find((g) => g.id === groupId)?.name ?? 'the group';
  }

  async function run(groupId: string, request: () => Promise<Response>, verb: string): Promise<boolean> {
    setPending((ids) => [...ids, groupId]);
    setError(null);
    setMessage(null);
    needsLoginState.reset();
    let failure: string | null = null;
    try {
      const response = await request();
      if (response.ok || (verb === 'unshare' && response.status === 404)) {
        return true;
      }
      if (response.status === 401) {
        needsLoginState.markNeedsLogin();
        failure = '';
      } else {
        failure = await failureFromResponse(verb, 'this journey', response);
      }
    } catch {
      failure = describeFailure(verb, 'this journey');
    } finally {
      setPending((ids) => ids.filter((id) => id !== groupId));
    }
    if (failure) setError(failure);
    return false;
  }

  async function share(groupId: string): Promise<boolean> {
    const group = { id: groupId, name: nameOf(groupId) };
    setShared((current) => sortByName([...current.filter((g) => g.id !== groupId), group]));
    const ok = await run(
      groupId,
      () =>
        fetch(`/api/groups/${groupId}/journeys`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ journeyId }),
        }),
      'share',
    );
    if (ok) {
      setMessage(`Added to ${group.name}.`);
    } else {
      setShared((current) => current.filter((g) => g.id !== groupId));
    }
    return ok;
  }

  async function unshare(groupId: string): Promise<boolean> {
    const group = { id: groupId, name: nameOf(groupId) };
    setShared((current) => current.filter((g) => g.id !== groupId));
    const ok = await run(
      groupId,
      () => fetch(`/api/groups/${groupId}/journeys/${journeyId}`, { method: 'DELETE' }),
      'unshare',
    );
    if (ok) {
      setMessage(`Stopped sharing with ${group.name}.`);
    } else {
      setShared((current) => sortByName([...current.filter((g) => g.id !== groupId), group]));
    }
    return ok;
  }

  return {
    shared,
    available,
    allShared: groups.length > 0 && available.length === 0,
    pending,
    message,
    error,
    needsLogin: needsLoginState.needsLogin,
    share,
    unshare,
  };
}

/** The group half of the journey share popup, for a viewer in at least one
 * group (or with a journey still shared into one): "Shared with", one row per
 * group the journey is already in with an Unshare button, and "Share with",
 * a picker of only the groups it is not in. A journey in all of the viewer's
 * groups says so and has no picker.
 *
 * Sharing and unsharing act at once, like the neighbouring link buttons, and
 * both can be undone by the other, so neither asks first. Neither request is
 * best-effort: a failure puts the row back and says so. The outcome is
 * announced in a live region. */
export function JourneyGroupSection({ shares }: { shares: JourneyGroupShares }) {
  const [selected, setSelected] = useState<string | null>(null);
  const { shared, available, allShared, pending, message, error, needsLogin } = shares;

  if (shared.length === 0 && available.length === 0) {
    return null;
  }

  const selectedPending = selected !== null && pending.includes(selected);

  async function handleShare() {
    if (!selected) return;
    const groupId = selected;
    setSelected(null);
    await shares.share(groupId);
  }

  return (
    <Stack gap="xs">
      {shared.length > 0 && (
        <Stack gap="xs">
          <Title order={3} fz="sm">
            Shared with
          </Title>
          <List listStyleType="none" spacing="xs" aria-label="Groups this journey is shared with">
            {shared.map((group) => (
              <List.Item key={group.id} w="100%">
                <Group justify="space-between" gap="xs">
                  {/* "Unshare" goes below only when 8rem doesn't fit beside it. */}
                  <Group gap="xs" wrap="nowrap" miw={0} flex="1 1 8rem">
                    <Text truncate="end" fw={500}>
                      {group.name}
                    </Text>
                    <Badge variant="light" color="green" size="sm">
                      Shared
                    </Badge>
                  </Group>
                  <Button
                    variant="default"
                    size="sm"
                    mih={tokens.button.touch}
                    aria-label={`Unshare with ${group.name}`}
                    loading={pending.includes(group.id)}
                    onClick={() => void shares.unshare(group.id)}
                  >
                    Unshare
                  </Button>
                </Group>
              </List.Item>
            ))}
          </List>
        </Stack>
      )}
      {allShared && <Text c="dimmed">Shared with all your groups.</Text>}
      {available.length > 0 && (
        <Stack gap="xs">
          <Title order={3} fz="sm">
            Share with
          </Title>
          <Select
            label="Group"
            placeholder="Pick one"
            data={available.map((group) => ({ value: group.id, label: group.name }))}
            value={selected !== null && available.some((g) => g.id === selected) ? selected : null}
            onChange={setSelected}
          />
          <GatedButton
            onClick={() => void handleShare()}
            blockedReason={selected ? null : 'Choose a group first.'}
            busy={selectedPending}
          >
            Share
          </GatedButton>
        </Stack>
      )}
      <div role="status" aria-live="polite">
        {message && <Alert color="green">{message}</Alert>}
      </div>
      {error && (
        <Alert color="red" role="alert">
          {error}
        </Alert>
      )}
      {needsLogin && <LoginControl underline="always">Log in to share this journey</LoginControl>}
    </Stack>
  );
}
