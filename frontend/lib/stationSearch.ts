import { type IrelandStation, matchingStations } from './ireland';
import { searchStations, tflStopDetail } from './suggestions';
import { TRANSIT_ID, TRANSIT_STOP_ID } from './transitIds';
import type { Suggestion, TflStop, TransitNetwork, TransitStop } from './types';

/** Rows the merged station search shows at most, as `/stations` alone. */
export const STATION_SEARCH_LIMIT = 20;

/** `/stations`' search (DS-134): National Rail stations, then any TfL Tube,
 * DLR and tram stops (`GET /public/tfl/stops`, empty until poller-tfl's
 * stops job has run) and any served transit network's stops (`GET
 * /public/transit/{network}/stops`, none while `api.transitNetworks` is
 * empty), so a stop with no National Rail station, such as Uxbridge, still
 * turns up. Each extra row carries its `place`, so the dropdown names its
 * mode and the form knows where it leads. Merged by match quality (exact
 * name, prefix, word prefix, substring), National Rail first within a
 * tier. Irish stations (`GET /public/island-of-ireland/stations`, none
 * while those feeds are off) come last, leading to their own pages.
 * Only `/stations` uses this: every other picker hands its code to a
 * station board or the planner, which a Tube-only stop has none of. A
 * failed TfL or transit lookup is no extra rows, never a failed search. */
export async function searchStationsAndStops(q: string, signal?: AbortSignal): Promise<Suggestion[]> {
  return (await searchStationsAndStopsPage(q, signal)).results;
}

/** The search's rows (at most `STATION_SEARCH_LIMIT`) and whether more
 * matched than were kept, so the form can say the list is cut. */
export interface StationSearchPage {
  results: Suggestion[];
  capped: boolean;
}

/** `searchStationsAndStops`, with whether the cap cut any matches. */
export async function searchStationsAndStopsPage(q: string, signal?: AbortSignal): Promise<StationSearchPage> {
  if (!q.trim()) return { results: [], capped: false };
  const [rail, tfl, transit, ireland] = await Promise.all([
    searchStations(q, signal),
    searchTflStopPlaces(q, signal).catch(rethrowAbort),
    searchTransitStopPlaces(q, signal).catch(rethrowAbort),
    searchIrelandStationPlaces(q, signal).catch(rethrowAbort),
  ]);
  const ranked = rankStationResults(q, [...rail, ...tfl, ...transit, ...ireland]);
  return { results: ranked.slice(0, STATION_SEARCH_LIMIT), capped: ranked.length > STATION_SEARCH_LIMIT };
}

function rethrowAbort(err: unknown): Suggestion[] {
  if (err instanceof DOMException && err.name === 'AbortError') throw err;
  return [];
}

async function searchTflStopPlaces(q: string, signal?: AbortSignal): Promise<Suggestion[]> {
  const response = await fetch(`/api/tfl/stops?${new URLSearchParams({ q }).toString()}`, signal ? { signal } : {});
  if (!response.ok) return [];
  const body: unknown = await response.json();
  if (!Array.isArray(body)) return [];
  return body.filter(isTflStop).map((stop) => ({
    code: `tfl:${stop.id}`,
    name: stop.name,
    detail: tflStopDetail(stop),
    place: { kind: 'tfl', stop },
  }));
}

async function searchTransitStopPlaces(q: string, signal?: AbortSignal): Promise<Suggestion[]> {
  const matches = await matchingTransitStations(q, signal);
  return matches.map(({ network, stop }) => ({
    code: `transit:${network.id}:${stop.id}`,
    name: stop.name,
    detail: transitDetail(network),
    place: { kind: 'transit', network: network.id, stopId: stop.id },
  }));
}

/** Both Irish networks' stations, fetched once per page load: the list is
 * small and hour-cached, and every keystroke searches it. A failed fetch
 * is forgotten, so the next search tries again. */
let irelandStations: Promise<IrelandStation[]> | null = null;

function loadIrelandStations(signal?: AbortSignal): Promise<IrelandStation[]> {
  irelandStations ??= fetch('/api/island-of-ireland/stations', signal ? { signal } : {})
    .then(async (response) => {
      if (!response.ok) return [];
      const body: unknown = await response.json();
      return arrayOf(body).filter((station): station is IrelandStation => hasStrings(station, 'id', 'name', 'network'));
    })
    .catch((err: unknown) => {
      irelandStations = null;
      throw err;
    });
  return irelandStations;
}

/** For tests: forget the fetched Irish stations. */
export function __resetIrelandStationsForTests(): void {
  irelandStations = null;
}

async function searchIrelandStationPlaces(q: string, signal?: AbortSignal): Promise<Suggestion[]> {
  const needle = searchKey(q);
  if (!needle) return [];
  const stations = await loadIrelandStations(signal);
  return matchingStations(stations, needle, searchKey).map(({ station, href, networkName }) => ({
    code: `ireland:${station.id}`,
    name: station.name,
    detail: `${networkName} station`,
    place: { kind: 'ireland', href },
  }));
}

/** The TfL network's id: its stations are TfL stops, searched as such. */
const TFL_NETWORK_ID = 'tfl';

/** The served transit networks' stations whose names match `q` (`GET
 * /public/transit/networks`, then each network's `/stops`), each with its
 * network; with `tripPlanningOnly`, only networks the planner routes over
 * (`tripPlanning: true`). `[]` for a blank query; a failed lookup is no
 * rows for that network. The TfL network's stations are left out: they
 * are TfL's stops, found (once) by the TfL stop search, whose pages carry
 * their timetables (the TfL transit design §8.4). */
export async function matchingTransitStations(
  q: string,
  signal?: AbortSignal,
  { tripPlanningOnly = false }: { tripPlanningOnly?: boolean } = {},
): Promise<{ network: TransitNetwork; stop: TransitStop }[]> {
  const needle = searchKey(q);
  if (!needle) return [];
  const init = signal ? { signal } : {};
  const response = await fetch('/api/transit/networks', init);
  if (!response.ok) return [];
  const body = (await response.json()) as { networks?: unknown };
  const networks = arrayOf(body.networks)
    .filter((n): n is TransitNetwork => hasStrings(n, 'id', 'name'))
    .filter((n) => TRANSIT_ID.test(n.id) && n.id !== TFL_NETWORK_ID)
    .filter((n) => !tripPlanningOnly || n.tripPlanning === true);
  const perNetwork = await Promise.all(
    networks.map(async (network) => {
      const stopsResponse = await fetch(`/api/transit/${encodeURIComponent(network.id)}/stops`, init);
      if (!stopsResponse.ok) return [];
      const stopsBody = (await stopsResponse.json()) as { stops?: unknown };
      return arrayOf(stopsBody.stops)
        .filter((stop): stop is TransitStop => hasStrings(stop, 'id', 'name'))
        .filter((stop) => TRANSIT_STOP_ID.test(stop.id) && searchKey(stop.name).includes(needle))
        .map((stop) => ({ network, stop }));
    }),
  );
  return perNetwork.flat();
}

/** `Metrolink tram stop`; the mode is display text from the network row. */
function transitDetail(network: TransitNetwork): string {
  const mode = typeof network.mode === 'string' && network.mode ? ` ${network.mode}` : '';
  return `${network.name}${mode} stop`;
}

function arrayOf(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : [];
}

function hasStrings(value: unknown, ...keys: string[]): boolean {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return keys.every((key) => typeof record[key] === 'string');
}

function isTflStop(value: unknown): value is TflStop {
  if (typeof value !== 'object' || value === null) return false;
  const stop = value as Partial<TflStop>;
  return (
    typeof stop.id === 'string' &&
    typeof stop.name === 'string' &&
    Array.isArray(stop.modes) &&
    Array.isArray(stop.lines)
  );
}

/** Lower case, `&` as `and`, punctuation dropped, spaces collapsed: the
 * shape `common::tfl_stops::search_key` matches on, so `kings cross`
 * finds `King's Cross`. */
export function searchKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 0 exact (name or code), 1 name prefix, 2 a word starting with the
 * query, 3 anything else the server matched. */
function matchTier(suggestion: Suggestion, needle: string): number {
  const name = searchKey(suggestion.name);
  if (name === needle || (!suggestion.place && suggestion.code.toLowerCase() === needle)) return 0;
  if (name.startsWith(needle)) return 1;
  if (name.split(' ').some((word) => word.startsWith(needle))) return 2;
  return 3;
}

/** Where a row comes from: National Rail has no `place`, the rest each
 * have a kind (`tfl`, `transit`, `ireland`). */
function sourceOf(suggestion: Suggestion): string {
  return suggestion.place?.kind ?? 'rail';
}

/** Best tier first. Within a tier the sources take turns (National Rail
 * first, as given), so no one source, Irish stations included, is the one
 * the search's cap always cuts; each source keeps its own order. An exact
 * code or name is tier 0 and a name prefix tier 1, so those rank ahead of
 * every looser match whatever their source and survive the cap before it. */
export function rankStationResults(q: string, results: Suggestion[]): Suggestion[] {
  const needle = searchKey(q);
  const seen = new Map<string, number>();
  return results
    .map((suggestion, index) => ({ suggestion, index, tier: matchTier(suggestion, needle) }))
    .map((entry) => {
      const key = `${entry.tier}|${sourceOf(entry.suggestion)}`;
      const turn = seen.get(key) ?? 0;
      seen.set(key, turn + 1);
      return { ...entry, turn };
    })
    .sort((a, b) => a.tier - b.tier || a.turn - b.turn || a.index - b.index)
    .map(({ suggestion }) => suggestion);
}
