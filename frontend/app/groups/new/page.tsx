import { Text, Title } from '@mantine/core';
import { PageColumn } from '@/components/PageColumn';
import { CreateGroupForm } from '@/components/CreateGroupForm';
import type { Metadata } from 'next';

// The page says what happens after "Create group": CreateGroupForm.tsx
// immediately rotates the new group's first invite link (spec §6) before
// navigating to the detail page where GroupInviteLinkCard shows it.
export const metadata: Metadata = { title: 'Create a group', robots: { index: false } };

export default function NewGroupPage() {
  return (
    <PageColumn width="form">
      <Title order={1}>Create a group</Title>
      <Text c="dimmed">You&apos;ll get an invite link to share as soon as it&apos;s created.</Text>
      <CreateGroupForm />
    </PageColumn>
  );
}
