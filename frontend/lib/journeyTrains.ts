import { journeyRef, refList, trackingRef } from '@/lib/publicId';
import type { JourneyListItem, TrackedTrainListItem } from '@/lib/types';

/** The caller's own tracked trains, split into the ones a listed journey
 * owns and the ones tracked on their own. */
export interface JourneyTrainSplit {
  /** Trains no listed journey owns, in the order given. */
  standalone: TrackedTrainListItem[];
  /** Journey reference (`journeyRef`) to the references (`trackingRef`) of
   * the trains folded into it. */
  trainRefsByJourney: Map<string, string[]>;
}

/** A tracked train's own journeys (the one-leg ones that stopping tracking
 * deletes, DS-124), and whether another journey keeps the train. The opaque
 * ids run parallel to the numeric ones, which an api may serve as 0: compare
 * references, never the numbers (DS-534). An api that doesn't say which are
 * one-leg journeys leaves `ownJourneys` out, and any journey keeps the
 * train. */
export function journeysOfTrain(train: {
  journeyIds?: number[] | undefined;
  journeyPublicIds?: string[] | undefined;
  singleLegJourneyIds?: number[] | undefined;
  singleLegJourneyPublicIds?: string[] | undefined;
}): { ownJourneys: string[] | undefined; inJourney: boolean } {
  const ownJourneys = train.singleLegJourneyIds && refList(train.singleLegJourneyPublicIds, train.singleLegJourneyIds);
  const inJourney = refList(train.journeyPublicIds, train.journeyIds ?? []).some((ref) => !ownJourneys?.includes(ref));
  return { ownJourneys, inJourney };
}

/** The one rule for `/journeys`: a tracked train that belongs to ANY leg
 * of one of the caller's journeys is shown under that journey, never again
 * as a standalone tracked train.
 *
 * `journeyPublicIds` (`GET /Train/mine`) names every journey a train belongs to,
 * whichever leg it is. A train goes under the first of those that is
 * actually on the page: one whose journey fell outside `GET /Journeys/mine`'s
 * cap stays a standalone row rather than vanishing. `journeys` is `null`
 * when that fetch failed: nothing is folded then, so nothing disappears. */
export function splitJourneyTrains(
  trains: TrackedTrainListItem[],
  journeys: JourneyListItem[] | null,
): JourneyTrainSplit {
  const standalone: TrackedTrainListItem[] = [];
  const trainRefsByJourney = new Map<string, string[]>();
  const listed = new Set((journeys ?? []).map(journeyRef));

  for (const train of trains) {
    const journey = refList(train.journeyPublicIds, train.journeyIds).find((ref) => listed.has(ref));
    if (journey === undefined) {
      standalone.push(train);
      continue;
    }
    const folded = trainRefsByJourney.get(journey) ?? [];
    folded.push(trackingRef(train));
    trainRefsByJourney.set(journey, folded);
  }
  return { standalone, trainRefsByJourney };
}
