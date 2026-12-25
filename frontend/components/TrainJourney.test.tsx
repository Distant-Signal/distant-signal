import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { TrainJourney } from './TrainJourney';
import type { JourneyStop, TrackedTrainState } from '@/lib/types';
import { byVisibleText } from '@/test/routeText';
import { JOURNEY_STOP_DEFAULTS, TRACKED_TRAIN_STATE_DEFAULTS } from '@/test/apiDefaults';

// "Waiting for its first movement report" is gated on the train not having
// long departed (lib/waitingForReport.ts), so these tests fix the clock to
// the fixtures' own service day.
function atServiceDay(): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-08-28T08:00:00Z'));
}
afterEach(() => {
  vi.useRealTimers();
});

function journeyStop(overrides: Partial<JourneyStop>): JourneyStop {
  return {
    ...JOURNEY_STOP_DEFAULTS,
    crs: 'RDG',
    name: 'Reading',
    tiploc: null,
    kind: 'Intermediate',
    scheduledArrival: null,
    scheduledDeparture: null,
    actualArrival: null,
    actualDeparture: null,
    estimatedArrival: null,
    estimatedDeparture: null,
    lastEventType: null,
    variationStatus: null,
    delayMinutes: null,
    stopStatus: 'Unknown',
    skipSource: null,
    platform: null,
    plannedPlatform: null,
    platformChanged: false,
    ...overrides,
  };
}

function baseState(overrides: Partial<TrackedTrainState> = {}): TrackedTrainState {
  return {
    ...TRACKED_TRAIN_STATE_DEFAULTS,
    id: 1,
    serviceDate: '2026-08-28',
    pinOriginCrs: 'WAT',
    pinDestinationCrs: 'WOK',
    pinOriginName: null,
    pinDestinationName: null,
    resolutionStatus: 'pending',
    trainUid: null,
    trainId: null,
    status: null,
    lastReportedLocation: null,
    lastEventType: null,
    delayMinutes: null,
    nextCallingPoint: null,
    etaNext: null,
    etaSource: null,
    scheduleDestinationCrs: null,
    scheduleDestinationName: null,
    scheduleCallingPoints: null,
    journeyStops: null,
    mayHaveArrived: false,
    sharedGroupCount: 0,
    ...overrides,
    customName: overrides.customName ?? null,
  };
}

describe('TrainJourney', () => {
  it('pending: shows a waiting panel with the pinned origin/destination/date', () => {
    renderWithMantine(<TrainJourney state={baseState()} />);
    expect(screen.getByText('Waiting to hear from Network Rail')).toBeInTheDocument();
    expect(screen.getByText(/WAT/)).toBeInTheDocument();
    expect(screen.getByText(/WOK/)).toBeInTheDocument();
  });

  it('renders station names in the pin summary when the backend resolved them', () => {
    renderWithMantine(
      <TrainJourney state={baseState({ pinOriginName: 'London Waterloo', pinDestinationName: 'Woking' })} />,
    );
    expect(screen.getByText(byVisibleText(/London Waterloo \(WAT\) to Woking \(WOK\)/))).toBeInTheDocument();
  });

  it('falls back to the bare code, not "null", when a name did not resolve', () => {
    renderWithMantine(<TrainJourney state={baseState()} />);
    expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
    expect(screen.queryByText(/null/i)).not.toBeInTheDocument();
  });

  it('schedule_matched: names the matched train and destination, with a caveat badge', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'schedule_matched',
          trainUid: 'C88888',
          scheduleDestinationCrs: 'CRE',
          scheduleDestinationName: 'Crewe',
        })}
      />,
    );
    expect(screen.getByText(/Matched to the timetabled service to Crewe/)).toBeInTheDocument();
    expect(screen.getByText('As scheduled')).toBeInTheDocument();
    expect(screen.getByText(/Waiting for Network Rail's live tracking to begin/)).toBeInTheDocument();
  });

  it('schedule_matched: falls back to the destination CRS when no name resolved, and omits it entirely when neither did', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'schedule_matched',
          trainUid: 'C88888',
          scheduleDestinationCrs: 'CRE',
        })}
      />,
    );
    expect(screen.getByText(/Matched to the timetabled service to CRE/)).toBeInTheDocument();

    renderWithMantine(<TrainJourney state={baseState({ resolutionStatus: 'schedule_matched', trainUid: 'C88888' })} />);
    expect(screen.getByText('Matched to a timetabled service')).toBeInTheDocument();
  });

  it('unresolved: shows a terminal, non-retrying message', () => {
    renderWithMantine(<TrainJourney state={baseState({ resolutionStatus: 'unresolved' })} />);
    expect(screen.getByText("Couldn't be matched to a live service")).toBeInTheDocument();
    expect(screen.getByText(/won't resolve on its own/)).toBeInTheDocument();
  });

  it('resolved + awaiting_activation: names the matched train, no movement data', () => {
    atServiceDay();
    renderWithMantine(
      <TrainJourney
        state={baseState({ resolutionStatus: 'resolved', trainUid: 'C21373', status: 'awaiting_activation' })}
      />,
    );
    expect(screen.getByText('Matched to a timetabled train')).toBeInTheDocument();
    expect(screen.getByText('Waiting for its first movement report.')).toBeInTheDocument();
  });

  it('resolved + en_route: shows location, delay, next calling point, and ETA', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
          lastReportedLocation: 'Clapham Junction',
          lastEventType: 'DEPARTURE',
          delayMinutes: 4,
          nextCallingPoint: 'Woking',
          etaNext: '2026-08-28T18:41:00Z',
          etaSource: 'trust-propagated',
        })}
      />,
    );
    expect(screen.getByText(/Clapham Junction/)).toBeInTheDocument();
    expect(screen.getByText('4 min late')).toBeInTheDocument();
    expect(screen.getByText('Next calling point: Woking')).toBeInTheDocument();
    expect(screen.getByText(/ETA/)).toBeInTheDocument();
    expect(screen.queryByText('May have arrived')).not.toBeInTheDocument();
  });

  it('resolved + en_route with mayHaveArrived: shows the provisional "may have arrived" note', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
          lastReportedLocation: 'Woking',
          mayHaveArrived: true,
        })}
      />,
    );
    expect(screen.getByText('May have arrived')).toBeInTheDocument();
    expect(screen.getByText(/this is an inference, not a confirmed status/)).toBeInTheDocument();
  });

  it('resolved + en_route with mayHaveArrived false: does not show the note, even with no next calling point', () => {
    // Regression coverage for the old client-only heuristic this field
    // replaced (`status === 'en_route' && nextCallingPoint === null`) --
    // a null nextCallingPoint alone must no longer trigger the alert.
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
          lastReportedLocation: 'Woking',
          nextCallingPoint: null,
          mayHaveArrived: false,
        })}
      />,
    );
    expect(screen.queryByText('May have arrived')).not.toBeInTheDocument();
  });

  // The top-level ETA badge (`JourneyDetails`, not
  // `StatusMessage`'s own separate "May have arrived" Alert tested above)
  // must not go on reading "ETA {time}" in the present tense once the
  // server has flagged that time as stale -- see `EtaBadge.tsx`'s own doc
  // comment for the full reasoning.
  it('resolved + en_route with mayHaveArrived: the ETA badge reads "Was due", not the present-tense "ETA"', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
          etaNext: '2026-08-28T18:41:00Z',
          etaSource: 'trust-propagated',
          scheduleDestinationCrs: 'WOK',
          scheduleDestinationName: 'Woking',
          mayHaveArrived: true,
        })}
      />,
    );
    expect(screen.getByText(/Was due at Woking 19:41 \(no arrival report received\)/)).toBeInTheDocument();
    expect(screen.queryByText(/^ETA /)).not.toBeInTheDocument();
  });

  it('resolved + en_route with mayHaveArrived false: the ETA badge stays present-tense', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
          etaNext: '2026-08-28T18:41:00Z',
          etaSource: 'trust-propagated',
          scheduleDestinationCrs: 'WOK',
          scheduleDestinationName: 'Woking',
          mayHaveArrived: false,
        })}
      />,
    );
    expect(screen.getByText(/ETA 19:41/)).toBeInTheDocument();
    expect(screen.queryByText(/Was due/)).not.toBeInTheDocument();
  });

  it('resolved + cancelled: shows a cancelled banner and retains last known location', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'cancelled',
          lastReportedLocation: 'Surbiton',
        })}
      />,
    );
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.getByText(/Surbiton/)).toBeInTheDocument();
  });

  it('does not say "On time" for a wholly cancelled train with a delay of 0', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'cancelled',
          lastReportedLocation: 'Surbiton',
          delayMinutes: 0,
        })}
      />,
    );
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.queryByText('Delay:')).not.toBeInTheDocument();
    expect(screen.queryByText('On time')).not.toBeInTheDocument();
  });

  it('keeps the delay a train had before it was cancelled, with no word of where it was cut short', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'cancelled',
          lastReportedLocation: 'York',
          delayMinutes: 12,
          cancellation: null,
        })}
      />,
    );
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.getByText('Last reported: York')).toBeInTheDocument();
    expect(screen.getByText('12 min late')).toBeInTheDocument();
  });

  it('does not wait for more about a cancelled train that never reported', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({ resolutionStatus: 'resolved', trainUid: 'C21373', status: 'cancelled', delayMinutes: 0 })}
      />,
    );
    expect(screen.getByText('No movement data reported.')).toBeInTheDocument();
  });

  it('keeps the delay of a train cancelled part of the way, where it last reported', () => {
    const york = { crs: 'YRK', name: 'York', stopIndex: 1 };
    const edinburgh = { crs: 'EDB', name: 'Edinburgh', stopIndex: 2 };
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'cancelled',
          lastReportedLocation: 'York',
          delayMinutes: 3,
          cancellation: {
            kind: 'partial',
            startsFrom: null,
            terminatesAt: york,
            from: york,
            to: edinburgh,
            sections: [{ from: york, to: edinburgh }],
            reason: null,
            at: null,
          },
        })}
      />,
    );
    expect(screen.getByText('Terminates at York')).toBeInTheDocument();
    expect(screen.getByText('3 min late')).toBeInTheDocument();
  });

  it('resolved + en_route with no movement fields at all: shows a "no movement data" fallback', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
        })}
      />,
    );
    expect(screen.getByText('No movement data reported yet.')).toBeInTheDocument();
  });

  it('resolved + completed: shows a distinct, confirmed "Arrived" banner, never the "may have arrived" inference', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'completed',
          lastReportedLocation: 'Woking',
          scheduleDestinationName: 'Woking',
        })}
      />,
    );
    expect(screen.getByText('Arrived')).toBeInTheDocument();
    expect(screen.getByText(/This train has arrived at Woking/)).toBeInTheDocument();
    expect(screen.queryByText('May have arrived')).not.toBeInTheDocument();
    expect(screen.queryByText(/this is an inference/)).not.toBeInTheDocument();
  });

  it('resolved + completed: falls back to the destination CRS when no name resolved', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'completed',
          scheduleDestinationCrs: 'WOK',
        })}
      />,
    );
    expect(screen.getByText(/This train has arrived at WOK/)).toBeInTheDocument();
  });

  it('resolved + completed: falls back to a generic message when no destination is known at all', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'completed',
        })}
      />,
    );
    expect(screen.getByText(/This train has arrived at its final destination/)).toBeInTheDocument();
  });

  it('resolved + completed: includes the confirmed arrival time from the terminus journey stop when available', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'completed',
          scheduleDestinationName: 'Woking',
          journeyStops: [
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'WAT',
              name: 'London Waterloo',
              tiploc: null,
              kind: 'Origin',
              scheduledArrival: null,
              scheduledDeparture: '2026-08-28T18:32:00Z',
              estimatedArrival: null,
              estimatedDeparture: null,
              actualArrival: null,
              actualDeparture: '2026-08-28T18:32:00Z',
              lastEventType: 'DEPARTURE',
              variationStatus: 'ON TIME',
              delayMinutes: 0,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'WOK',
              name: 'Woking',
              tiploc: null,
              kind: 'Terminate',
              scheduledArrival: '2026-08-28T19:10:00Z',
              scheduledDeparture: null,
              estimatedArrival: null,
              estimatedDeparture: null,
              actualArrival: '2026-08-28T19:12:00Z',
              actualDeparture: null,
              lastEventType: 'ARRIVAL',
              variationStatus: 'LATE',
              delayMinutes: 2,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
          ],
        })}
      />,
    );
    // 2026-08-28 is within BST (UTC+1), so 19:12Z renders as 20:12 London
    // time -- same `formatTime`/Europe-London posture `dateFormat.ts` and
    // `JourneyTimeline` already use everywhere else.
    expect(screen.getByText(/This train has arrived at Woking, at 20:12/)).toBeInTheDocument();
  });

  it('resolved + en_route with no next calling point, journeyStops present with no actualArrival at the last stop, and the server says mayHaveArrived: shows the inference, not "Arrived"', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
          lastReportedLocation: 'Woking',
          nextCallingPoint: null,
          mayHaveArrived: true,
          journeyStops: [
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'WOK',
              name: 'Woking',
              tiploc: null,
              kind: 'Terminate',
              scheduledArrival: '2026-08-28T19:10:00Z',
              scheduledDeparture: null,
              estimatedArrival: null,
              estimatedDeparture: null,
              actualArrival: null,
              actualDeparture: null,
              lastEventType: null,
              variationStatus: null,
              delayMinutes: null,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
          ],
        })}
      />,
    );
    expect(screen.getByText('May have arrived')).toBeInTheDocument();
    expect(screen.queryByText('Arrived')).not.toBeInTheDocument();
  });

  it('renders the JourneyTimeline when journeyStops is present, even while status is awaiting_activation', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          status: 'awaiting_activation',
          trainUid: 'X12345',
          journeyStops: [
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'RDG',
              name: 'Reading',
              tiploc: null,
              kind: 'Origin',
              scheduledArrival: null,
              scheduledDeparture: '2026-09-08T08:00:00Z',
              actualArrival: null,
              actualDeparture: null,
              estimatedArrival: null,
              estimatedDeparture: null,
              lastEventType: null,
              variationStatus: null,
              delayMinutes: null,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
          ],
        })}
      />,
    );
    const table = screen.getByRole('table', { name: 'Journey timeline' });
    expect(table).toBeInTheDocument();
    // JourneyProgress also prints "Reading" as an
    // always-visible origin label, so scope this assertion to the table
    // itself rather than the whole document.
    expect(within(table).getByText('Reading')).toBeInTheDocument();
  });

  it('renders the JourneyTimeline for schedule_matched, not just resolved', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'schedule_matched',
          status: null,
          trainUid: 'X12345',
          journeyStops: [
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'RDG',
              name: 'Reading',
              tiploc: null,
              kind: 'Origin',
              scheduledArrival: null,
              scheduledDeparture: '2026-09-08T08:00:00Z',
              actualArrival: null,
              actualDeparture: null,
              estimatedArrival: null,
              estimatedDeparture: null,
              lastEventType: null,
              variationStatus: null,
              delayMinutes: null,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
          ],
        })}
      />,
    );
    expect(screen.getByRole('table', { name: 'Journey timeline' })).toBeInTheDocument();
  });

  it('resolved + en_route with journeyStops present: renders JourneyDetails live summary AND JourneyTimeline together', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
          lastReportedLocation: 'Clapham Junction',
          lastEventType: 'DEPARTURE',
          delayMinutes: 4,
          nextCallingPoint: 'Woking',
          etaNext: '2026-08-28T18:41:00Z',
          etaSource: 'trust-propagated',
          journeyStops: [
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'RDG',
              name: 'Reading',
              tiploc: null,
              kind: 'Origin',
              scheduledArrival: null,
              scheduledDeparture: '2026-09-08T08:00:00Z',
              actualArrival: null,
              actualDeparture: null,
              estimatedArrival: null,
              estimatedDeparture: null,
              lastEventType: null,
              variationStatus: null,
              delayMinutes: null,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
          ],
        })}
      />,
    );
    // JourneyDetails' live summary must still render. Matched specifically to the
    // "Last reported:" line, not a bare `/Clapham Junction/` -- this fixture's one
    // `journeyStops` entry has no confirmed `actualArrival`/`actualDeparture`, so
    // JourneyProgress's caption ALSO names "Clapham Junction" (the
    // `lastReportedLocation`) below the diagram, and a bare substring match
    // would ambiguously match both.
    expect(screen.getByText(/Last reported: Clapham Junction/)).toBeInTheDocument();
    expect(screen.getByText('4 min late')).toBeInTheDocument();
    expect(screen.getByText('Next calling point: Woking')).toBeInTheDocument();
    expect(screen.getByText(/ETA/)).toBeInTheDocument();
    // ...alongside the timeline, not instead of it.
    const table = screen.getByRole('table', { name: 'Journey timeline' });
    expect(table).toBeInTheDocument();
    // JourneyProgress also prints "Reading" as an
    // always-visible origin label, so scope this assertion to the table
    // itself rather than the whole document.
    expect(within(table).getByText('Reading')).toBeInTheDocument();
  });

  it('leaves a passing point the train has gone by out of the stop list', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
          lastReportedLocation: 'Watford Junction',
          lastEventType: 'PASS',
          delayMinutes: 4,
          journeyStops: [
            journeyStop({
              crs: 'EUS',
              name: 'London Euston',
              kind: 'Origin',
              scheduledDeparture: '2026-10-01T19:16:00Z',
              actualDeparture: '2026-10-01T19:17:00Z',
              passingPoint: false,
            }),
            // Passed: TRUST reported it, so it has actual times (and,
            // from an older API, scheduled* filled in from the pass).
            journeyStop({
              crs: 'WFJ',
              name: 'Watford Junction',
              workingPass: '2026-10-01T19:31:00Z',
              scheduledArrival: '2026-10-01T19:31:00Z',
              scheduledDeparture: '2026-10-01T19:31:00Z',
              actualArrival: '2026-10-01T19:35:00Z',
              actualDeparture: '2026-10-01T19:35:00Z',
              lastEventType: 'PASS',
              delayMinutes: 4,
              passingPoint: true,
            }),
            journeyStop({
              crs: 'MKC',
              name: 'Milton Keynes Central',
              scheduledArrival: '2026-10-01T19:50:00Z',
              scheduledDeparture: '2026-10-01T19:52:00Z',
              stopStatus: 'Scheduled',
              passingPoint: false,
            }),
            journeyStop({
              crs: 'WVH',
              name: 'Wolverhampton',
              kind: 'Terminate',
              scheduledArrival: '2026-10-01T20:40:00Z',
              passingPoint: false,
            }),
          ],
        })}
      />,
    );
    const table = screen.getByRole('table', { name: 'Journey timeline' });
    expect(within(table).getByText('Milton Keynes Central')).toBeInTheDocument();
    expect(within(table).queryByText('Watford Junction')).not.toBeInTheDocument();
    // The pass still drives the live position and delay.
    expect(screen.getByText(/Last reported: Watford Junction/)).toBeInTheDocument();
    expect(screen.getByText('4 min late')).toBeInTheDocument();
  });

  it('renders no JourneyTimeline for pending, even if journeyStops were somehow non-null', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'pending',
          status: null,
          trainUid: null,
          journeyStops: null,
        })}
      />,
    );
    expect(screen.queryByRole('table', { name: 'Journey timeline' })).not.toBeInTheDocument();
    expect(screen.getByText('Waiting to hear from Network Rail')).toBeInTheDocument();
  });

  it('renders JourneyProgress whenever journeyStops is present (schedule_matched)', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'schedule_matched',
          trainUid: 'X12345',
          journeyStops: [
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'RDG',
              name: 'Reading',
              tiploc: null,
              kind: 'Origin',
              scheduledArrival: null,
              scheduledDeparture: '2026-09-08T08:00:00Z',
              actualArrival: null,
              actualDeparture: null,
              estimatedArrival: null,
              estimatedDeparture: null,
              lastEventType: null,
              variationStatus: null,
              delayMinutes: null,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
          ],
        })}
      />,
    );
    expect(screen.getByRole('group', { name: /Journey progress/ })).toBeInTheDocument();
  });

  it('renders no JourneyProgress for pending, even if journeyStops were somehow non-null', () => {
    renderWithMantine(<TrainJourney state={baseState({ resolutionStatus: 'pending', journeyStops: null })} />);
    expect(screen.queryByRole('img', { name: /Journey progress/ })).not.toBeInTheDocument();
  });

  it('schedule_matched with journeyStops: JourneyProgress shows the matching "scheduled route" caption', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'schedule_matched',
          trainUid: 'X12345',
          journeyStops: [
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'RDG',
              name: 'Reading',
              tiploc: null,
              kind: 'Origin',
              scheduledArrival: null,
              scheduledDeparture: '2026-09-08T08:00:00Z',
              actualArrival: null,
              actualDeparture: null,
              estimatedArrival: null,
              estimatedDeparture: null,
              lastEventType: null,
              variationStatus: null,
              delayMinutes: null,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
          ],
        })}
      />,
    );
    expect(screen.getByText("Scheduled route shown. Live tracking hasn't started yet.")).toBeInTheDocument();
  });

  it('resolved + cancelled with journeyStops: JourneyProgress caption names the last confirmed stop', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'cancelled',
          lastReportedLocation: 'Surbiton',
          journeyStops: [
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'WAT',
              name: 'London Waterloo',
              tiploc: null,
              kind: 'Origin',
              scheduledArrival: null,
              scheduledDeparture: '2026-08-28T18:32:00Z',
              estimatedArrival: null,
              estimatedDeparture: null,
              actualArrival: null,
              actualDeparture: '2026-08-28T18:32:00Z',
              lastEventType: 'DEPARTURE',
              variationStatus: 'ON TIME',
              delayMinutes: 0,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'SUR',
              name: 'Surbiton',
              tiploc: null,
              kind: 'Intermediate',
              scheduledArrival: '2026-08-28T18:50:00Z',
              scheduledDeparture: null,
              estimatedArrival: null,
              estimatedDeparture: null,
              actualArrival: '2026-08-28T18:52:00Z',
              actualDeparture: null,
              lastEventType: 'ARRIVAL',
              variationStatus: 'LATE',
              delayMinutes: 2,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
            {
              ...JOURNEY_STOP_DEFAULTS,
              crs: 'WOK',
              name: 'Woking',
              tiploc: null,
              kind: 'Terminate',
              scheduledArrival: '2026-08-28T19:10:00Z',
              scheduledDeparture: null,
              estimatedArrival: null,
              estimatedDeparture: null,
              actualArrival: null,
              actualDeparture: null,
              lastEventType: null,
              variationStatus: null,
              delayMinutes: null,
              stopStatus: 'Unknown',
              skipSource: null,
              platform: null,
              plannedPlatform: null,
              platformChanged: false,
            },
          ],
        })}
      />,
    );
    expect(screen.getByText('Cancelled. Last confirmed at Surbiton.')).toBeInTheDocument();
  });
});

// Real bug report, 2026-09-24: train `L81634` served three `journeyStops`
// entries for genuine non-station junction passes (`HCRTJN`, `BRLANJN`,
// `WATRLWC`) -- `crs: null, name: null, scheduledArrival: null,
// scheduledDeparture: null`, i.e. no identity AND no booked time at all --
// which rendered as noisy, anonymous "Stop N" rows. Product decision: those
// rows should not render at all, while a stop with no identity but a REAL
// booked time (a name/CRS join failure, not a junction pass) must keep
// rendering exactly as before, with its "Stop N" fallback. The filter lives
// once in `TrainJourney.tsx` (`isGenuineCallingPoint`, applied before
// `journeyStops` reaches either child), so these tests exercise the full
// `TrainJourney` tree -- the only place both `JourneyProgress` and
// `JourneyTimeline` actually receive the SAME filtered array -- rather than
// either component in isolation.
describe('TrainJourney journeyStops filtering (genuine calling points only)', () => {
  it('filters out a genuine junction pass entirely, but keeps a booked stop whose name/CRS never resolved', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'L81634',
          status: 'en_route',
          journeyStops: [
            journeyStop({
              crs: 'WAT',
              name: 'London Waterloo',
              kind: 'Origin',
              scheduledDeparture: '2026-09-24T08:00:00Z',
            }),
            // HCRTJN -- a genuine, unbooked junction pass. Must render no row.
            journeyStop({ crs: null, name: null, tiploc: 'HCRTJN', kind: 'Intermediate' }),
            // A real booked stop whose TIPLOC/CRS join failed -- still a real
            // row, still gets the "Stop N" fallback.
            journeyStop({
              crs: null,
              name: null,
              kind: 'Intermediate',
              scheduledArrival: '2026-09-24T08:30:00Z',
            }),
            // BRLANJN -- another genuine, unbooked junction pass.
            journeyStop({ crs: null, name: null, tiploc: 'BRLANJN', kind: 'Intermediate' }),
            journeyStop({ crs: 'SUR', name: 'Surbiton', kind: 'Terminate', scheduledArrival: '2026-09-24T09:00:00Z' }),
          ],
        })}
      />,
    );
    const table = screen.getByRole('table', { name: 'Journey timeline' });
    // Header row + exactly 3 genuine calling points -- the two junction
    // passes contribute no row at all.
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByText('London Waterloo')).toBeInTheDocument();
    // Index 1 of the FILTERED (3-stop) list, not index 2 of the raw one.
    expect(within(table).getByText('Stop 2')).toBeInTheDocument();
    expect(within(table).getByText('Surbiton')).toBeInTheDocument();
    expect(within(table).queryByText(/Stop 3/)).not.toBeInTheDocument();

    // JourneyProgress, reading the exact same filtered array, must show the
    // same stop count -- no separate/independent filtering to drift out of
    // sync with the table above.
    const group = screen.getByRole('group', { name: /Journey progress/ });
    expect(group.querySelectorAll('[data-journey-node]')).toHaveLength(3);
  });

  it('keeps JourneyProgress and JourneyTimeline reporting the same total/position once junction passes are filtered out', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'L81634',
          status: 'en_route',
          journeyStops: [
            journeyStop({
              crs: 'WAT',
              name: 'London Waterloo',
              kind: 'Origin',
              scheduledDeparture: '2026-09-24T08:00:00Z',
              actualDeparture: '2026-09-24T08:00:00Z',
            }),
            // Genuine junction pass -- filtered out of both views' counts.
            journeyStop({ crs: null, name: null, tiploc: 'HCRTJN', kind: 'Intermediate' }),
            // A real, booked, unresolved stop -- the one that actually
            // reported. Becomes index 1 of 3 once the junction pass above is
            // filtered out.
            journeyStop({
              crs: null,
              name: null,
              kind: 'Intermediate',
              scheduledArrival: '2026-09-24T08:30:00Z',
              actualArrival: '2026-09-24T08:31:00Z',
            }),
            journeyStop({ crs: 'SUR', name: 'Surbiton', kind: 'Terminate', scheduledArrival: '2026-09-24T09:00:00Z' }),
          ],
        })}
      />,
    );
    // `progressCopy`'s `stopNumber` is `lastIndex + 1` against `total` --
    // both computed from the SAME filtered 3-stop array `JourneyTimeline`
    // renders, so "stop 2 of 3" here must agree with the table's "Stop 2"
    // fallback and its 3 (not 5) data rows.
    expect(
      screen.getByRole('group', { name: /Journey progress: currently at Stop 2, stop 2 of 3/ }),
    ).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Journey timeline' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByText('Stop 2')).toBeInTheDocument();
  });

  it('the "station names unavailable" collapse counts only genuine calling points, excluding filtered-out junction passes', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'L81634',
          status: 'en_route',
          // `baseState`'s own defaults (`pinOriginCrs: 'WAT'`,
          // `pinDestinationCrs: 'WOK'`) would otherwise seed the first/last
          // FILTERED row from the tracked pin (its own fallback),
          // resolving a label there and defeating the "genuinely nothing
          // resolved" collapse this test is pinning -- override both to
          // `null` so this fixture is actually the fully-degenerate case.
          pinOriginCrs: null,
          pinDestinationCrs: null,
          journeyStops: [
            // Three genuine junction passes -- must not count toward the
            // "N stops" total below.
            journeyStop({ crs: null, name: null, tiploc: 'HCRTJN', kind: 'Intermediate' }),
            journeyStop({ crs: null, name: null, tiploc: 'BRLANJN', kind: 'Intermediate' }),
            journeyStop({ crs: null, name: null, tiploc: 'WATRLWC', kind: 'Intermediate' }),
            // Two real, booked stops whose name/CRS never resolved -- these
            // are the ones the degenerate "all unnamed" collapse is
            // actually about.
            journeyStop({ crs: null, name: null, kind: 'Origin', scheduledDeparture: '2026-09-24T08:00:00Z' }),
            journeyStop({ crs: null, name: null, kind: 'Terminate', scheduledArrival: '2026-09-24T09:00:00Z' }),
          ],
        })}
      />,
    );
    // Not "5 stops" -- the three junction passes were already filtered out
    // before `JourneyTimeline` ever computed `total`/`allUnnamed`.
    expect(screen.getByText('2 stops (station names unavailable)')).toBeInTheDocument();
    expect(screen.queryByText(/5 stops/)).not.toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

// `app/train/[uid]/[date]/page.tsx`'s own `<h1>` already reads
// "Train {uid}" -- these three branches (cancelled/completed/en_route) are
// the ones that otherwise print that exact same line again immediately
// below it.
describe('TrainJourney suppressTrainUidHeading', () => {
  it('cancelled: omits the "Train X" line when suppressTrainUidHeading is set, but keeps the rest of the banner', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({ resolutionStatus: 'resolved', trainUid: 'C21373', status: 'cancelled' })}
        suppressTrainUidHeading
      />,
    );
    expect(screen.getByText('This service was cancelled. No reason has been given.')).toBeInTheDocument();
    expect(screen.queryByText('UID C21373')).not.toBeInTheDocument();
  });

  it('completed: omits the "Train X" line when suppressTrainUidHeading is set, but keeps the "Arrived" banner', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'completed',
          scheduleDestinationCrs: 'WOK',
        })}
        suppressTrainUidHeading
      />,
    );
    expect(screen.getByText(/has arrived at WOK/)).toBeInTheDocument();
    expect(screen.queryByText('UID C21373')).not.toBeInTheDocument();
  });

  it('en_route: omits the "Train X" line when suppressTrainUidHeading is set, but keeps the pin summary', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({ resolutionStatus: 'resolved', trainUid: 'C21373', status: 'en_route' })}
        suppressTrainUidHeading
      />,
    );
    expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
    expect(screen.queryByText('UID C21373')).not.toBeInTheDocument();
  });

  // DS-111: in the journey view the leg card's title already names the leg
  // and links the train, so a train with no route of its own drops the
  // line above its progress rather than repeating "Train X" (or, before,
  // showing "Unknown station").
  it('omits the route line in the journey view when the train has no route and no custom name', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
          pinOriginCrs: null,
          pinOriginName: null,
          pinDestinationCrs: null,
          pinDestinationName: null,
        })}
        suppressTrainUidHeading
      />,
    );
    expect(screen.queryByText(/Unknown station/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Train C21373/)).not.toBeInTheDocument();
  });

  it('keeps a no-route train named by UID outside the journey view', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          trainUid: 'C21373',
          status: 'en_route',
          pinOriginCrs: null,
          pinOriginName: null,
          pinDestinationCrs: null,
          pinDestinationName: null,
        })}
      />,
    );
    expect(screen.getByText(/^Train C21373, /)).toBeInTheDocument();
    expect(screen.queryByText(/Unknown station/)).not.toBeInTheDocument();
  });

  it('defaults to showing the line when the prop is omitted (by-id page behavior unchanged)', () => {
    renderWithMantine(
      <TrainJourney state={baseState({ resolutionStatus: 'resolved', trainUid: 'C21373', status: 'en_route' })} />,
    );
    expect(screen.getByText('UID C21373')).toBeInTheDocument();
  });
});

describe('TrainJourney: buses and ferries (timetable-only)', () => {
  const stops = [
    journeyStop({ crs: 'WAT', name: 'London Waterloo', kind: 'Origin', scheduledDeparture: '2026-08-28T08:00:00Z' }),
    journeyStop({ crs: 'WOK', name: 'Woking', kind: 'Terminate', scheduledArrival: '2026-08-28T08:40:00Z' }),
  ];

  it.each([
    ['replacementBus', 'Rail replacement bus', 'Bus · UID C30818'],
    ['bus', 'Bus service', 'Bus · UID C30818'],
    ['ferry', 'Ferry', 'Ferry · UID C30818'],
  ] as const)('%s: labels the mode and says it is timetabled only', (mode, label, heading) => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'schedule_matched',
          trainUid: 'C30818',
          serviceMode: mode,
          liveTracking: false,
          journeyStops: stops,
        })}
      />,
    );
    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText(heading)).toBeInTheDocument();
    expect(screen.getByText(/Timetabled only. Buses and ferries aren't tracked live/)).toBeInTheDocument();
  });

  it.each(['pending', 'schedule_matched', 'resolved'] as const)(
    '%s: no waiting states and no live progress, but the timetable stays',
    (resolutionStatus) => {
      renderWithMantine(
        <TrainJourney
          state={baseState({
            resolutionStatus,
            trainUid: 'C30818',
            status: resolutionStatus === 'resolved' ? 'awaiting_activation' : null,
            serviceMode: 'bus',
            liveTracking: false,
            journeyStops: stops,
          })}
        />,
      );
      expect(screen.queryByText('Waiting to hear from Network Rail')).not.toBeInTheDocument();
      expect(screen.queryByText(/Waiting for Network Rail/)).not.toBeInTheDocument();
      expect(screen.queryByText(/waiting for its first movement report/i)).not.toBeInTheDocument();
      expect(screen.queryByText('No movement data reported yet.')).not.toBeInTheDocument();
      expect(screen.queryByRole('group', { name: /Journey progress/ })).not.toBeInTheDocument();
      expect(screen.getAllByText(/Woking/).length).toBeGreaterThan(0);
    },
  );

  it('suppressTrainUidHeading hides the "Bus {uid}" line, keeping the badge', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'schedule_matched',
          trainUid: 'C30818',
          serviceMode: 'bus',
          liveTracking: false,
        })}
        suppressTrainUidHeading
      />,
    );
    expect(screen.queryByText('Bus C30818')).not.toBeInTheDocument();
    expect(screen.getByText('Bus service')).toBeInTheDocument();
  });

  it('a train (or an older backend with no serviceMode) keeps the live states', () => {
    renderWithMantine(<TrainJourney state={baseState({ serviceMode: 'train', liveTracking: true })} />);
    expect(screen.getByText('Waiting to hear from Network Rail')).toBeInTheDocument();
    expect(screen.queryByTestId('timetable-only')).not.toBeInTheDocument();
  });
});

/** Spec 2026-10-20 §3 and §4: the api's `trackingPhase` decides between
 * "Planned", "Not matched to a timetable" and the existing waiting copy. */
describe('TrainJourney: tracking phases', () => {
  const stops = [
    journeyStop({ crs: 'WAT', name: 'London Waterloo', kind: 'Origin', scheduledDeparture: '2026-08-28T07:10:00Z' }),
    journeyStop({ crs: 'WOK', name: 'Woking', kind: 'Terminate', scheduledArrival: '2026-08-28T07:40:00Z' }),
  ];

  it('planned: says planned and when the first report is due, not that it is waiting', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          trainUid: 'W12345',
          journeyStops: stops,
          trackingPhase: 'planned',
          firstReportExpectedAt: '2026-08-28T06:25:00Z',
        })}
      />,
    );
    expect(screen.getByText('Planned')).toBeInTheDocument();
    expect(screen.getByText(/We expect Network Rail's first report by 07:25\./)).toBeInTheDocument();
    expect(screen.queryByText('Waiting to hear from Network Rail')).not.toBeInTheDocument();
    expect(screen.queryByText(/Waiting for its first movement report/)).not.toBeInTheDocument();
    expect(screen.getByText('Planned. The timetabled route is shown.')).toBeInTheDocument();
  });

  // DS-127: a predicted late start shows with the planned state, as an
  // estimate based on the incoming train.
  it('planned with a predicted late start: says so, as an estimate', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          trainUid: 'W12345',
          journeyStops: stops,
          trackingPhase: 'planned',
          firstReportExpectedAt: '2026-08-28T06:25:00Z',
          predictedStart: {
            lateMinutes: 7,
            confidence: 'medium',
            basis: 'previous-working',
            computedAt: '2026-08-28T06:00:00Z',
            previousWorking: {
              trainUid: 'P12345',
              serviceDate: '2026-08-28',
              link: 'inferred',
              status: 'en_route',
              delayMinutes: 12,
              observedAt: '2026-08-28T05:58:00Z',
              bookedTurnaroundMinutes: 9,
            },
          },
        })}
      />,
    );
    expect(screen.getByText('Planned')).toBeInTheDocument();
    expect(screen.getByText('Expected to start about 7 min late')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'incoming train' })).toHaveAttribute('href', '/train/P12345/2026-08-28');
  });

  it('planned and activated: no "No movement data" summary and no waiting caption', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          status: 'awaiting_activation',
          trainUid: 'W12345',
          journeyStops: stops,
          trackingPhase: 'planned',
          firstReportExpectedAt: '2026-08-28T07:10:00Z',
        })}
      />,
    );
    expect(screen.getByText(/first report by 08:10\./)).toBeInTheDocument();
    expect(screen.queryByText('No movement data reported yet.')).not.toBeInTheDocument();
    expect(screen.queryByText(/Waiting for its first movement report/)).not.toBeInTheDocument();
  });

  it('planned for a train leaving just after midnight dates the evening-before report', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          trainUid: 'W12345',
          trackingPhase: 'planned',
          firstReportExpectedAt: '2026-08-27T22:30:00Z',
        })}
      />,
    );
    expect(screen.getByText(/first report by 27 Aug 2026, 23:30\./)).toBeInTheDocument();
  });

  it('after the threshold, awaitingReport keeps the existing waiting copy', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          trainUid: 'W12345',
          journeyStops: stops,
          trackingPhase: 'awaitingReport',
          firstReportExpectedAt: '2026-08-28T06:25:00Z',
        })}
      />,
    );
    expect(screen.getByText('Waiting to hear from Network Rail')).toBeInTheDocument();
    expect(screen.queryByText('Planned')).not.toBeInTheDocument();
  });

  it('noTimetable with a UID: says it cannot be tracked and to check the UID and date', () => {
    renderWithMantine(<TrainJourney state={baseState({ trainUid: 'W99999', trackingPhase: 'noTimetable' })} />);
    expect(screen.getByText('Not matched to a timetable')).toBeInTheDocument();
    expect(
      screen.getByText(
        "We can't find train W99999 in the timetable for 28 Aug 2026, so we can't track it. Check the UID and date. If they're right, it may have been cancelled or not published yet.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText('Waiting to hear from Network Rail')).not.toBeInTheDocument();
  });

  it('noTimetable for a station pick: says to check the station, time and date', () => {
    renderWithMantine(
      <TrainJourney state={baseState({ pinOriginName: 'London Waterloo', trackingPhase: 'noTimetable' })} />,
    );
    expect(
      screen.getByText(
        "We can't find a timetabled train from London Waterloo on 28 Aug 2026, so we can't track it. Check the station, time and date.",
      ),
    ).toBeInTheDocument();
  });

  it('unresolved keeps its own copy even when the phase is noTimetable', () => {
    renderWithMantine(
      <TrainJourney state={baseState({ resolutionStatus: 'unresolved', trackingPhase: 'noTimetable' })} />,
    );
    expect(screen.getByText("Couldn't be matched to a live service")).toBeInTheDocument();
    expect(screen.queryByText('Not matched to a timetable')).not.toBeInTheDocument();
  });

  it('live: a delayed en-route train shows its delay whatever the clock says', () => {
    renderWithMantine(
      <TrainJourney
        state={baseState({
          resolutionStatus: 'resolved',
          status: 'en_route',
          trainUid: 'W12345',
          delayMinutes: 12,
          lastReportedLocation: 'Clapham Junction',
          trackingPhase: 'live',
        })}
      />,
    );
    expect(screen.getByText(/Last reported: Clapham Junction/)).toBeInTheDocument();
    expect(screen.getByText('12 min late')).toBeInTheDocument();
    expect(screen.queryByText('Planned')).not.toBeInTheDocument();
  });
});

// A journey leg (`legOriginCrs`/`legDestinationCrs`): the progress line
// and the calling points both cover the leg's own stops, from one range.
describe('TrainJourney on a journey leg', () => {
  const stops = [
    journeyStop({ crs: 'KGX', name: 'London Kings Cross', kind: 'Origin', actualDeparture: '2026-09-22T16:00:00Z' }),
    // A junction pass, filtered out before the range is found.
    journeyStop({ crs: null, name: null, tiploc: 'HCRTJN' }),
    journeyStop({ crs: 'PBO', name: 'Peterborough' }),
    journeyStop({ crs: 'YRK', name: 'York' }),
    journeyStop({ crs: 'NCL', name: 'Newcastle' }),
    journeyStop({ crs: 'EDB', name: 'Edinburgh', kind: 'Terminate' }),
  ];
  const state = baseState({
    resolutionStatus: 'resolved',
    trainUid: 'W12345',
    status: 'en_route',
    lastReportedLocation: 'London Kings Cross',
    journeyStops: stops,
  });

  it("clips the progress line and collapses the table to the leg's stops", () => {
    renderWithMantine(
      <TrainJourney state={state} legOriginCrs="PBO" legDestinationCrs="YRK" suppressTrainUidHeading />,
    );
    const group = screen.getByRole('group', { name: /Journey progress/ });
    expect(group.querySelectorAll('[data-journey-node]')).toHaveLength(2);
    expect(screen.getByText(/^Not started\. The train is on its way to Peterborough/)).toBeInTheDocument();

    const table = screen.getByRole('table', { name: 'Journey timeline' });
    expect(
      within(table).getByRole('button', { name: 'Earlier stops from London Kings Cross (1)' }),
    ).toBeInTheDocument();
    expect(within(table).getByRole('button', { name: 'Later stops to Edinburgh (2)' })).toBeInTheDocument();
    expect(within(table).getByText('Train last reported at London Kings Cross')).toBeInTheDocument();
    expect(within(table).queryByText('Newcastle')).not.toBeInTheDocument();
  });

  it('shows the whole train when neither leg stop is on it', () => {
    renderWithMantine(<TrainJourney state={state} legOriginCrs="ZZZ" legDestinationCrs="YYY" />);
    const group = screen.getByRole('group', { name: /Journey progress/ });
    expect(group.querySelectorAll('[data-journey-node]')).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /stops (from|to)/ })).not.toBeInTheDocument();
  });

  it('is unchanged on a train page, which passes no leg', () => {
    renderWithMantine(<TrainJourney state={state} />);
    const group = screen.getByRole('group', { name: /Journey progress/ });
    expect(group.querySelectorAll('[data-journey-node]')).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /stops (from|to)/ })).not.toBeInTheDocument();
    expect(within(screen.getByRole('table', { name: 'Journey timeline' })).getByText('Newcastle')).toBeInTheDocument();
  });
});

describe('TrainJourney: a leg whose train detail is no longer live', () => {
  const stops = [
    journeyStop({ crs: 'WAT', name: 'Waterloo', kind: 'Origin', scheduledDeparture: '2026-08-28T08:00:00Z' }),
    journeyStop({ crs: 'WOK', name: 'Woking', kind: 'Terminate', scheduledArrival: '2026-08-28T08:25:00Z' }),
  ];
  const resolved = (overrides: Partial<TrackedTrainState> = {}) =>
    baseState({ resolutionStatus: 'resolved', trainUid: 'C21373', status: null, ...overrides });

  it('snapshot with no outcome: shows the booked timetable and the note, never the waiting copy', () => {
    renderWithMantine(<TrainJourney state={resolved({ journeyStops: stops })} trainDetail="snapshot" />);
    expect(screen.getByText(/Live details for this train are no longer kept\./)).toBeInTheDocument();
    expect(screen.getByText(/The booked timetable is shown\./)).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Journey timeline' })).toBeInTheDocument();
    expect(screen.getByText('Woking')).toBeInTheDocument();
    expect(screen.queryByText(/first movement report/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Matched to a timetabled train')).not.toBeInTheDocument();
    expect(screen.queryByText(/No movement data/)).not.toBeInTheDocument();
  });

  it('snapshot with a recorded outcome: shows the final delay and that it arrived', () => {
    renderWithMantine(
      <TrainJourney
        state={resolved({
          status: 'completed',
          delayMinutes: 7,
          scheduleDestinationName: 'Woking',
          journeyStops: stops,
        })}
        trainDetail="snapshot"
      />,
    );
    expect(screen.getByText('This train arrived at Woking.')).toBeInTheDocument();
    expect(screen.getByText('Final delay:')).toBeInTheDocument();
    expect(screen.getByText(/Live details for this train are no longer kept\./)).toBeInTheDocument();
    expect(screen.queryByText(/first movement report/i)).not.toBeInTheDocument();
  });

  it('snapshot overrides a stale planned phase: it is never called planned', () => {
    renderWithMantine(
      <TrainJourney
        state={resolved({ trackingPhase: 'planned', firstReportExpectedAt: '2026-08-28T07:50:00Z' })}
        trainDetail="snapshot"
      />,
    );
    expect(screen.queryByText('Planned')).not.toBeInTheDocument();
  });

  it('unavailable: says the detail is no longer kept, with no timetable and no waiting copy', () => {
    renderWithMantine(<TrainJourney state={resolved()} trainDetail="unavailable" />);
    expect(screen.getByText('Live details for this train are no longer kept.')).toBeInTheDocument();
    expect(screen.queryByText(/The booked timetable is shown/)).not.toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Journey timeline' })).not.toBeInTheDocument();
    expect(screen.queryByText(/first movement report/i)).not.toBeInTheDocument();
  });

  it('unavailable with a recorded cancellation: still says it was cancelled', () => {
    renderWithMantine(<TrainJourney state={resolved({ status: 'cancelled' })} trainDetail="unavailable" />);
    expect(screen.getAllByText(/cancelled/i).length).toBeGreaterThan(0);
    expect(screen.getByText('Live details for this train are no longer kept.')).toBeInTheDocument();
  });

  it('a schedule-matched leg with a kept detail says so, not that it got no report (DS-638)', () => {
    renderWithMantine(
      <TrainJourney
        state={resolved({ resolutionStatus: 'schedule_matched', journeyStops: stops })}
        trainDetail="snapshot"
      />,
    );
    expect(screen.getByText(/Live details for this train are no longer kept\./)).toBeInTheDocument();
    expect(screen.queryByText(/No movement report was received/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Live tracking hasn't started/)).not.toBeInTheDocument();
  });

  it.each([null, 'live', undefined] as const)(
    'trainDetail %s on a genuinely waiting leg: keeps the waiting copy',
    (d) => {
      atServiceDay();
      renderWithMantine(<TrainJourney state={resolved()} trainDetail={d} />);
      expect(screen.getByText('Matched to a timetabled train')).toBeInTheDocument();
      expect(screen.getByText('Waiting for its first movement report.')).toBeInTheDocument();
      expect(screen.queryByText(/no longer kept/)).not.toBeInTheDocument();
    },
  );
});

describe('TrainJourney: the waiting copy is gated on not having departed (DS-648)', () => {
  const waiting = baseState({ resolutionStatus: 'resolved', trainUid: 'C21373', status: null });

  it('an old leg that never reported says no report was received, not that it is waiting', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-22T08:00:00Z'));
    renderWithMantine(<TrainJourney state={waiting} trainDetail={null} />);
    expect(screen.getByText('Matched to a timetabled train')).toBeInTheDocument();
    expect(screen.getByText('No movement report was received.')).toBeInTheDocument();
    expect(screen.queryByText(/Waiting for its first movement report/)).not.toBeInTheDocument();
  });

  it('a train due to leave today still waits', () => {
    atServiceDay();
    renderWithMantine(<TrainJourney state={waiting} trainDetail={null} />);
    expect(screen.getByText('Waiting for its first movement report.')).toBeInTheDocument();
  });
});

describe('an arrived leg (DS-952)', () => {
  const resolved = (overrides: Partial<TrackedTrainState> = {}) =>
    baseState({ resolutionStatus: 'resolved', trainUid: 'C21373', ...overrides });

  it('reads "Arrived 3 min early at 10:00" with no live delay, on a train still running', () => {
    renderWithMantine(
      <TrainJourney
        state={resolved({ status: 'en_route', delayMinutes: -3, delayProvisional: false })}
        legArrival={{ delayMinutes: -3, arrivedAt: '2026-08-28T09:00:00Z' }}
      />,
    );
    expect(screen.getByText('Arrived 3 min early at 10:00')).toBeInTheDocument();
    expect(screen.queryByText('Delay:')).not.toBeInTheDocument();
  });

  it('reads late and on time, and omits the time when the arrival was inferred', () => {
    renderWithMantine(<TrainJourney state={resolved()} legArrival={{ delayMinutes: 12, arrivedAt: null }} />);
    expect(screen.getByText('Arrived 12 min late')).toBeInTheDocument();
  });

  it('reads on time with the arrival time', () => {
    renderWithMantine(
      <TrainJourney state={resolved()} legArrival={{ delayMinutes: 0, arrivedAt: '2026-08-28T09:30:00Z' }} />,
    );
    expect(screen.getByText('Arrived on time at 10:30')).toBeInTheDocument();
  });

  it('does not show a cancellation for a train cancelled after the passenger got off', () => {
    renderWithMantine(
      <TrainJourney
        state={resolved({ status: 'cancelled', delayMinutes: 1 })}
        legArrival={{ delayMinutes: 1, arrivedAt: null }}
      />,
    );
    expect(screen.getByText('Arrived 1 min late')).toBeInTheDocument();
    expect(screen.queryByText(/cancelled/i)).not.toBeInTheDocument();
  });

  it('keeps the route line and a custom name on an arrived leg', () => {
    renderWithMantine(
      <TrainJourney
        state={resolved({ customName: 'Evening commute' })}
        legArrival={{ delayMinutes: 0, arrivedAt: null }}
        suppressTrainUidHeading
      />,
    );
    expect(screen.getByText('Evening commute')).toBeInTheDocument();
    expect(screen.getByText('Arrived on time')).toBeInTheDocument();
  });

  it('says there is no live record, and nothing about cancellation, when the arrival is unknown', () => {
    renderWithMantine(
      <TrainJourney state={resolved({ status: 'cancelled' })} trainDetail="snapshot" legArrival="unknown" />,
    );
    expect(screen.queryByText(/cancelled/i)).not.toBeInTheDocument();
  });

  it('says there is no live record for an unknown arrival on a train that is not pruned', () => {
    renderWithMantine(<TrainJourney state={resolved({ status: 'en_route' })} legArrival="unknown" />);
    expect(screen.getByText('No live record')).toBeInTheDocument();
  });

  it('replaces the kept outcome for a pruned leg', () => {
    renderWithMantine(
      <TrainJourney
        state={resolved({ status: 'cancelled', delayMinutes: -3 })}
        trainDetail="unavailable"
        legArrival={{ delayMinutes: -3, arrivedAt: null }}
      />,
    );
    expect(screen.getByText('Arrived 3 min early')).toBeInTheDocument();
    expect(screen.queryByText('Final delay:')).not.toBeInTheDocument();
  });
});

describe('a leg that ends before the train does', () => {
  // Milton Keynes: due 13:56, arrived 13:53 (3 early), left 1 min late.
  const stops = [
    journeyStop({ crs: 'EUS', name: 'London Euston', kind: 'Origin', actualDeparture: '2026-08-28T12:00:00Z' }),
    journeyStop({
      crs: 'MKC',
      name: 'Milton Keynes Central',
      publicArrival: '2026-08-28T12:56:00Z',
      publicDeparture: '2026-08-28T12:58:00Z',
      // The api serves the stop's last event for its delay, the departure's, and
      // keeps the visit's arrival actual too (DS-638); the leg's own arrival comes
      // from the leg, so these tests leave it out.
      actualArrival: null,
      actualDeparture: '2026-08-28T12:59:00Z',
      delayMinutes: 1,
      delayBasis: 'public',
    }),
    journeyStop({ crs: 'STA', name: 'Stafford', delayMinutes: 29, actualArrival: '2026-08-28T14:40:00Z' }),
  ];
  const onward = (overrides: Partial<TrackedTrainState> = {}) =>
    baseState({
      resolutionStatus: 'resolved',
      trainUid: 'C00090',
      status: 'completed',
      pinOriginCrs: 'EUS',
      pinOriginName: 'London Euston',
      pinDestinationCrs: 'STA',
      pinDestinationName: 'Stafford',
      delayMinutes: -3,
      journeyStops: stops,
      ...overrides,
    });
  const arrival = {
    delayMinutes: -3,
    arrivedAt: '2026-08-28T12:53:00Z',
    placeName: 'Milton Keynes Central',
    delayBasis: 'public' as const,
  };

  it('draws the calls the api says the leg is on, numbered in the whole stop list', () => {
    const call = (crs: string, name: string, overrides: Partial<JourneyStop> = {}): JourneyStop => ({
      ...(stops[0] as JourneyStop),
      crs,
      name,
      tiploc: null,
      kind: 'Intermediate',
      ...overrides,
    });
    const loop = [
      call('EUS', 'London Euston', { kind: 'Origin' }),
      call('WFJ', 'Watford Junction', { passingPoint: true }),
      call('MKC', 'Milton Keynes Central'),
      call('BHM', 'Birmingham New Street'),
      call('MKC', 'Milton Keynes Central'),
      call('STA', 'Stafford', { kind: 'Terminate' }),
    ];
    const view = (legCalls: { start: number; end: number } | null) => (
      <TrainJourney
        state={onward({ status: 'en_route', journeyStops: loop })}
        legOriginCrs="MKC"
        legDestinationCrs="STA"
        legCalls={legCalls}
      />
    );
    const { unmount } = renderWithMantine(view(null));
    // The stations alone give the shortest ride: from the second call.
    expect(screen.queryByText(/Birmingham New Street/)).not.toBeInTheDocument();
    unmount();
    renderWithMantine(view({ start: 2, end: 5 }));
    expect(screen.getAllByText(/Birmingham New Street/).length).toBeGreaterThan(0);
  });

  it('says which time the arrival is, what it was due, and the leg early or late', () => {
    renderWithMantine(
      <TrainJourney
        state={onward()}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        legArrival={arrival}
        suppressTrainUidHeading
      />,
    );
    expect(screen.getByText('Arrived 13:53, due 13:56, 3 min early at Milton Keynes Central')).toBeInTheDocument();
    expect(screen.queryByText(/Euston to Stafford/)).not.toBeInTheDocument();
    expect(screen.queryByText('Delay:')).not.toBeInTheDocument();
    expect(screen.queryByText(/has arrived at Stafford/)).not.toBeInTheDocument();
  });

  it('says the train left later, as muted context under the arrival line', () => {
    renderWithMantine(
      <TrainJourney
        state={onward()}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        legArrival={arrival}
        suppressTrainUidHeading
      />,
    );
    const arrived = screen.getByText('Arrived 13:53, due 13:56, 3 min early at Milton Keynes Central');
    const left = screen.getByText('The train left Milton Keynes Central at 13:59, 1 min late.');
    expect(left).toHaveAttribute('data-leg-departure-note');
    expect(arrived.compareDocumentPosition(left) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('shows the destination row by its arrival and the leg delay, not the departure', () => {
    renderWithMantine(
      <TrainJourney
        state={onward()}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        legArrival={arrival}
        suppressTrainUidHeading
      />,
    );
    const table = screen.getByRole('table', { name: 'Journey timeline' });
    expect(within(table).getByText('13:56')).toBeInTheDocument();
    expect(within(table).getByText('13:53')).toBeInTheDocument();
    expect(within(table).queryByText('13:59')).not.toBeInTheDocument();
    expect(within(table).queryByText('13:58')).not.toBeInTheDocument();
    expect(within(table).getByText('You get off here. Arrival times shown.')).toBeInTheDocument();
    expect(within(table).queryByText('1 min late')).not.toBeInTheDocument();
  });

  it('gives the arrival line alone when the leg ends at the end of the train', () => {
    renderWithMantine(
      <TrainJourney
        state={onward()}
        legOriginCrs="EUS"
        legDestinationCrs="STA"
        legArrival={{ delayMinutes: 29, arrivedAt: '2026-08-28T14:40:00Z', placeName: 'Stafford' }}
      />,
    );
    expect(screen.getByText('Arrived 15:40, 29 min late at Stafford')).toBeInTheDocument();
    expect(screen.queryByText(/The train left/)).not.toBeInTheDocument();
    expect(screen.queryByText(/The train then/)).not.toBeInTheDocument();
  });

  it('adds what the train then did as muted context, and labels the later stops', () => {
    renderWithMantine(
      <TrainJourney state={onward()} legOriginCrs="EUS" legDestinationCrs="MKC" legArrival={arrival} />,
    );
    expect(screen.getByText('The train then reached Stafford 29 min late.')).toHaveAttribute('data-leg-ran-on');
    expect(screen.getByRole('button', { name: /Train went on after you got off, to Stafford/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Later stops to/ })).not.toBeInTheDocument();
  });

  it('says nothing of the train when it has not reported its last stop, or ended at the leg', () => {
    const forecast = stops.map((stop) => (stop.crs === 'STA' ? { ...stop, actualArrival: null } : stop));
    const { unmount } = renderWithMantine(
      <TrainJourney state={onward({ journeyStops: forecast })} legDestinationCrs="MKC" legArrival={arrival} />,
    );
    expect(screen.queryByText(/The train then/)).not.toBeInTheDocument();
    unmount();
    renderWithMantine(
      <TrainJourney
        state={onward({ pinDestinationCrs: 'MKC' })}
        legDestinationCrs="STA"
        legArrival={{ ...arrival, placeName: 'Stafford' }}
      />,
    );
    expect(screen.queryByText(/The train then/)).not.toBeInTheDocument();
  });

  it('leaves out the due time when it is not known, not public, or does not agree with the delay', () => {
    const noPublic = stops.map((stop) => (stop.crs === 'MKC' ? { ...stop, publicArrival: null } : stop));
    const { unmount } = renderWithMantine(
      <TrainJourney state={onward({ journeyStops: noPublic })} legDestinationCrs="MKC" legArrival={arrival} />,
    );
    expect(screen.getByText('Arrived 13:53, 3 min early at Milton Keynes Central')).toBeInTheDocument();
    unmount();
    const working = renderWithMantine(
      <TrainJourney state={onward()} legDestinationCrs="MKC" legArrival={{ ...arrival, delayBasis: 'working' }} />,
    );
    expect(screen.getByText('Arrived 13:53, 3 min early at Milton Keynes Central')).toBeInTheDocument();
    working.unmount();
    renderWithMantine(
      <TrainJourney state={onward()} legDestinationCrs="MKC" legArrival={{ ...arrival, delayMinutes: -1 }} />,
    );
    expect(screen.getByText('Arrived 13:53, 1 min early at Milton Keynes Central')).toBeInTheDocument();
  });

  it('keeps the generic wording, naming no stop, when no arrival was reported', () => {
    renderWithMantine(
      <TrainJourney
        state={onward()}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        legArrival={{ ...arrival, arrivedAt: null }}
      />,
    );
    expect(screen.getByText('Arrived 3 min early')).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Journey timeline' });
    // The row stays the departure it always was, with its own delay.
    expect(within(table).getByText('13:58')).toBeInTheDocument();
    expect(within(table).queryByText('You get off here. Arrival times shown.')).not.toBeInTheDocument();
  });

  it('does not pair arrival times with the departure delay when the arrival delay is unknown', () => {
    renderWithMantine(
      <TrainJourney
        state={onward()}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        legArrival={{ ...arrival, delayMinutes: null }}
      />,
    );
    const table = screen.getByRole('table', { name: 'Journey timeline' });
    expect(within(table).getByText('You get off here. Arrival times shown.')).toBeInTheDocument();
    expect(within(table).queryByText(/1 min late/)).not.toBeInTheDocument();
  });

  it('shows the departure row and delay together for an unknown arrival', () => {
    renderWithMantine(
      <TrainJourney state={onward()} legOriginCrs="EUS" legDestinationCrs="MKC" legArrival="unknown" />,
    );
    const table = screen.getByRole('table', { name: 'Journey timeline' });
    expect(within(table).queryByText('You get off here. Arrival times shown.')).not.toBeInTheDocument();
    expect(within(table).getByText('13:58')).toBeInTheDocument();
  });

  it('skips the departure note when its delay is against the working timetable', () => {
    const working = stops.map((stop) => (stop.crs === 'MKC' ? { ...stop, delayBasis: 'working' as const } : stop));
    renderWithMantine(
      <TrainJourney state={onward({ journeyStops: working })} legDestinationCrs="MKC" legArrival={arrival} />,
    );
    expect(screen.queryByText(/The train left/)).not.toBeInTheDocument();
  });

  it('takes the due time from the visit the leg ends at when the train calls twice', () => {
    const loop = [
      stops[0]!,
      stops[1]!,
      journeyStop({ crs: 'NMP', name: 'Northampton' }),
      journeyStop({
        crs: 'MKC',
        name: 'Milton Keynes Central',
        publicArrival: '2026-08-28T14:30:00Z',
        kind: 'Terminate',
      }),
    ];
    renderWithMantine(
      <TrainJourney
        state={onward({ journeyStops: loop })}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        legArrival={arrival}
      />,
    );
    expect(screen.getByText('Arrived 13:53, due 13:56, 3 min early at Milton Keynes Central')).toBeInTheDocument();
  });

  describe('the later-stops label needs a report that the train went on', () => {
    const legWith = (journeyStops: JourneyStop[], extra: Partial<TrackedTrainState> = {}) =>
      renderWithMantine(
        <TrainJourney
          state={onward({ journeyStops, ...extra })}
          legOriginCrs="EUS"
          legDestinationCrs="MKC"
          legArrival={arrival}
        />,
      );
    const mkc = stops[1]!;
    const forecastSta = { ...stops[2]!, actualArrival: null, delayMinutes: null };
    const standing = { ...mkc, actualDeparture: null };

    it('says Later stops while the train is still standing at the passenger stop', () => {
      legWith([stops[0]!, standing, forecastSta]);
      expect(screen.getByRole('button', { name: 'Later stops to Stafford (1)' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Train went on/ })).not.toBeInTheDocument();
    });

    it('says Later stops for a train that terminated short with nothing marked cancelled', () => {
      legWith([stops[0]!, standing, forecastSta], { status: 'completed' });
      expect(screen.getByRole('button', { name: 'Later stops to Stafford (1)' })).toBeInTheDocument();
      expect(screen.queryByText(/The train then/)).not.toBeInTheDocument();
    });

    it('says the train went on once it has left the passenger stop', () => {
      legWith([stops[0]!, mkc, forecastSta]);
      expect(
        screen.getByRole('button', { name: 'Train went on after you got off, to Stafford (1)' }),
      ).toBeInTheDocument();
    });

    it('says the train went on when a later stop has a report', () => {
      legWith([stops[0]!, standing, { ...forecastSta, actualArrival: '2026-08-28T14:40:00Z' }]);
      expect(screen.getByRole('button', { name: /Train went on after you got off, to Stafford/ })).toBeInTheDocument();
    });

    it('says Later stops, not a run on, for a train pruned and not called arrived', () => {
      renderWithMantine(
        <TrainJourney
          state={onward({ status: 'cancelled' })}
          trainDetail="snapshot"
          legOriginCrs="EUS"
          legDestinationCrs="MKC"
        />,
      );
      expect(screen.getByRole('button', { name: 'Later stops to Stafford (1)' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Train went on/ })).not.toBeInTheDocument();
    });

    it('says nothing of a run on when the train ends at the passenger stop', () => {
      legWith([stops[0]!, { ...mkc, kind: 'Terminate' as const }], { pinDestinationCrs: 'MKC' });
      expect(screen.queryByRole('button', { name: /Train went on|Later stops/ })).not.toBeInTheDocument();
      expect(screen.queryByText(/The train then/)).not.toBeInTheDocument();
    });
  });

  it('shows no scheduled time on the arrival row when the stop has no public arrival', () => {
    const pickUp = stops.map((stop) =>
      stop.crs === 'MKC' ? { ...stop, publicArrival: null, scheduledArrival: null } : stop,
    );
    renderWithMantine(
      <TrainJourney
        state={onward({ journeyStops: pickUp })}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        legArrival={arrival}
      />,
    );
    const table = screen.getByRole('table', { name: 'Journey timeline' });
    expect(within(table).getByText('You get off here. Arrival times shown.')).toBeInTheDocument();
    expect(within(table).queryByText('13:58')).not.toBeInTheDocument();
    expect(within(table).getByText('13:53')).toBeInTheDocument();
  });

  it('takes the due time and the row from the second visit when the arrival is from there', () => {
    const at = 'Milton Keynes Central';
    const loop = [
      stops[0]!,
      journeyStop({
        crs: 'MKC',
        name: at,
        publicArrival: '2026-08-28T22:30:00Z',
        actualArrival: '2026-08-28T22:31:00Z',
      }),
      journeyStop({ crs: 'NMP', name: 'Northampton' }),
      // Due 00:05 BST, after midnight.
      journeyStop({
        crs: 'MKC',
        name: at,
        publicArrival: '2026-08-28T23:05:00Z',
        actualArrival: '2026-08-28T23:11:00Z',
      }),
      journeyStop({ crs: 'STA', name: 'Stafford' }),
    ];
    renderWithMantine(
      <TrainJourney
        state={onward({ journeyStops: loop, delayMinutes: 6 })}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        legArrival={{ ...arrival, delayMinutes: 6, arrivedAt: '2026-08-28T23:11:00Z' }}
      />,
    );
    expect(screen.getByText('Arrived 00:11, due 00:05, 6 min late at Milton Keynes Central')).toBeInTheDocument();
    const rows = within(screen.getByRole('table', { name: 'Journey timeline' })).getAllByRole('row');
    expect(rows[2]).not.toHaveTextContent('You get off here');
    expect(rows[4]).toHaveTextContent('You get off here. Arrival times shown.');
    expect(rows[4]).toHaveTextContent('00:05');
    expect(rows[4]).toHaveTextContent('00:11');
  });

  it('reads a circular leg by its last call, not the origin departure', () => {
    const circle = [
      journeyStop({
        crs: 'LIV',
        name: 'Liverpool',
        kind: 'Origin',
        publicDeparture: '2026-08-28T12:01:00Z',
        actualDeparture: '2026-08-28T12:02:00Z',
        delayMinutes: 1,
        delayBasis: 'public',
      }),
      journeyStop({ crs: 'WAR', name: 'Warrington' }),
      journeyStop({
        crs: 'LIV',
        name: 'Liverpool',
        kind: 'Terminate',
        publicArrival: '2026-08-28T12:40:00Z',
        actualArrival: '2026-08-28T12:40:00Z',
      }),
    ];
    renderWithMantine(
      <TrainJourney
        state={onward({ journeyStops: circle, pinOriginCrs: 'LIV', pinDestinationCrs: 'LIV' })}
        legOriginCrs="LIV"
        legDestinationCrs="LIV"
        legArrival={{
          delayMinutes: 0,
          arrivedAt: '2026-08-28T12:40:00Z',
          placeName: 'Liverpool',
          delayBasis: 'public',
        }}
      />,
    );
    expect(screen.getByText('Arrived 13:40, due 13:40, on time at Liverpool')).toBeInTheDocument();
    expect(screen.queryByText(/The train left/)).not.toBeInTheDocument();
    const rows = within(screen.getByRole('table', { name: 'Journey timeline' })).getAllByRole('row');
    expect(rows[1]).not.toHaveTextContent('You get off here');
    expect(rows[3]).toHaveTextContent('You get off here. Arrival times shown.');
  });

  it('keeps a leg ending at the pin, still running, as it was', () => {
    renderWithMantine(
      <TrainJourney
        state={onward({ pinDestinationCrs: 'MKC', status: 'en_route', delayMinutes: 1 })}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        suppressTrainUidHeading
      />,
    );
    expect(screen.getByText('Delay:')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Later stops to Stafford (1)' })).toBeInTheDocument();
    expect(screen.queryByText('You get off here. Arrival times shown.')).not.toBeInTheDocument();
    expect(screen.queryByText(/The train left/)).not.toBeInTheDocument();
  });

  it('keeps the live status of a leg still in progress', () => {
    renderWithMantine(
      <TrainJourney
        state={onward({ status: 'en_route', lastReportedLocation: 'Watford Junction', delayMinutes: 2 })}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        suppressTrainUidHeading
      />,
    );
    expect(screen.getByText(/Last reported: Watford Junction/)).toBeInTheDocument();
    expect(screen.getByText('Delay:')).toBeInTheDocument();
    expect(document.querySelector('[data-leg-arrived]')).toBeNull();
    expect(screen.queryByText(/The train then/)).not.toBeInTheDocument();
  });

  it('keeps a chosen name on the finished leg', () => {
    renderWithMantine(
      <TrainJourney
        state={onward({ customName: 'Home' })}
        legDestinationCrs="MKC"
        legArrival={arrival}
        suppressTrainUidHeading
      />,
    );
    expect(screen.getByText('Home')).toBeInTheDocument();
  });

  it('still shows a cancelled train as cancelled when the leg has not ended', () => {
    renderWithMantine(
      <TrainJourney
        state={onward({ status: 'cancelled' })}
        legOriginCrs="EUS"
        legDestinationCrs="MKC"
        suppressTrainUidHeading
      />,
    );
    expect(document.querySelector('[data-leg-arrived]')).toBeNull();
    expect(screen.queryByText(/The train then/)).not.toBeInTheDocument();
  });
});
