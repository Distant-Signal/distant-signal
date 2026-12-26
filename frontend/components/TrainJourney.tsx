import type { ReactNode } from 'react';
import { Alert, Group, Loader, Stack, Text, Tooltip } from '@mantine/core';
import { DelayBadge } from './DelayBadge';
import { EtaBadge } from './EtaBadge';
import { JourneyProgress } from './JourneyProgress';
import { JourneyTimeline, isGenuineCallingPoint, type JourneyEndpointNames } from './JourneyTimeline';
import { formatDate, formatDateTime, formatTime, londonDayKey } from '@/lib/dateFormat';
import { trackedTrainDisplayName } from '@/lib/trackingName';
import { ServiceModeBadge } from './ServiceModeBadge';
import { isTimetableOnly, serviceNoun, TIMETABLE_ONLY_MESSAGE } from '@/lib/serviceMode';
import type { JourneyStop, TrainJourneyState } from '@/lib/types';
import type { TrainDetail } from '@/lib/api-types';
import { StateBadge } from './StateBadge';
import { PredictedStartNotice } from './PredictedStartNotice';
import { CancellationNotice } from './CancellationNotice';
import { trainCancellation } from '@/lib/cancellation';
import { consistentDueAt, legArrivalLabel, trainLeftNote, trainRanOnNote, type LegArrival } from '@/lib/legArrival';
import { stopDisplayArrival } from '@/lib/stopTimes';
import { legStopRange, rangeAmong, type LegStopRange } from '@/lib/legStopRange';
import { trainPosition } from '@/lib/trainPosition';
import { mayStillBeWaiting } from '@/lib/waitingForReport';

/** Renders one train's journey through every state the backend can
 * return, as laid out in
 * docs/superpowers/specs/2026-08-29-train-tracking-frontend-design.md and revised by
 * docs/superpowers/specs/2026-09-08-journey-timetable-overlay-design.md:
 * the scheduled timetable (`state.journeyStops`) is now the PRIMARY,
 * always-shown structure whenever it's available (i.e. whenever
 * `trainUid` is known -- `schedule_matched` or any `resolved` sub-state),
 * rendered once at the top level via `JourneyTimeline`, rather than nested
 * inside only the `resolved`+`en_route` branch the way the old
 * `JourneyDetails` denormalized summary was. `StatusMessage` below is the
 * original per-state switch, kept for its status copy/alerts.
 * `JourneyDetails`'s live-summary content (ETA badge, last-reported
 * location, overall delay, next calling point) renders ALONGSIDE
 * `JourneyTimeline`, not instead of it, whenever `resolutionStatus ===
 * 'resolved'`, so the top-level `EtaBadge`/"Last reported" summary stays visible even for the
 * common case of a resolved, en_route train that also has `journeyStops`.
 * `JourneyTimeline` renders additionally whenever `journeyStops` is
 * non-null, independent of `JourneyDetails`.
 *
 * `suppressTrainUidHeading`: `app/train/[uid]/[date]/page.tsx`'s
 * own `<h1>` already reads "Train {uid}" verbatim, and several
 * `StatusMessage` branches below print that exact same "Train {trainUid}"
 * line immediately under it -- a real duplicate, not just visually
 * similar text, since `state.trainUid` IS that page's own `uid`. Default
 * `false` keeps every other caller (`app/train/by-id/[trackingId]`, whose
 * own `<h1>` reads "Tracking Train {trackingId}" -- a DIFFERENT
 * identifier, so its "Train {trainUid}" line is new information, not a
 * repeat) rendering exactly as before. */
export function TrainJourney({
  state,
  trainDetail,
  suppressTrainUidHeading = false,
  skippedCrs,
  legOriginCrs,
  legDestinationCrs,
  legCalls,
  legArrival,
  notes,
  ownerControls,
}: {
  state: TrainJourneyState;
  /** Where the journey leg's train detail comes from (`trainDetail` on a
   * leg of `GET /Journeys/{id}`). `snapshot` and `unavailable` mean the
   * train has been pruned, so nothing about it is live and the waiting
   * copy must never show. `undefined` everywhere else (train pages), which
   * only ever hold a live train. */
  trainDetail?: TrainDetail | null | undefined;
  suppressTrainUidHeading?: boolean | undefined;
  /** CRS codes of stops on the journey-view leg this train is bound to
   * that a live Darwin sample reports as skipped today --
   * `undefined` for every caller outside the journey view, which has no
   * leg-scoped skip concept. Threaded straight through
   * to `JourneyTimeline`. */
  skippedCrs?: string[] | undefined;
  /** The journey-view leg's own origin CRS, where the traveller boards --
   * `undefined` for every caller outside the journey view. With
   * `legDestinationCrs` it picks the leg's stops (`legStopRange`):
   * `JourneyProgress` shows only those and `JourneyTimeline` collapses the
   * rest. */
  legOriginCrs?: string | null | undefined;
  /** The journey-view leg's own destination CRS -- `undefined` for every caller outside the journey
   * view, same posture as `skippedCrs`. Threaded straight through to
   * `JourneyTimeline`'s `legDestinationCrs`, see that prop's own doc
   * comment. */
  legDestinationCrs?: string | null | undefined;
  /** The calls the api says the leg boards and ends at, in
   * `state.journeyStops` (`servedLegCalls`), on a train that calls at one of
   * its stations twice. */
  legCalls?: LegStopRange | null | undefined;
  /** Set when the api says the passenger has got to this leg's own
   * destination: the leg reads as arrived, with its final delay there,
   * whatever the whole train is doing or did later (cancelled, still
   * running to a later stop, pruned). `'unknown'`: the api says arrived but
   * nothing is known of how, so the leg reads "No live record". `undefined`
   * everywhere else. */
  legArrival?: LegArrival | 'unknown' | undefined;
  /** The page's own lesser notices about the train ("Timetable may
   * change"), shown under its status, so a cancellation always comes first.
   * Not shown once the leg has arrived or the train was pruned. */
  notes?: ReactNode;
  /** What the train's owner can do about it (rename, stop tracking,
   * notifications), shown once the status, the last report and the delay
   * have said how it is doing. Not shown once the leg has arrived. */
  ownerControls?: ReactNode;
}) {
  // See `JourneyTimeline.tsx`'s own doc comment on `JourneyEndpointNames`
  // -- the tracked pin's own origin/destination, always known
  // even when a particular calling point's TIPLOC->CRS->name join didn't
  // resolve. Computed once here and threaded to both `JourneyProgress` and
  // `JourneyTimeline` so the two can never show a different label for the
  // same endpoint stop.
  const endpointNames: JourneyEndpointNames = {
    originName: state.pinOriginName ?? state.pinOriginCrs,
    destinationName: state.pinDestinationName ?? state.pinDestinationCrs,
  };

  // Filtered ONCE, here, rather than inside `JourneyProgress`/`JourneyTimeline`
  // independently -- see `isGenuineCallingPoint`'s own doc comment. Both
  // components derive their own index/total/marker-position entirely from
  // whatever `stops` array they're handed, so passing them the SAME filtered
  // array is what keeps their stop counts and positions from ever being able
  // to drift apart -- there is no separate filter step in either component
  // to fall out of sync with this one. `null` (no journeyStops at all) stays
  // `null`, preserving the exact guard semantics both `{... && (...)}` checks
  // below already relied on; filtering a non-null array can only ever shrink
  // it, never turn it back into `null`.
  // Past its departure by a wide margin, a train with no status is not
  // "waiting" (DS-648).
  const waitingExpected = mayStillBeWaiting(state);
  const visibleJourneyStops = state.journeyStops?.filter(isGenuineCallingPoint) ?? null;

  // The journey leg's own stops, from boarding to alighting, on that same
  // filtered list, so the progress line and the table agree on them. Only
  // in the journey view: a train page passes neither end, and gets `null`.
  // Once the leg has arrived it ends at the call the api's arrival is from,
  // which on a train that calls there twice may be the second.
  const reportedArrival = legArrival && { arrivedAt: legArrival === 'unknown' ? null : legArrival.arrivedAt };
  const servedCalls =
    legCalls && state.journeyStops && visibleJourneyStops
      ? rangeAmong(legCalls, state.journeyStops, visibleJourneyStops)
      : null;
  const legRange =
    visibleJourneyStops && (legOriginCrs || legDestinationCrs)
      ? legStopRange(visibleJourneyStops, legOriginCrs, legDestinationCrs, reportedArrival, servedCalls)
      : null;
  const positionIndex =
    legRange && visibleJourneyStops
      ? trainPosition(visibleJourneyStops, state.lastReportedLocation, endpointNames).index
      : -1;

  // A pruned train (DS-643): its live detail is gone, so none of the
  // waiting, planned or running states below can be true of it.
  // `schedule_matched` too: the api reports a pruned detail for either, and
  // a train it never reported on is not one that "got no report" (DS-638).
  // The arrival the leg ended with, against the public arrival at its own
  // destination: the stop list shows a stop's departure, so the label says
  // which time it is.
  // A circular leg, boarding and alighting at the train's origin, has no range
  // (it is the whole run): its destination is the last call there, not the
  // origin's departure.
  const sameCrs = (stop: JourneyStop) => stop.crs?.toUpperCase() === legDestinationCrs?.toUpperCase();
  const destinationStop =
    visibleJourneyStops && legDestinationCrs
      ? legRange
        ? (visibleJourneyStops.find((stop, index) => sameCrs(stop) && index === legRange.end) ?? null)
        : (visibleJourneyStops.findLast(sameCrs) ?? null)
      : null;
  const arrival: LegArrival | 'unknown' | undefined =
    legArrival && legArrival !== 'unknown' && destinationStop
      ? { ...legArrival, dueAt: consistentDueAt(legArrival, stopDisplayArrival(destinationStop)) }
      : legArrival;

  if (
    (state.resolutionStatus === 'resolved' || state.resolutionStatus === 'schedule_matched') &&
    (trainDetail === 'snapshot' || trainDetail === 'unavailable')
  ) {
    return (
      <Stack gap="sm" data-train-detail={trainDetail}>
        {arrival ? (
          <LegArrivedSummary
            state={state}
            suppressTrainUidHeading={suppressTrainUidHeading}
            arrival={arrival}
            legDestinationCrs={legDestinationCrs}
            visibleStops={visibleJourneyStops}
            destinationStop={destinationStop}
            kept
          />
        ) : (
          <KeptOutcome state={state} suppressTrainUidHeading={suppressTrainUidHeading} />
        )}
        <Text size="sm" c="dimmed" role="note">
          {KEPT_DETAIL_NOTE}
          {trainDetail === 'snapshot' ? ' The booked timetable is shown.' : ''}
        </Text>
        {ownerControls}
        {visibleJourneyStops && (
          <JourneyTimeline
            stops={visibleJourneyStops}
            endpointNames={endpointNames}
            skippedCrs={skippedCrs}
            legDestinationCrs={legDestinationCrs}
            legRange={legRange}
            trainPositionIndex={-1}
            legEnded={arrival !== undefined}
            legArrivedAt={legArrival && legArrival !== 'unknown' ? legArrival.arrivedAt : null}
            legArrivalDelayMinutes={legArrival && legArrival !== 'unknown' ? legArrival.delayMinutes : null}
          />
        )}
      </Stack>
    );
  }

  // The passenger has got off: nothing live about the train (its delay at
  // a later stop, its cancellation beyond the leg, where it is now) is
  // about this leg any more, so say how the leg ended and show its stops.
  if (arrival) {
    return (
      <Stack gap="sm">
        <LegArrivedSummary
          state={state}
          suppressTrainUidHeading={suppressTrainUidHeading}
          arrival={arrival}
          legDestinationCrs={legDestinationCrs}
          visibleStops={visibleJourneyStops}
          destinationStop={destinationStop}
        />
        {visibleJourneyStops && (
          <JourneyTimeline
            stops={visibleJourneyStops}
            endpointNames={endpointNames}
            skippedCrs={skippedCrs}
            legDestinationCrs={legDestinationCrs}
            legRange={legRange}
            trainPositionIndex={-1}
            legEnded
            legArrivedAt={legArrival && legArrival !== 'unknown' ? legArrival.arrivedAt : null}
            legArrivalDelayMinutes={legArrival && legArrival !== 'unknown' ? legArrival.delayMinutes : null}
          />
        )}
      </Stack>
    );
  }

  // A bus or ferry is never reported live: no waiting/pending states, no
  // live summary or progress bar -- only what it is and its timetable.
  if (isTimetableOnly(state)) {
    return (
      <Stack gap="sm">
        <TimetableOnlyMessage state={state} suppressTrainUidHeading={suppressTrainUidHeading} />
        {notes}
        {ownerControls}
        {visibleJourneyStops && (
          <JourneyTimeline
            stops={visibleJourneyStops}
            endpointNames={endpointNames}
            skippedCrs={skippedCrs}
            legDestinationCrs={legDestinationCrs}
            legRange={legRange}
          />
        )}
      </Stack>
    );
  }

  // A part-cancelled train that is still running (it starts short of its
  // booked origin) keeps its live status; the notice says what it no
  // longer serves. A train TRUST calls cancelled gets it from
  // `StatusMessage` instead.
  const runningCancellation = state.status === 'cancelled' ? null : trainCancellation(state);

  return (
    <Stack gap="sm">
      <StatusMessage state={state} suppressTrainUidHeading={suppressTrainUidHeading} />
      {runningCancellation && state.resolutionStatus === 'resolved' && (
        <CancellationNotice cancellation={runningCancellation} />
      )}
      {/* A predicted late start from the incoming train (DS-127): the api
          sends one only before Network Rail reports this train. */}
      <PredictedStartNotice prediction={state.predictedStart} />
      {notes}
      {/* A planned train (activated, not yet due to leave) has no movement
          to summarise: "No movement data reported yet" would only restate
          the waiting the planned copy deliberately holds back. */}
      {state.resolutionStatus === 'resolved' && state.trackingPhase !== 'planned' && <JourneyDetails state={state} />}
      {ownerControls}
      {visibleJourneyStops && (
        <JourneyProgress
          stops={visibleJourneyStops}
          trackingPhase={state.trackingPhase ?? null}
          resolutionStatus={state.resolutionStatus}
          status={state.status}
          trainUid={state.trainUid}
          mayHaveArrived={state.mayHaveArrived}
          lastReportedLocation={state.lastReportedLocation}
          endpointNames={endpointNames}
          legRange={legRange}
          waitingExpected={waitingExpected}
        />
      )}
      {visibleJourneyStops && (
        <JourneyTimeline
          stops={visibleJourneyStops}
          endpointNames={endpointNames}
          skippedCrs={skippedCrs}
          legDestinationCrs={legDestinationCrs}
          legRange={legRange}
          trainPositionIndex={positionIndex}
        />
      )}
    </Stack>
  );
}

/** How a leg ended for the passenger: "Arrived 3 min early at 14:02". The
 * delay is the final one at the leg's own destination, so no live badge. */
function LegArrivedSummary({
  state,
  suppressTrainUidHeading,
  arrival,
  legDestinationCrs,
  visibleStops,
  destinationStop,
  kept = false,
}: {
  state: TrainJourneyState;
  suppressTrainUidHeading: boolean;
  arrival: LegArrival | 'unknown';
  legDestinationCrs?: string | null | undefined;
  visibleStops: JourneyStop[] | null;
  destinationStop: JourneyStop | null;
  /** A pruned leg: its own "no live record" badge says it already. */
  kept?: boolean;
}) {
  // The pinned route ends where the subscription does, which can be further
  // on than the leg: beside "Arrived 3 min early" it would read as the
  // train's own end. A name the traveller chose stays.
  const pinEndsElsewhere =
    !state.customName &&
    !!legDestinationCrs &&
    !!state.pinDestinationCrs &&
    legDestinationCrs.toUpperCase() !== state.pinDestinationCrs.toUpperCase();
  const ranOn = arrival === 'unknown' ? null : trainRanOnNote(visibleStops, legDestinationCrs);
  const left = arrival === 'unknown' ? null : trainLeftNote(destinationStop);
  return (
    <Stack gap="xs">
      {showPinSummary(state, suppressTrainUidHeading) && !pinEndsElsewhere && (
        <Text size="sm" c="dimmed">
          {trackedTrainDisplayName(state)}
        </Text>
      )}
      {arrival === 'unknown' ? (
        kept ? null : (
          <Text size="sm" c="dimmed" data-leg-arrived>
            No live record
          </Text>
        )
      ) : (
        <Text fw={500} data-leg-arrived>
          {legArrivalLabel(arrival)}
        </Text>
      )}
      {left && (
        <Text size="sm" c="dimmed" data-leg-departure-note>
          {left}
        </Text>
      )}
      {ranOn && (
        <Text size="sm" c="dimmed" data-leg-ran-on>
          {ranOn}
        </Text>
      )}
    </Stack>
  );
}

/** The status block for a bus or ferry: its mode badge, its route, and
 * that it is timetabled only -- in place of every live-tracking state
 * ("Waiting to hear from Network Rail", "waiting for its first movement
 * report", ...), none of which can ever change for a service TRUST never
 * reports. */
function TimetableOnlyMessage({
  state,
  suppressTrainUidHeading,
}: {
  state: TrainJourneyState;
  suppressTrainUidHeading: boolean;
}) {
  return (
    <Stack gap="sm" data-testid="timetable-only">
      <Group gap="xs">
        <ServiceModeBadge mode={state.serviceMode} />
        {!suppressTrainUidHeading && (
          <Text size="xs" c="dimmed">
            {serviceNoun(state.serviceMode)} · UID {state.trainUid}
          </Text>
        )}
      </Group>
      {showPinSummary(state, suppressTrainUidHeading) && (
        <Text size="sm" c="dimmed">
          {trackedTrainDisplayName(state)}
        </Text>
      )}
      <Text size="sm">{TIMETABLE_ONLY_MESSAGE}. These are the scheduled times.</Text>
    </Stack>
  );
}

/** Whether the dimmed route-and-date line above a train's status is worth
 * showing. In the journey view (`suppressTrainUidHeading`) the leg card's
 * own title already names the leg's route and links the train by UID, so a
 * train with no route of its own and no custom name would only repeat
 * that as "Train W12345, 21 Oct 2026" -- or, before DS-111, a misleading
 * "Unknown station". Everywhere else it is the page's only route line. */
function showPinSummary(state: TrainJourneyState, suppressTrainUidHeading: boolean): boolean {
  return !suppressTrainUidHeading || !!state.customName || !!state.pinOriginCrs;
}

function StatusMessage({
  state,
  suppressTrainUidHeading,
}: {
  state: TrainJourneyState;
  suppressTrainUidHeading: boolean;
}) {
  // See `TrainJourney`'s own doc comment on `suppressTrainUidHeading`.
  // `null` renders nothing either way (`{trainUidLine}` below), so this
  // never hides a genuinely different fact -- it only ever removes an
  // exact repeat of the page's own `<h1>`.
  // Secondary and labelled: the commuter-facing name is the route and time
  // above; the UID is detail for those who want it.
  const trainUidLine =
    suppressTrainUidHeading || !state.trainUid ? null : (
      <Text size="xs" c="dimmed">
        UID {state.trainUid}
      </Text>
    );

  const waitingExpected = mayStillBeWaiting(state);
  const pinSummary = showPinSummary(state, suppressTrainUidHeading) ? (
    <Text size="sm" c="dimmed">
      {trackedTrainDisplayName(state)}
    </Text>
  ) : null;

  // Spec 2026-10-20 §3: no timetable match and no Network Rail report.
  // This used to fall through to "Waiting to hear from Network Rail" with a
  // spinner, for a train that will never report. `unresolved` keeps its
  // own copy below, which says the same for a pin the sweep gave up on.
  if (state.trackingPhase === 'noTimetable' && state.resolutionStatus !== 'unresolved') {
    return (
      <Stack gap="sm" data-tracking-phase="noTimetable">
        <Text fw={500} c="var(--ds-color-error-text)">
          Not matched to a timetable
        </Text>
        {pinSummary}
        <Text size="sm" c="dimmed">
          {noTimetableExplanation(state)}
        </Text>
      </Stack>
    );
  }

  // Spec 2026-10-20 §4: a timetabled train shows as planned, with its
  // timetabled times below, until Network Rail's first report is due.
  // After that the waiting copy below takes over, as before.
  if (state.trackingPhase === 'planned') {
    const expected = state.firstReportExpectedAt ?? null;
    return (
      <Stack gap="sm" data-tracking-phase="planned">
        <Text fw={500}>Planned</Text>
        {pinSummary}
        <Text size="sm" c="dimmed">
          {expected
            ? `These are the timetabled times. We expect Network Rail's first report by ${expectedReportTime(expected, state.serviceDate)}.`
            : 'These are the timetabled times. Live updates start when Network Rail first reports it.'}
        </Text>
      </Stack>
    );
  }

  if (state.resolutionStatus === 'pending') {
    return (
      <Stack gap="sm" role="status">
        <Group gap="sm">
          <Loader size="sm" />
          <Text fw={500}>Waiting to hear from Network Rail</Text>
        </Group>
        {pinSummary}
        <Text size="sm" c="dimmed">
          This train hasn&apos;t been matched to a live service yet. That&apos;s normal if it hasn&apos;t started
          running. Network Rail typically doesn&apos;t report a service until shortly before it departs. This page
          updates automatically.
        </Text>
      </Stack>
    );
  }

  if (state.resolutionStatus === 'schedule_matched') {
    const destination = state.scheduleDestinationName ?? state.scheduleDestinationCrs;
    return (
      <Stack gap="sm">
        <Group gap="xs">
          <Text fw={500}>
            {destination ? `Matched to the timetabled service to ${destination}` : 'Matched to a timetabled service'}
          </Text>
          <Tooltip label="This is the booked timetable, not a live report yet. It may change if Network Rail issues a late alteration, and we'll update this automatically once live tracking begins.">
            {/* A span for the tooltip to attach to: StateBadge takes no ref. */}
            <span className="ds-self-start">
              <StateBadge tone="neutral">As scheduled</StateBadge>
            </span>
          </Tooltip>
        </Group>
        {pinSummary}
        <Text size="sm" c="dimmed">
          Waiting for Network Rail&apos;s live tracking to begin.
        </Text>
      </Stack>
    );
  }

  if (state.resolutionStatus === 'unresolved') {
    return (
      <Stack gap="sm">
        <Text fw={500} c="var(--ds-color-error-text)">
          Couldn&apos;t be matched to a live service
        </Text>
        {pinSummary}
        <Text size="sm" c="dimmed">
          Network Rail never reported a matching service for this train. This won&apos;t resolve on its own. Try
          tracking the train again if it was a genuine mistake.
        </Text>
      </Stack>
    );
  }

  // resolutionStatus === 'resolved' from here on -- trainUid is non-null
  // per the backend's own resolution invariant (a tracked train is only
  // ever set to 'resolved' in the same write that sets train_uid), even
  // though the TypeScript type can't express that correlation across two
  // separate optional fields.
  if (state.status === 'awaiting_activation' || state.status === null) {
    return (
      <Stack gap="sm">
        <Text fw={500}>Matched to a timetabled train</Text>
        {pinSummary}
        <Text size="sm" c="dimmed">
          {waitingExpected ? 'Waiting for its first movement report.' : 'No movement report was received.'}
        </Text>
      </Stack>
    );
  }

  const cancellation = trainCancellation(state);
  if (state.status === 'cancelled' && cancellation) {
    return (
      <Stack gap="sm">
        <CancellationNotice cancellation={cancellation} />
        {trainUidLine}
        {pinSummary}
      </Stack>
    );
  }

  // `'completed'` is a REAL, backend-confirmed status -- an ARRIVAL event
  // Network Rail reported at this train's own final calling point, not an
  // inference. Two backend paths can set it, and they agree on that rule:
  // `trust_schema::journey::apply_movement`'s ingest-time
  // destination-CRS check, and (in practice the more common one, since the
  // first only fires when `trains.destination_crs` already happened to be
  // known as the event arrived) `api::data::journey::apply_confirmed_arrival`,
  // which reads the same fact off the journey timeline at request time,
  // anchored to the FINAL calling point by position -- so a circular
  // service that terminates back at its own origin CRS resolves correctly.
  // It gets its own distinct,
  // positive rendering below, entirely separate from the "may have
  // arrived" heuristic: that banner is deliberately worded as an
  // inference and must never be reachable for a train we actually KNOW
  // has arrived.
  if (state.status === 'completed') {
    const destination = state.scheduleDestinationName ?? state.scheduleDestinationCrs;
    const terminusStop = state.journeyStops?.at(-1) ?? null;
    const arrivalTime = terminusStop?.actualArrival ?? null;
    return (
      <Stack gap="sm">
        <Alert color="green" title="Arrived" variant="light">
          {destination
            ? `This train has arrived at ${destination}${arrivalTime ? `, at ${formatTime(arrivalTime)}` : ''}.`
            : 'This train has arrived at its final destination.'}
        </Alert>
        {trainUidLine}
        {pinSummary}
      </Stack>
    );
  }

  // Only reachable for 'en_route' here -- a genuinely confirmed arrival is
  // handled entirely by the `'completed'` branch above and never reaches
  // this point. `state.mayHaveArrived` is computed server-side
  // (`crates/api/src/data/journey.rs`'s `may_have_arrived`), from whether
  // now is more than 15 minutes past the ESTIMATED arrival at the
  // journey's final calling point -- replacing the old client-only
  // heuristic (`status === 'en_route' && nextCallingPoint === null`),
  // which fired almost always since `nextCallingPoint` is essentially
  // never populated in practice. Still deliberately worded as an
  // inference ("may have"), never asserted as fact.
  const mayHaveArrived = state.mayHaveArrived;

  return (
    <Stack gap="sm">
      {trainUidLine}
      {pinSummary}
      {mayHaveArrived && (
        // `color="yellow" variant="light"` makes Mantine's `defaultVariantColorsResolver`
        // resolve to `--mantine-color-yellow-light`/`-light-color` in both schemes, so
        // the light variant survives into dark unmodified. The dark pairing (background
        // `rgba(115,60,0,1)` on `--mantine-color-yellow-0`, `#fff9db`) is ~8.3:1 by the
        // WCAG relative-luminance formula, well above AA, so no override is needed
        // (the `-light-color` overrides in `app/globals.css` are scoped to the light
        // scheme only).
        <Alert color="yellow" title="May have arrived" variant="light">
          This journey may have arrived at its destination, but this is an inference, not a confirmed status from
          Network Rail.
        </Alert>
      )}
    </Stack>
  );
}

const KEPT_DETAIL_NOTE = 'Live details for this train are no longer kept.';

/** What a pruned leg still records about how its train's run ended:
 * cancelled, arrived, and the final delay. Nothing at all when the leg
 * has no outcome, so no state is invented. */
function KeptOutcome({
  state,
  suppressTrainUidHeading,
}: {
  state: TrainJourneyState;
  suppressTrainUidHeading: boolean;
}) {
  const cancellation = trainCancellation(state);
  const destination = state.scheduleDestinationName ?? state.scheduleDestinationCrs;
  return (
    <Stack gap="xs">
      {showPinSummary(state, suppressTrainUidHeading) && (
        <Text size="sm" c="dimmed">
          {trackedTrainDisplayName(state)}
        </Text>
      )}
      {state.status === 'cancelled' &&
        (cancellation ? (
          <CancellationNotice cancellation={cancellation} />
        ) : (
          <Text fw={500} c="var(--ds-color-error-text)">
            This train was cancelled.
          </Text>
        ))}
      {state.status === 'completed' && (
        <Text fw={500}>{destination ? `This train arrived at ${destination}.` : 'This train arrived.'}</Text>
      )}
      {state.status !== 'cancelled' && state.delayMinutes !== null && (
        <Group gap={6}>
          <Text size="sm">Final delay:</Text>
          <DelayBadge delayMinutes={state.delayMinutes} />
        </Group>
      )}
    </Stack>
  );
}

/** Why a train with no timetable match and no report can't be tracked,
 * and what to check: the UID and date for a train picked by UID, the
 * station, time and date for a departure-board pick. */
function noTimetableExplanation(state: TrainJourneyState): string {
  const date = formatDate(`${state.serviceDate}T12:00:00Z`);
  if (state.trainUid) {
    return `We can't find train ${state.trainUid} in the timetable for ${date}, so we can't track it. Check the UID and date. If they're right, it may have been cancelled or not published yet.`;
  }
  const origin = state.pinOriginName ?? state.pinOriginCrs;
  const from = origin ? ` from ${origin}` : '';
  return `We can't find a timetabled train${from} on ${date}, so we can't track it. Check the station, time and date.`;
}

/** The expected first report as a clock time, with its date when that
 * isn't the service date (the Activation for a train leaving just after
 * midnight comes the evening before). */
function expectedReportTime(expected: string, serviceDate: string): string {
  return londonDayKey(expected) === serviceDate ? formatTime(expected) : formatDateTime(expected);
}

/** The existing live-summary content (ETA badge, last-reported location,
 * overall delay, next calling point) -- rendered for every `resolved`
 * state, regardless of whether `journeyStops` is also present, per the
 * design doc §4's requirement that this summary stay visible alongside
 * `JourneyTimeline`, not be superseded by it. This also remains the ONLY
 * rendering for the one gap the design doc's §1 names: a resolved train
 * with no `journeyStops` at all (not itself a CIF-published schedule that
 * day). Unchanged from the pre-restructuring version, minus its own
 * now-redundant "no movement data" early return duplicating what
 * `TrainJourney` above already gates on via `resolutionStatus === 'resolved'`. */
function JourneyDetails({ state }: { state: TrainJourneyState }) {
  // trust-consumer carries the last measured delay forward when a train is
  // cancelled, so 0 means on time at its last report, and "on time" under
  // "Cancelled" is no news. Any other delay stays ("full" can also mean a
  // train that ran and has no stop list), as does a part-cancelled train's.
  const cancelled = state.status === 'cancelled';
  const delayMinutes =
    cancelled && state.delayMinutes === 0 && trainCancellation(state)?.kind === 'full' ? null : state.delayMinutes;
  const hasMovementData =
    state.lastReportedLocation !== null ||
    delayMinutes !== null ||
    state.nextCallingPoint !== null ||
    state.etaNext !== null;

  if (!hasMovementData) {
    return (
      <Stack gap={4}>
        <Text size="sm" c="dimmed">
          {cancelled ? 'No movement data reported.' : 'No movement data reported yet.'}
        </Text>
      </Stack>
    );
  }

  return (
    <Stack gap={4}>
      {state.lastReportedLocation && (
        <Text size="sm">
          Last reported: {state.lastReportedLocation}
          {state.lastEventType ? ` (${state.lastEventType.toLowerCase()})` : ''}
        </Text>
      )}
      {delayMinutes !== null && (
        <Group gap={6}>
          <Text size="sm">Delay:</Text>
          {/* `tt="none"`: Mantine's default Badge text is uppercase at 11px, and this
              badge's contrast is borderline (~3.5:1) at that size. WCAG's relaxed "large
              text" 3:1 threshold only applies at 18.66px bold or larger. Dropping the
              transform doesn't change the hex contrast ratio but removes uppercase's own
              legibility cost. */}
          <DelayBadge delayMinutes={delayMinutes} />
        </Group>
      )}
      {state.nextCallingPoint && <Text size="sm">Next calling point: {state.nextCallingPoint}</Text>}
      {/* `mayHaveArrived`/`destinationCrs`/`destinationName`: see `EtaBadge.tsx`'s own doc comment.
          Same `scheduleDestinationName ?? scheduleDestinationCrs` precedence
          `StatusMessage` already uses twice above for "destination" -- not
          `pinDestination*`, which is only what the user originally typed and may
          not be this train's real terminus. */}
      <EtaBadge
        etaNext={state.etaNext}
        etaSource={state.etaSource}
        mayHaveArrived={state.mayHaveArrived}
        destinationCrs={state.scheduleDestinationCrs}
        destinationName={state.scheduleDestinationName}
      />
    </Stack>
  );
}
