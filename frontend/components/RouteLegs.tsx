import type { ReactNode } from 'react';
import { Box, Group, Stack, Text, VisuallyHidden } from '@mantine/core';
import {
  arrivalNote,
  changeTimeLabel,
  changeTimes,
  clock,
  durationLabel,
  isTimedLeg,
  liveDepartureNote,
  moveMinutes,
  staysPut,
  timetabled,
  type TimedLeg,
  type TransferLeg,
} from '@/lib/departureSummary';
import {
  accessChangeClause,
  accessLegNote,
  accessStopsNote,
  transferLegLabel,
  withStationWalks,
} from '@/lib/displayLabels';
import { labelPlaceEnds, RAIL_PLACE, stopPlaceKind, type PlaceEnd } from '@/lib/placeKinds';
import { isPlatformChange, stationInSentence, type PlanStationNames } from '@/lib/planStationNames';
import { CANCELLED_LABEL, dayOffsetMarker } from '@/lib/serviceStatus';
import { isTiplocCode, planStationLabel, platformWalkLabel, type PlatformWalkPlace } from '@/lib/stationLabel';
import { SCHEDULED_CAPTION } from '@/lib/transitStops';
import { accessLegStopCount, satisfiedStationLabel, viaSatisfiedLabel } from '@/lib/tripPlan';
import type { StationGroup } from '@/lib/stationGroups';
import type {
  TripPlanItinerary,
  TripPlanResponse,
  TripPlanTransitLeg,
  TripPlanViaSatisfied,
  TripPlanWaypointSatisfied,
} from '@/lib/types';
import { LateDepartureNote, plannerLateDepartureTimes } from './LateDepartureNote';
import { LegPlatform } from './LegPlatform';
import { ServiceModeBadge } from './ServiceModeBadge';
import { StateBadge } from './StateBadge';
import { StatusBadge } from './StatusBadge';
import { TransitLineSwatch } from './TransitLineSwatch';
import classes from './RouteLegs.module.css';

/** What a route's card (`DepartureOption`) and its legs are drawn from. */
export interface RouteProps {
  itinerary: TripPlanItinerary;
  /** Station names, by code. */
  stationNames?: PlanStationNames | undefined;
  /** This itinerary's share of its journey's `viaSatisfiedBy`: the
   * "Pass through" stations its own legs passed, each shown under the leg
   * that passed it. */
  viaPasses?: TripPlanViaSatisfied[] | undefined;
  /** This itinerary's share of its journey's `waypointSatisfiedBy`
   * (2026-10-07, only when a "Call at" stop is a group): where it stopped
   * for each, shown on the closed card. */
  waypointStops?: TripPlanWaypointSatisfied[] | undefined;
  /** The station groups, to name a group a via or stop satisfied. */
  groups?: StationGroup[] | undefined;
  /** The TfL stop ends of the plan and their candidates (`TripPlanResponse`'s
   * `access`), for how many stops an access ride rides. */
  stopAccess?: TripPlanResponse['access'];
  /** Names a train, bus or ferry leg's operator (`leg.operator`, an ATOC
   * code) under it (2026-10-31); without it, no operator is shown. */
  operatorName?: ((code: string) => string) | undefined;
}

type ViaPassesProps = Pick<RouteProps, 'stationNames' | 'viaPasses' | 'groups'>;

/** The station that a "Pass through" or "Call at" was met at, and the group it
 * is one of. */
export function groupStationLabel(
  hit: { crs: string; matchedCrs?: string | null },
  { stationNames, groups = [] }: Pick<RouteProps, 'stationNames' | 'groups'>,
): string {
  return satisfiedStationLabel(
    hit,
    (code) => stationInSentence(code, stationNames),
    (code) => groups.find((group) => group.code === code)?.name,
  );
}

/** "Passes through Stafford without stopping", for each "Pass through"
 * station in `viaPasses`. */
export function ViaPasses({ viaPasses = [], ...names }: ViaPassesProps) {
  return viaPasses.map((via, index) => (
    <Text key={index} size="xs" c="dimmed">
      {viaSatisfiedLabel(via, groupStationLabel(via, names))}
    </Text>
  ));
}

/** Why a train is late or cancelled, as the api words it. */
export function ReasonNote({ reason }: { reason: string | null | undefined }) {
  const text = reason?.trim();
  if (!text) return null;
  return (
    <Text size="xs" c="dimmed" data-leg-reason>
      {text.charAt(0).toUpperCase() + text.slice(1)}
    </Text>
  );
}

/** One end of a ride: when, where and the platform. `day` counts from the day
 * the journey's first train leaves. */
function CallRow({
  minutes,
  day,
  place,
  platform,
  children,
}: {
  minutes: number;
  day: number;
  place: string;
  platform: ReactNode;
  children?: ReactNode;
}) {
  const marker = dayOffsetMarker(day);
  return (
    <Box className={classes.row}>
      <Text size="sm" className={classes.time}>
        {clock(minutes)}
        {marker && (
          <>
            <span className={classes.nextDay} aria-hidden="true">
              {marker.short}
            </span>
            <VisuallyHidden> ({marker.spoken})</VisuallyHidden>
          </>
        )}
      </Text>
      <Box className={classes.place}>
        <Text size="sm">{place}</Text>
        {platform}
      </Box>
      {children && <Box className={classes.beside}>{children}</Box>}
    </Box>
  );
}

/** "Blue Line towards Bury", with the line's colour. A replacement bus has
 * no line. */
function TransitRide({ leg }: { leg: TripPlanTransitLeg }) {
  const towards = leg.headsign?.trim();
  if (!leg.line && !towards) return null;
  return (
    <Text size="xs" c="dimmed">
      {leg.line && (
        <>
          <TransitLineSwatch line={leg.line} size={10} inline />
          {leg.line.name}
        </>
      )}
      {towards && `${leg.line ? ' towards' : 'Towards'} ${towards}`}
    </Text>
  );
}

/** A transfer as its walks and ride (`withStationWalks`). Between two walks,
 * the ride goes from Tube station to Tube station. */
function movesOf(leg: TransferLeg): TransferLeg[] {
  const parts = withStationWalks(leg);
  if (parts.length === 1) return parts;
  return parts.map((part) => (part.mode === 'WALK' ? part : { ...part, originCrs: null, destinationCrs: null }));
}

/** A journey's legs under "Details" of a route card (`DepartureOption`), as a
 * list: each ride with its two ends, their platforms and how long it takes,
 * and between them how long there is to change. */
export function RouteLegs({
  itinerary,
  stationNames = new Map(),
  viaPasses = [],
  groups,
  stopAccess,
  operatorName,
  extraChangeMinutes,
}: Omit<RouteProps, 'waypointStops'> & {
  /** `appliedExtraChangeMinutes` from the answer. */
  extraChangeMinutes?: number | undefined;
}) {
  const { legs } = itinerary;
  const rides = legs.flatMap((leg, index) => (isTimedLeg(leg) ? [{ leg, index }] : []));
  const first = rides[0];
  const date = first?.leg.serviceDate ?? '';
  const dayOf = (minutes: number) => Math.floor(minutes / 1440);
  const startDay = first ? dayOf(timetabled(first.leg, 'departure', date)) : 0;
  const names = (code: string | null) => (code ? stationNames.get(code) : undefined);
  const placeOf = (code: string | null) => names(code) ?? planStationLabel(code, names(code));
  const passes = (index: number) => (
    <ViaPasses viaPasses={viaPasses.filter((via) => via.leg === index)} stationNames={stationNames} groups={groups} />
  );

  function ride(leg: TimedLeg, index: number) {
    const departs = timetabled(leg, 'departure', date);
    const arrives = timetabled(leg, 'arrival', date);
    const live = leg.kind === 'train' ? leg.live : null;
    // The late departure a change relies on has a note of its own, and one on
    // time is the time beside it.
    const late =
      leg.kind === 'train' && !live?.reliesOnLateDeparture && (live?.delayMinutes !== 0 || live.status === 'Delayed')
        ? liveDepartureNote(leg)
        : null;
    const arrival = leg.kind === 'train' ? arrivalNote(leg) : null;
    const operator = leg.kind === 'train' && leg.operator && operatorName ? operatorName(leg.operator) : null;
    return (
      <Box component="li" key={index}>
        <CallRow
          minutes={departs}
          day={dayOf(departs) - startDay}
          place={leg.kind === 'transit' ? leg.originStop.name : placeOf(leg.originCrs)}
          platform={<LegPlatform leg={leg} end="departure" />}
        >
          {late && (
            <Text size="xs" c="dimmed">
              {late}
            </Text>
          )}
          {live?.reliesOnLateDeparture && (
            <LateDepartureNote {...plannerLateDepartureTimes(live.reliesOnLateDeparture)} />
          )}
        </CallRow>
        <Box className={classes.row}>
          <Stack gap={2} className={classes.beside}>
            <Group gap={6}>
              <Text size="xs" c="dimmed" data-leg-ride>
                {[durationLabel(arrives - departs), operator].filter(Boolean).join(', ')}
              </Text>
              {leg.kind === 'train' ? (
                <ServiceModeBadge mode={leg.serviceMode} />
              ) : (
                <ServiceModeBadge transitMode={leg.serviceMode} />
              )}
              {live?.cancelled && <StateBadge tone="critical">{CANCELLED_LABEL}</StateBadge>}
            </Group>
            {leg.kind === 'transit' && <TransitRide leg={leg} />}
            {leg.kind === 'transit' && leg.headwayMinutes !== undefined && (
              <Text size="xs" c="dimmed">
                About every {leg.headwayMinutes} min
              </Text>
            )}
            <ReasonNote reason={live?.reason} />
            {passes(index)}
            {leg.kind === 'transit' &&
              leg.notices.map((notice, noticeIndex) => (
                <Box key={noticeIndex} data-transit-leg-notice>
                  <Group gap={6}>
                    <StatusBadge severity={notice.severity} />
                    <Text size="xs">{notice.message}</Text>
                  </Group>
                  {notice.reason && (
                    <Text size="xs" c="dimmed">
                      {notice.reason}
                    </Text>
                  )}
                </Box>
              ))}
          </Stack>
        </Box>
        <CallRow
          minutes={arrives}
          day={dayOf(arrives) - startDay}
          place={leg.kind === 'transit' ? leg.destinationStop.name : placeOf(leg.destinationCrs)}
          platform={<LegPlatform leg={leg} end="arrival" />}
        >
          {arrival && (
            <Text size="xs" c="dimmed" data-leg-live-arrival>
              {arrival}
            </Text>
          )}
        </CallRow>
      </Box>
    );
  }

  /** The walks, Tube rides and other transfers of `legs[from, to)`, under the
   * time to change when they are between two rides. */
  function moves(from: number, to: number, change: string | null, broken = false) {
    const transfers = legs
      .slice(from, to)
      .flatMap((leg, offset) => (leg.kind === 'transfer' ? [{ leg, index: from + offset }] : []));
    if (change === null && transfers.length === 0) return null;
    const parts = transfers.flatMap(({ leg }) => (staysPut(leg) ? [] : movesOf(leg)));
    return (
      <Box
        component="li"
        key={`moves-${from}`}
        className={classes.change}
        data-leg-change={change !== null || undefined}
      >
        {change !== null && (
          <Text size="sm" fw={500} {...(broken && { c: 'var(--mantine-color-red-light-color)' })}>
            {change}
          </Text>
        )}
        {parts.map((part, index) => (
          <Move
            key={index}
            leg={part}
            nameOf={(code) => stationInSentence(code, stationNames)}
            stopAccess={stopAccess}
            // The change's own line has the minutes of its one walk or ride.
            withMinutes={change === null || parts.length > 1}
            withOrigin={rides.length === 0}
            place={change !== null ? 'change' : from === 0 ? 'start' : 'end'}
          />
        ))}
        {transfers.map(({ index }) => (
          <Box key={index}>{passes(index)}</Box>
        ))}
      </Box>
    );
  }

  const last = rides.at(-1);
  const changes = changeTimes(itinerary, extraChangeMinutes);
  return (
    <Stack gap="xs" className="ds-wrap-badges">
      <Box component="ol" className={`ds-plain-list ${classes.legs}`} role="list" aria-label="Legs">
        {moves(0, first?.index ?? legs.length, null)}
        {rides.map(({ leg, index }, i) => {
          const next = rides[i + 1];
          if (!next) return ride(leg, index);
          const change = changes[i];
          return [
            ride(leg, index),
            moves(
              index + 1,
              next.index,
              change ? changeTimeLabel(change.time, change.moves) : null,
              change?.time.kind === 'broken',
            ),
          ];
        })}
        {last && moves(last.index + 1, legs.length, null)}
      </Box>
      {itinerary.scheduledOnly && (
        <Text size="xs" c="dimmed" data-scheduled-only>
          {SCHEDULED_CAPTION}
        </Text>
      )}
    </Stack>
  );
}

/** One walk, Tube ride or other transfer: "Tube (Victoria line) to London
 * Kings Cross, about 17 min". */
function Move({
  leg,
  nameOf,
  stopAccess,
  withMinutes,
  withOrigin,
  place,
}: {
  leg: TransferLeg;
  nameOf: (code: string) => string;
  stopAccess: RouteProps['stopAccess'];
  withMinutes: boolean;
  withOrigin: boolean;
  /** Where it is in the route. In a change, the time to change leads. */
  place: PlatformWalkPlace;
}) {
  const inChange = place === 'change';
  const walk = leg.transitWalk;
  const end = (code: string | null, stop: TransferLeg['originStop']): PlaceEnd => {
    if (code) return { name: nameOf(code), kind: isTiplocCode(code) ? undefined : RAIL_PLACE };
    if (stop) return { name: stop.name, kind: stopPlaceKind(stop) };
    if (walk?.network === 'tfl')
      return { name: walk.stop.name, kind: stopPlaceKind(walk.stop) ?? { kind: 'stop', modes: ['TfL'] } };
    return { name: walk ? `${walk.stop.name} tram stop` : 'an unnamed station', kind: undefined };
  };
  const [from, to] = labelPlaceEnds(end(leg.originCrs, leg.originStop), end(leg.destinationCrs, leg.destinationStop), {
    alwaysTagStops: true,
  });
  const change = leg.access && accessChangeClause(leg.access);
  const text = [
    leg.destinationCrs && isPlatformChange(leg, nameOf)
      ? platformWalkLabel(nameOf(leg.destinationCrs), place)
      : `${transferLegLabel(leg)}${withOrigin ? ` from ${from}` : ''} to ${to}`,
    change,
    // On its own, a walk takes the whole time the route allows for it.
    withMinutes && `about ${durationLabel(inChange ? moveMinutes(leg) : leg.minutes)}`,
  ];
  const stops = leg.access && accessStopsNote(leg.access);
  return (
    <>
      <Text size={inChange ? 'xs' : 'sm'} {...(inChange && { c: 'dimmed' })}>
        {text.filter(Boolean).join(', ')}
      </Text>
      {leg.access && (
        <Text size="xs" c="dimmed">
          {accessLegNote(leg.access, accessLegStopCount(leg, stopAccess))}
        </Text>
      )}
      {stops && (
        <Text size="xs" c="dimmed">
          {stops}
        </Text>
      )}
      {leg.estimatedWalk && (
        <Text size="xs" c="dimmed">
          Estimated walk, instead of the Tube
        </Text>
      )}
    </>
  );
}
