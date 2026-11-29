'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { useNeedsLogin } from './useNeedsLogin';
import { LoginControl } from './LoginControl';
import { CopyableLink } from './CopyableLink';
import type { JourneyShareLink } from '@/lib/types';
import { readShareLinkBody } from '@/lib/freshLinkToken';
import { formatDate } from '@/lib/dateFormat';
import { describeFailure } from '@/lib/failure';
import { trackFeature } from '@/lib/usageAnalytics';

/** Opt-in usage counts (DS-190): the link was copied or shared. */
function trackShareLinkCopied() {
  trackFeature('share_link', 'copied');
}

/** The state and actions behind a journey's unlisted share link
 * (docs/superpowers/specs/2026-09-23-unlisted-links-design.md). Lives in
 * `ShareJourneyControl`, above the popup, so a freshly created link's token
 * (shown once: tokens are hashed at rest) survives the popup closing and
 * reopening.
 *
 * `shareLink`/`origin` are server-resolved props from
 * `app/journeys/[id]/page.tsx`, the way `GroupInviteLinkCard` receives its
 * `origin`: the first render happens on the server, so a link to a
 * different page can't fall back to a relative path. Journey share links
 * expire 30 days after creation; Extend pushes the SAME link's expiry out
 * another 30 days, where regenerating would break every copy recipients
 * already hold. */
export function useJourneyShareLink({
  journeyId,
  shareLink,
  origin,
}: {
  journeyId: string;
  shareLink: JourneyShareLink | null;
  origin: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const needsLoginState = useNeedsLogin();

  // Tokens are hashed at rest (L14): the server-rendered `shareLink` never
  // carries one, so a copyable URL exists only right after this session's
  // own Create/Regenerate, taken from the POST response.
  const [freshToken, setFreshToken] = useState<string | null>(null);
  const token = freshToken ?? shareLink?.token ?? null;
  const url = token ? `${origin}/journeys/shared/${token}` : null;
  const hasActiveLink = shareLink !== null || freshToken !== null;
  // Tracks the newest known expiry: a Create/Regenerate/Extend response
  // updates it immediately, ahead of `router.refresh()` re-rendering props.
  const [freshExpiresAt, setFreshExpiresAt] = useState<string | null>(null);
  const expiresAt = freshExpiresAt ?? shareLink?.expiresAt ?? null;

  async function createOrRegenerate() {
    setBusy(true);
    setError(null);
    needsLoginState.reset();
    try {
      const response = await fetch(`/api/Journeys/${journeyId}/share-link`, { method: 'POST' });
      if (!response.ok) {
        if (response.status === 401) {
          needsLoginState.markNeedsLogin();
        } else {
          setError(describeFailure('create', shareLink ? 'a new share link' : 'a share link', response.status));
        }
        setBusy(false);
        return;
      }
      const body = await readShareLinkBody(response);
      trackFeature('share_link', 'created');
      setFreshToken(body.token);
      setFreshExpiresAt(body.expiresAt);
      router.refresh();
      setBusy(false);
    } catch {
      setError(describeFailure('create', shareLink ? 'a new share link' : 'a share link'));
      setBusy(false);
    }
  }

  async function extend() {
    setBusy(true);
    setError(null);
    needsLoginState.reset();
    try {
      const response = await fetch(`/api/Journeys/${journeyId}/share-link/extend`, { method: 'POST' });
      if (!response.ok) {
        if (response.status === 401) {
          needsLoginState.markNeedsLogin();
        } else {
          setError(describeFailure('extend', 'the share link', response.status));
        }
        setBusy(false);
        return;
      }
      setFreshExpiresAt((await readShareLinkBody(response)).expiresAt);
      router.refresh();
      setBusy(false);
    } catch {
      setError(describeFailure('extend', 'the share link'));
      setBusy(false);
    }
  }

  async function revoke() {
    setBusy(true);
    setError(null);
    needsLoginState.reset();
    try {
      const response = await fetch(`/api/Journeys/${journeyId}/share-link`, { method: 'DELETE' });
      if (!response.ok) {
        if (response.status === 401) {
          needsLoginState.markNeedsLogin();
        } else {
          setError(describeFailure('revoke', 'the share link', response.status));
        }
        setBusy(false);
        return;
      }
      setFreshToken(null);
      setFreshExpiresAt(null);
      router.refresh();
      setBusy(false);
    } catch {
      setError(describeFailure('revoke', 'the share link'));
      setBusy(false);
    }
  }

  return {
    url,
    hasActiveLink,
    expiresAt,
    busy,
    error,
    needsLogin: needsLoginState.needsLogin,
    createOrRegenerate,
    extend,
    revoke,
  };
}

export type JourneyShareLinkState = ReturnType<typeof useJourneyShareLink>;

/** The link half of the journey share popup: the URL field with copy and
 * the system share action, the expiry, and Create / Extend / Regenerate /
 * Revoke. Creating a link stays an explicit step ("Create link"): anyone
 * who has it can view the journey, so opening the popup never makes one. */
export function JourneyLinkSection({ link }: { link: JourneyShareLinkState }) {
  const { url, hasActiveLink, expiresAt, busy, error, needsLogin } = link;
  return (
    <Stack gap="xs">
      <Title order={3} fz="sm">
        Link
      </Title>
      {url ? (
        <CopyableLink
          value={url}
          label="Journey link"
          hideLabel
          share
          shareTitle="View my journey on Distant Signal"
          onCopied={trackShareLinkCopied}
        />
      ) : hasActiveLink ? (
        <Text size="sm" c="dimmed">
          A share link is active, but for security it can&apos;t be shown again. Regenerate to get a new link to copy.
        </Text>
      ) : (
        <Text size="sm" c="dimmed">
          Anyone with the link can view this journey.
        </Text>
      )}
      {hasActiveLink && expiresAt && (
        <Text size="xs" c="dimmed">
          Expires {formatDate(expiresAt)}.
        </Text>
      )}
      {error && <Text c="var(--ds-color-error-text)">{error}</Text>}
      {needsLogin && <LoginControl underline="always">Log in to manage this journey&apos;s share link</LoginControl>}
      <Group gap="xs">
        {hasActiveLink ? (
          <>
            <Button variant="default" size="xs" onClick={link.createOrRegenerate} loading={busy}>
              Regenerate
            </Button>
            <Button variant="default" size="xs" onClick={link.extend} loading={busy}>
              Extend 30 days
            </Button>
            <Button variant="outline" color="red" size="xs" onClick={link.revoke} loading={busy}>
              Revoke
            </Button>
          </>
        ) : (
          <Button variant="default" size="xs" onClick={link.createOrRegenerate} loading={busy}>
            Create link
          </Button>
        )}
      </Group>
      {hasActiveLink && (
        <Text size="xs" c="dimmed">
          Anyone with this link can view this journey (read-only) without logging in, until it expires or you revoke it.
        </Text>
      )}
    </Stack>
  );
}
