import { notFound } from 'next/navigation';
import { Divider, Group, Stack, Text, Title } from '@mantine/core';
import { SectionTitle } from '@/components/SectionTitle';
import type { Metadata } from 'next';
import { ApiNotFoundError, getAllTocs, getIncident, getPreviewTocs, getStationName } from '@/lib/api';
import { forMetadata } from '@/lib/metadataPreview';
import { boundedTitle } from '@/lib/livePreview';
import { endedDescription, INCIDENT_ID, upcomingDescription, validityEndedDescription } from '@/lib/incidents';
import { sanitizeDescription } from '@/lib/sanitizeHtml';
import { IncidentStateBadge } from '@/components/IncidentStateBadge';
import { ShareButton } from '@/components/ShareButton';
import { TextLink } from '@/components/TextLink';
import { causeLabel } from '@/lib/incidentCause';
import { formatDateTime, TIMES_IN_UK_LOCAL_TIME } from '@/lib/dateFormat';
import { operatorLabel, tocNameLookup } from '@/lib/displayLabels';
import { stationLabel } from '@/lib/stationLabel';
import type { IncidentDetail, IncidentHistoryEntry, ValidityPeriod } from '@/lib/types';
import { pageMetadata, SITE_NAME } from '@/lib/pageMetadata';
import {
  incidentPreviewAlt,
  incidentPreviewCard,
  incidentPreviewDescription,
  incidentPreviewImage,
} from '@/lib/incidentPreview';
import { StateBadge } from '@/components/StateBadge';
import { DataCredits } from '@/components/DataCredits';

// Same rationale as every dynamic `[param]` route in this app: without
// this, `next build` may try to prerender against a database that only
// exists on the compose network at runtime. (Note: `/lines/[id]/page.tsx`
// and `/stations/[crs]/page.tsx` — the two structurally closest existing
// pages — do NOT declare this explicitly and still render dynamically, so
// this may be a no-op in practice; added anyway for explicitness, matching
// `/lines/[id]/history/page.tsx`'s and the dashboard's convention.)
export const revalidate = 0;

function formatValidityPeriod(period: ValidityPeriod): string {
  const from = formatDateTime(period.fromDate);
  return period.toDate ? `${from} – ${formatDateTime(period.toDate)}` : `${from} – ongoing`;
}

/** Which of a history entry's fields differ from the entry immediately
 * after it in the (newest-first) list — a short textual diff summary
 * rather than a full field dump every time, since most consecutive
 * snapshots differ in only one or two fields. `older` is `undefined` for
 * the oldest entry (nothing to diff against — it's the incident's
 * first-seen snapshot). */
function describeChanges(entry: IncidentHistoryEntry, older: IncidentHistoryEntry | undefined): string {
  if (!older) return 'First seen';
  const changes: string[] = [];
  if (entry.summary !== older.summary) changes.push('summary changed');
  if (entry.description !== older.description) changes.push('description changed');
  if (entry.priority !== older.priority) changes.push(`priority changed from ${older.priority} to ${entry.priority}`);
  if (JSON.stringify(entry.validityPeriods) !== JSON.stringify(older.validityPeriods)) changes.push('validity changed');
  if (entry.isPlanned !== older.isPlanned) changes.push(`isPlanned changed to ${entry.isPlanned}`);
  if (entry.isCleared !== older.isCleared) changes.push(`isCleared changed to ${entry.isCleared}`);
  return changes.length > 0 ? changes.join(', ') : 'Re-confirmed, no change';
}

/** Per-page Open Graph/Twitter/`<title>` metadata for a shared incident
 * link. Fetches the same `getIncident(id)` call the page component makes
 * -- `lib/api.ts` wraps it in React's `cache()`, so it is one network call
 * per request, same reasoning as the equivalent, more detailed comment on
 * `app/train/[uid]/[date]/page.tsx`'s `generateMetadata`. Same
 * `notFound()`-on-`ApiNotFoundError` handling as the page component. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  if (!INCIDENT_ID.test(id)) notFound();

  let incident: IncidentDetail;
  try {
    incident = await getIncident(id);
  } catch (err) {
    if (err instanceof ApiNotFoundError) {
      notFound();
    }
    throw err;
  }

  // The description names operators, not codes: the hour-long shared read
  // the preview image uses too, so it is almost never an api call at all.
  // Without the names it leaves the operators out.
  const operatorNames = tocNameLookup(await forMetadata(getPreviewTocs()).catch(() => []));
  const card = incidentPreviewCard(incident, { operatorNames, now: Date.now() });

  // One incident, gone within hours: worth following, not worth indexing.
  // Its preview image is its own (`card.png`), versioned by what it shows.
  return pageMetadata(boundedTitle(incident.summary, 'Incident'), incidentPreviewDescription(incident, operatorNames), {
    path: `/incidents/${encodeURIComponent(incident.incidentId)}`,
    noindex: true,
    image: incidentPreviewImage(incident, incidentPreviewAlt(card, SITE_NAME)),
  });
}

export default async function IncidentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!INCIDENT_ID.test(id)) notFound();

  let incident: IncidentDetail;
  try {
    incident = await getIncident(id);
  } catch (err) {
    if (err instanceof ApiNotFoundError) {
      notFound();
    }
    throw err;
  }

  // Both reference-data lookups are hour-cached (`getAllTocs`) or per-code
  // hour-cached (`getStationName`) -- see their own doc comments in
  // `lib/api.ts` -- and both degrade to the bare code on failure rather
  // than taking the whole page down, same posture as every other caller of
  // either (`app/lines/[id]/page.tsx`, `app/page.tsx`'s pinned-station
  // names). Fetched in parallel with each other; stations are also fetched
  // in parallel with one another, since a single incident can carry several.
  const [tocs, stationNames] = await Promise.all([
    getAllTocs().catch(() => []),
    Promise.all(incident.affectedStations.map((crs) => getStationName(crs).catch(() => null))),
  ]);
  const tocLookup = tocNameLookup(tocs);
  const stationNamesByCrs = new Map(incident.affectedStations.map((crs, i) => [crs, stationNames[i]]));
  const state = incident.state;
  const cause = causeLabel(incident.cause);

  return (
    <Stack p="lg" gap="md">
      {/* Without a back link the global nav is the only way out. This is the
          page most likely to be reached from a shared URL with no browser
          history to go back to. */}
      <TextLink href="/incidents" underline="always">
        Back to incidents
      </TextLink>

      {/* `size="h2"`: a Knowledgebase summary can run to ten words or more,
          and at full `h1` size it would push the badges off a phone's first
          screen. Never clamped: this page is where the whole title is
          read. The badges/share row is its own `Group` below, see that
          `Group`'s own comment for why. */}
      <Title order={1} size="h2">
        {incident.summary}
      </Title>

      {/* The title is its own element above rather than a child of this
          `Group`: sharing the `Group` made it wrap once the `h1` spanned
          the container, leaving the share `ActionIcon` alone on its own row.
          With the title out, this `justify="space-between"` reliably keeps the badges and the share button on one
          row instead of wrapping the button onto its own. */}
      <Group justify="space-between">
        <Group gap="sm">
          {incident.isPlanned && <StateBadge tone="planned">Planned work</StateBadge>}
          {/* The at-a-glance strip: the archive rows' own
              Active/Ended/Cleared badge, the same component, so a reader
              who has seen the archive recognises it immediately here. */}
          <IncidentStateBadge
            isCleared={incident.isCleared}
            sourceRemovedAt={incident.sourceRemovedAt}
            state={state}
            startsAt={incident.startsAt}
            validityEndedAt={incident.validityEndedAt}
          />
        </Group>
        <ShareButton />
      </Group>

      {/* Operators are otherwise discoverable only by reading the free-text
          description, though `incident.operators` is in the API response and
          rendered on every archive row. `operatorLabel` resolves each ATOC
          code through the same TOC-name lookup `app/lines/[id]/page.tsx`
          already uses, degrading to the bare code for one the reference
          table doesn't (yet) know. Hidden rather than rendered empty: an
          incident with no attributed operator has nothing honest to put
          here, matching `app/lines/[id]/page.tsx`'s identical convention
          for this same field. */}
      {incident.operators.length > 0 && (
        <Text c="dimmed">Operators: {incident.operators.map((code) => operatorLabel(code, tocLookup)).join(', ')}</Text>
      )}

      {cause && (
        <Stack gap={0}>
          <Text>Cause: {cause}</Text>
          <Text size="xs" c="dimmed">
            Worked out by software from National Rail&apos;s messages about this incident, so it can be wrong.
          </Text>
        </Stack>
      )}

      {/* `data-rich-text`: see the identical hook and full rationale on
          `components/DisruptionDetail.tsx`'s sanitized-HTML container. */}
      <div
        className="ds-measure"
        data-rich-text
        dangerouslySetInnerHTML={{ __html: sanitizeDescription(incident.description) }}
      />

      {incident.affectedStations.length > 0 && (
        <Stack gap={4}>
          {/* Labelled with names *and* codes, not just a bare CRS in a `title`
              tooltip nobody can see without hovering. `stationLabel` is the same "Name (CRS)"/bare-code
              fallback every other station reference on this app already
              uses. */}
          <SectionTitle>Affected stations</SectionTitle>
          {/* Dimmed text, not pills: stations an item affects
              are never badges. */}
          <Text c="dimmed">
            {incident.affectedStations.map((crs) => stationLabel(crs, stationNamesByCrs.get(crs))).join(', ')}
          </Text>
        </Stack>
      )}

      <Stack gap={4}>
        {/* a11y: "Validity"/"Currently affects"/"History" are real headings,
            not `Text fw={500}`, so the document outline is more than a lone
            `<h1>`. `SectionTitle` `h2`s at the app-wide section size. */}
        <SectionTitle>Validity</SectionTitle>
        {incident.validityPeriods.map((period, i) => (
          <Text key={i} size="sm" c="dimmed">
            {formatValidityPeriod(period)}
          </Text>
        ))}
      </Stack>

      <Divider />

      {/* A cleared incident with an "ongoing" validity period (common -- see
          the stale-incident spec) would still render "Currently affects" the
          way a live one does, which reads as a contradiction next to a
          "REAL-TIME" badge. Once cleared, this whole section says so instead
          of listing lines that are, definitionally, no longer "current". */}
      {/* An "Ended" incident (the Knowledgebase feed stopped listing it
          without clearing it) is no more "current" than a cleared one, so
          it gets the same treatment, with the words the badge carries. */}
      {state === 'cleared' ? (
        <Text size="sm" c="dimmed">
          This incident has been cleared.
        </Text>
      ) : state === 'ended' && incident.sourceRemovedAt ? (
        <Text size="sm" c="dimmed">
          {endedDescription(incident.sourceRemovedAt)}.
        </Text>
      ) : /* Still listed, but every validity window has finished, or none has
          started yet (2026-10-20): no line carries it now, so say why
          rather than "Not currently reported on any tracked line". */
      state === 'ended' ? (
        <Text size="sm" c="dimmed">
          {incident.validityEndedAt
            ? `${validityEndedDescription(incident.validityEndedAt)}.`
            : 'Its validity period has ended.'}
        </Text>
      ) : state === 'upcoming' ? (
        <Text size="sm" c="dimmed">
          {incident.startsAt ? `${upcomingDescription(incident.startsAt)}.` : 'Not in effect yet.'}
        </Text>
      ) : (
        <Stack gap={4}>
          <SectionTitle>Currently affects</SectionTitle>
          {incident.currentlyAffectsLines.length === 0 ? (
            <Text size="sm" c="dimmed">
              Not currently reported on any tracked line.
            </Text>
          ) : (
            <Group gap="md">
              {incident.currentlyAffectsLines.map((line) => (
                <TextLink key={line.id} href={`/lines/${line.id}`}>
                  {line.name}
                </TextLink>
              ))}
            </Group>
          )}
        </Stack>
      )}

      <Divider />

      <Stack gap="xs">
        <SectionTitle>History</SectionTitle>
        {/* History does not always have the first-seen snapshot: a freshly
            ingested incident can be caught between ingest and its first
            change. */}
        {incident.history.length === 0 ? (
          <Text size="sm" c="dimmed">
            No changes recorded since this incident was first seen.
          </Text>
        ) : (
          incident.history.map((entry, i) => (
            <Stack key={i} gap={2}>
              <Text size="sm">{formatDateTime(entry.recordedAt)}</Text>
              <Text size="sm" c="dimmed">
                {describeChanges(entry, incident.history[i + 1])}
              </Text>
            </Stack>
          ))
        )}
      </Stack>

      <Divider />

      <Stack gap={2}>
        <Text size="xs" c="dimmed">
          First seen: {formatDateTime(incident.firstSeenAt)}
        </Text>
        <Text size="xs" c="dimmed">
          Last updated from National Rail: {formatDateTime(incident.fetchedAt)}
        </Text>
        <Text size="xs" c="dimmed">
          {TIMES_IN_UK_LOCAL_TIME}
        </Text>
      </Stack>
      <DataCredits credits={['knowledgebase-incidents']} />
    </Stack>
  );
}
