import { Text, Title } from '@mantine/core';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ButtonLink } from '@/components/ButtonLink';
import { FinishLoggingOut } from '@/components/FinishLoggingOut';
import { PageColumn } from '@/components/PageColumn';
import { TextLink } from '@/components/TextLink';
import { getSessionIfKnown } from '@/lib/api';
import { LOGIN_PAGE_PATH } from '@/lib/loginHref';
import { LOGIN_SERVICE_PARAM } from '@/lib/loginServiceLogout';
import { pageMetadata } from '@/lib/pageMetadata';

// Session-dependent: never prerender (see app/page.tsx's own comment).
export const revalidate = 0;

export const metadata: Metadata = {
  ...pageMetadata('Logged out', 'You are logged out of Distant Signal in this browser.'),
  robots: { index: false },
};

/** Where logging out ends (`useLogout`). The login service sends the browser
 * here with `login-service=ended` once it has forgotten it, and the site comes
 * here by itself with `login-service=unreachable` when it doesn't answer. Any
 * other value claims nothing about the login service.
 *
 * Someone who is logged in (a log-out that failed, a bookmark, or Back after
 * logging in again) goes to the home page. If the session can't be checked
 * after a log-out that failed, the page doesn't say that it is over. */
export default async function LoggedOutPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const loginService = (await searchParams)[LOGIN_SERVICE_PARAM];
  const session = await getSessionIfKnown();
  if (session?.authenticated) redirect('/');

  const unreachable = loginService === 'unreachable';
  const loggedOut = session !== null || !unreachable;

  return (
    <PageColumn width="form">
      <Title order={1}>{loggedOut ? "You're logged out" : 'You may still be logged in'}</Title>
      {unreachable ? (
        <FinishLoggingOut loggedOut={loggedOut} />
      ) : (
        <>
          <Text>
            {loginService === 'ended'
              ? 'This browser is logged out of Distant Signal and of our login service.'
              : 'This browser is logged out of Distant Signal.'}{' '}
            Your other devices stay logged in, and apps you connected stay connected.
          </Text>
          <Text>
            On a shared computer, log out of Discord, Google or Microsoft here too, or the next person may get back into
            your account.
          </Text>
        </>
      )}
      <div>
        <ButtonLink href={LOGIN_PAGE_PATH} variant="default">
          Log in again
        </ButtonLink>
      </div>
      <TextLink href="/">Go to the home page</TextLink>
    </PageColumn>
  );
}
