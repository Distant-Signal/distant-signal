import { Alert, Button, Card, Stack, Text, Title } from '@mantine/core';
import { PageColumn } from '@/components/PageColumn';
import { SectionTitle } from '@/components/SectionTitle';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getSessionIfKnown } from '@/lib/api';
import type { SessionInfo } from '@/lib/types';
import { LogInPrompt } from '@/components/LogInPrompt';
import { LoginFailedNotice } from '@/components/LoginFailedNotice';
import { DeleteAccountButton } from '@/components/DeleteAccountButton';
import { SessionControls } from '@/components/SessionControls';
import { ButtonLink } from '@/components/ButtonLink';
import { LOGIN_PAGE_PATH, loginPageHref, safeReturnTo } from '@/lib/loginHref';
import { tokens } from '@/lib/theme';
import { pageMetadata } from '@/lib/pageMetadata';

// Session-dependent: never prerender (see app/page.tsx's own comment).
export const revalidate = 0;

const METADATA_TITLE = 'Account & data';
const METADATA_DESCRIPTION = 'Download the personal data Distant Signal holds about you, or delete your account.';

const LOGIN_TITLE = 'Log in or sign up';
const LOGIN_DESCRIPTION =
  'What a Distant Signal account gives you, what works without one and which accounts you can use.';

export async function generateMetadata(): Promise<Metadata> {
  const session = await getSessionIfKnown();
  return session?.authenticated === false
    ? pageMetadata(LOGIN_TITLE, LOGIN_DESCRIPTION)
    : pageMetadata(METADATA_TITLE, METADATA_DESCRIPTION);
}

/** `/account` -- the visitor's data rights in one place (UK legal audit
 * LEG-4/LEG-5): download everything held about them as JSON
 * (`GET /api/account/export`, UK GDPR Arts. 15 and 20), and delete the
 * account (`DeleteAccountButton`, Art. 17). The retention sentence mirrors
 * the api's default `PAST_TRAVEL_RETENTION_DAYS` (548 days, 18 months)
 * and the backup retention (up to 14 days); see docs/personal-data-retention.md.
 *
 * Logged out, it is where every "Log in" control leads (`LogInPrompt`), with
 * the page to come back to in `return_to`. When the session check fails it
 * says so instead. */
export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ return_to?: string | string[]; login?: string | string[] }>;
}) {
  const session = await getSessionIfKnown();

  const { return_to, login } = await searchParams;
  const returnTo = safeReturnTo(return_to);
  // Logged in already, in another tab say: on to where the link was going.
  if (session?.authenticated && returnTo !== null) redirect(returnTo);

  // One shell for every answer: the 30-second refresh can change the answer,
  // and `LoginFailedNotice` keeps its notice only while it stays in place.
  return (
    <PageColumn width="form" gap="lg">
      <Title order={1}>{session?.authenticated === false ? LOGIN_TITLE : METADATA_TITLE}</Title>
      {/* Logged in too: "Delete my account" asks for a new login first. */}
      <LoginFailedNotice failed={login === 'failed'} />
      {session === null ? (
        <CheckFailed returnTo={returnTo} />
      ) : session.authenticated ? (
        <AccountSections session={session} />
      ) : (
        <LogInPrompt returnTo={returnTo ?? LOGIN_PAGE_PATH} />
      )}
    </PageColumn>
  );
}

/** Neither sent on nor asked to log in: a login may just have worked. The
 * 30-second refresh checks again too, and goes on once it can. */
function CheckFailed({ returnTo }: { returnTo: string | null }) {
  return (
    <Alert color="red">
      <Stack gap="sm" align="flex-start">
        <Text size="sm">Couldn&apos;t check whether you&apos;re logged in. Try again.</Text>
        {/* A plain link: a full load, whatever the router has kept. */}
        <Button
          component="a"
          href={returnTo === null ? LOGIN_PAGE_PATH : loginPageHref(returnTo)}
          variant="default"
          mih={tokens.button.touch}
        >
          Try again
        </Button>
      </Stack>
    </Alert>
  );
}

function AccountSections({ session }: { session: SessionInfo }) {
  return (
    <>
      <Card withBorder component="section" aria-labelledby="download-heading">
        <Stack gap="sm" align="flex-start">
          <SectionTitle id="download-heading">Download my data</SectionTitle>
          <Text>
            A JSON file of everything Distant Signal holds about you: your account details, tracked trains, tickets,
            journeys, regular journeys, time away, pins, custom lines, groups, share links, notification subscriptions
            and sessions.
          </Text>
          <Button component="a" href="/api/account/export" download variant="light">
            Download my data
          </Button>
        </Stack>
      </Card>

      <Card withBorder component="section" aria-labelledby="connected-apps-heading">
        <Stack gap="sm" align="flex-start">
          <SectionTitle id="connected-apps-heading">Connected apps</SectionTitle>
          <Text>See the apps that can work with your journeys, such as an assistant, and disconnect them.</Text>
          <ButtonLink href="/account/connected-apps" variant="light">
            Open Connected apps
          </ButtonLink>
        </Stack>
      </Card>

      <SessionControls
        canRevokeTokens={session.personalTokensEnabled}
        canLogOutEverywhere={session.logoutEverywhereEnabled}
      />

      <Card withBorder component="section" aria-labelledby="login-methods-heading">
        <Stack gap="xs">
          <SectionTitle id="login-methods-heading">Logging in another way</SectionTitle>
          <Text size="sm">
            This account belongs to the way you logged in. Logging in a different way starts a separate account with no
            journeys.
          </Text>
        </Stack>
      </Card>

      <Card withBorder component="section" aria-labelledby="retention-heading">
        <Stack gap="xs">
          <SectionTitle id="retention-heading">How long we keep it</SectionTitle>
          <Text size="sm">
            Tracked trains, tickets and journeys are deleted automatically 18 months after the day of travel. Regular
            journeys, groups, pins and custom lines are kept until you delete them or your account.
          </Text>
          <Text size="sm">
            Database backups are encrypted, and anything deleted can stay in them for up to 14 days.
          </Text>
        </Stack>
      </Card>

      <Card withBorder component="section" aria-labelledby="delete-heading">
        <Stack gap="sm" align="flex-start">
          <SectionTitle id="delete-heading">Delete my account</SectionTitle>
          <Text>
            Deletes your account and all of the data above straight away. You&apos;ll be asked to confirm first.
          </Text>
          <DeleteAccountButton />
        </Stack>
      </Card>
    </>
  );
}
