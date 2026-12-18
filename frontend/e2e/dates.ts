// The dates the specs ask the api for. The seed (fixtures/seed.sql) dates its
// fixtures on London's and Dublin's dates, and the api reads those, so a spec
// works out the same civil date: never the browser machine's or UTC's, and by
// calendar days, not 24-hour steps (a day is 23 or 25 hours long when the
// clocks change). scripts/check-e2e-seed-clock.py rejects the hand-rolled forms.

/** `YYYY-MM-DD` of `timeZone`'s date at `now`, `offsetDays` calendar days on. */
export function zonedDate(timeZone: string, offsetDays = 0, now: Date = new Date()): string {
  const [year = 1970, month = 1, day = 1] = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(now)
    .split('-')
    .map(Number);
  // Calendar arithmetic on the civil date, in UTC where there is no clock change.
  return new Date(Date.UTC(year, month - 1, day + offsetDays)).toISOString().slice(0, 10);
}

/** London's date `offsetDays` from today. */
export function londonDate(offsetDays = 0, now: Date = new Date()): string {
  return zonedDate('Europe/London', offsetDays, now);
}

/** Dublin's date `offsetDays` from today. */
export function dublinDate(offsetDays = 0, now: Date = new Date()): string {
  return zonedDate('Europe/Dublin', offsetDays, now);
}
