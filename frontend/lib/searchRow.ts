/**
 * `GET /public/trains/search` rows (and the journey-leg candidates built on
 * them) as `ServiceRow` input: the adapter the line page's station-pair
 * search first used (`pairRow`), shared by the station board, `/trains` and
 * the journey-leg candidates.
 *
 * Live state, the station's day offset and the origin's name are optional
 * on the wire (a backend that predates them sends none): without them a
 * row reads "Scheduled", with no next-day marker, and names its origin by
 * code. The journey-leg candidates (`LegCandidate`) never carry them.
 */
import { operatorLookupLabel } from './displayLabels';
import { trainIdentifiers } from './trainName';
import type { LineTrainSummary, TrainSearchResult } from './types';

/** The fields of a search row every adapter here reads; a journey-leg
 * candidate has them too. */
type SearchRowCore = Pick<
  TrainSearchResult,
  'uid' | 'operator' | 'serviceMode' | 'liveTracking' | 'originCrs' | 'destinationCrs' | 'destinationName'
>;

/** A search row as a line-summary row. `known` is the same train from a
 * line summary, whose live state, scope and direction fill in what the
 * search row lacks. */
export function searchRowSummary(
  row: SearchRowCore & Partial<Pick<TrainSearchResult, 'originName' | 'live'>>,
  known?: LineTrainSummary,
): LineTrainSummary {
  return {
    uid: row.uid,
    operator: row.operator ?? null,
    serviceMode: row.serviceMode,
    liveTracking: row.liveTracking,
    scope: known?.scope ?? null,
    direction: known?.direction ?? null,
    lineDue: null,
    origin: row.originCrs ? { crs: row.originCrs, name: row.originName ?? null } : null,
    destination: row.destinationCrs ? { crs: row.destinationCrs, name: row.destinationName ?? null } : null,
    onLineStops: [],
    live: row.live ?? known?.live ?? null,
  };
}

/** The row's time at the searched station, `HH:MM`: the public departure,
 * else the working one. `null` when the row has neither. */
export function searchRowTime(row: Pick<TrainSearchResult, 'publicDeparture' | 'scheduled'>): string | null {
  const time = row.publicDeparture ?? row.scheduled;
  return time ? time.slice(0, 5) : null;
}

/** The row's dimmed second line: where the train comes from ("Starts
 * here" when that is the searched station) and, given an ATOC code to
 * name lookup, its operator. `undefined` when there is neither. */
export function searchRowDetails(
  row: Pick<TrainSearchResult, 'originCrs' | 'stationCrs' | 'operator'> &
    Partial<Pick<TrainSearchResult, 'originName'>>,
  operatorNames?: ReadonlyMap<string, string>,
): string | undefined {
  const parts: string[] = [];
  if (row.originCrs) {
    parts.push(row.originCrs === row.stationCrs ? 'Starts here' : `From ${row.originName ?? row.originCrs}`);
  }
  if (row.operator && operatorNames) parts.push(operatorLookupLabel(row.operator, operatorNames));
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** An arrivals board row's dimmed second line, the row being headed by
 * where the train comes from: "Terminates here", or where it goes on to
 * ("To London Paddington"), then its operator as `searchRowDetails` has
 * it. */
export function arrivalRowDetails(
  row: Pick<TrainSearchResult, 'destinationCrs' | 'destinationName' | 'operator'> & { terminates: boolean },
  operatorNames?: ReadonlyMap<string, string>,
): string | undefined {
  const parts: string[] = [];
  if (row.terminates) {
    parts.push('Terminates here');
  } else if (row.destinationCrs) {
    parts.push(`To ${row.destinationName ?? row.destinationCrs}`);
  }
  if (row.operator && operatorNames) parts.push(operatorLookupLabel(row.operator, operatorNames));
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/** The row's headcode as labelled secondary text, "Headcode 1S00", as the
 * train page shows it (`trainIdentifiers`), from `identity`; `undefined`
 * when it is not known. */
export function searchRowHeadcode(row: Pick<TrainSearchResult, 'identity'>): string | undefined {
  return trainIdentifiers({ headcode: row.identity, uid: null }) ?? undefined;
}
