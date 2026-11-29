import type { StationSearchMode } from '@/lib/api-types';
import { StateBadge } from './StateBadge';

const LABELS: Partial<Record<StationSearchMode, string>> = {
  metro: 'Metro',
  underground: 'Underground',
  bus: 'Bus',
};

/** The word for a station search result's `mode`: "Metro", "Underground" or
 * "Bus". `undefined` for an absent mode (National Rail) and for `rail`, the
 * default, so nothing is added to an ordinary station. */
export function stationModeLabel(mode: StationSearchMode | null | undefined): string | undefined {
  return mode === undefined || mode === null ? undefined : LABELS[mode];
}

/** A small neutral badge beside a search result that is not a National Rail
 * station (Tyne and Wear Metro, London Underground, rail replacement bus);
 * renders nothing for a National Rail one. */
export function StationModeBadge({ mode }: { mode: StationSearchMode | null | undefined }) {
  const label = stationModeLabel(mode);
  if (label === undefined) return null;
  return <StateBadge tone="neutral">{label}</StateBadge>;
}
