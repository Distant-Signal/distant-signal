import { useId, useState } from 'react';
import { Box, Button, Group, Radio, Text, VisuallyHidden } from '@mantine/core';
import { changesBadge } from '@/lib/displayLabels';
import {
  departureTimes,
  durationLabel,
  journeyOperators,
  journeyState,
  otherModes,
  routeNotes,
  worstLineSeverity,
  type JourneyState,
  type SetOff,
} from '@/lib/departureSummary';
import { CANCELLED_LABEL } from '@/lib/serviceStatus';
import type { TripPlanItinerary } from '@/lib/types';
import { ClickableCard, selectableCardRadioProps, StaticCard } from './ClickableCard';
import { DelayBadge } from './DelayBadge';
import { ItineraryLegs, type ItineraryLegsProps } from './ItineraryOption';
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

/** "1 change", or "Direct" for one train from end to end. */
function ChangesBadge({ itinerary }: { itinerary: TripPlanItinerary }) {
  const changes = changesBadge(itinerary);
  const direct = itinerary.legs.length === 1 && itinerary.legs[0]?.kind !== 'transfer';
  return (
    <StateBadge
      tone={changes.total === 0 ? 'good' : 'neutral'}
      {...(changes.breakdown !== undefined && { title: changes.breakdown })}
    >
      {direct ? 'Direct' : changes.label}
      {changes.breakdown !== undefined && <VisuallyHidden> ({changes.breakdown})</VisuallyHidden>}
    </StateBadge>
  );
}

/** One departure of a plain search on /plan: a summary to compare (times,
 * duration, changes, anything wrong), which is the radio's label, and the
 * legs behind "Details". Choosing a card opens it, so the visitor sees what
 * they are about to track; nothing closes on its own, which would move the
 * cards under the pointer. */
export function DepartureOption({
  selected,
  onSelect,
  setOff,
  extraChangeMinutes,
  initiallyOpen = false,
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
}) {
  const [open, setOpen] = useState(initiallyOpen);
  const detailsId = useId();
  const { itinerary, stationNames, operatorName } = legs;
  const hasTrainLeg = itinerary.legs.some((leg) => leg.kind === 'train');
  const times = departureTimes(itinerary, setOff, extraChangeMinutes);
  const state = journeyState(itinerary);
  const lineSeverity = worstLineSeverity(itinerary);
  const route = routeNotes(itinerary, (code) => stationNames?.get(code) ?? code);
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
      <Radio
        {...(hasTrainLeg && selectableCardRadioProps)}
        classNames={{
          body: classes.body,
          labelWrapper: classes.labelWrapper,
          ...(hasTrainLeg && selectableCardRadioProps.classNames),
        }}
        checked={selected}
        onChange={() => {
          setOpen(true);
          onSelect();
        }}
        disabled={!hasTrainLeg}
        label={
          <Box className={classes.summary} data-departure-summary>
            <Text fw={600} className={classes.times}>
              {heading}
            </Text>
            <Text size="sm" className={classes.duration}>
              {durationLabel(times.minutes)}
            </Text>
            <Group gap={6} className={classes.badges}>
              <ChangesBadge itinerary={itinerary} />
              <ServiceModeBadges itinerary={itinerary} />
              {state && <JourneyStateBadge state={state} />}
              {lineSeverity !== null && <StatusBadge severity={lineSeverity} />}
            </Group>
            {notes.length > 0 && (
              <Text size="sm" c="dimmed" className={classes.notes}>
                {notes.join(' · ')}
              </Text>
            )}
          </Box>
        }
      />
      <Box className={classes.details}>
        {itinerary.exceedsRecommendedChanges && (
          <Text size="xs" c="orange">
            More changes than usually recommended
          </Text>
        )}
        {!hasTrainLeg && (
          <Text size="xs" c="dimmed">
            This route needs no train, so there is nothing to track.
          </Text>
        )}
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
        <Box id={detailsId} hidden={!open} mt="xs" className={classes.legs} data-departure-details>
          {itinerary.liveFeasible === false && (
            <Text size="xs" c="red" mb={4}>
              Live data says this route may no longer work
            </Text>
          )}
          <ItineraryLegs {...legs} />
        </Box>
      </Box>
    </>
  );
  return hasTrainLeg ? (
    <ClickableCard selected={selected}>{content}</ClickableCard>
  ) : (
    <StaticCard>{content}</StaticCard>
  );
}
