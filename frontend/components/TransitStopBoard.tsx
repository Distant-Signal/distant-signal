import { Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import { SectionTitle } from '@/components/SectionTitle';
import { ServiceListNotice, ServiceRowList } from '@/components/ServiceRow';
import { TextLink } from '@/components/TextLink';
import { formatDate } from '@/lib/dateFormat';
import { departureClock, SCHEDULED_CAPTION } from '@/lib/transit';
import type { TransitBoard, TransitDeparture } from '@/lib/types';
import classes from './ServiceRow.module.css';

/** A tram stop's scheduled departures (`GET .../stops/{stop}/departures`),
 * laid out like the line pages' service rows: time, destination and, on a
 * second line, the line and platform. Never live: every board says so, and
 * a row has no status, delay or cancellation (transit spec §2). A
 * replacement bus is labelled as one (Q3).
 *
 * `laterHref` is the next page's address (the board's `nextCursor`), as a
 * plain link: the page is server-rendered and needs no JavaScript.
 *
 * `night` is the last departures of the same evening, after midnight, which
 * the api lists under the next date. `missing` says the timetable has
 * nothing from this stop that day: the operator's data leaves out some days
 * its trams run, so the page never calls it a day without them. */
export function TransitStopBoard({
  board,
  laterHref,
  night,
  missing,
}: {
  board: TransitBoard;
  laterHref: string | null;
  night?: { date: string; departures: TransitDeparture[] } | null;
  missing?: { networkName: string } | null;
}) {
  const nothingListed = board.departures.length === 0;
  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">
        {SCHEDULED_CAPTION}
      </Text>
      {board.outsideHorizon ? (
        <ServiceListNotice>The timetable for this date isn&apos;t published yet.</ServiceListNotice>
      ) : (
        <>
          {!nothingListed && <DepartureRows label="Scheduled departures" departures={board.departures} />}
          {missing ? (
            <ServiceListNotice>
              The timetable lists no {nothingListed ? '' : 'other '}departures from this stop on this day. It can miss
              days when trams do run, so check with {missing.networkName} before you travel.
            </ServiceListNotice>
          ) : (
            nothingListed && <ServiceListNotice>No more scheduled departures this day.</ServiceListNotice>
          )}
        </>
      )}
      {night && night.departures.length > 0 && (
        <>
          <SectionTitle order={3}>After midnight, {formatDate(night.date)}</SectionTitle>
          <DepartureRows label="Scheduled departures after midnight" departures={night.departures} />
        </>
      )}
      {laterHref && (
        <Group>
          <TextLink href={laterHref}>Later departures</TextLink>
        </Group>
      )}
    </Stack>
  );
}

function DepartureRows({ label, departures }: { label: string; departures: TransitDeparture[] }) {
  return (
    <ServiceRowList aria-label={label}>
      {departures.map((departure) => {
        const details = [departure.line?.name, departure.platform].filter(Boolean).join(' · ');
        return (
          <li key={`${departure.tripId}.${departure.platformId}`} data-trip={departure.tripId}>
            <div className={classes.row} data-details={details ? true : undefined}>
              <span className={classes.time}>{departureClock(departure.scheduledDeparture)}</span>{' '}
              <span className={classes.dest} data-destination>
                <VisuallyHidden>to </VisuallyHidden>
                {departure.destination}
              </span>{' '}
              <span className={`${classes.status} ${classes.muted}`}>
                {departure.replacementBus ? 'Replacement bus' : 'Scheduled'}
              </span>{' '}
              {details && (
                <>
                  <VisuallyHidden>. </VisuallyHidden>
                  <span className={classes.details}>{details}</span>
                </>
              )}
            </div>
          </li>
        );
      })}
    </ServiceRowList>
  );
}
