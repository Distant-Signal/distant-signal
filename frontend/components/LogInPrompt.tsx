'use client';

import Link from 'next/link';
import { Button, List, ListItem, Stack, Text, Title } from '@mantine/core';
import { loginContinueHref } from '@/lib/loginHref';
import { PLAN_JOURNEY_HREF, PLAN_JOURNEY_LABEL } from '@/lib/navLinks';
import { tokens } from '@/lib/theme';
import { LoginConsentNote } from './LoginConsentNote';
import { LoginFailedNotice } from './LoginFailedNotice';
import { PageColumn } from './PageColumn';
import { SectionTitle } from './SectionTitle';
import { TextLink } from './TextLink';

/** What a logged-out visitor sees at `/account`, where every "Log in"
 * control leads: which accounts work, the way on, then what an account
 * gives you and what works without one. The button comes before the lists,
 * so someone who has logged in before needn't scroll for it.
 *
 * The accounts named are the ones the login service offers and the privacy
 * notice describes (`app/privacy/page.tsx`, "Logging in"): change them
 * together.
 *
 * `prefetch={false}` is required: the button's href is not a page but the
 * api's login handler, which writes a `login_state` row and cookie, so a
 * viewport prefetch would start a login nobody asked for. */
export function LogInPrompt({ returnTo, loginFailed }: { returnTo: string; loginFailed: boolean }) {
  return (
    <PageColumn width="form" gap="lg">
      <Title order={1}>Log in or sign up</Title>
      <LoginFailedNotice failed={loginFailed} />
      <Stack gap="xs" align="flex-start">
        <Text>
          Use a Discord, Google or personal Microsoft account. You choose which on the next screen. If you&apos;re new,
          that creates your Distant Signal account, with no new password to remember.
        </Text>
        <Button component={Link} href={loginContinueHref(returnTo)} prefetch={false} mih={tokens.button.touch}>
          Continue to log in
        </Button>
        {/* LEG-1: renders nothing until the legal pages are published. */}
        <LoginConsentNote />
        <Text size="sm" c="dimmed">
          Use the same one each time. A different one starts a separate account. We don&apos;t keep your email address.
        </Text>
      </Stack>

      <Stack gap="xs" component="section" aria-labelledby="with-account-heading">
        <SectionTitle id="with-account-heading">With an account</SectionTitle>
        <List spacing={4}>
          <ListItem>Track trains and journeys, with live delays and connection warnings.</ListItem>
          <ListItem>Get notifications about your trains and pinned lines.</ListItem>
          <ListItem>See what you might get back through Delay Repay.</ListItem>
          <ListItem>Pin lines and stations to your home page.</ListItem>
          <ListItem>Share journeys with a group.</ListItem>
        </List>
      </Stack>

      <Stack gap="xs" component="section" aria-labelledby="without-account-heading">
        <SectionTitle id="without-account-heading">Without one</SectionTitle>
        <List spacing={4}>
          <ListItem>Check lines, stations and incidents.</ListItem>
          <ListItem>Look up a train and see how it is running.</ListItem>
          <ListItem>
            <TextLink href={PLAN_JOURNEY_HREF} underline="always" inline>
              {PLAN_JOURNEY_LABEL}
            </TextLink>
            .
          </ListItem>
          <ListItem>Open a journey someone has shared with you by link.</ListItem>
        </List>
      </Stack>

      <Text size="sm" c="dimmed">
        Already have an account? Log in to download your data or delete it.
      </Text>
    </PageColumn>
  );
}
