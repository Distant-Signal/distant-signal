import { ActionIcon, Stack, Text, Tooltip } from '@mantine/core';
import { InfoIcon } from './InfoIcon';
import { LastUpdated } from './LastUpdated';
import { describeFailure } from '@/lib/failure';
import type { DataFreshness } from '@/lib/types';

interface Source {
  label: string;
  field: keyof DataFreshness;
  /** What a source with no timestamp yet shows. */
  missing: 'never fetched' | 'not yet received';
  /** How old it may get before the row reads ", late". */
  maxAgeMinutes: number;
  /** Live feeds that go quiet around 02:00 to 03:00 UTC (see `isLate`). */
  lullGraceMinutes?: number;
}

const LIVE_MINUTES = 15;
const LULL_GRACE_MINUTES = 90;
const TIMETABLE_MINUTES = 30 * 60;
const REFERENCE_MINUTES = 2 * 24 * 60;

const GROUPS: readonly { heading: string; sources: readonly Source[] }[] = [
  {
    heading: 'Live',
    sources: [
      {
        label: 'Live train data',
        field: 'darwin_pushport',
        missing: 'not yet received',
        maxAgeMinutes: LIVE_MINUTES,
        lullGraceMinutes: LULL_GRACE_MINUTES,
      },
      {
        label: 'Station boards',
        field: 'station_samples',
        missing: 'not yet received',
        maxAgeMinutes: LIVE_MINUTES,
        lullGraceMinutes: LULL_GRACE_MINUTES,
      },
      { label: 'Incidents', field: 'incidents', missing: 'never fetched', maxAgeMinutes: LIVE_MINUTES },
      { label: 'Tube and TfL line status', field: 'tfl', missing: 'never fetched', maxAgeMinutes: LIVE_MINUTES },
    ],
  },
  {
    heading: 'Timetables',
    sources: [
      {
        label: 'Timetables published',
        field: 'timetables_published',
        missing: 'not yet received',
        maxAgeMinutes: TIMETABLE_MINUTES,
      },
      {
        label: 'Timetable files received',
        field: 'schedule_feed',
        missing: 'not yet received',
        maxAgeMinutes: TIMETABLE_MINUTES,
      },
    ],
  },
  {
    heading: 'Reference',
    sources: [
      { label: 'Stations', field: 'stations', missing: 'never fetched', maxAgeMinutes: REFERENCE_MINUTES },
      { label: 'Operators', field: 'tocs', missing: 'never fetched', maxAgeMinutes: REFERENCE_MINUTES },
    ],
  },
];

/** The island-of-Ireland feeds, in display order. Each runs
 * only where an install turns it on, and the api reports `null` until it
 * first reports (`undefined` from an older api that predates the fields), so
 * a missing one is left out rather than shown as "never fetched" for good. */
const IRELAND_SOURCES: readonly Source[] = [
  {
    label: 'Irish Rail timetable',
    field: 'irish_rail_timetable',
    missing: 'never fetched',
    maxAgeMinutes: REFERENCE_MINUTES,
  },
  { label: 'Irish Rail live', field: 'irish_rail_live', missing: 'never fetched', maxAgeMinutes: 30 },
  {
    label: 'NI Railways stations',
    field: 'northern_ireland_stations',
    missing: 'never fetched',
    maxAgeMinutes: REFERENCE_MINUTES,
  },
];

/** `undefined` (an older api that doesn't send the field) reads as missing. */
function freshnessRow(freshness: DataFreshness, source: Source) {
  const timestamp = freshness[source.field] ?? null;
  if (timestamp === null) {
    return (
      <Text size="xs" c="dimmed" key={source.label}>
        {source.label}: {source.missing}
      </Text>
    );
  }
  return (
    <LastUpdated
      key={source.label}
      timestamp={timestamp}
      label={`${source.label}:`}
      withTooltip={false}
      maxAgeMinutes={source.maxAgeMinutes}
      lullGraceMinutes={source.lullGraceMinutes}
    />
  );
}

function groupHeading(label: string) {
  return (
    <Text size="xs" fw={600} key={label}>
      {label}
    </Text>
  );
}

/** Nav-bar info icon for the freshness of the data sources behind
 * `/public/freshness`, grouped Live (train data, station boards, incidents,
 * line status), Timetables (published, files received) and Reference
 * (stations, operators), then Ireland when any of its feeds has reported
 * (as opposed to `LastUpdated` on each line card, which shows when that
 * line's own status was last computed). Headings appear only when more
 * than one group has rows. Same `ActionIcon` + `Tooltip` pattern as
 * `LineDefinitionTooltip`. Each row reuses `LastUpdated` with
 * `withTooltip={false}`: nesting a `Tooltip`-wrapped element inside this
 * outer `Tooltip`'s own `label` wouldn't be hoverable (the outer tooltip
 * closes as the pointer leaves the icon), so only the outer tooltip shows
 * on hover here.
 *
 * A row is always shown, however old: the api keeps the last time, so a
 * stalled feed reads as e.g. "Live train data: 5 hr ago, late" (the
 * expected ages are in `GROUPS`; `LastUpdated` decides after mount). The
 * api can report a time up to two minutes ahead of the browser's clock,
 * which `LastUpdated`'s relative time clamps to "just now".
 *
 * `freshness` is `null` when the freshness fetch failed (`app/layout.tsx`);
 * the panel then says so in one line rather than listing every source as
 * never fetched. */
export function DataFreshnessInfo({ freshness }: { freshness: DataFreshness | null }) {
  const groups =
    freshness === null
      ? []
      : [
          ...GROUPS.map(({ heading, sources }) => ({ heading, rows: sources.map((s) => freshnessRow(freshness, s)) })),
          {
            heading: 'Ireland',
            // `?? null`: an older api leaves the field out altogether.
            rows: IRELAND_SOURCES.filter((s) => (freshness[s.field] ?? null) !== null).map((s) =>
              freshnessRow(freshness, s),
            ),
          },
        ].filter((group) => group.rows.length > 0);
  // Headings only when there is a second group to tell apart.
  const headed = groups.length > 1;
  return (
    <Tooltip
      label={
        freshness === null ? (
          <Text size="xs">{describeFailure('load', 'data freshness')}</Text>
        ) : (
          <Stack gap={6}>
            {groups.map(({ heading, rows }) => (
              <Stack gap={2} key={heading}>
                {headed && groupHeading(heading)}
                {rows}
              </Stack>
            ))}
          </Stack>
        )
      }
      multiline
      maw={280}
      events={{ hover: true, focus: true, touch: true }}
      // Same fix as `LineDefinitionTooltip` (open downward, not over the
      // nav), but `bottom-end` rather than `bottom`: this trigger sits in
      // the nav's right-hand group, so a centred tooltip would hang off
      // the right edge of the viewport.
      position="bottom-end"
      zIndex={400}
    >
      {/* Explicit `size="md"` (28px): matches Mantine's own `ActionIcon`
          default already in effect, spelled out so this control's
          meeting the 24px touch-target floor doesn't
          silently depend on that default never changing. */}
      <ActionIcon variant="subtle" aria-label="Data freshness" size="md">
        <InfoIcon />
      </ActionIcon>
    </Tooltip>
  );
}
