import { Title } from '@mantine/core';
import { PageColumn } from '@/components/PageColumn';
import { CustomLineForm } from '../CustomLineForm';
import type { Metadata } from 'next';
import { getSessionOrLoggedOut } from '@/lib/api';

// Reads the session per request; the `api` service isn't there at build time.
export const revalidate = 0;

export const metadata: Metadata = { title: 'New custom line', robots: { index: false } };

export default async function NewCustomLinePage() {
  const session = await getSessionOrLoggedOut();
  return (
    <PageColumn width="form">
      <Title order={1}>New custom line</Title>
      {/* The account-needed hint and the "what is a custom line" explanation live inside `CustomLineForm`,
            not here: this page and `[id]/edit/page.tsx` both mount the form directly under their `<h1>`, so
            one shared copy cannot drift apart. */}
      <CustomLineForm cancelHref="/lines" signedIn={session.authenticated} />
    </PageColumn>
  );
}
