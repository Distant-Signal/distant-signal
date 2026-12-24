import {
  Group,
  Table,
  TableScrollContainer,
  TableThead,
  TableTbody,
  TableTr,
  TableTh,
  TableTd,
  Text,
  VisuallyHidden,
} from '@mantine/core';
import { formatTime } from '@/lib/dateFormat';
import { DelayBadge } from './DelayBadge';
import { PhoneLabel } from './PhoneLabel';
import { PlatformBadge } from './PlatformBadge';
import { TextLink } from './TextLink';
import {
  isPassingPoint,
  isRoadOrWaterStop,
  isWorkingOnlyCall,
  stopDirectionLabels,
  stopDisplayArrival,
  stopDisplayTime,
} from '@/lib/stopTimes';
import type { JourneyStop } from '@/lib/types';
import { StateBadge } from './StateBadge';
import { LegStopsDisclosure } from './LegStopsDisclosure';
import type { LegStopRange } from '@/lib/legStopRange';

/** The tracked pin's origin/destination display names --
 * always derivable from `TrainJourneyState.pinOriginCrs`/`pinOriginName`/
 * `pinDestinationCrs`/`pinDestinationName` even when the server-side
 * TIPLOC->CRS->name join (`crates/api/src/data/journey.rs`) couldn't
 * resolve a particular calling point's own name/CRS -- the pin is what the
 * user tracked, not something read off the timetable. `null` on either
 * side is still a legitimate value (an NR-primary subscription with no
 * pinned destination, or one created before any schedule match resolved a
 * name for the pinned CRS); `journeyStopLabel` treats that exactly like
 * "no seed available" and falls through to its own generic fallback. */
export interface JourneyEndpointNames {
  originName: string | null;
  destinationName: string | null;
}

/** Renders the full scheduled timetable as the primary structure of the
 * train detail page, with live actual-vs-scheduled data overlaid per stop
 * once available -- see
 * docs/superpowers/specs/2026-09-08-journey-timetable-overlay-design.md §4.
 * Rendered whenever `TrainJourneyState.journeyStops` is non-null,
 * independent of `resolutionStatus`/`status` -- this is the restructuring
 * the design doc's §4 describes: the timeline is no longer nested inside
 * one branch of the status switch.
 *
 * A real `Table`, not a stack of flex rows -- a calling-point list is
 * genuinely tabular data (one station per row, the same four facts about
 * each), and a stack of independently-sized `Group`s can't keep a column
 * aligned down the list once row content varies in length, which is
 * exactly what adding a variable-width estimated time made worse rather
 * than better. `TableScrollContainer` keeps a long station name from
 * forcing the whole page to scroll horizontally on a narrow screen --
 * the table scrolls in its own box instead.
 *
 * Flat `TableThead`/`TableTr`/... named exports, not the `Table.Thead`
 * dot-notation compound API -- this component is rendered from a Server
 * Component chain (`page.tsx` -> `TrainJourney.tsx` -> here, none of them
 * carrying `"use client"`), and the compound API pulls in a
 * `"use client"`-tainted import chain that resolves to `undefined` at
 * runtime in that context -- the same reason `AllLinesTable.tsx` and
 * `lines/[id]/history/page.tsx` use the flat exports instead. */
export function JourneyTimeline({
  stops,
  endpointNames,
  skippedCrs,
  legDestinationCrs,
  legRange,
  trainPositionIndex = -1,
  legEnded = false,
  legArrivalDelayMinutes = null,
  legArrivedAt = null,
}: {
  stops: JourneyStop[];
  endpointNames?: JourneyEndpointNames | undefined;
  /** CRS codes of stops on THIS leg that a live Darwin sample reports as
   * no longer being called at today -- optional, `undefined` for
   * every caller outside the journey view (single-train tracking has no
   * leg-scoped skip concept). At most two entries in
   * practice (a leg's own origin and/or destination), but this accepts a
   * plain list rather than two named booleans so `JourneyStopRow` doesn't
   * need to know which end it's rendering. */
  skippedCrs?: string[] | undefined;
  /** The CRS the TRAVELLER themselves gets off at on this leg
   * (`JourneyLegDetail.destinationCrs`) -- distinct from the underlying
   * train's own overall terminus, which may run on past it (2026-09-22 UX
   * review finding I16/2.7: "the traveller gets off at York, which is a
   * plain-weight row indistinguishable from Peterborough"). `undefined`
   * for every caller outside the journey view (a bare `/train/[uid]` page
   * has no "leg" concept at all -- the train's own terminus already gets
   * the bold `Origin`/`Terminate` treatment `stop.kind` drives below). When
   * given and it resolves to a real row, that row is bolded regardless of
   * `stop.kind`, gets a small "You get off here" marker, and every row
   * PAST it is dimmed -- the rest of the train's route is real information
   * but not what this leg's traveller needs to read first. */
  legDestinationCrs?: string | null | undefined;
  /** A journey leg's own stops within `stops` (`legStopRange`, the same
   * range `JourneyProgress` is clipped to). Given, only those rows show,
   * from the boarding stop to the alighting stop; the train's stops before
   * and after go behind collapsed `LegStopsDisclosure`s. `null` or omitted
   * (a train page, or a leg whose stops weren't found) lists every stop. */
  legRange?: LegStopRange | null | undefined;
  /** The train's position as an index into `stops` (`trainPosition`), or
   * `-1`. Only read with `legRange`: when it falls in a collapsed part,
   * that part's control says where the train was last reported. */
  trainPositionIndex?: number | undefined;
  /** The passenger has got off at the leg's destination: the stops after it
   * are the train's own onward run, labelled so. */
  legEnded?: boolean | undefined;
  /** With `legEnded`: the leg's own delay at its destination, measured on the
   * arrival. The stop's own delay follows its latest report, a departure once
   * the train has left, so on that row it would be a different figure. */
  legArrivalDelayMinutes?: number | null | undefined;
  /** With `legEnded`: when the train arrived at the leg's destination. The
   * stop's own actuals follow its last report, the departure. */
  legArrivedAt?: string | null | undefined;
}) {
  const total = stops.length;
  // Genuinely degenerate case: every stop -- including
  // the two endpoints, even after seeding them from the pin -- has nothing
  // to display. Rendering N rows of "Stop 1"/"Stop 2"/... would look like a
  // real, if terse, timetable; it isn't one, so this collapses to a single
  // honest line instead. `total > 0` guards a genuinely-empty list, which
  // `TrainJourney.tsx` never renders this component for anyway
  // (`{state.journeyStops && ...}`) but `every` on `[]` is vacuously `true`.
  const allUnnamed =
    total > 0 && stops.every((stop, index) => resolvedStopLabel(stop, index, total, endpointNames) === null);

  if (allUnnamed) {
    return (
      <Text size="sm" c="dimmed">
        {total} {total === 1 ? 'stop' : 'stops'} (station names unavailable)
      </Text>
    );
  }

  // Delay and Platform can be empty on EVERY row: Platform is origin-only by
  // design (`PlatformBadge`'s own doc comment on the last cell below), and Delay
  // is `null` per stop whenever the backend has no per-stop diff yet even though
  // the train's own overall delay is known. Two permanently-blank columns read
  // as "broken" and cost real width on a 390px card -- hide either column
  // outright when NO row in this stop list has anything to show in it, rather
  // than rendering an always-empty header cell down every row.
  const showDelayColumn =
    stops.some((stop) => stop.delayMinutes !== null) ||
    (legEnded && legArrivedAt !== null && legArrivalDelayMinutes !== null);
  // `displayPlatform` (DS-127) includes a booked, not yet confirmed
  // platform, so the column shows from the start; an older response has
  // only the live `platform`.
  const showPlatformColumn = stops.some((stop) => (stop.displayPlatform ?? stop.platform) != null);

  // The leg's own destination row, if `legDestinationCrs` resolves to one
  // of these stops -- case-insensitive, matching `isSkippedOnLeg`'s own
  // comparison below. `-1` (not found, or no leg destination to look for
  // at all -- a bare `/train/[uid]` caller) means every row below takes
  // the "not past it" branch, i.e. no dimming, exactly today's behaviour.
  // On a train that calls there twice, the leg range's own alighting stop
  // is the one meant.
  const rangeEnd = legRange ? stops[legRange.end] : undefined;
  const legDestinationIndex = legDestinationCrs
    ? legRange && rangeEnd?.crs?.toUpperCase() === legDestinationCrs.toUpperCase()
      ? legRange.end
      : legRange
        ? stops.findIndex((stop) => stop.crs?.toUpperCase() === legDestinationCrs.toUpperCase())
        : // No range: the whole run, so a circular leg ends at the last call there.
          stops.findLastIndex((stop) => stop.crs?.toUpperCase() === legDestinationCrs.toUpperCase())
    : -1;

  // `skippedCrs` is about the leg's own two calls, so on a train that calls
  // at one of those stations twice the other visit is not marked.
  const isLegEnd = (index: number) => !legRange || index === legRange.start || index === legRange.end;

  const row = (stop: JourneyStop, index: number) => (
    <JourneyStopRow
      key={`${stop.crs ?? 'unknown'}-${index}`}
      stop={stop}
      index={index}
      total={total}
      endpointNames={endpointNames}
      skippedCrs={isLegEnd(index) ? skippedCrs : undefined}
      showDelayColumn={showDelayColumn}
      showPlatformColumn={showPlatformColumn}
      isLegDestination={legDestinationIndex !== -1 && index === legDestinationIndex}
      isPastLegDestination={legDestinationIndex !== -1 && index > legDestinationIndex}
      legEnded={legEnded}
      legArrivalDelayMinutes={legArrivalDelayMinutes}
      legArrivedAt={legArrivedAt}
    />
  );
  const rows = (from: number, to: number) => stops.slice(from, to + 1).map((stop, offset) => row(stop, from + offset));
  const colSpan = 3 + (showDelayColumn ? 1 : 0) + (showPlatformColumn ? 1 : 0);
  const positionHint = (from: number, to: number) => {
    if (trainPositionIndex < from || trainPositionIndex > to) return null;
    const at = stops[trainPositionIndex];
    return at ? `Train last reported at ${journeyStopLabel(at, trainPositionIndex, total, endpointNames)}` : null;
  };
  // The train ran on past the passenger's stop: it has been reported leaving
  // it, or reporting at a later stop. A later stop that is merely forecast, or
  // not yet marked cancelled on a train that ended short, is not a run on.
  const trainWentOn =
    legEnded &&
    !!legRange &&
    (stops[legRange.end]?.actualDeparture != null ||
      stops.slice(legRange.end + 1).some((stop) => stop.actualArrival !== null || stop.actualDeparture !== null));
  const first = stops[0];
  const last = stops[total - 1];

  return (
    // The minimum width is for `sm` and up only; below it the table is as
    // narrow as its content allows (`.journeyTimeline` in globals.css),
    // with the delay under the Actual time and short badge labels.
    <TableScrollContainer
      minWidth={showDelayColumn || showPlatformColumn ? 420 : 320}
      className="journeyTimelineScroll"
    >
      <Table verticalSpacing={6} horizontalSpacing="sm" aria-label="Journey timeline" className="journeyTimeline">
        <TableThead>
          <TableTr>
            <TableTh>Station</TableTh>
            <TableTh>Scheduled</TableTh>
            {/* "Actual" not "Actual / est." (2.8): the shorter header
                still says what the column is once "est." is also visibly
                prefixed on every estimated cell it applies to, and the
                extra ~40px it was costing is exactly what pushed this
                table past 390px on its own. */}
            <TableTh>Actual</TableTh>
            {showDelayColumn && <TableTh className="journeyTimeline__delayColumn">Delay</TableTh>}
            {/* "Plat" below `sm`, where the column is only as wide as a
                badge reading "4"; still "Platform" to a screen reader. */}
            {showPlatformColumn && (
              <TableTh>
                <PhoneLabel full="Platform" compact="Plat" />
              </TableTh>
            )}
          </TableTr>
        </TableThead>
        {legRange && legRange.start > 0 && first && (
          <LegStopsDisclosure
            part="earlier"
            label={`Earlier stops from ${journeyStopLabel(first, 0, total, endpointNames)} (${legRange.start})`}
            colSpan={colSpan}
            hint={positionHint(0, legRange.start - 1)}
          >
            {rows(0, legRange.start - 1)}
          </LegStopsDisclosure>
        )}
        <TableTbody>{legRange ? rows(legRange.start, legRange.end) : rows(0, total - 1)}</TableTbody>
        {legRange && legRange.end < total - 1 && last && (
          <LegStopsDisclosure
            part="later"
            label={`${trainWentOn ? 'Train went on after you got off, to' : 'Later stops to'} ${journeyStopLabel(last, total - 1, total, endpointNames)} (${total - 1 - legRange.end})`}
            colSpan={colSpan}
            hint={positionHint(legRange.end + 1, total - 1)}
          >
            {rows(legRange.end + 1, total - 1)}
          </LegStopsDisclosure>
        )}
      </Table>
    </TableScrollContainer>
  );
}

/** Whether a `JourneyStop` is a genuine calling point a passenger would
 * recognize, as opposed to a bare CIF timing point the train runs through
 * with no booked call at all -- a running junction, points, or similar
 * marker with no timetabled arrival/departure whatsoever. Real example
 * (2026-09-24 bug report, train `L81634`): `HCRTJN` (Hampton Court
 * Junction), `BRLANJN` (Berrylands Junction), and `WATRLWC` (the
 * Windsor-lines approach into Waterloo) each arrive with `crs: null`,
 * `name: null`, `scheduledArrival: null`, `scheduledDeparture: null` --
 * confirmed against the raw `callingPoints` relay too
 * (`bookedArrival`/`bookedDeparture` both `null` there as well). This is
 * exactly the case `crates/api/src/data/journey.rs`'s `tiploc_key` doc
 * comment (point 2, "a genuine non-station timing point") flags as
 * correctly unresolvable and explicitly leaves as an open product
 * question -- "how (or whether) they should appear in a passenger-facing
 * calling-point list". Product decision, 2026-09-24: they should not --
 * they get no row/node at all, rather than rendering as a noisy, anonymous
 * "Stop N".
 *
 * The signal here is deliberately narrow: `crs === null` ALONE is NOT
 * enough. A stop can have a real, non-null `scheduledArrival`/
 * `scheduledDeparture` -- a genuine booked calling point -- whose name/CRS
 * simply failed to resolve server-side (the Vauxhall/Northampton class of
 * gap `journeyStopLabel`'s own doc comment below describes). That row is
 * real and must still render, with the "Stop N" fallback label, exactly as
 * today. Only a stop with NEITHER an identity NOR any booked time at all
 * (`crs`, `scheduledArrival`, AND `scheduledDeparture` all `null`) is the
 * reliable "never a real calling point a passenger would recognize"
 * signal -- a genuine timing point like the three above has no booked
 * public time in the raw CIF data to begin with, so this can never
 * misfire against a stop whose booked time is merely still pending overlay
 * (that field is populated straight from the schedule, not live data).
 *
 * Applied ONCE, in `TrainJourney.tsx`, to filter `state.journeyStops`
 * before it's handed down to `JourneyProgress` and `JourneyTimeline` --
 * never reimplemented inside either of those components independently --
 * so the two views can never disagree about which stops exist, or about
 * their indices/counts/positions. */
export function isGenuineCallingPoint(stop: JourneyStop): boolean {
  // A passing point at a station (the train runs through Watford Junction
  // without stopping) has a CRS but no stop times: it belongs only in the
  // detailed working-timetable view (`WorkingTimetable.tsx`).
  if (isPassingPoint(stop)) return false;
  // A working-only call (2026-10-06): the train stops at a signal, loop or
  // depot with no public time there -- a staff-timetable detail, not a
  // calling point. It used to pass the time check below and render as
  // "Stop N".
  if (isWorkingOnlyCall(stop)) return false;
  return stop.crs !== null || stop.scheduledArrival !== null || stop.scheduledDeparture !== null;
}

/** The calling-point display name for a `JourneyStop` if one can be
 * resolved without falling back to a generic by-index placeholder --
 * `null` means "nothing to show here", which is exactly the signal
 * `JourneyTimeline`'s all-unnamed collapse (above) needs and a
 * `journeyStopLabel` that always returns a string can't give it.
 *
 * Exported (not just module-private) for `JourneyProgress.tsx`'s
 * `reportedLocationIndex`, which must match a reported station NAME
 * against these rows WITHOUT the by-index "Stop 3" placeholder
 * `journeyStopLabel` appends -- a placeholder is not a station name and
 * must never be what a name match lands on. */
export function resolvedStopLabel(
  stop: JourneyStop,
  index: number,
  total: number,
  endpointNames: JourneyEndpointNames | undefined,
): string | null {
  if (stop.name) return stop.name;
  if (stop.crs) return stop.crs;
  if (index === 0 && endpointNames?.originName) return endpointNames.originName;
  if (index === total - 1 && endpointNames?.destinationName) return endpointNames.destinationName;
  return null;
}

/** The calling-point display name for a `JourneyStop`: its resolved name,
 * falling back to the bare CRS code, falling back (at the first/last row
 * only) to the tracked pin's own origin/destination name -- always known
 * even when the timetable data isn't -- and finally to a
 * by-INDEX placeholder ("Stop 3"), never the old "Unknown location"
 * string: a server-side TIPLOC/CRS join failure is real and rare now (see
 * `crates/api/src/data/journey.rs`'s `tiploc_key` doc comment), not
 * evidence the row itself is bogus, so it still deserves a row, just not a
 * one-size-fits-all label that reads as an error. Shared with
 * `JourneyProgress.tsx`, which reuses this exact fallback chain for its own
 * node labels/tooltips/captions -- see that file's own doc comments for why
 * it must match this one. `endpointNames`/`index`/`total` are optional-ish
 * (index/total have no sensible default, but `endpointNames` may be
 * omitted) purely so a caller with no pin data on hand still compiles. */
export function journeyStopLabel(
  stop: JourneyStop,
  index: number,
  total: number,
  endpointNames?: JourneyEndpointNames,
): string {
  return resolvedStopLabel(stop, index, total, endpointNames) ?? `Stop ${index + 1}`;
}

/** The caption shown under a skipped stop's name -- hedged appropriately
 * for `stop.skipSource`'s own confidence level (see
 * `crates/api/src/data/journey.rs`'s `SkipSource` doc comment). `'Darwin'`
 * and `'Both'` share the confident wording: Darwin's own explicit
 * per-calling-point flag is treated as authoritative either way, and
 * `'Both'` only adds TRUST's own running data corroborating it. `'Trust'`
 * alone is an INFERENCE about what a real-time `PASS` message means for a
 * booked stop -- see this module's own `skipped` comment on
 * `JourneyStopRow` -- and must never be asserted as flatly as the Darwin
 * case (docs/superpowers/specs/2026-09-04-option-b-live-consumer-design.md's
 * still-open PASS-mapping caveat). `null` (not actually skipped) renders
 * nothing -- callers only reach this once `stop.stopStatus === 'Skipped'`. */
function skipCaption(skipSource: JourneyStop['skipSource']): string | null {
  switch (skipSource) {
    case 'Darwin':
    case 'Both':
      return 'Did not stop here';
    case 'Trust':
      return 'Does not appear to have stopped here';
    default:
      return null;
  }
}

function delayBadge(delayMinutes: number | null) {
  if (delayMinutes === null) return null;
  return <DelayBadge delayMinutes={delayMinutes} compact />;
}

function JourneyStopRow({
  stop,
  index,
  total,
  endpointNames,
  skippedCrs,
  showDelayColumn,
  showPlatformColumn,
  isLegDestination,
  isPastLegDestination,
  legEnded,
  legArrivalDelayMinutes,
  legArrivedAt,
}: {
  stop: JourneyStop;
  index: number;
  total: number;
  endpointNames?: JourneyEndpointNames | undefined;
  skippedCrs?: string[] | undefined;
  showDelayColumn: boolean;
  showPlatformColumn: boolean;
  isLegDestination: boolean;
  isPastLegDestination: boolean;
  legEnded: boolean;
  legArrivalDelayMinutes: number | null;
  legArrivedAt: string | null;
}) {
  const label = journeyStopLabel(stop, index, total, endpointNames);
  // Leg-scoped, live-Darwin-sample-derived signal (§5.2) -- distinct from
  // `stop.stopStatus === 'Skipped'` below, which is the pre-existing
  // whole-route, schedule/TRUST-derived signal. The two can legitimately
  // agree on the same stop; this one is additive, not a replacement.
  const isSkippedOnLeg =
    stop.crs !== null && (skippedCrs ?? []).some((crs) => crs.toUpperCase() === stop.crs?.toUpperCase());
  // The PUBLIC time first (what the station screens show), falling back to
  // the working time only for a schedule stored before public times were.
  // The leg's own destination, once the passenger got off: its ARRIVAL, not
  // the departure the rest of the list shows (a station screen lists a
  // through stop by its departure, so the two can differ by minutes).
  // Only the arrival the leg itself reports: a stop's own actuals follow its
  // last report, the departure, and must not be paired with arrival wording.
  const arrivedAt = legEnded ? legArrivedAt : null;
  const arrivalRow = isLegDestination && arrivedAt !== null;
  // No arrival time to show (a pick-up-only stop): none, not the departure's.
  const scheduled = arrivalRow ? stopDisplayArrival(stop) : stopDisplayTime(stop);
  const directionLabels = stopDirectionLabels(stop);
  const actual = arrivalRow ? arrivedAt : (stop.actualDeparture ?? stop.actualArrival);
  // On the arrival row, the leg's own delay or none: the stop's is a departure's.
  const shownDelay = arrivalRow ? legArrivalDelayMinutes : stop.delayMinutes;
  // A booked calling point the train did NOT call at today -- computed
  // server-side (`crates/api/src/data/journey.rs`'s `apply_stop_status`)
  // from either signal: a reported TRUST `PASS` at this booked stop, or
  // Darwin's own explicit per-calling-point skip flag for this service.
  // Either way `actual*` is left `null` (a PASS no longer populates it --
  // see `overlay_movement_events`'s own doc comment -- and a Darwin-only
  // skip never had one to begin with), so a forward-looking "est." time
  // (`apply_delay_estimates`, propagated from the train's current overall
  // delay) would be actively wrong here, not just incomplete: this stop is
  // not still ahead of the train. Suppressed below in favour of the
  // `skipCaption` line instead.
  const skipped = stop.stopStatus === 'Skipped';
  // `isSkippedOnLeg` suppresses the "est." exactly as `skipped` does, and
  // for the identical reason: a leg-scoped Darwin skip says this train is
  // no longer calling here either, so a forward-propagated estimate is a
  // confident, wrong ETA for a stop the train won't make (2026-09-22 UX
  // review, I13 -- "York 18:00 est. 18:22" on a train that isn't stopping
  // at York). The two signals reach this row by different routes
  // (`stop.stopStatus` is whole-route and server-computed; `skippedCrs` is
  // the leg's own origin/destination check) but they mean the same thing
  // about this row's time.
  // In a cancelled part of the run (DS-181): struck through, with a
  // "Cancelled" badge so the strike-through is never the only signal, and
  // no estimate (the train won't be there).
  const cancelled = stop.cancelled;
  const estimated = skipped || isSkippedOnLeg || cancelled ? null : (stop.estimatedDeparture ?? stop.estimatedArrival);
  const reached = actual !== null;
  const caption = skipped ? skipCaption(stop.skipSource) : null;
  // The train's own `Origin`/`Terminate` kind already bolds its two ends, but on
  // a multi-leg journey the TRAVELLER's own destination for THIS leg can be an
  // ordinary `Intermediate` row further up the train's route (a York passenger
  // on a KGX->Edinburgh service). `isLegDestination` bolds it regardless of
  // `stop.kind` and adds the marker below; rows past it are real information
  // (the rest of the TRAIN's journey) but not what this leg's own traveller
  // needs to read first, so they're dimmed rather than removed.
  const bold = stop.kind === 'Origin' || stop.kind === 'Terminate' || isLegDestination;

  return (
    <TableTr>
      <TableTd>
        <Group gap={6} wrap="nowrap">
          <Text
            fw={bold ? 700 : 400}
            {...((isPastLegDestination || !reached) && { c: 'dimmed' })}
            {...(cancelled && { td: 'line-through', 'data-cancelled': 'true' })}
          >
            {/* A bus stop or ferry terminal has no station page of its own:
                it links to the station it belongs to, when it has one. */}
            {isRoadOrWaterStop(stop) && stop.parentCrs ? (
              <TextLink href={`/stations/${stop.parentCrs}`} underline="always" inline>
                {label}
              </TextLink>
            ) : (
              label
            )}
          </Text>
          {isSkippedOnLeg && (
            <StateBadge tone="critical" size="sm">
              Skipped
            </StateBadge>
          )}
          {cancelled && (
            <StateBadge tone="critical" size="sm">
              Cancelled
            </StateBadge>
          )}
          {/* "Set down only" / "Pick up only" / "Request stop": text, not
              colour, carries the meaning. */}
          {directionLabels.map((directionLabel) => (
            <StateBadge key={directionLabel} tone="neutral" size="sm">
              {directionLabel}
            </StateBadge>
          ))}
        </Group>
        {isLegDestination && (
          <Text size="sm" c="grape" fw={500}>
            {arrivalRow ? 'You get off here. Arrival times shown.' : 'You get off here'}
          </Text>
        )}
        {caption && (
          <Text size="sm" c="dimmed">
            {caption}
          </Text>
        )}
      </TableTd>
      <TableTd>
        {scheduled && (
          <Text size="sm" c="dimmed" {...(cancelled && { td: 'line-through' })}>
            {formatTime(scheduled)}
          </Text>
        )}
      </TableTd>
      <TableTd>
        {actual ? (
          <Text size="sm" {...(isPastLegDestination && { c: 'dimmed' })}>
            {formatTime(actual)}
          </Text>
        ) : (
          estimated && (
            // Visually distinguished from a confirmed actual time -- muted
            // and italic, with an explicit "est." prefix, never rendered
            // for a stop that already has a real reported time above.
            <Text
              size="sm"
              c="dimmed"
              fs="italic"
              {...(stop.estimateSource === 'previous-working' && {
                title: 'Predicted from the incoming train',
                'data-estimate-source': 'previous-working',
              })}
            >
              {/* "est." is read as a word, or letter by letter: the full
                word is for a screen reader. */}
              <span aria-hidden="true">est.</span>
              <VisuallyHidden>estimated</VisuallyHidden> {formatTime(estimated)}
              {stop.estimateSource === 'previous-working' && (
                <VisuallyHidden>, predicted from the incoming train</VisuallyHidden>
              )}
            </Text>
          )
        )}
        {/* Below `sm` the delay sits here, under the time, and the Delay
            column is hidden (`.journeyTimeline__stackedDelay`). */}
        {showDelayColumn && shownDelay !== null && (
          <div className="journeyTimeline__stackedDelay">{delayBadge(shownDelay)}</div>
        )}
      </TableTd>
      {/* `stop.delayMinutes` is already `null` for a skipped stop
          (`apply_stop_status`'s own documented decision -- the PASS event's
          actual-vs-planned diff isn't a delay any passenger experienced AT
          this stop), so `delayBadge` naturally renders nothing extra here
          without this cell needing its own `skipped` check. Column itself
          omitted entirely (`showDelayColumn`) when no row in the whole
          list has a delay figure at all (2.10/M21) -- an always-empty
          column reads as broken, not as "nothing to report". */}
      {showDelayColumn && <TableTd className="journeyTimeline__delayColumn">{delayBadge(shownDelay)}</TableTd>}
      {/* `null` for every stop except (today) the ORIGIN -- see
          `JourneyStop.platform`'s own doc comment in `lib/types.ts` for
          why Darwin genuinely has no platform signal for the rest of the
          route. `PlatformBadge` itself renders nothing for a `null`
          platform, so this cell is simply empty for those stops -- no
          placeholder text invented to fill it. Column itself omitted
          (`showPlatformColumn`) when NO stop in the list has a known
          platform (2.10/M21) -- the common case for anything but a leg
          whose origin platform was captured at pin time. */}
      {showPlatformColumn && (
        <TableTd>
          <PlatformBadge
            platform={stop.platform}
            plannedPlatform={stop.plannedPlatform}
            platformChanged={stop.platformChanged}
            platformStatus={stop.platformStatus}
            bookedPlatform={stop.bookedPlatform}
            platformBasis={stop.platformBasis}
            compact
          />
        </TableTd>
      )}
    </TableTr>
  );
}
