import { Alert, Group, Text } from '@mantine/core';
import type { LineStatusReport } from '@/lib/types';
import { severityRank } from '@/lib/severity';
import { StatusBadge } from './StatusBadge';
import { TextLink } from './TextLink';

/** The worst severity among the current line statuses whose stops include
 * `crs`, or `null` when none does. Exact, case-insensitive CRS match only:
 * never a name match, and never inferred from an empty board or an absence
 * of data. */
export function affectedSeverity(reports: readonly LineStatusReport[], crs: string): number | null {
  const wanted = crs.toUpperCase();
  let worst: number | null = null;
  for (const report of reports) {
    for (const status of report.lineStatuses) {
      const stops = status.disruption?.affectedStops ?? [];
      if (!stops.some((stop) => stop.toUpperCase() === wanted)) continue;
      if (worst === null || severityRank(status.statusSeverity) > severityRank(worst)) worst = status.statusSeverity;
    }
  }
  return worst;
}

/** A short notice above the departures board when a current disruption
 * names this station. Shown only on that positive match; the incident text
 * and its National Rail credit stay in the linked Disruptions section. */
export function StationAffectedNotice({
  reports,
  crs,
  stationName,
}: {
  reports: readonly LineStatusReport[];
  crs: string;
  stationName: string;
}) {
  const severity = affectedSeverity(reports, crs);
  if (severity === null) return null;
  return (
    <Alert color="grape" variant="light" role="status" aria-label="Service notice" data-station-affected-notice>
      <Group gap="sm">
        <Text size="sm">Services at {stationName} may be affected by disruption.</Text>
        <StatusBadge severity={severity} />
        <TextLink href="#disruptions">See disruptions</TextLink>
      </Group>
    </Alert>
  );
}
