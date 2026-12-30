'use client';

import { Suspense, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Button, Stack } from '@mantine/core';
import { tokens } from '@/lib/theme';
import { LOGIN_PAGE_PATH } from '@/lib/loginHref';
import { useLoginHref } from './useLoginHref';
import { TextLink } from './TextLink';
import { LoginConsentNote } from './LoginConsentNote';

type TextSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

/** The app's one login control: a link to `/account`, which logged out
 * says what an account gives you and which accounts work, and whose button
 * goes on to the login service (`LogInPrompt`). It carries a `return_to` for
 * the current page (`useLoginHref`), so `GET /auth/callback`
 * (`crates/api/src/routes/auth.rs`) sends the visitor back here.
 *
 * - `variant="link"` (the default) is a `TextLink`: "Log in to delete this
 *   ticket" under a failed action, or "Log in" in the nav bar.
 *   On the log-in page itself it is marked as the current page.
 * - `variant="button"` is a filled `Button` rendered as the same link, for
 *   a page whose one anonymous action is logging in (`/groups/join`,
 *   `/groups`), so it carries the weight the logged-in
 *   equivalent's button does. It keeps its natural width in any parent
 *   (`align="flex-start"`, not a full-column bar). It is followed by the LEG-1 consent note
 *   unless `consentNote={false}` (`LoginPromptModal` places its own).
 *
 * `prefetch={false}`: the nav's is on every page, and few visitors press
 * it, so a prefetch would cost a session check per anonymous page view.
 *
 * A Client Component because `useLoginHref` reads `usePathname()` and
 * `useSearchParams()`. The button variant isolates that read behind its
 * own `<Suspense>` so a statically prerendered page still builds (the
 * fallback is the same button, disabled). A URL fragment can't round-trip
 * through the OIDC redirect; that is a known limitation. */
export function LoginControl({
  children,
  variant = 'link',
  underline,
  size,
  title,
  consentNote = true,
}: {
  children: ReactNode;
  variant?: 'link' | 'button' | undefined;
  /** Link variant only: `TextLink`'s underline. */
  underline?: 'hover' | 'always' | undefined;
  /** Link variant only: `TextLink`'s text size. */
  size?: TextSize | undefined;
  /** Button variant only: a native tooltip, for a button whose own text
   * doesn't say it needs an account. */
  title?: string | undefined;
  /** Button variant only: render the LEG-1 consent note under it. */
  consentNote?: boolean | undefined;
}) {
  if (variant === 'link') {
    return (
      <LoginTextLink underline={underline} size={size}>
        {children}
      </LoginTextLink>
    );
  }
  const button = (
    <Suspense
      fallback={
        <Button disabled title={title} mih={tokens.button.touch}>
          {children}
        </Button>
      }
    >
      <LoginButtonLink title={title}>{children}</LoginButtonLink>
    </Suspense>
  );
  if (!consentNote) return button;
  return (
    <Stack gap={4} align="flex-start">
      {button}
      {/* LEG-1: renders nothing until the legal pages are published. */}
      <LoginConsentNote />
    </Stack>
  );
}

function LoginTextLink({
  children,
  underline,
  size,
}: {
  children: ReactNode;
  underline: 'hover' | 'always' | undefined;
  size: TextSize | undefined;
}) {
  const href = useLoginHref();
  const isCurrent = usePathname() === LOGIN_PAGE_PATH;
  return (
    <TextLink
      href={href}
      underline={underline}
      prefetch={false}
      size={size}
      ariaCurrent={isCurrent ? 'page' : undefined}
    >
      {children}
    </TextLink>
  );
}

function LoginButtonLink({ children, title }: { children: ReactNode; title: string | undefined }) {
  const href = useLoginHref();
  return (
    <Button component={Link} href={href} prefetch={false} title={title} mih={tokens.button.touch}>
      {children}
    </Button>
  );
}
