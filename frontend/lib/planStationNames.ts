import { transferLegMode } from './displayLabels';
import type { StationGroup } from './stationGroups';
import { isTiplocCode, UNNAMED_STATION_LABEL, UNNAMED_STOP_LABEL } from './stationLabel';
import { getStationNames } from './suggestions';
import { collectTripPlanStationCodes, tripPlanStopNames } from './tripPlan';
import type { TripPlanLeg, TripPlanResponse } from './types';

/** The names of the stations and stops in a plan, by code. `null` for a station
 * with no name; a code that isn't here hasn't been looked up yet, and shows
 * bare until it has. */
export type PlanStationNames = ReadonlyMap<string, string | null>;

/** The names a plan came with (`stationNames`), or `null` when it has none:
 * they couldn't be read, or the api is an older one. */
export function planStationNames(plan: TripPlanResponse): PlanStationNames | null {
  if (!plan.stationNames) return null;
  const names = new Map(Object.entries(plan.stationNames));
  return new Map<string, string | null>([
    ...collectTripPlanStationCodes(plan).map((code) => [code, names.get(code) || null] as const),
    ...tripPlanStopNames(plan),
  ]);
}

/** The names of a plan that came without them: a search for each code. One
 * it doesn't find keeps its code, as the search leaves out platform codes and
 * can be refused: only the api's own answer says a station has no name. */
export async function findPlanStationNames(plan: TripPlanResponse): Promise<PlanStationNames> {
  return new Map([...(await getStationNames(collectTripPlanStationCodes(plan))), ...tripPlanStopNames(plan)]);
}

/** `known` with `more`. A name is never lost to an answer without it. */
export function mergeStationNames(known: PlanStationNames, more: PlanStationNames): PlanStationNames {
  return new Map([...known, ...[...more].filter(([code, name]) => name !== null || !known.get(code))]);
}

/** A station within a sentence: "London Euston", or "an unnamed station
 * (SPL)". */
export function stationInSentence(code: string, names: PlanStationNames | undefined): string {
  const name = names?.get(code);
  if (name !== null) return name ?? code;
  return isTiplocCode(code) ? 'an unnamed stop' : `an unnamed station (${code})`;
}

/** A station's name to save with a journey, which has no code beside it:
 * "Unnamed station (SPL)" without one. `undefined` until it is looked up. */
export function stationNameToSave(code: string, names: PlanStationNames): string | undefined {
  const name = names.get(code);
  if (name !== null) return name;
  return isTiplocCode(code) ? UNNAMED_STOP_LABEL : `${UNNAMED_STATION_LABEL} (${code})`;
}

/** How long a save waits for names, before it goes ahead with codes. */
const SAVE_NAMES_WAIT_MS = 3000;

/** `names`, with those `write` asks for and doesn't have looked up first: a
 * plan can come without its names, and what is saved keeps a bare code for
 * good. `null` when none is missing, so nothing needs waiting for. Never
 * fails: a save goes ahead with the names there are. */
export function findMissingNames(
  names: PlanStationNames,
  write: (nameFor: (code: string) => string | undefined) => void,
): Promise<PlanStationNames> | null {
  const missing = new Set<string>();
  write((code) => {
    const name = stationNameToSave(code, names);
    if (name === undefined) missing.add(code);
    return name;
  });
  if (missing.size === 0) return null;
  return lookUpNames(names, [...missing]);
}

async function lookUpNames(names: PlanStationNames, codes: string[]): Promise<PlanStationNames> {
  try {
    return mergeStationNames(names, await getStationNames(codes, AbortSignal.timeout(SAVE_NAMES_WAIT_MS)));
  } catch {
    // An older browser has no `AbortSignal.timeout`.
    return names;
  }
}

/** The api's own words with the codes in them named: "No itinerary from BTN
 * to SPL" is "from Brighton to London St Pancras International", and "any of
 * group:LON" is "any of the London Terminals". A choice ("KGX|EUS") is joined
 * by "or" and a route ("BTN -> SPL") by "to". */
export function nameStationsIn(text: string, names: PlanStationNames, groups: readonly StationGroup[] = []): string {
  const inWords = text.replace(/(?:any of )?(group:[A-Z0-9]+)/g, (_match, code: string) => {
    const group = groups.find((candidate) => candidate.code === code);
    return `any of ${group ? `the ${group.name}` : 'a group of stations'}`;
  });
  const joined = inWords.replaceAll('|', ' or ').replaceAll(' -> ', ' to ');
  return joined.replace(/(?:tiploc:)?\b[A-Z0-9]{3,}\b/g, (code) =>
    names.has(code) ? stationInSentence(code, names) : code,
  );
}

/** Whether a walk or transfer is between two codes of one station, as
 * `nameOf` has it: London St Pancras International's Thameslink platforms
 * are SPL and the rest STP. */
export function isPlatformChange(leg: TripPlanLeg, nameOf: (code: string) => string | null | undefined): boolean {
  if (leg.kind !== 'transfer' || leg.access) return false;
  const { originCrs, destinationCrs } = leg;
  if (!originCrs || !destinationCrs || originCrs === destinationCrs) return false;
  if (isTiplocCode(originCrs) || isTiplocCode(destinationCrs)) return false;
  if (!['WALK', 'TRANSFER'].includes(transferLegMode(leg).toUpperCase())) return false;
  const name = nameOf(originCrs);
  return Boolean(name) && name === nameOf(destinationCrs);
}
