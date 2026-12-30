import { Group, Stack, Text, Title } from '@mantine/core';
import { PageColumn } from '@/components/PageColumn';
import { notFound, redirect } from 'next/navigation';
import { getJourneyTemplate, getSessionOrLoggedOut, ApiNotFoundError, ApiUnauthorizedError } from '@/lib/api';
import { DeleteJourneyTemplateButton } from '@/components/DeleteJourneyTemplateButton';
import { EditJourneyTemplateForm } from '@/components/EditJourneyTemplateForm';
import { LoginControl } from '@/components/LoginControl';
import { PauseRegularJourneyButton } from '@/components/PauseRegularJourneyButton';
import { PauseUntilButton } from '@/components/PauseUntilButton';
import { RunTemplateNowButton } from '@/components/RunTemplateNowButton';
import { SkipNextButton } from '@/components/SkipNextButton';
import { TextLink } from '@/components/TextLink';
import { UpcomingDatesStrip } from '@/components/UpcomingDatesStrip';
import { formatDate } from '@/lib/dateFormat';
import { journeyDisplayName, journeyNameInputFromLegs } from '@/lib/journeyName';
import { REGULAR_JOURNEYS_HREF, regularJourneyHref, targetLabel, usualTrainSummary } from '@/lib/regularJourneys';
import { isLegacyId, isPublicTemplateId, optionalTemplateRef, templateRef } from '@/lib/publicId';
import { weekdayPlural } from '@/lib/templateRecurrence';
import { runsByItself } from '@/lib/templateRecurrence';
import type { JourneyTemplateDetail } from '@/lib/types';
import { dueDates } from '@/lib/upcomingDates';
import type { Metadata } from 'next';

export const revalidate = 0;

export const metadata: Metadata = { title: 'Regular journey', robots: { index: false } };

/** A regular journey's name: its own, else "Woking to London Waterloo,
 * leave after 07:45" for one with a target, else its legs' route. */
function title(template: JourneyTemplateDetail): string {
  if (template.customName?.trim()) return template.customName.trim();
  if (template.target && template.originCrs && template.destinationCrs) {
    return `${template.originName ?? template.originCrs} to ${template.destinationName ?? template.destinationCrs}, ${targetLabel(template.target)}`;
  }
  return journeyDisplayName(journeyNameInputFromLegs(null, template.legs));
}

/** `/journeys/regular/[id]` (`/journeys/templates/[id]` redirects here):
 * a regular journey's page, for its owner only (`GET /JourneyTemplates/{id}`
 * 404s for anyone else). Its next date, the usual train and the return
 * journey, then "Skip next", "Pause", "Add a date", "Delete regular
 * journey" and the editor. */
export default async function RegularJourneyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!isLegacyId(id) && !isPublicTemplateId(id)) {
    notFound();
  }

  let template;
  try {
    template = await getJourneyTemplate(id);
  } catch (err) {
    if (err instanceof ApiNotFoundError) {
      notFound();
    }
    if (err instanceof ApiUnauthorizedError) {
      return (
        <PageColumn width="form">
          <Title order={1}>Log in to see this regular journey</Title>
          <LoginControl underline="always">Log in to view this regular journey</LoginControl>
        </PageColumn>
      );
    }
    throw err;
  }

  // An old numeric link follows to the opaque one, as a journey's does.
  if (isLegacyId(id) && template.publicId) {
    redirect(regularJourneyHref(template.publicId));
  }
  const ref = templateRef(template);
  const pairedRef = optionalTemplateRef(template.pairedTemplatePublicId, template.pairedTemplateId);

  // Whether "Add a date" can keep a later date for the evening before
  // (R2's extra dates, `regularJourneyRecurrenceEnabled`).
  const session = await getSessionOrLoggedOut();
  const paired = pairedRef !== null;
  const recurring = runsByItself(template);
  const names = new Map<string, string>();
  if (template.originCrs && template.originName) names.set(template.originCrs, template.originName);
  if (template.destinationCrs && template.destinationName) names.set(template.destinationCrs, template.destinationName);
  const usual = usualTrainSummary(template.usualItinerary, (code) => names.get(code));
  // A different time on some days (R3): each weekday's target and train.
  const otherTimes = template.dayOverrides.map((item) => ({
    weekday: item.weekday,
    target: targetLabel(item.target),
    usual: usualTrainSummary(item.usualItinerary, (code) => names.get(code)),
  }));
  return (
    <PageColumn width="form">
      <TextLink href={REGULAR_JOURNEYS_HREF} underline="always">
        Back to regular journeys
      </TextLink>
      <Group justify="space-between" align="baseline">
        <Title order={1}>{title(template)}</Title>
        <Group gap="xs">
          <RunTemplateNowButton templateId={ref} keepLaterDates={session.regularJourneyRecurrenceEnabled} />
          <DeleteJourneyTemplateButton templateId={ref} />
        </Group>
      </Group>
      {(recurring || usual || paired || otherTimes.length > 0) && (
        <Stack gap={4}>
          {recurring && (
            <Text size="sm">
              {!template.active
                ? 'Paused.'
                : template.nextDate
                  ? `Next: ${formatDate(`${template.nextDate}T12:00:00Z`)}`
                  : 'No more dates.'}
            </Text>
          )}
          {usual && <Text size="sm">Your usual train: {usual}</Text>}
          {otherTimes.map((item) => (
            <Text key={item.weekday} size="sm" data-day-override>
              {weekdayPlural(item.weekday)}: {item.target}
              {item.usual && `. Your usual train: ${item.usual}`}
            </Text>
          ))}
          {pairedRef !== null && <TextLink href={regularJourneyHref(pairedRef)}>The return journey</TextLink>}
          {recurring && template.active && (
            <UpcomingDatesStrip templateId={ref} pairedTemplateId={pairedRef} upcoming={template.upcomingDates} />
          )}
          {recurring && (
            <Group gap="xs" mt={4}>
              {template.active && template.nextDate && (
                <SkipNextButton
                  templateId={ref}
                  date={template.nextDate}
                  dates={dueDates(template.upcomingDates)}
                  paired={paired}
                  keepUndo
                />
              )}
              {template.active && (
                <PauseUntilButton templateId={ref} pausedUntil={template.pausedUntil} paired={paired} />
              )}
              <PauseRegularJourneyButton templateId={ref} active={template.active} paired={paired} />
            </Group>
          )}
        </Stack>
      )}
      <EditJourneyTemplateForm template={template} />
    </PageColumn>
  );
}
