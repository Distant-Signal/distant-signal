import type { ReactNode } from 'react';
import { TrainJourney } from './TrainJourney';
import { RealTimeTrainsLink } from './RealTimeTrainsLink';
import { WorkingTimetable } from './WorkingTimetable';
import type { TrainJourneyState } from '@/lib/types';

/** `TrainJourney` plus the optional "Detailed (working timetable)" view
 * (`WorkingTimetable`), fed the UNFILTERED stops so it can show passing
 * points the passenger view leaves out, then the link to the same train on
 * an outside site (`RealTimeTrainsLink`), when it has a page there.
 *
 * Both train pages (`app/train/[uid]/[date]` and
 * `app/train/by-id/[trackingId]`) render this ONE component, so they can't
 * drift apart on what goes with the journey.
 *
 * `suppressTrainUidHeading`, `notes` and `ownerControls` pass straight through to
 * `TrainJourney` -- see that component's own doc comments. */
export function TrainJourneyPanel({
  state,
  suppressTrainUidHeading,
  notes,
  ownerControls,
}: {
  state: TrainJourneyState;
  suppressTrainUidHeading?: boolean | undefined;
  notes?: ReactNode;
  ownerControls?: ReactNode;
}) {
  return (
    <>
      <TrainJourney
        state={state}
        suppressTrainUidHeading={suppressTrainUidHeading}
        notes={notes}
        ownerControls={ownerControls}
      />
      {state.journeyStops && <WorkingTimetable stops={state.journeyStops} />}
      <RealTimeTrainsLink state={state} />
    </>
  );
}
