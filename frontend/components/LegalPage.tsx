import { Alert, Stack, Text, Title } from '@mantine/core';
import { PageColumn } from './PageColumn';
import { SectionTitle } from './SectionTitle';
import { TextLink } from './TextLink';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { LEGAL_CONFIG, legalPagesMode } from '@/lib/legal';

/** The gate every legal page calls first: 404 while the pages are off
 * (the default), otherwise the mode to render in. */
export function requireLegalPages(): 'preview' | 'published' {
  const mode = legalPagesMode();
  if (mode === 'off') notFound();
  return mode;
}

/** Shared shell for the draft legal pages (`/privacy`, `/terms`,
 * `/cookies`, `/contact`). DRAFT: see `lib/legal.ts` -- operator and legal
 * review required before `LEGAL_PAGES_PUBLISHED` is turned on. */
export function LegalPage({ title, draft, children }: { title: string; draft: boolean; children: ReactNode }) {
  return (
    <PageColumn width="reading">
      <Title order={1}>{title}</Title>
      {draft && (
        <Alert color="orange" variant="light" title="Draft, not yet published" data-legal-draft>
          This page is a draft for review. It has not been checked by a lawyer, and values in double square brackets
          still need to be filled in.
        </Alert>
      )}
      <Text size="sm" c="dimmed">
        Last reviewed: {LEGAL_CONFIG.LAST_UPDATED}
      </Text>
      {children}
    </PageColumn>
  );
}

/** A titled section. `order={2}` so every page keeps a clean h1 > h2 > h3
 * outline (axe `heading-order`). */
export function LegalSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap="xs" component="section">
      <SectionTitle>{title}</SectionTitle>
      {children}
    </Stack>
  );
}

/** The contact email, or another `address`, as a mailto link with the
 * address visible as text.
 * A `TextLink` like the `/privacy`, `/contact` links in the same
 * paragraphs, so every link in legal body text looks the same. `subject`
 * fills in the message's subject line. `purpose` ("to send feedback") is
 * added to the name screen readers give the link, for a page that shows the
 * address twice. */
export function ContactEmail({
  address = LEGAL_CONFIG.CONTACT_EMAIL,
  subject,
  purpose,
}: {
  address?: string | undefined;
  subject?: string;
  purpose?: string;
}) {
  const query = subject === undefined ? '' : `?subject=${encodeURIComponent(subject)}`;
  return (
    <TextLink
      href={`mailto:${address}${query}`}
      underline="always"
      inline
      {...(purpose === undefined ? {} : { ariaLabel: `${address}, ${purpose}` })}
    >
      {address}
    </TextLink>
  );
}
