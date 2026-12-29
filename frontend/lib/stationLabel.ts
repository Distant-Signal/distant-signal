import { stopModesLabel } from './placeKinds';
import { isTransitStopCode } from './transitStops';

/** `"London Kings Cross (KGX)"`, or the bare code when no name resolved.
 *
 * `Name (CRS)` rather than name-only: this is already what
 * `app/stations/[crs]/page.tsx` renders as its heading and what
 * `app/page.tsx` renders for pinned stations, and the code is what a
 * reader cross-references against a ticket or a departure board. See
 * docs/superpowers/specs/2026-09-02-frontend-ui-ux-review.md §F3.
 *
 * `name` is `null` whenever the backend's `LEFT JOIN stations` found no
 * reference row for the code, so every caller needs this fallback and
 * none of them should hand-roll it. */
export function stationLabel(crs: string, name: string | null | undefined): string {
  return name ? `${name} (${crs})` : crs;
}

/* Every route string in this module joins its ends with the word "to"
 * ("KGX to YRK"), on screen and to a screen reader alike: no arrow glyph,
 * so nothing needs a spoken stand-in (docs/style-guide.md, Route text). */

/** What to render in place of a station when there isn't one to name. A
 * tracked train's `pinOriginCrs` is genuinely `null` for a subscription
 * created by `train_uid` alone, before any schedule data has been matched
 * to the shared train -- see `TrackedTrainState.pinOriginCrs` in
 * `lib/types.ts`. */
export const UNKNOWN_STATION_LABEL = 'Unknown station';

/** `"A (AAA) to B (BBB)"`, or just the origin when there is no destination
 * (a pre-match pin genuinely has none -- see
 * `2026-09-01-tracked-trains-home-page-design.md`).
 *
 * When BOTH ends have a code, the two ends are always formatted the same
 * way as each other: full `Name (CODE)` when both names resolved, bare
 * codes on both ends otherwise. Both ends run through the exact same
 * `stationLabel` the autocomplete's own results use -- there's no separate
 * lookup for either side -- so a name being null here means the same
 * thing on either end: no reference row for that code. Previously the two
 * ends were resolved independently, so a route with only one name known
 * rendered as e.g. "London Kings Cross (KGX) to EDB" -- a real code paired
 * with a resolved name right next to a bare code, which reads as a data
 * error rather than a degraded lookup. Falling back to a
 * bare code is right; mixing the two forms in one string is not. */
export function routeLabel(
  originCrs: string | null | undefined,
  originName: string | null | undefined,
  destinationCrs: string | null | undefined,
  destinationName: string | null | undefined,
): string {
  // `originCrs` is nullable as of the shared-train-identity change: an
  // NR-primary subscription whose train has no schedule match yet has no
  // origin at all, not merely no origin *name*. This is a different kind
  // of "unknown" from a resolvable-but-unresolved name (there is no code
  // to fall back to, bare or otherwise), so it keeps its own placeholder
  // rather than joining the both-ends-consistent branch below.
  if (!originCrs) {
    if (!destinationCrs) return UNKNOWN_STATION_LABEL;
    return `${UNKNOWN_STATION_LABEL} to ${stationLabel(destinationCrs, destinationName)}`;
  }
  if (!destinationCrs) return stationLabel(originCrs, originName);
  return originName && destinationName
    ? `${stationLabel(originCrs, originName)} to ${stationLabel(destinationCrs, destinationName)}`
    : `${originCrs} to ${destinationCrs}`;
}

/** `"EUS · London Euston"`, or the bare code when no name resolved. The
 * code-first counterpart to `stationLabel` above (which puts the name
 * first, `Name (CODE)`): this is the shape every CRS/TOC `Autocomplete`
 * dropdown in this app already renders a suggestion as
 * (`suggestionAutocompleteProps` in `lib/suggestionAutocomplete.ts`, and
 * `AllLinesTable.tsx`'s own operator picker), so a PERMANENT summary built
 * from a code+name pair that visitor just picked from one of those pickers
 * -- e.g. `PlanTripFlow`'s segment/itinerary summaries -- uses this
 * code-first shape instead of `stationLabel`'s name-first one, to read as
 * the same kind of label the picker itself already showed, not a
 * different convention. */
export function codeStationLabel(crs: string, name: string | null | undefined): string {
  // A bus stop's or ferry terminal's `tiploc:` code means nothing to a
  // reader, and its name already says what it is ("Keswick (bus)").
  // Nor does a station group's `group:` code; its name is its label, and
  // words stand in until the groups are loaded.
  // Nor does a TfL stop's id (`940GZZLUUXB`); its name says `(Tube)`.
  // Nor a tram station's (`9400ZZMAPIC`); its name says `(Metrolink)`.
  if (isGroupCode(crs)) return name ?? 'Any of a group of stations';
  if (isTiplocCode(crs) || isTflStopCode(crs) || isTransitStopCode(crs)) return name ?? crs;
  return name ? `${crs} · ${name}` : crs;
}

/** The planner's identifier for a bus stop or ferry terminal with no CRS:
 * `tiploc:` and its TIPLOC (`crates/common/src/location_naming.rs`'s
 * `tiploc_code`). Never a CRS, so never a station page or board. */
export const TIPLOC_CODE_PREFIX = 'tiploc:';

export function isTiplocCode(code: string | null | undefined): boolean {
  return !!code && code.trim().toLowerCase().startsWith(TIPLOC_CODE_PREFIX);
}

/** A TfL Tube, DLR or tram stop's id (`940GZZLUUXB`, a NaPTAN stop
 * area), which the planner takes as its From or To (DS-135): it plans from
 * or to a nearby National Rail station. Never a CRS, so never a station
 * page or board. */
const TFL_STOP_CODE = /^940G[0-9A-Z]{4,16}$/i;

export function isTflStopCode(code: string | null | undefined): boolean {
  return !!code && TFL_STOP_CODE.test(code.trim());
}

/** A TfL stop's name as the planner shows it, its modes in brackets the
 * way a bus stop says `(bus)`: `Uxbridge (Tube)`, `Bank (Tube, DLR)`. */
export function tflStopPlaceName(stop: { name: string; modes: string[] }): string {
  const modes = stopModesLabel(stop.modes);
  return modes ? `${stop.name} (${modes})` : stop.name;
}

/** A named station group in the planner's lists (`GET /Trips/plan`'s
 * `group:LON`, 2026-10-07): ANY of its member stations. See
 * `lib/stationGroups.ts`. Never a station page or board. */
export const GROUP_CODE_PREFIX = 'group:';

const GROUP_CODE = /^group:[A-Za-z0-9]{2,12}$/i;

/** `group:LON` (any case), as the planner's lists hold a group. */
export function isGroupCode(code: string | null | undefined): boolean {
  return !!code && code.trim().toLowerCase().startsWith(GROUP_CODE_PREFIX);
}

/** A well-formed group code (`group:` and 2-12 letters or digits),
 * normalized to `group:UPPER`; `null` for anything else. */
export function parseGroupCode(raw: string): string | null {
  const code = raw.trim();
  if (!GROUP_CODE.test(code)) return null;
  return GROUP_CODE_PREFIX + code.slice(GROUP_CODE_PREFIX.length).toUpperCase();
}

/** A station or stop code as `GET /Trips/plan` takes it: a CRS upper-cased,
 * a `tiploc:` code as `tiploc:` plus the upper-cased TIPLOC, a group as
 * `group:` plus its upper-cased name. */
export function normalizeLocationCode(code: string): string {
  const trimmed = code.trim();
  if (isTiplocCode(trimmed)) return TIPLOC_CODE_PREFIX + trimmed.slice(TIPLOC_CODE_PREFIX.length).trim().toUpperCase();
  if (isGroupCode(trimmed)) return GROUP_CODE_PREFIX + trimmed.slice(GROUP_CODE_PREFIX.length).trim().toUpperCase();
  return trimmed.toUpperCase();
}

/** Where a walk between two platforms of one station is: before the first
 * train, between two, or after the last. */
export type PlatformWalkPlace = 'start' | 'change' | 'end';

/** A walk between two platforms of `station`, which can have a code each:
 * "Change platforms at London St Pancras International", or "Walk to the
 * platforms at" it when there is no train to change from. */
export function platformWalkLabel(station: string, place: PlatformWalkPlace): string {
  if (place === 'change') return `Change platforms at ${station}`;
  return `Walk ${place === 'start' ? 'to' : 'from'} the platforms at ${station}`;
}

/** A station a plan has no name for, on its own: in a leg or a heading. */
export const UNNAMED_STATION_LABEL = 'Unnamed station';
export const UNNAMED_STOP_LABEL = 'Unnamed stop';

/** One station of a plan, code first: "EUS · London Euston", or "SPL ·
 * Unnamed station" when it is known to have no name (`null`). The bare code
 * while its name is still being looked up (`undefined`), and "Unnamed
 * station" with no code either. */
export function planStationLabel(code: string | null, name: string | null | undefined): string {
  if (!code) return UNNAMED_STATION_LABEL;
  if (name !== null) return codeStationLabel(code, name);
  return isTiplocCode(code) ? UNNAMED_STOP_LABEL : `${code} · ${UNNAMED_STATION_LABEL}`;
}

/** Code-first two-sided join of two stations in a plan. Each end is
 * [`planStationLabel`]'s own: one without a name doesn't take the other's. */
export function codeRouteLabel(
  originCrs: string | null,
  originName: string | null | undefined,
  destinationCrs: string | null,
  destinationName: string | null | undefined,
): string {
  return `${planStationLabel(originCrs, originName)} to ${planStationLabel(destinationCrs, destinationName)}`;
}
