'use client';

import { useState } from 'react';
import { Text, Tooltip } from '@mantine/core';
import { useInterval, useMounted } from '@mantine/hooks';
import { relativeTime } from '@/lib/relativeTime';
import { formatDateTime } from '@/lib/dateFormat';

const RELATIVE_TIME_TICK_MS = 30_000;

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/** The quiet hour of the national live feed, 02:00 to 03:00 UTC (the alerts
 * use UTC hours too, so this follows them rather than London time): the
 * source can say nothing for a while overnight without being late. */
const LULL_START_UTC_HOUR = 2;

/** Whether `[from, to]` overlaps today's (UTC) 02:00 to 03:00 lull. Only
 * today's: the callers' grace is far under a day, and yesterday's lull
 * could only overlap an age of about 21 hours or more. */
function overlapsOvernightLull(from: number, to: number): boolean {
  const start = to - (to % DAY_MS) + LULL_START_UTC_HOUR * HOUR_MS;
  return start < to && start + HOUR_MS > from;
}

/** Whether a source last heard from at `then` is later than expected at
 * `now`. A time in the future (the api can run two minutes ahead) is never
 * late. With `lullGraceMinutes`, an age under that many minutes that spans
 * the overnight lull is not late either. Exported for its tests. */
export function isLate(then: Date, now: Date, maxAgeMinutes: number, lullGraceMinutes?: number): boolean {
  const age = Math.max(0, now.getTime() - then.getTime());
  if (age <= maxAgeMinutes * MINUTE_MS) return false;
  return !(
    lullGraceMinutes !== undefined &&
    age < lullGraceMinutes * MINUTE_MS &&
    overlapsOvernightLull(then.getTime(), now.getTime())
  );
}

/** Shows "{label} 4 min ago", with the exact time in a tooltip (or plain,
 * with `withTooltip={false}`, for reuse inside another tooltip's content —
 * see `DataFreshnessInfo`, which nests three of these inside one outer
 * `Tooltip` rather than each showing its own).
 *
 * A relative "time ago" string depends on `Date.now()` at render time, so
 * it can't be computed identically during SSR and the client's
 * pre-hydration render — the same class of bug fixed in `ThemeToggle` (see
 * that component's comment). Before mount, this always shows a fixed
 * absolute time (deterministic regardless of server/client locale or
 * timezone); only once `useMounted()` flips true does it switch to the live
 * relative string. `useInterval` just forces a re-render every 30s so that
 * relative string stays fresh — the actual "now" is recomputed at render
 * time, not cached in state. */
export function LastUpdated({
  timestamp,
  label = 'Updated',
  withTooltip = true,
  maxAgeMinutes,
  lullGraceMinutes,
}: {
  timestamp: string;
  label?: string;
  withTooltip?: boolean;
  /** How old the time may get before the row says ", late". Unset: never.
   * Judged only after mount, like the relative time, so the server and the
   * first client render agree (both show the absolute time, no cue). */
  maxAgeMinutes?: number;
  /** For a source with a quiet overnight hour (see `isLate`): an age under
   * this many minutes across 02:00 to 03:00 UTC is not late. */
  lullGraceMinutes?: number | undefined;
}) {
  const date = new Date(timestamp);
  const exact = formatDateTime(date);
  const mounted = useMounted();
  const [, forceTick] = useState(0);
  useInterval(() => forceTick((tick) => tick + 1), RELATIVE_TIME_TICK_MS, { autoInvoke: true });

  const now = mounted ? new Date() : null;
  const displayed = now ? relativeTime(date, now) : exact;
  const late = now !== null && maxAgeMinutes !== undefined && isLate(date, now, maxAgeMinutes, lullGraceMinutes);
  // The cue is words, not colour: a late row also drops the dimmed shade
  // for the panel's full-contrast text.
  const shown = late ? `${displayed}, late` : displayed;
  const color = late ? {} : { c: 'dimmed' };
  const text = (
    <Text size="xs" {...color}>
      {label} {shown}
    </Text>
  );

  // `data-card-raise`: inside a `ClickableCard` the line stays above the
  // card's stretched link, so its tooltip still opens on hover and touch.
  return withTooltip ? (
    <Tooltip label={exact} events={{ hover: true, focus: true, touch: true }}>
      <Text size="xs" {...color} data-card-raise>
        {label} {shown}
      </Text>
    </Tooltip>
  ) : (
    text
  );
}
