import type { ReactNode } from 'react';
import { TrainJourney } from './TrainJourney';
import { WorkingTimetable } from './WorkingTimetable';
import type { TrainJourneyState } from '@/lib/types';

/** `TrainJourney` plus the optional "Detailed (working timetable)" view
 * (`WorkingTimetable`), fed the UNFILTERED stops so it can show passing
 * points the passenger view leaves out.
 *
 * Both train pages (`app/train/[uid]/[date]` and
 * `app/train/by-id/[trackingId]`) render this ONE component, so they can't
 * drift apart on what goes with the journey.
 *
 * `suppressTrainUidHeading` and `notes` pass straight through to
 * `TrainJourney` -- see that component's own doc comments. */
export function TrainJourneyPanel({
  state,
  suppressTrainUidHeading,
  notes,
}: {
  state: TrainJourneyState;
  suppressTrainUidHeading?: boolean | undefined;
  notes?: ReactNode;
}) {
  return (
    <>
      <TrainJourney state={state} suppressTrainUidHeading={suppressTrainUidHeading} notes={notes} />
      {state.journeyStops && <WorkingTimetable stops={state.journeyStops} />}
    </>
  );
}
