import { useId, useState } from 'react';
import { Box, Button, Group, Radio, Text, VisuallyHidden } from '@mantine/core';
import {
  changesBadge,
  departureTimes,
  directTrainNotes,
  durationLabel,
  journeyOperators,
  journeyState,
  mayNotWork,
  otherModes,
  routeNotes,
  worstLineSeverity,
  type JourneyState,
  type SetOff,
} from '@/lib/departureSummary';
import { stationInSentence } from '@/lib/planStationNames';
import { CANCELLED_LABEL } from '@/lib/serviceStatus';
import { optionLabelText, waypointSatisfiedLabel } from '@/lib/tripPlan';
import { BEST_LABELS } from '@/lib/tripPlanPaging';
import { saveRefusal } from '@/lib/tripPlanSave';
import type { TripPlanItinerary } from '@/lib/types';
import { ClickableCard, selectableCardRadioProps, StaticCard } from './ClickableCard';
import { DelayBadge } from './DelayBadge';
import type { ItineraryLegsProps } from './ItineraryOption';
import { LegPlatform } from './LegPlatform';
import { groupStationLabel, ReasonNote, RouteLegs, ViaPasses } from './RouteLegs';
import { StateBadge } from './StateBadge';
import { ServiceModeBadge } from './ServiceModeBadge';
import { StatusBadge } from './StatusBadge';
import classes from './DepartureOption.module.css';

function JourneyStateBadge({ state }: { state: JourneyState }) {
  switch (state.kind) {
    case 'cancelled':
      return <StateBadge tone="critical">{CANCELLED_LABEL}</StateBadge>;
    case 'broken':
      return <StateBadge tone="critical">May no longer work</StateBadge>;
    case 'delayed':
      return <StateBadge tone="caution">Delayed</StateBadge>;
    case 'delay':
      return <DelayBadge delayMinutes={state.minutes} />;
  }
}

/** Each kind of ride that isn't a train ([`otherModes`]). */
function ServiceModeBadges({ itinerary }: { itinerary: TripPlanItinerary }) {
  const modes = itinerary.legs.flatMap((leg) => (leg.kind === 'train' ? [leg.serviceMode] : []));
  const transitModes = itinerary.legs.flatMap((leg) => (leg.kind === 'transit' ? [leg.serviceMode] : []));
  return (
    <>
      {[...new Set(modes)].map((mode) => (
        <ServiceModeBadge key={mode} mode={mode} />
      ))}
      {[...new Set(transitModes)].map((mode) => (
        <ServiceModeBadge key={`transit-${mode}`} transitMode={mode} />
      ))}
    </>
  );
}

function ChangesBadge({ itinerary }: { itinerary: TripPlanItinerary }) {
  const changes = changesBadge(itinerary);
  return (
    <StateBadge
      tone={changes.single ? 'good' : 'neutral'}
      {...(changes.vehicles !== undefined && { title: changes.vehicles })}
    >
      {changes.label}
      {changes.vehicles !== undefined && <VisuallyHidden> ({changes.vehicles})</VisuallyHidden>}
    </StateBadge>
  );
}

function MayNotWorkNote() {
  return (
    <Text size="xs" c="var(--mantine-color-red-light-color)">
      Live data says this route may no longer work
    </Text>
  );
}

/** The card of a planner route, wherever routes are listed to choose from: a
 * summary to compare (times, duration, changes, anything wrong), which is the
 * radio's label. What a "Compare options" route is, any warning and where it
 * stopped for a "Call at" group are on the closed card too, and describe the
 * radio. One train from end to end says the rest under it. Any other route has
 * its legs behind "Details": choosing the card opens them, so the visitor sees
 * what they are about to track; nothing closes on its own, which would move the
 * cards under the pointer. */
export function DepartureOption({
  selected,
  onSelect,
  setOff,
  extraChangeMinutes,
  initiallyOpen = false,
  operatorOnlyLabel,
  refusal: givenRefusal,
  waypointStops = [],
  ...legs
}: ItineraryLegsProps & {
  selected: boolean;
  onSelect: () => void;
  /** The journey's own departure, as the list has it. */
  setOff?: SetOff | undefined;
  /** `appliedExtraChangeMinutes` from the answer. */
  extraChangeMinutes?: number | undefined;
  /** Open to start with: the only result has nothing to be compared with. */
  initiallyOpen?: boolean | undefined;
  /** Words an `operatorOnly` label ("LNER only"). */
  operatorOnlyLabel?: ((operators: string[]) => string) | undefined;
  /** Why the route can't be chosen, `null` when it can. Without it, whether it
   * can be saved on its own (`saveRefusal`). */
  refusal?: string | null | undefined;
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const detailsId = useId();
  const labelsId = useId();
  const warningId = useId();
  const factsId = useId();
  const { itinerary, stationNames, operatorName } = legs;
  const only = itinerary.legs.length === 1 ? itinerary.legs[0] : undefined;
  const train = only?.kind === 'train' ? only : undefined;
  const trainNotes = train ? directTrainNotes(itinerary, train) : [];
  const mayBeOff = mayNotWork(itinerary, extraChangeMinutes);
  // One train that is cancelled has its badge.
  const trainOff = train !== undefined && mayBeOff && !train.live?.cancelled;
  const hasTrainFacts = Boolean(
    train && (trainNotes.length > 0 || trainOff || train.live?.reason?.trim() || legs.viaPasses?.length),
  );
  const hasFacts = hasTrainFacts || waypointStops.length > 0;
  const labels = itinerary.labels ?? [];
  const describedBy = [
    labels.length > 0 && labelsId,
    itinerary.exceedsRecommendedChanges && warningId,
    hasFacts && factsId,
  ].filter(Boolean);
  const refusal = givenRefusal === undefined ? saveRefusal([itinerary]) : givenRefusal;
  const canChoose = refusal === null;
  const times = departureTimes(itinerary, setOff, extraChangeMinutes);
  const state = journeyState(itinerary, extraChangeMinutes);
  const lineSeverity = worstLineSeverity(itinerary);
  const route = routeNotes(itinerary, (code) => stationInSentence(code, stationNames), extraChangeMinutes);
  const operators = operatorName ? journeyOperators(itinerary, operatorName) : [];
  // In the order they happen.
  const notes = [
    route.start,
    times.boards && `Board at ${times.boards}`,
    route.changes,
    route.end,
    operators.join(', '),
  ].filter(Boolean);
  const heading = times.departs === null ? 'Leave at any time' : `${times.departs} to ${times.arrives}`;
  // Two routes can share their times: the button says which is which.
  const detailsOf = [
    times.departs === null ? 'this route' : `the ${heading}`,
    ...otherModes(itinerary),
    route.start,
    route.changes,
    route.end,
    ...operators,
  ]
    .filter(Boolean)
    .join(', ');

  const content = (
    <>
      {labels.length > 0 && (
        <Group id={labelsId} gap={4} mb="xs" className="ds-wrap-badges" data-option-labels>
          {labels.map((label, index) => (
            <StateBadge key={index} tone={BEST_LABELS.has(label.kind) ? 'action' : 'neutral'}>
              {optionLabelText(label, (code) => stationInSentence(code, stationNames), operatorOnlyLabel, operatorName)}
            </StateBadge>
          ))}
        </Group>
      )}
      <Radio
        {...(canChoose && selectableCardRadioProps)}
        classNames={{
          body: classes.body,
          labelWrapper: classes.labelWrapper,
          ...(canChoose && selectableCardRadioProps.classNames),
        }}
        checked={selected}
        onChange={() => {
          setOpen(true);
          onSelect();
        }}
        disabled={!canChoose}
        {...(describedBy.length > 0 && { 'aria-describedby': describedBy.join(' ') })}
        label={
          <Box className={classes.summary} data-departure-summary>
            <Text fw={600} className={classes.times}>
              {heading}
            </Text>
            <Text size="sm" className={classes.duration}>
              {durationLabel(times.minutes)}
            </Text>
            <Group gap={6} className={`${classes.badges} ds-wrap-badges`}>
              <ChangesBadge itinerary={itinerary} />
              <ServiceModeBadges itinerary={itinerary} />
              {state && <JourneyStateBadge state={state} />}
              {lineSeverity !== null && <StatusBadge severity={lineSeverity} />}
            </Group>
            {(notes.length > 0 || train) && (
              <Group gap="2px var(--mantine-spacing-xs)" className={`${classes.notes} ds-wrap-badges`}>
                {notes.length > 0 && (
                  <Text size="sm" c="dimmed" component="span">
                    {notes.join(' · ')}
                  </Text>
                )}
                {train && <LegPlatform leg={train} end="departure" />}
              </Group>
            )}
          </Box>
        }
      />
      <Box className={classes.details}>
        {itinerary.exceedsRecommendedChanges && (
          <Text id={warningId} size="xs" c="orange">
            More train changes than usually recommended
          </Text>
        )}
        {!canChoose && (
          <Text size="xs" c="dimmed">
            {refusal}
          </Text>
        )}
        {hasFacts && (
          <Box id={factsId} mt={4} data-departure-facts>
            {trainOff && <MayNotWorkNote />}
            {trainNotes.map((note) => (
              <Text key={note} size="xs" c="dimmed">
                {note}
              </Text>
            ))}
            {train && <ReasonNote reason={train.live?.reason} />}
            {train && <ViaPasses {...legs} />}
            {waypointStops.map((stop, index) => (
              <Text key={index} size="xs" c="dimmed">
                {waypointSatisfiedLabel(stop, groupStationLabel(stop, legs))}
              </Text>
            ))}
          </Box>
        )}
        {!train && (
          <>
            <Button
              variant="subtle"
              size="compact-sm"
              mt={4}
              className={`collapsedLegs__toggle ${classes.toggle}`}
              aria-expanded={open}
              aria-controls={detailsId}
              onClick={() => setOpen(!open)}
              leftSection={
                <svg
                  className="collapsedLegs__chevron"
                  width="14"
                  height="14"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  focusable="false"
                >
                  <path d="M4 6l4 4 4-4" />
                </svg>
              }
            >
              Details
              <VisuallyHidden> of {detailsOf}</VisuallyHidden>
            </Button>
            <Box id={detailsId} hidden={!open} mt="xs" data-departure-details>
              {mayBeOff && (
                <Box mb="xs">
                  <MayNotWorkNote />
                </Box>
              )}
              <RouteLegs {...legs} extraChangeMinutes={extraChangeMinutes} />
            </Box>
          </>
        )}
      </Box>
    </>
  );
  return canChoose ? <ClickableCard selected={selected}>{content}</ClickableCard> : <StaticCard>{content}</StaticCard>;
}
