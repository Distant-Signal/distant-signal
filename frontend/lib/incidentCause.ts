import type { IncidentCause } from '@/lib/api-types';

/** What caused an incident, read by software from National Rail's text
 * (`cause` on the api's incidents). An incident with no known cause shows
 * nothing. */

/** Whether the site shows causes at all. Off until the incidents stored before
 * causes were read from the text have had theirs read again: until then
 * theirs can be wrong. Off, nothing names a cause, the archive has no Cause
 * filter and `?cause=` is dropped from a link. */
export const CAUSES_SHOWN = false as boolean;

/** Each cause in the words the railway uses with passengers, in the
 * order the filter lists them: the railway's equipment, what was in the way,
 * the weather, people, then the railway's staff. The enricher files some
 * kinds together (radio faults with signalling, a driver taken ill with
 * shortages), so those labels name both. */
const CAUSE_LABELS: Record<IncidentCause, string> = {
  signal_failure: 'Signal or communications fault',
  points_failure: 'Points failure',
  track_fault: 'Track fault or inspection',
  power_supply_failure: 'Power supply problem',
  level_crossing_failure: 'Level crossing problem',
  train_fault: 'Train fault',
  engineering_works: 'Engineering work',
  obstruction_on_line: 'Obstruction on the line',
  animal_on_line: 'Animals on the line',
  bridge_strike: 'Vehicle hitting a bridge',
  severe_weather: 'Severe weather',
  flooding: 'Flooding',
  landslip: 'Landslip',
  fire: 'Fire',
  trespass: 'Trespassers on the railway',
  emergency_services_incident: 'Emergency services incident',
  vandalism: 'Vandalism or theft',
  industrial_action: 'Industrial action',
  staff_shortage: 'Staff shortage or illness',
  operational_incident: 'Operating problem',
};

/** The filter's value for incidents with no known cause. */
export const NO_CAUSE = 'none';

export type CauseFilter = IncidentCause | typeof NO_CAUSE;

function isCause(value: string): value is IncidentCause {
  return Object.hasOwn(CAUSE_LABELS, value);
}

export const CAUSE_OPTIONS: { value: CauseFilter; label: string }[] = [
  ...Object.keys(CAUSE_LABELS)
    .filter(isCause)
    .map((value) => ({ value, label: CAUSE_LABELS[value] })),
  { value: NO_CAUSE, label: 'No known cause' },
];

/** The label for an incident's cause, or `null` where there is nothing to
 * say: no known cause, one newer than this list, or causes aren't shown. */
export function causeLabel(cause: string | null | undefined): string | null {
  return CAUSES_SHOWN && cause && isCause(cause) ? CAUSE_LABELS[cause] : null;
}

/** The causes named by a `?cause=` list. Anything else in it is dropped,
 * as for the archive's other filters. */
export function parseCauses(param: string | readonly string[] | undefined): CauseFilter[] {
  if (!CAUSES_SHOWN) return [];
  const values = typeof param === 'string' ? param.split(',') : (param ?? []);
  return [...new Set(values)].filter((value): value is CauseFilter => value === NO_CAUSE || isCause(value));
}

/** What a cause filter leaves out: "12 others have no known cause.", or ''
 * when that is nothing or they are included. */
export function withoutCauseNote(causes: readonly CauseFilter[], withoutCause: number | null): string {
  if (causes.length === 0 || causes.includes(NO_CAUSE) || !withoutCause) return '';
  return `${withoutCause} ${withoutCause === 1 ? 'other has' : 'others have'} no known cause.`;
}
