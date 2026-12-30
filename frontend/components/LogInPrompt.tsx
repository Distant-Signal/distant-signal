'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import Link from 'next/link';
import { Button, List, ListItem, Stack, Text } from '@mantine/core';
import {
  forgetLastLoginOption,
  lastLoginOption,
  loginButtonText,
  noteLoginOptionPressed,
  type RememberedOption,
} from '@/lib/lastLoginOption';
import { loginContinueHref } from '@/lib/loginHref';
import { PLAN_JOURNEY_HREF, PLAN_JOURNEY_LABEL } from '@/lib/navLinks';
import { tokens } from '@/lib/theme';
import { LoginConsentNote } from './LoginConsentNote';
import classes from './ProviderButton.module.css';
import { DiscordMark, GoogleMark, MicrosoftMark } from './ProviderMarks';
import { SectionTitle } from './SectionTitle';
import { TextLink } from './TextLink';

const PROVIDERS: readonly { option: RememberedOption; mark: ReactNode }[] = [
  { option: 'discord', mark: <DiscordMark /> },
  { option: 'google', mark: <GoogleMark /> },
  { option: 'microsoft', mark: <MicrosoftMark /> },
];

/** The advice above the buttons. The reminder appears only once the page's
 * scripts run, so `classes.advice` keeps room for the longest one from the
 * start: a button must not move under someone's finger. */
function advice(last: RememberedOption | null): string {
  const first = last === null ? 'Use the same one each time.' : `You pressed "${loginButtonText(last)}" last time.`;
  return `${first} A different one starts a separate account. We don't keep your email address.`;
}

/** Nothing changes the last option while this page is open. */
const neverChanges = () => () => undefined;

/** The buttons' width where there is room for it; narrower columns fill. */
const PROVIDER_BUTTON_WIDTH = 320;

/** What a logged-out visitor sees at `/account` under its title, where every "Log in"
 * control leads: which accounts work, a button for each, then what an account
 * gives you and what works without one. The buttons come before the lists,
 * so someone who has logged in before needn't scroll for it.
 *
 * The accounts named are the ones the login service offers and the privacy
 * notice describes (`app/privacy/page.tsx`, "Logging in"): change them
 * together.
 *
 * `prefetch={false}` is required: a button's href is not a page but the
 * api's login handler, which writes a `login_state` row and cookie, so a
 * viewport prefetch would start a login nobody asked for. */
export function LogInPrompt({ returnTo }: { returnTo: string }) {
  // The server can't know it, so the HTML has the ordinary advice.
  const last = useSyncExternalStore(neverChanges, lastLoginOption, () => null);
  return (
    <>
      <Stack gap="xs" align="flex-start">
        <Text>
          Use a Discord, Google or personal Microsoft account. If you&apos;re new, that creates your Distant Signal
          account, with no new password to remember.
        </Text>
        <Text size="sm" c="dimmed" className={classes.advice} data-longest={advice('microsoft')}>
          <span>{advice(last)}</span>
        </Text>
        <Stack gap="xs" w="100%" maw={PROVIDER_BUTTON_WIDTH}>
          {PROVIDERS.map(({ option, mark }) => (
            <Button
              key={option}
              component={Link}
              href={loginContinueHref(returnTo, option)}
              prefetch={false}
              onClick={() => noteLoginOptionPressed(option)}
              fullWidth
              justify="flex-start"
              mih={tokens.button.touch}
              variant="default"
              className={classes.button}
              leftSection={<span className={classes.mark}>{mark}</span>}
            >
              {loginButtonText(option)}
            </Button>
          ))}
        </Stack>
        {/* LEG-1: renders nothing until the legal pages are published. */}
        <LoginConsentNote />
        {/* The login service's own name for that button. */}
        <Text size="sm" c="dimmed">
          The other option, Staff sign-in, is for our staff and people we have invited.
        </Text>
        <Button
          component={Link}
          href={loginContinueHref(returnTo, 'staff')}
          prefetch={false}
          onClick={forgetLastLoginOption}
          mih={tokens.button.touch}
          variant="default"
        >
          {loginButtonText('staff')}
        </Button>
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
    </>
  );
}
