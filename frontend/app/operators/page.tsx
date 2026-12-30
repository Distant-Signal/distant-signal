import { Stack, Text, Title } from '@mantine/core';
import type { Metadata } from 'next';
import { getAllOperators, getLineStatusForMode, getPreferences, getSessionOrLoggedOut } from '@/lib/api';
import { withStaleFallback } from '@/lib/liveDataCache';
import { OperatorStatusCard } from '@/components/OperatorStatusCard';
import { SearchableList } from '@/components/SearchableList';
import { DISPLAYED_MODES_PARAM } from '@/lib/modes';
import { severityRank } from '@/lib/severity';
import type { OperatorSummary, Preferences } from '@/lib/types';
import { OWN_PREVIEW_IMAGE, pageMetadata } from '@/lib/pageMetadata';
import { DataCredits } from '@/components/DataCredits';

export const revalidate = 0;

const METADATA_TITLE = 'Operators';
const METADATA_DESCRIPTION = "Every train operator, with its worst line status and today's delays and cancellations.";

export const metadata: Metadata = pageMetadata(METADATA_TITLE, METADATA_DESCRIPTION, {
  ...OWN_PREVIEW_IMAGE,
  path: '/operators',
});

// Fails closed to "nothing pinned" on a preferences-fetch failure, the
// exact shape a 401 already returns, same as app/lines/page.tsx's NO_PREFERENCES.
const NO_PREFERENCES: Preferences = {
  pinnedLines: [],
  pinnedStations: [],
  pinnedOperators: [],
  silentPinnedLines: [],
  bankHolidayDivision: null,
};

/** Worst-first, then alphabetical, the same sort `app/page.tsx`'s "Your Operators" section applies to the
 * caller's pinned subset. Kept as this page's own copy rather than a shared export, since `app/page.tsx`'s
 * version is typed against its own local sort callback shape and there is no third caller yet to justify
 * factoring one out. */
function worstFirst(operators: OperatorSummary[]): OperatorSummary[] {
  return [...operators].sort((a, b) => {
    const rankDiff = severityRank(b.worstSeverity) - severityRank(a.worstSeverity);
    return rankDiff !== 0 ? rankDiff : a.name.localeCompare(b.name);
  });
}

export default async function OperatorsPage({
  searchParams,
}: {
  /** `?q=`, "Find an operator". Optional: tests and the plain URL have none. */
  searchParams?: Promise<{ q?: string | string[] }>;
} = {}) {
  const { q } = (await searchParams) ?? {};
  const initialQuery = Array.isArray(q) ? q[0] : q;
  const [operators, reports, preferences, viewerIsAnonymous] = await Promise.all([
    withStaleFallback('allOperators', () => getAllOperators()),
    // Only for which lines have no trains today, which the summaries don't
    // say: without it the cards read as they would on any other day.
    withStaleFallback(`lineStatusForMode:${DISPLAYED_MODES_PARAM}`, () =>
      getLineStatusForMode(DISPLAYED_MODES_PARAM),
    ).catch(() => []),
    getPreferences().catch(() => NO_PREFERENCES),
    // `getSessionOrLoggedOut()` (`lib/api.ts`) already degrades a failed
    // check to the logged-out `SessionInfo` shape (logging it first) --
    // `!session.authenticated` on that result is `true`, so this needs no
    // `.catch()` of its own the way the old direct `getSession()` call did.
    getSessionOrLoggedOut().then((session) => !session.authenticated),
  ]);

  const pinnedSet = new Set(preferences.pinnedOperators);
  const sortedOperators = worstFirst(operators);

  return (
    <Stack p="lg" gap="xl">
      <Stack gap={4}>
        <Title order={1}>Operators</Title>
        {/* One-sentence description under the `<h1>`, as `/stations` has. Echoes this page's own
            `<meta description>` so the two can't drift apart. */}
        <Text c="dimmed">
          Each operator&apos;s worst line status and today&apos;s delays and cancellations, worst first.
        </Text>
      </Stack>
      {sortedOperators.length === 0 ? (
        <Text c="dimmed">No operator status data available right now.</Text>
      ) : (
        // "Find an operator" filters the cards in place: each card is
        // rendered here, on the server, and matched on name and code.
        <SearchableList
          searchLabel="Find an operator"
          noun={{ one: 'operator', other: 'operators' }}
          titlePrefix="Operators"
          initialQuery={initialQuery}
          layout="grid"
          items={sortedOperators.map((operator) => ({
            key: operator.code,
            text: `${operator.name} ${operator.code}`,
            node: (
              <OperatorStatusCard
                operator={operator}
                reports={reports}
                pinned={pinnedSet.has(operator.code)}
                needsAccountHint={viewerIsAnonymous}
              />
            ),
          }))}
        />
      )}
      <DataCredits credits={['national-rail', 'network-rail', 'tfl']} />
    </Stack>
  );
}
