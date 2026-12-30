import { Text, Title } from '@mantine/core';
import { PageColumn } from '@/components/PageColumn';
import type { Metadata } from 'next';
import { DataCredits, TRAIN_CREDITS } from '@/components/DataCredits';
import { RegularJourneyForm } from '@/components/RegularJourneyForm';
import { TextLink } from '@/components/TextLink';
import { getPlannerOperators, getSessionOrLoggedOut } from '@/lib/api';
import { REGULAR_JOURNEYS_HREF } from '@/lib/regularJourneys';

export const metadata: Metadata = { title: 'New regular journey', robots: { index: false } };

/** `/journeys/regular/new` (regular journeys design §4.4): a regular
 * journey from scratch, or from Plan a journey's "Make this a regular
 * journey" with its route and train filled in. Planning needs no account;
 * saving asks to log in. Every few weeks and chosen dates are offered
 * once the api has them on (`regularJourneyRecurrenceEnabled`), and a
 * different time on some days once it has that on
 * (`regularJourneyDayOverridesEnabled`). */
export default async function NewRegularJourneyPage() {
  const [session, operators] = await Promise.all([getSessionOrLoggedOut(), getPlannerOperators().catch(() => null)]);
  return (
    <PageColumn width="form">
      <TextLink href={REGULAR_JOURNEYS_HREF} underline="always">
        Back to regular journeys
      </TextLink>
      <Title order={1}>New regular journey</Title>
      <Text c="dimmed">A journey you make often. We add it to your journeys the evening before each day it runs.</Text>
      <RegularJourneyForm
        recurrenceEnabled={session.regularJourneyRecurrenceEnabled}
        dayOverridesEnabled={session.regularJourneyDayOverridesEnabled}
        operatorCatalogue={operators}
      />
      <DataCredits credits={TRAIN_CREDITS} />
    </PageColumn>
  );
}
