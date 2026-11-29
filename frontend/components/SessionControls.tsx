'use client';

import { Button, Card, Stack, Text } from '@mantine/core';
import { ConfirmActionButton } from './ConfirmActionButton';
import { SectionTitle } from './SectionTitle';
import { useLogoutOtherSessions } from './useLogoutOtherSessions';
import { finishLogoutEverywhere, requestLogoutEverywhere } from '@/lib/logoutEverywhere';

/** The log out options beyond the account menu's one "Log out", on the
 * "Account and data" page: end the other sessions, log out everywhere and
 * revoke every personal API token. They moved here from `AccountMenu` so the
 * menu keeps a single way to log out; each runs the same request, with the
 * same confirmation, as it did there. */
export function SessionControls({
  canRevokeTokens,
  canLogOutEverywhere,
}: {
  /** The session says personal API tokens are on. */
  canRevokeTokens: boolean;
  /** The session says the api offers "Log out everywhere". */
  canLogOutEverywhere: boolean;
}) {
  const { logoutOtherSessions, loggingOut, error } = useLogoutOtherSessions();

  return (
    <Card withBorder component="section" aria-labelledby="sessions-heading">
      <Stack gap="md" align="flex-start">
        <SectionTitle id="sessions-heading">Logging out of other devices</SectionTitle>

        <Stack gap="sm" align="flex-start">
          <Text>
            Log out other sessions ends every login on your other devices and browsers, such as a lost phone or a shared
            computer. You stay logged in here.
          </Text>
          <Button variant="default" size="xs" onClick={logoutOtherSessions} loading={loggingOut}>
            Log out other sessions
          </Button>
          {error && (
            <Text c="var(--ds-color-error-text)" role="alert">
              Couldn&apos;t log out other sessions. Try again.
            </Text>
          )}
        </Stack>

        {canLogOutEverywhere && (
          <Stack gap="sm" align="flex-start">
            <Text>
              Log out everywhere ends every login on every device, this one included, and the login session on this
              browser.
            </Text>
            <ConfirmActionButton
              label="Log out everywhere"
              actionName="log out everywhere"
              title="Log out everywhere?"
              request={requestLogoutEverywhere}
              onSuccess={(router, response) => finishLogoutEverywhere(() => router.refresh(), response)}
              failure={['log out', 'everywhere']}
              unauthorizedMessage="You're already logged out."
            >
              This logs you out of Distant Signal on every device and ends the login session on this browser. Apps you
              connected, such as an assistant, may need to be connected again.
            </ConfirmActionButton>
          </Stack>
        )}

        {canRevokeTokens && (
          <Stack gap="sm" align="flex-start">
            <Text>
              Revoke all API tokens stops every personal API token you created from working. Logging out does not end
              them, and ending them does not log you out.
            </Text>
            <ConfirmActionButton
              label="Revoke all API tokens"
              actionName="revoke all API tokens"
              title="Revoke all your API tokens?"
              request={() => fetch('/api/account/personal-tokens', { method: 'DELETE' })}
              failure={['revoke', 'your tokens']}
              loginPrompt="Log in to revoke them"
            >
              Every personal API token you created will stop working straight away. Your logins are not affected.
            </ConfirmActionButton>
          </Stack>
        )}
      </Stack>
    </Card>
  );
}
