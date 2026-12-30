'use client';

import { useState } from 'react';
import { Alert, Button, Stack, Text } from '@mantine/core';
import { describeFailure } from '@/lib/failure';
import { leaveLoggedOut, LOGGED_OUT_PATH, requestLogout } from '@/lib/loginServiceLogout';
import { tokens } from '@/lib/theme';

/** `/logged-out` when the login service didn't answer: the person is logged
 * out here, but the next one at this computer could still get in. Without
 * `loggedOut` even that isn't known, because we couldn't check the session.
 * Trying again repeats the log-out request, which needs no session. */
export function FinishLoggingOut({ loggedOut }: { loggedOut: boolean }) {
  const [trying, setTrying] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function tryAgain() {
    setTrying(true);
    setFailure(null);
    const next = await requestLogout();
    if (next.kind === 'go') {
      leaveLoggedOut(next.url);
      return;
    }
    if (next.kind === 'none') {
      leaveLoggedOut(LOGGED_OUT_PATH);
      return;
    }
    setTrying(false);
    setFailure(
      next.kind === 'failed'
        ? describeFailure('finish', 'logging out', next.status)
        : describeFailure('reach', 'our login service'),
    );
  }

  return (
    <Alert
      color="yellow"
      title={loggedOut ? 'Our login service may still remember you' : "We couldn't check that you're logged out"}
    >
      <Stack gap="sm" align="flex-start">
        <Text size="sm">
          {loggedOut
            ? "This browser is logged out of Distant Signal, but we couldn't reach our login service. Until it forgets this browser, someone else using it could get back into your account."
            : 'Until this browser is logged out of Distant Signal, someone else using it could get into your account.'}
        </Text>
        <Text size="sm">
          On a shared computer, try again, or delete this browser&apos;s cookies before you leave it.
        </Text>
        <Button onClick={tryAgain} loading={trying} mih={tokens.button.touch}>
          Try again
        </Button>
        {failure !== null && (
          <Text size="sm" c="var(--ds-color-error-text)" role="alert">
            {failure}
          </Text>
        )}
      </Stack>
    </Alert>
  );
}
