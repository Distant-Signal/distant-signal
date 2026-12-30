import { londonDayKey } from '@/lib/dateFormat';
import type { TrainJourneyState } from '@/lib/types';
import { TextLink } from './TextLink';

/** A CIF train UID ("W12345"). A transit trip's id ("metrolink:12") and an
 * Iarnród Éireann train's ("ie:A101") never look like this, and neither has
 * a page on the outside site. */
const CIF_UID = /^[A-Z0-9]{6}$/;
const SERVICE_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The address of one train's stop-by-stop page on Realtime Trains, or null
 * when the site can't have one.
 *
 * A train is named there as it is here: its CIF UID and its service date,
 * the date it left its origin. A night train keeps that date after
 * midnight, so never pass the calendar date at a later stop. The address
 * holds nothing else, so nothing about the person or their journey. */
export function realTimeTrainsUrl(trainUid: string | null, serviceDate: string): string | null {
  if (!trainUid || !CIF_UID.test(trainUid) || !SERVICE_DATE.test(serviceDate)) return null;
  return `https://www.realtimetrains.co.uk/service/gb-nr:${trainUid}/${serviceDate}/detailed`;
}

type LinkState = Pick<TrainJourneyState, 'trainUid' | 'serviceDate' | 'pinOriginCrs' | 'journeyStops'>;

/** Whether `state.serviceDate` may be the day after the train's own.
 *
 * A train tracked by station and time is dated by its departure from that
 * station. When that is after midnight on a night train, the train's own
 * service date is the day before, and `GET /Train/{trackingId}` doesn't
 * send it. Such a station is one the train reaches a day into its run. A
 * train's own origin never is, so the public train page always passes. */
function serviceDateIsUncertain({ pinOriginCrs, serviceDate, journeyStops }: LinkState): boolean {
  const index = journeyStops?.findIndex((stop) => stop.crs !== null && stop.crs === pinOriginCrs) ?? -1;
  if (index < 1) return false;
  const stop = journeyStops?.[index];
  const time = stop?.scheduledDeparture ?? stop?.scheduledArrival;
  return !!time && londonDayKey(time) !== serviceDate;
}

/** The quiet "View on" link under a train's stops: a second opinion when our
 * data looks wrong, and what the train really did when claiming for a delay.
 *
 * The owner chose to have it twice (16 November and 30 December 2026), so it
 * is the one deliberate exception to the rule against naming other train
 * sites (CLAUDE.md). Renders nothing when there is no page to open, or when
 * it could open the wrong day's train.
 *
 * `external` gives it the new tab, the icon and `noreferrer`: the page's own
 * address can hold a share token (`app/journeys/shared/[token]`). */
export function RealTimeTrainsLink({ state }: { state: LinkState }) {
  const href = serviceDateIsUncertain(state) ? null : realTimeTrainsUrl(state.trainUid, state.serviceDate);
  if (href === null) return null;
  return (
    <div className="ds-outside-train-link">
      <TextLink href={href} size="sm" underline="always" external>
        View on Realtime Trains
      </TextLink>
    </div>
  );
}
