import {
  ScrollArea,
  Stack,
  Table,
  TableTbody,
  TableTd,
  TableTh,
  TableThead,
  TableTr,
  Text,
  VisuallyHidden,
} from '@mantine/core';
import { ServiceListNotice } from '@/components/ServiceRow';
import { TextLink } from '@/components/TextLink';
import { SCHEDULED_CAPTION, transitStopHref } from '@/lib/transitStops';
import type { TransitLineTimetable as Timetable } from '@/lib/types';

/** A line's timetable for one direction and time window: stops down
 * the side, one column per trip, its scheduled time at each stop (an en
 * dash where it doesn't call). Each stop's name links to its stop page.
 * Scrolls sideways in its own container, so the page never does. `missing`
 * says the timetable has nothing on this line all day; `checkWith` names
 * the network when it has nothing on any line, as the timetable may have
 * left the day out. */
export function TransitLineTimetable({
  network,
  timetable,
  missing,
}: {
  network: string;
  timetable: Timetable;
  missing?: { checkWith: string | null } | null;
}) {
  if (timetable.outsideHorizon) {
    return <ServiceListNotice>The timetable for this date isn&apos;t published yet.</ServiceListNotice>;
  }
  if (missing) {
    return (
      <ServiceListNotice>
        The timetable lists no departures on this line on this day.
        {missing.checkWith &&
          ` It can miss days when trams do run, so check with ${missing.checkWith} before you travel.`}
      </ServiceListNotice>
    );
  }
  if (timetable.trips.length === 0) {
    return <ServiceListNotice>No scheduled departures in this window.</ServiceListNotice>;
  }
  return (
    <Stack gap="xs">
      <Text size="sm" c="dimmed">
        {SCHEDULED_CAPTION}
      </Text>
      <ScrollArea type="auto" offsetScrollbars>
        <Table striped withTableBorder withColumnBorders fz="sm" ff="monospace" miw="max-content">
          <TableThead>
            <TableTr>
              <TableTh scope="col">Stop</TableTh>
              {timetable.trips.map((trip, i) => (
                <TableTh key={trip.tripId} scope="col">
                  <VisuallyHidden>Departure </VisuallyHidden>
                  {i + 1}
                </TableTh>
              ))}
            </TableTr>
          </TableThead>
          <TableTbody>
            {timetable.stations.map((station, row) => (
              <TableTr key={station.id}>
                <TableTh scope="row" ff="text">
                  <TextLink href={transitStopHref(network, station.id)} size="sm">
                    {station.name}
                  </TextLink>
                </TableTh>
                {timetable.trips.map((trip) => {
                  const time = trip.times[row] ?? null;
                  return (
                    <TableTd key={trip.tripId}>
                      {time ?? (
                        <>
                          <span aria-hidden="true">–</span>
                          <VisuallyHidden>Doesn&apos;t call</VisuallyHidden>
                        </>
                      )}
                    </TableTd>
                  );
                })}
              </TableTr>
            ))}
          </TableTbody>
        </Table>
      </ScrollArea>
    </Stack>
  );
}
