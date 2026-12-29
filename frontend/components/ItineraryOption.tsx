import { useId, type ReactNode } from 'react';
import { Group, Radio, Stack, Text, VisuallyHidden } from '@mantine/core';
import { ClickableCard, selectableCardRadioProps, StaticCard } from './ClickableCard';
import { codeRouteLabel, isTiplocCode, platformWalkLabel, type PlatformWalkPlace } from '@/lib/stationLabel';
import { labelPlaceEnds, RAIL_PLACE, stopPlaceKind, type PlaceKind } from '@/lib/placeKinds';
import { ServiceModeBadge } from './ServiceModeBadge';
import {
  accessLegStopCount,
  liveArrivalNote,
  optionLabelText,
  satisfiedStationLabel,
  viaSatisfiedLabel,
  waypointSatisfiedLabel,
} from '@/lib/tripPlan';
import { isPlatformChange, stationInSentence, type PlanStationNames } from '@/lib/planStationNames';
import { CANCELLED_LABEL, delayLabel } from '@/lib/serviceStatus';
import { BEST_LABELS } from '@/lib/tripPlanPaging';
import type { StationGroup } from '@/lib/stationGroups';
import type {
  TripPlanItinerary,
  TripPlanLeg,
  TripPlanLegLive,
  TripPlanResponse,
  TripPlanTransitLeg,
  TripPlanTransitWalk,
  TripPlanViaSatisfied,
  TripPlanWaypointSatisfied,
  TflStop,
} from '@/lib/types';
import {
  accessChangeClause,
  accessLegNote,
  accessStopsNote,
  transferLegLabel,
  withStationWalks,
} from '@/lib/displayLabels';
import { changesBadge, durationLabel, isTimedLeg } from '@/lib/departureSummary';
import { transitServiceModeLabel } from '@/lib/serviceMode';
import { SCHEDULED_CAPTION } from '@/lib/transitStops';
import { saveRefusal } from '@/lib/tripPlanSave';
import { StateBadge } from './StateBadge';
import { CollapsedLegs } from './CollapsedLegs';
import classes from './ItineraryOption.module.css';
import { groupCollapsibleLegs, isInertTransfer, transferRunLabel } from '@/lib/legCollapse';
import { StatusBadge } from './StatusBadge';
import { TransitLineSwatch } from './TransitLineSwatch';
import { LateDepartureNote, plannerLateDepartureTimes } from './LateDepartureNote';

type TransferLeg = Extract<TripPlanLeg, { kind: 'transfer' }>;

/** One leg in a line, its stations code first ([`planStationLabel`]). */
function legSummary(leg: TripPlanLeg, stationNames: PlanStationNames, place: PlatformWalkPlace): ReactNode {
  if (leg.kind === 'transit') return transitLegSummary(leg);
  if (leg.kind === 'train') {
    const name = (code: string | null) => (code ? stationNames.get(code) : undefined);
    const route = codeRouteLabel(leg.originCrs, name(leg.originCrs), leg.destinationCrs, name(leg.destinationCrs));
    // Public (timetable) times first; the working times only for a response
    // without them.
    const departure = (leg.publicDeparture ?? leg.scheduledDeparture).slice(0, 5);
    const arrival = (leg.publicArrival ?? leg.scheduledArrival).slice(0, 5);
    return `${departure} ${route} ${arrival}${liveNote(leg.live)}`;
  }
  if (leg.destinationCrs && isPlatformChange(leg, (code) => stationNames.get(code))) {
    return `${platformWalkLabel(stationInSentence(leg.destinationCrs, stationNames), place)}, ${leg.minutes} min`;
  }
  if (leg.transitWalk) return transitWalkSummary(leg, leg.transitWalk, stationNames);
  // A TfL stop From or To (DS-135) is no station: its access leg has no
  // code at that end, only the stop, named `Uxbridge (Tube)`.
  const end = (code: string | null, stop: TflStop | undefined): PlanEnd => {
    if (code) return stationEnd(code, stationNames);
    if (stop) return { code: stop.id, name: stop.name, kind: stopPlaceKind(stop) };
    return { code: null, name: undefined };
  };
  const route = planRouteLabel(end(leg.originCrs, leg.originStop), end(leg.destinationCrs, leg.destinationStop));
  // A TfL access ride that changes trains says so in the route itself, so
  // it never reads (or is announced, inside the card's radio label) as one
  // train: "Tube (Piccadilly line) Uxbridge to Heathrow, change at Acton
  // Town, 45 min".
  const change = leg.access ? accessChangeClause(leg.access) : undefined;
  return `${transferLegLabel(leg)} ${route}${change ? `, ${change}` : ''}, ${leg.minutes} min`;
}

/** One end of a plan row: its code (a CRS, or a stop's id), its bare name
 * and what kind of station it is. */
interface PlanEnd {
  code: string | null;
  /** `null` when it has none, `undefined` until it is looked up. */
  name: string | null | undefined;
  kind?: PlaceKind | undefined;
}

/** A transfer's station end: a National Rail station for a CRS, of no
 * known kind for a bus stop's or ferry terminal's `tiploc:` code. */
function stationEnd(code: string | null, stationNames: PlanStationNames): PlanEnd {
  if (!code) return { code: null, name: undefined };
  return { code, name: stationNames.get(code), kind: isTiplocCode(code) ? undefined : RAIL_PLACE };
}

/** A transfer row's route, "VXH · Vauxhall to EUS · Euston". Each stop end
 * says its mode (`Uxbridge (Tube)`), and a National Rail end says it is
 * one when the names would otherwise read alike (DS-239): "Vauxhall (Tube)
 * to VXH · Vauxhall (National Rail)". */
function planRouteLabel(origin: PlanEnd, destination: PlanEnd): string {
  const [originName, destinationName] = labelPlaceEnds(
    { name: origin.name ?? '', kind: origin.kind },
    { name: destination.name ?? '', kind: destination.kind },
    { alwaysTagStops: true },
  );
  return codeRouteLabel(origin.code, origin.name && originName, destination.code, destination.name && destinationName);
}

/** A tram leg (transit trip planning §11.3): "08:14 Tram (Blue Line)
 * Piccadilly to Victoria 08:22", the line's name after its colour, as the
 * network page's line cards show it. A replacement bus has no line:
 * "08:14 Replacement bus Piccadilly to Victoria 08:22". Its times are the
 * timetable's, never live. */
function transitLegSummary(leg: TripPlanTransitLeg): ReactNode {
  const departure = leg.scheduledDeparture.slice(0, 5);
  const arrival = leg.scheduledArrival.slice(0, 5);
  const mode = transitServiceModeLabel(leg.serviceMode) ?? 'Tram';
  const route = `${leg.originStop.name} to ${leg.destinationStop.name}`;
  if (leg.serviceMode === 'replacementBus' || !leg.line) return `${departure} ${mode} ${route} ${arrival}`;
  return (
    <>
      {departure} {mode} (
      <TransitLineSwatch line={leg.line} size={10} inline />
      {leg.line.name}) {route} {arrival}
    </>
  );
}

/** A walk between a National Rail station and a tram or TfL stop (§8.1):
 * the stop end has no station code, so the row names the stop. A TfL
 * station says its mode, as a TfL stop does ("Walk VXH · Vauxhall
 * (National Rail) to Vauxhall (Tube), 4 min", DS-239); another network's
 * says it is a tram stop ("Walk MAN · Manchester Piccadilly to Piccadilly
 * tram stop, 6 min"). */
function transitWalkSummary(leg: TransferLeg, walk: TripPlanTransitWalk, stationNames: PlanStationNames): string {
  const station = stationEnd(walk.towardsStop ? leg.originCrs : leg.destinationCrs, stationNames);
  const tfl = walk.network === 'tfl';
  const stop: PlanEnd = {
    code: walk.stop.id,
    name: tfl ? walk.stop.name : `${walk.stop.name} tram stop`,
    // A TfL station from an api without its modes is "(TfL)", as before.
    kind: tfl ? (stopPlaceKind(walk.stop) ?? { kind: 'stop', modes: ['TfL'] }) : undefined,
  };
  const route = walk.towardsStop ? planRouteLabel(station, stop) : planRouteLabel(stop, station);
  return `Walk ${route}, ${leg.minutes} min`;
}

/** The note under a tram walk: its minutes are worked out from where the
 * stop and station are, not measured. */
function transitWalkNote(walk: TripPlanTransitWalk): string {
  return `About ${walk.walkMinutes} min walk${walk.estimated ? ', estimated' : ''}`;
}

/** A short live annotation for a train leg (`GET /Trips/plan`'s live
 * overlay), in the shared status words (`lib/serviceStatus.ts`): empty
 * when nothing is known or the train is on time. */
function liveNote(live: TripPlanLegLive | null | undefined): string {
  if (!live) return '';
  if (live.cancelled) return ` · ${CANCELLED_LABEL}`;
  if (live.delayMinutes !== null && live.delayMinutes !== 0) return ` · ${delayLabel(live.delayMinutes).text}`;
  if (live.status === 'Delayed') return ' · Delayed';
  return '';
}

/** What an itinerary's legs are drawn from. */
export interface ItineraryLegsProps {
  itinerary: TripPlanItinerary;
  /** Station names, by code. */
  stationNames?: PlanStationNames | undefined;
  /** This itinerary's share of its journey's `viaSatisfiedBy`: the
   * "Pass through" stations its own legs passed, each shown under the leg
   * that passed it. */
  viaPasses?: TripPlanViaSatisfied[] | undefined;
  /** This itinerary's share of its journey's `waypointSatisfiedBy`
   * (2026-10-07, only when a "Call at" stop is a group): where it stopped
   * for each, shown under the legs. */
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

/** Every leg of an itinerary, in order, with what is known about each, and
 * where it stopped for the visitor's "Call at" groups. */
export function ItineraryLegs({
  itinerary,
  stationNames = new Map(),
  viaPasses = [],
  waypointStops = [],
  groups = [],
  stopAccess,
  operatorName,
}: ItineraryLegsProps) {
  const stationLabelOf = (hit: { crs: string; matchedCrs?: string | null }) =>
    satisfiedStationLabel(
      hit,
      (code) => stationInSentence(code, stationNames),
      (code) => groups.find((group) => group.code === code)?.name,
    );

  const placeOf = (index: number): PlatformWalkPlace => {
    if (!itinerary.legs.slice(0, index).some(isTimedLeg)) return 'start';
    return itinerary.legs.slice(index).some(isTimedLeg) ? 'change' : 'end';
  };

  // A bus or ferry leg keeps `kind: 'train'`; its own badge says what it
  // really is (and that it isn't tracked live).
  const renderLeg = (leg: TripPlanLeg, index: number) => (
    <Stack key={index} gap={0}>
      {/* A Tube hop's walks to and from its Tube stations are
          rows of their own around the ride. */}
      {(leg.kind === 'transfer' ? withStationWalks(leg) : [leg]).map((part, partIndex) => (
        <Group key={partIndex} gap="xs" wrap="wrap">
          <Text size="sm">{legSummary(part, stationNames, placeOf(index))}</Text>
          {part.kind === 'train' && <ServiceModeBadge mode={part.serviceMode} />}
          {part.kind === 'transit' && <ServiceModeBadge transitMode={part.serviceMode} />}
        </Group>
      ))}
      {leg.kind === 'transfer' && leg.access && (
        <Text size="xs" c="dimmed" pl="sm">
          {accessLegNote(leg.access, accessLegStopCount(leg, stopAccess))}
        </Text>
      )}
      {leg.kind === 'transfer' && leg.access && accessStopsNote(leg.access) && (
        <Text size="xs" c="dimmed" pl="sm">
          {accessStopsNote(leg.access)}
        </Text>
      )}
      {leg.kind === 'train' && leg.operator && operatorName && (
        <Text size="xs" c="dimmed" pl="sm" data-leg-operator>
          {operatorName(leg.operator)}
        </Text>
      )}
      {leg.kind === 'transfer' && leg.estimatedWalk && (
        <Text size="xs" c="dimmed" pl="sm">
          Estimated walk, instead of the Tube
        </Text>
      )}
      {leg.kind === 'transfer' && leg.transitWalk && (
        <Text size="xs" c="dimmed" pl="sm">
          {transitWalkNote(leg.transitWalk)}
        </Text>
      )}
      {leg.kind === 'transit' && <TransitLegNotes leg={leg} />}
      {leg.kind === 'train' && liveArrivalNote(leg) && (
        <Text size="xs" c="dimmed" pl="sm" data-leg-live-arrival>
          {liveArrivalNote(leg)}
        </Text>
      )}
      {leg.kind === 'train' && leg.live?.reliesOnLateDeparture && (
        <LateDepartureNote {...plannerLateDepartureTimes(leg.live.reliesOnLateDeparture)} />
      )}
      {viaPasses
        .filter((via) => via.leg === index)
        .map((via, viaIndex) => (
          <Text key={viaIndex} size="xs" c="dimmed" pl="sm">
            {viaSatisfiedLabel(via, stationLabelOf(via))}
          </Text>
        ))}
    </Stack>
  );

  return (
    <Stack gap={4} className={`${classes.legs} ds-wrap-badges`}>
      {groupCollapsibleLegs(
        itinerary.legs,
        (leg, index) => isInertTransfer(leg) && !viaPasses.some((via) => via.leg === index),
      ).map((group) =>
        group.kind === 'leg' ? (
          renderLeg(group.leg, group.index)
        ) : (
          <CollapsedLegs
            key={`walks-${group.startIndex}`}
            label={transferRunLabel(group.legs, stationNames, placeOf(group.startIndex))}
          >
            {group.legs.map((leg, offset) => renderLeg(leg, group.startIndex + offset))}
          </CollapsedLegs>
        ),
      )}
      {waypointStops.map((stop, stopIndex) => (
        <Text key={`stop-${stopIndex}`} size="xs" c="dimmed">
          {waypointSatisfiedLabel(stop, stationLabelOf(stop))}
        </Text>
      ))}
      {itinerary.scheduledOnly && (
        <Text size="xs" c="dimmed" data-scheduled-only>
          {SCHEDULED_CAPTION}
        </Text>
      )}
    </Stack>
  );
}

/** One selectable itinerary card -- design spec §5.3's "route-summary
 * display for both `'fastest'` and `'options'` responses." Disabled with an
 * explanatory message when the itinerary can't be saved (`saveRefusal`: a
 * walk or a bus alone), or has no train where one is needed. */
export function ItineraryOption({
  selected,
  onSelect,
  operatorOnlyLabel,
  needsTrain = false,
  tripRefusal,
  ...legs
}: ItineraryLegsProps & {
  selected: boolean;
  onSelect: () => void;
  /** Words an `operatorOnly` label ("LNER only", 2026-10-31). */
  operatorOnlyLabel?: ((operators: string[]) => string) | undefined;
  /** Only a route with a train can be chosen: a regular journey's usual
   * train (`RegularJourneyForm`). */
  needsTrain?: boolean | undefined;
  /** Why the whole trip this route is a part of can't be saved, `null` when
   * it can: with a stop to call at, one part may be only a walk. Without it
   * the route is judged alone. */
  tripRefusal?: string | null | undefined;
}) {
  const { itinerary, stationNames } = legs;
  const refusal =
    needsTrain && !itinerary.legs.some((leg) => leg.kind === 'train')
      ? "This route has no train, so it can't be your usual train."
      : tripRefusal !== undefined
        ? tripRefusal
        : saveRefusal([itinerary]);
  const canChoose = refusal === null;
  const changes = changesBadge(itinerary);
  const factsId = useId();

  // A route that can be saved is a selectable card: its radio is the target
  // and a click anywhere on the card picks it. Any other is flat.
  const content = (
    <>
      <Group justify="space-between" wrap="wrap">
        <Radio
          {...(canChoose && selectableCardRadioProps)}
          classNames={{
            body: classes.body,
            labelWrapper: classes.labelWrapper,
            ...(canChoose && selectableCardRadioProps.classNames),
          }}
          checked={selected}
          onChange={onSelect}
          disabled={!canChoose}
          aria-describedby={factsId}
          label={<ItineraryLegs {...legs} />}
        />
        <Stack id={factsId} gap={4} align="flex-end" className="ds-wrap-badges">
          {/* "Compare options" (DS-196): what this option is. */}
          {itinerary.labels && itinerary.labels.length > 0 && (
            <Group gap={4} justify="flex-end" data-option-labels>
              {itinerary.labels.map((label, labelIndex) => (
                <StateBadge key={labelIndex} tone={BEST_LABELS.has(label.kind) ? 'action' : 'neutral'}>
                  {optionLabelText(
                    label,
                    (code) => stationInSentence(code, stationNames),
                    operatorOnlyLabel,
                    legs.operatorName,
                  )}
                </StateBadge>
              ))}
            </Group>
          )}
          <Text size="sm">{durationLabel(itinerary.totalDurationMinutes)}</Text>
          {/* Every change of vehicle, with what they are ("1 train, 1 Tube
              train") in its tooltip and for screen readers. */}
          <StateBadge
            tone={changes.single ? 'good' : 'neutral'}
            {...(changes.vehicles !== undefined && { title: changes.vehicles })}
          >
            {changes.label}
            {changes.vehicles !== undefined && <VisuallyHidden> ({changes.vehicles})</VisuallyHidden>}
          </StateBadge>
          {itinerary.liveFeasible === false && (
            <Text size="xs" c="red">
              Live data says this route may no longer work
            </Text>
          )}
          {itinerary.exceedsRecommendedChanges && (
            <Text size="xs" c="orange">
              More train changes than usually recommended
            </Text>
          )}
        </Stack>
      </Group>
      {!canChoose && (
        <Text size="xs" c="dimmed" mt="xs">
          {refusal}
        </Text>
      )}
    </>
  );
  return canChoose ? <ClickableCard selected={selected}>{content}</ClickableCard> : <StaticCard>{content}</StaticCard>;
}

/** Under a tram leg: how often trams run, when there are enough to say,
 * and any disruption reported on its line, in the line status's colour.
 * Shown, never acted on: the plan still uses the timetable. */
function TransitLegNotes({ leg }: { leg: TripPlanTransitLeg }) {
  return (
    <>
      {leg.headwayMinutes !== undefined && (
        <Text size="xs" c="dimmed" pl="sm">
          About every {leg.headwayMinutes} min
        </Text>
      )}
      {leg.notices.map((notice, index) => (
        <Stack key={index} gap={2} pl="sm" pt={2} data-transit-leg-notice>
          <Group gap="xs" wrap="wrap">
            <StatusBadge severity={notice.severity} />
            <Text size="xs">{notice.message}</Text>
          </Group>
          {notice.reason && (
            <Text size="xs" c="dimmed">
              {notice.reason}
            </Text>
          )}
        </Stack>
      ))}
    </>
  );
}
