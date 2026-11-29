import type { FullCoverageAvailability, LineStatus, SampleAvailability, SampleStats } from './types';

/** Structural supertype of anything `sampleUnavailableReason`/
 * `formatSampleSummary` can render a reason for -- the existing per-line
 * `LineStatus` callers and the per-(station, operator)
 * `StationOperatorSampleStats` rows both satisfy this without a cast.
 * Widened, not renamed -- see
 * docs/superpowers/specs/2026-09-03-per-station-stats-design.md
 * for why the eventual source-agnostic rename flagged by
 * docs/superpowers/specs/2026-09-03-full-coverage-metrics-transition-design.md
 * stays a separate, later step. `fullCoverageStats`/`fullCoverageAvailability`
 * are carried by BOTH `LineStatus` and (see
 * docs/superpowers/specs/2026-09-04-per-station-full-coverage-stats-design.md)
 * `StationOperatorSampleStats`, so both real callers structurally satisfy this.
 * `fullCoverageAvailability` stays optional on this shared type (rather
 * than required) only so a hypothetical future caller with neither field
 * still satisfies it structurally. */
interface SampleStatsCarrier {
  sampleStats?: SampleStats;
  sampleAvailability: SampleAvailability;
  dataQuality?: LineStatus['dataQuality'];
  fullCoverageStats?: SampleStats;
  fullCoverageAvailability?: FullCoverageAvailability;
}

/** The aggregator attaches the same sample-derived stats to every status on
 * a line's report, so the first one found is representative of all of them
 * — the rationale `RepresentativeInfo` already documents, extracted here
 * because four call sites had independently reimplemented it. */
/** The full-coverage counts when they measured at least one train, else
 * `undefined`. The aggregator attaches counts from a sparse or empty
 * train-running window too (`fullCoverageAvailability` then stays
 * `pending`), and zero trains is no measurement: preferring it over the
 * live sample showed "Avg delay 0.0 min" on a line with delayed trains. */
export function measuredFullCoverageStats(
  status: { fullCoverageStats?: SampleStats } | undefined,
): SampleStats | undefined {
  const stats = status?.fullCoverageStats;
  return stats && stats.total > 0 ? stats : undefined;
}

/** The figures a status shows: measured full coverage, else the sample. */
export function displayedStats(
  status: { fullCoverageStats?: SampleStats; sampleStats?: SampleStats } | undefined,
): SampleStats | undefined {
  return measuredFullCoverageStats(status) ?? status?.sampleStats;
}

export function firstSampleStats(statuses: LineStatus[]): SampleStats | undefined {
  return statuses.find((status) => status.sampleStats)?.sampleStats;
}

/** The first status carrying real full-coverage stats if any does, else the
 * first status carrying real sample stats if any does, else the first
 * status overall — so a caller always has a `dataQuality`/
 * `sampleAvailability` to build a reason from, even when nothing on the
 * line has stats. Returns `undefined` only for an empty array.
 *
 * The `fullCoverageStats` precedence step
 * (docs/superpowers/specs/2026-09-03-full-coverage-metrics-transition-design.md):
 * a summary row should prefer the more complete number when one status on
 * the line has it, mirroring `escalate_from_sample_stats`'s existing
 * "prefer worse-but-more-informed" posture on the backend. This does not
 * change today's behavior for any line (nothing carries `fullCoverageStats`
 * yet) -- it's forward-looking scaffolding for once something does. */
export function representativeStatus(statuses: readonly LineStatus[]): LineStatus | undefined {
  return statuses.find((s) => measuredFullCoverageStats(s)) ?? statuses.find((s) => s.sampleStats) ?? statuses[0];
}

/** `null` rather than 0 for an empty sample: "0% cancelled" out of nothing
 * is a claim the data doesn't support. */
export function cancelledPercent(stats: SampleStats | undefined): number | null {
  if (!stats || stats.total === 0) return null;
  return Math.round((stats.cancelled / stats.total) * 100);
}

/** The human-readable reason sample stats aren't shown, or `null` when real
 * stats are available and the caller should render numbers instead.
 * Precedence, in order: full-coverage available (most confident) -> sample available -> TfL (structural) -> sample
 * available/absent hedges. MUST check `dataQuality` before
 * `sampleAvailability` — a TfL-quality status's `sampleAvailability` is
 * `'no-coverage'` by construction (it never went through the aggregator),
 * not a meaningful live-pipeline-gap signal. See
 * docs/superpowers/specs/2026-09-01-line-status-sample-coverage-design.md and
 * docs/superpowers/specs/2026-09-03-full-coverage-metrics-transition-design.md. */
export function sampleUnavailableReason(status: SampleStatsCarrier): string | null {
  if (displayedStats(status)) return null;
  if (status.dataQuality === 'tfl') {
    return "Not measured by Distant Signal. The status is TfL's own.";
  }
  if (status.dataQuality === 'transit') {
    return 'Not measured by Distant Signal. The status comes from published disruptions.';
  }
  if (status.sampleAvailability.state === 'no-coverage') {
    return 'No live departure data received for this line yet.';
  }
  return 'Too few live departures sampled to report a rate right now.';
}

/** Renders whichever real numbers exist -- `fullCoverageStats` preferred
 * over `sampleStats` when both are present on the same status (same numeric
 * rendering, no new column).
 * Falls through to `sampleUnavailableReason`'s hedge copy when neither is
 * present. */
export function formatSampleSummary(status: SampleStatsCarrier | undefined): string {
  if (!status) return 'No sample data'; // defensive; should not occur in practice
  const stats = displayedStats(status);
  // No numbers exactly when sampleUnavailableReason has a hedge to show.
  if (!stats) return sampleUnavailableReason(status) ?? 'No sample data';
  const cancelled = cancelledPercent(stats);
  const delay = `Avg delay ${stats.avgDelayMinutes.toFixed(1)} min`;
  return cancelled === null ? delay : `${delay} · ${cancelled}% cancelled`;
}

/** A short, confident provenance line shown alongside
 * real numbers once full coverage exists -- deliberately does not replace
 * the numeric rendering itself (`formatSampleSummary` already routes
 * `fullCoverageStats` through the same numeric formatter `sampleStats`
 * used); this is purely the trust-building sentence next to it. Always
 * `null` in practice today, since nothing produces `fullCoverageStats` yet
 * -- forward-looking scaffolding for once a full-coverage producer
 * exists. */
export function coverageProvenanceNote(status: SampleStatsCarrier): string | null {
  if (measuredFullCoverageStats(status)) {
    return 'Based on real train-movement data for every scheduled service on this line, not a live-departure sample.';
  }
  return null;
}

/** The "upgrading, not yet upgraded" fourth copy state --
 * distinct from both existing sample-absence hedges -- for a line that has
 * been opted into full coverage (`full_coverage_enabled`) but whose signal
 * hasn't resolved yet this cycle. Needs the full `LineStatus` type, not the
 * narrower `SampleStatsCarrier`, since `StationOperatorSampleStats` has no
 * `fullCoverageAvailability` field at all (full coverage is scoped to the
 * line level only, per the design doc's own scoping). Always `null` in
 * practice today, since no line has `full_coverage_enabled` set yet. */
export function pendingCoverageNote(status: LineStatus): string | null {
  if (status.fullCoverageAvailability.state === 'pending') {
    return 'Full train-movement data is being resolved for this line. Showing the live sample in the meantime.';
  }
  return null;
}
