import { Group, Stack, Text, Title } from '@mantine/core';
import { PageColumn } from '@/components/PageColumn';
import { TrackEmptyState } from '@/components/TrackEmptyState';
import { groupRoleLabel } from '@/lib/memberLabel';
import type { Metadata } from 'next';
import { getMyGroups } from '@/lib/api';
import { AutoOpenLoginPrompt } from '@/components/AutoOpenLoginPrompt';
import { LoginControl } from '@/components/LoginControl';
import { TextLink } from '@/components/TextLink';
import type { GroupSummary } from '@/lib/types';
import { pageMetadata } from '@/lib/pageMetadata';
import { ButtonLink } from '@/components/ButtonLink';
import { CardTitleLink, ClickableCard } from '@/components/ClickableCard';
import { StatusRow } from '@/components/StatusRow';

// See app/page.tsx's own `revalidate = 0` comment: no dynamic segment on
// this route, so without this Next.js tries to prerender it during `next
// build`, which fails since the `api` service only exists at runtime.
export const revalidate = 0;

/** Per-page Open Graph/Twitter/`<title>` metadata, in the same four-field
 * shape every detail page in this app already emits (see
 * `app/train/[uid]/[date]/page.tsx`'s `generateMetadata` for the canonical
 * version, and `app/page.tsx`'s own static export for why these top-level
 * pages spell it as a plain `export const metadata` instead). This route
 * takes no params of any kind, so a static export is the only shape that
 * makes sense here.
 *
 * Title matches the page's own `<h1>` ("Groups"), which is also this
 * route's nav label (`GROUPS_DESTINATION` in `lib/navLinks.ts`, rendered
 * in the account menu at `md` and up and in the nav drawer below it).
 *
 * The description is written for the reader who will actually see it.
 * Every consumer of this metadata is a link-unfurler bot, and none carry a
 * session cookie, so `getMyGroups()` 401s for them and the ONLY branch
 * they can render is the "Log in to see your groups." one -- the same
 * reasoning `app/page.tsx` spells out for its own anonymous-branch copy.
 * So this explains what a group IS and hedges the listing behind logging
 * in, rather than describing a list the recipient of the link will not
 * find on the page they land on.
 *
 * "tracked trains and custom lines" is both halves deliberately: a group
 * carries both (`app/groups/[id]/page.tsx` renders a shared-trains section
 * AND a "Shared custom lines" one, via `getGroupTrains`/
 * `getGroupCustomLines`), even though this list page's own empty-state
 * sentence happens to mention only trains. "your role in it" names the
 * second `Badge` on each row (`group.role`), alongside the member count
 * the first one carries. */
const METADATA_TITLE = 'Groups';
const METADATA_DESCRIPTION =
  'Share tracked trains and custom lines with other people. Log in to see your groups or create one.';

export const metadata: Metadata = pageMetadata(METADATA_TITLE, METADATA_DESCRIPTION);

/** `/groups` -- list of the current user's groups: name, member count,
 * role badge, "Create group" CTA (spec §6).
 *
 * The `form` width on both returns below: a list of short
 * name/badge rows stretching the full content
 * width reads as sparse rather than as a deliberate layout, the same
 * "measure" concern typography guidance raises for any list of short
 * lines. */
export default async function GroupsPage() {
  const groups = await getMyGroups();

  if (groups === null) {
    return (
      <PageColumn width="form">
        <Title order={1}>Groups</Title>
        {/* Server-rendered, same as the two already-correct routes
            (app/train/by-id/[trackingId]/page.tsx,
            app/groups/[id]/page.tsx): a link-unfurler bot or a
            pre-hydration visitor sees this sentence even though it can
            never run the client-only AutoOpenLoginPrompt modal below,
            which stays as progressive enhancement on top of it.

            A filled `LoginControl`, not an underlined text link -- the only action an anonymous
            visitor can take on this route had markedly less visual weight
            than the "Create group" `TextLink` an authenticated visitor sees
            in its place. */}
        <LoginControl variant="button" title="Log in (needs a Distant Signal account)">
          Log in to see your groups
        </LoginControl>
        <AutoOpenLoginPrompt>Log in to see your groups.</AutoOpenLoginPrompt>
      </PageColumn>
    );
  }

  return (
    <PageColumn width="form" gap="lg">
      <Group justify="space-between" align="baseline">
        <Title order={1}>Groups</Title>
        {/* The empty state below has its own, single
            "Create a group" call to action in the body -- a second,
            differently-styled link up here would duplicate it 40px away and
            (with nothing else in this row to balance `justify="space-between"`)
            float alone in the middle of the header on a wide viewport. This
            link earns its place once there are rows to scroll past. */}
        {groups.length > 0 && <TextLink href="/groups/new">Create group</TextLink>}
      </Group>
      {groups.length === 0 ? (
        <Stack gap="sm" align="flex-start">
          {/* Body colour, not `c="dimmed"` -- this sentence
              is the only guidance on the page, not metadata to be
              de-emphasised. "journeys and custom lines" matches this route's
              own `<meta description>` above (a group shares both). The second
              clause names the far more common way most people actually end
              up in a group: being invited. */}
          <Text>
            You&apos;re not in any groups yet. Create one to share journeys and custom lines with other people, or ask a
            group member to send you their invite link if you&apos;re joining an existing one.
          </Text>
          <ButtonLink href="/groups/new">Create a group</ButtonLink>
          <TrackEmptyState kind="groups_none" />
        </Stack>
      ) : (
        <Stack gap="xs">
          {groups.map((group) => (
            <GroupRow key={group.id} group={group} />
          ))}
        </Stack>
      )}
    </PageColumn>
  );
}

function GroupRow({ group }: { group: GroupSummary }) {
  // `ClickableCard`: the name is the link, stretched over
  // the card, with the clickable card's hover, press and focus states.
  // The member count and role are dimmed text, not badges: neither is a
  // state.
  return (
    <ClickableCard>
      <StatusRow
        title={
          <Text fw={500} className="ds-break-anywhere">
            <CardTitleLink href={`/groups/${group.id}`}>{group.name}</CardTitleLink>
          </Text>
        }
        trailing={
          <Group gap={6}>
            <Text size="sm" c="dimmed">
              {group.memberCount} member{group.memberCount === 1 ? '' : 's'}
            </Text>
            <Text size="sm" c="dimmed" aria-hidden>
              ·
            </Text>
            <Text size="sm" c="dimmed">
              {groupRoleLabel(group.role)}
            </Text>
          </Group>
        }
      />
    </ClickableCard>
  );
}
