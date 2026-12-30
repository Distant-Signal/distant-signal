import { formatDate, formatWeekdayShortDate, londonDayKey } from './dateFormat';
import { GROUP_RANK, isGoodSeverity, severityGroup, worstStatus, type SeverityGroup } from './severity';
import type { LineStatusReport, NoTrains } from './types';

/** A line whose published timetable has no trains today (the api's
 * `noTrains`; docs/api-changelog.md in ds-api has when it is said). It is
 * not a status: a disruption on such a day keeps its own badge and its place
 * in every list, with this beside it. Without one, it takes the place of
 * "Good service", which would be a claim about trains that don't exist. */

export const NO_TRAINS_TODAY = 'No trains today';

/** The report's `noTrains`, unless it is about another day: a stale copy
 * served, or a page left open, past midnight. */
export function noTrainsToday(report: LineStatusReport, now: Date = new Date()): NoTrains | undefined {
  return report.noTrains?.date === londonDayKey(now) ? report.noTrains : undefined;
}

/** Whether the line shows "No trains today" where its status would be: it
 * has no trains, and nothing is reported on it. */
export function showsNoTrains(report: LineStatusReport): boolean {
  return noTrainsToday(report) !== undefined && isGoodSeverity(worstStatus(report).statusSeverity);
}

/** The severity group a line counts in: its worst status's, or
 * "Informational" (gray, like its badge) when it shows "No trains today".
 * The Status page's tiles and the Lines list's filter both use it. */
export function lineSeverityGroup(report: LineStatusReport): SeverityGroup {
  return showsNoTrains(report) ? 'informational' : severityGroup(worstStatus(report).statusSeverity);
}

/** `lineSeverityGroup`, as a rank to sort by. */
export function lineSeverityRank(report: LineStatusReport): number {
  return GROUP_RANK[lineSeverityGroup(report)];
}

/** Whether none of several lines (a station's, a mode's) has trains today.
 * Not for no lines at all, of which nothing is known. It is about the lines:
 * another line's trains may call at their stations. */
export function noneHasTrains(reports: readonly LineStatusReport[]): boolean {
  return reports.length > 0 && reports.every((report) => noTrainsToday(report) !== undefined);
}

/** The sentence for when no line has a problem. It says nothing of good
 * service when a line has something else reported, such as "Service closed". */
export function allGoodText(reports: readonly LineStatusReport[]): string {
  if (reports.some((report) => !isGoodSeverity(worstStatus(report).statusSeverity))) {
    return 'No line has a problem right now.';
  }
  if (noneHasTrains(reports)) return 'No line has trains today.';
  return reports.some((report) => showsNoTrains(report))
    ? 'Every line with trains today is running a Good Service.'
    : 'Every line is running a Good Service.';
}

/** Noon, so the calendar day is the same in every zone the formatters use. */
function noon(date: string): Date {
  return new Date(`${date}T12:00:00Z`);
}

function isDayAfter(next: string, date: string): boolean {
  return noon(next).getTime() - noon(date).getTime() === 24 * 60 * 60 * 1000;
}

/** "No trains today. The next trains are tomorrow.", then whether there are
 * buses: a sentence each. `date` is a day other than today, for the
 * timetable page: "No trains on 8 Nov 2026." `badge`: "No trains today" is
 * on a badge just before, so it isn't repeated, which a screen reader would
 * read twice; there may then be nothing left to say. */
export function noTrainsSentences(
  none: NoTrains,
  { today = true, badge = false }: { today?: boolean; badge?: boolean } = {},
): string[] {
  const sentences: string[] = [];
  if (!today) sentences.push(`No trains on ${formatDate(noon(none.date))}.`);
  else if (!badge) sentences.push(`${NO_TRAINS_TODAY}.`);
  if (today && none.nextDate !== undefined) {
    const next = isDayAfter(none.nextDate, none.date)
      ? 'tomorrow'
      : `on ${formatWeekdayShortDate(noon(none.nextDate))}`;
    sentences.push(`The next trains are ${next}.`);
  }
  if (none.buses) {
    sentences.push(`There are buses${today ? ' today' : ''} along at least part of the line.`);
  }
  return sentences;
}

/** `noTrainsSentences`, as one text. */
export function noTrainsText(none: NoTrains, options?: { today?: boolean }): string {
  return noTrainsSentences(none, options).join(' ');
}

/** The text beside a line's badge (`LineBadge`), which may say "No trains
 * today" itself; `undefined` when that says it all, and for a line with
 * trains. */
export function noTrainsBesideBadge(report: LineStatusReport): string | undefined {
  const none = noTrainsToday(report);
  return none && (noTrainsSentences(none, { badge: showsNoTrains(report) }).join(' ') || undefined);
}
