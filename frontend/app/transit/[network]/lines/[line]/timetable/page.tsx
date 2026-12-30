import { Group, Stack, Text, Title } from '@mantine/core';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { TextLink } from '@/components/TextLink';
import { TransitAttributionNote } from '@/components/TransitAttributionNote';
import { TransitLineTimetable } from '@/components/TransitLineTimetable';
import { getTransitLine, getTransitLineTimetable, getTransitNetwork } from '@/lib/api';
import { formatDate } from '@/lib/dateFormat';
import { addCalendarDays } from '@/lib/londonWallClock';
import { pageMetadata, previewImageAlt } from '@/lib/pageMetadata';
import { localLineId, orNotFound, TRANSIT_ID } from '@/lib/transit';
import { directionHeading, isHighFrequencyMode } from '@/lib/transitModes';
import type { TransitDirection } from '@/lib/types';

interface Params {
  params: Promise<{ network: string; line: string }>;
}

interface Search {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HOUR = 3600;
/** The window shown, and how far "Earlier"/"Later" move it: an hour for
 * the Underground and the DLR, three for a tram line. */
const WINDOW = 3 * HOUR;
const BUSY_WINDOW = HOUR;
const DAY = 24 * HOUR;
/** Trams after midnight belong to the evening before (its `24:xx`): until
 * this hour the page opens on that day's timetable, and shows it. TfL lists
 * what starts after 03:00 under the new day. */
const NIGHT_ENDS = 4 * HOUR;
const TFL_NIGHT_ENDS = 3 * HOUR;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** `HH:MM` as seconds after the service day's midnight: `25:00` is 01:00 the
 * next morning. Nothing for a time past `end`. */
function seconds(hhmm: string | undefined, end: number): number | undefined {
  const match = hhmm ? /^(\d{2}):(\d{2})$/.exec(hhmm) : null;
  if (!match) return undefined;
  const value = Number(match[1]) * HOUR + Number(match[2]) * 60;
  return value < end ? value : undefined;
}

function hhmm(value: number): string {
  return `${String(Math.floor(value / HOUR)).padStart(2, '0')}:${String(Math.floor((value % HOUR) / 60)).padStart(2, '0')}`;
}

/** `HH:MM` as a clock shows it: `25:00` is 01:00. */
function clock(value: number): string {
  return hhmm(value % DAY);
}

/** The service day now in the UK (yesterday's until its night ends, as its
 * last trams are still running), and the start of the current hour on it. */
function londonNow(nightEnds: number): { date: string; fromSeconds: number } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '00';
  const hour = Number(get('hour'));
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  if (hour * HOUR < nightEnds) return { date: addCalendarDays(date, -1), fromSeconds: DAY + hour * HOUR };
  return { date, fromSeconds: hour * HOUR };
}

async function load(network: string, line: string) {
  if (!TRANSIT_ID.test(network) || !TRANSIT_ID.test(line)) notFound();
  return Promise.all([orNotFound(getTransitNetwork(network)), orNotFound(getTransitLine(network, line))]);
}

/** Whether the timetable has nothing on a line on `date`, either way. An
 * extra: a failure says no. */
async function hasNothingOn(network: string, line: string, date: string): Promise<boolean> {
  try {
    const { frequency } = await getTransitLine(network, line, date);
    return frequency !== null && !frequency.outsideHorizon && frequency.directions.length === 0;
  } catch {
    return false;
  }
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { network, line } = await params;
  const [, lineDetail] = await load(network, line);
  return pageMetadata(`${lineDetail.name} timetable`, `Scheduled ${lineDetail.name} times, stop by stop.`, {
    path: `/transit/${encodeURIComponent(network)}/lines/${encodeURIComponent(line)}/timetable`,
    imageAlt: previewImageAlt(`${lineDetail.name} timetable`),
  });
}

/** `/transit/[network]/lines/[line]/timetable`: one direction's scheduled
 * departures in a three-hour window (an hour on the Underground and the
 * DLR). `?date=`, `?direction=`, `?branch=` and `?from=` (`HH:MM`) pick
 * what is shown; the links move between them. A branch (the TfL transit
 * design §8.3) shows its own stations and the trips that stay on them. A
 * day runs on past midnight to its last tram (`?from=25:00` is 01:00 the
 * next morning), as the api's times do. */
export default async function TransitTimetablePage({ params, searchParams }: Params & Search) {
  const { network, line } = await params;
  const search = (await searchParams) ?? {};
  const [detail, lineDetail] = await load(network, line);
  const nightEnds = network === 'tfl' ? TFL_NIGHT_ENDS : NIGHT_ENDS;
  const now = londonNow(nightEnds);
  const dateParam = single(search.date);
  const date = dateParam && DATE.test(dateParam) ? dateParam : now.date;
  const direction: TransitDirection = single(search.direction) === 'inbound' ? 'inbound' : 'outbound';
  const window = isHighFrequencyMode(lineDetail.mode) ? BUSY_WINDOW : WINDOW;
  const dayEnds = DAY + nightEnds;
  // A tram line's three hours open an hour back, for the trams already on
  // their way; an hour's window opens on the hour it is.
  const opensAt = window === BUSY_WINDOW ? now.fromSeconds : now.fromSeconds - HOUR;
  const from =
    seconds(single(search.from), dayEnds) ?? (date === now.date ? Math.min(opensAt, dayEnds - window) : 6 * HOUR);
  const to = Math.min(from + window, dayEnds);
  const branches = lineDetail.branches.filter((branch) => branch.direction === direction);
  const branchParam = single(search.branch);
  const branch = branches.length > 1 ? branches.find((b) => b.id === branchParam) : undefined;
  const timetable = await orNotFound(
    getTransitLineTimetable(network, line, {
      date,
      direction,
      from: hhmm(from),
      to: hhmm(to),
      branch: branch?.id,
    }),
  );
  // An empty window asks whether the day has anything at all. Metrolink's
  // timetable leaves out some days its trams run, and then no line has any;
  // with others running, it is a day this line doesn't (the Green line's
  // Sundays).
  const nothingAllDay =
    network !== 'tfl' &&
    !timetable.outsideHorizon &&
    timetable.trips.length === 0 &&
    (await hasNothingOn(network, line, date));
  const dayLeftOut =
    nothingAllDay &&
    (
      await Promise.all(
        detail.lines
          .map((other) => localLineId(other.id))
          .filter((id) => id !== line)
          .map((id) => hasNothingOn(network, id, date)),
      )
    ).every(Boolean);

  const base = `/transit/${network}/lines/${line}/timetable`;
  const href = (changes: { date?: string; direction?: TransitDirection; from?: number; branch?: string | null }) => {
    const query = new URLSearchParams({
      date: changes.date ?? date,
      direction: changes.direction ?? direction,
      from: hhmm(changes.from ?? from),
    });
    const nextBranch = changes.branch === undefined ? branch?.id : changes.branch;
    if (nextBranch && !changes.direction) query.set('branch', nextBranch);
    return `${base}?${query.toString()}`;
  };
  const other = lineDetail.directions.find((d) => d.direction !== direction);
  const current = lineDetail.directions.find((d) => d.direction === direction);

  return (
    <Stack p="lg" gap="lg">
      <Stack gap={4}>
        <Title order={1}>{lineDetail.name} timetable</Title>
        <Group gap="xs" c="dimmed" fz="sm">
          <TextLink href={`/transit/${network}/lines/${line}`}>{lineDetail.name}</TextLink>
          <TextLink href={`/transit/${network}`}>{detail.name}</TextLink>
        </Group>
      </Stack>

      <Stack gap={4}>
        <Text fw={600}>
          {branch ? branch.name : current ? directionHeading(current) : 'This direction'}, {formatDate(date)},{' '}
          {clock(from)}–{clock(to)}
          {from >= DAY && ' the next morning'}
        </Text>
        <Group gap="md">
          {other && <TextLink href={href({ direction: other.direction })}>{directionHeading(other)}</TextLink>}
          {from > 0 && <TextLink href={href({ from: Math.max(0, from - window) })}>Earlier</TextLink>}
          {to < dayEnds ? (
            <TextLink href={href({ from: Math.min(from + window, dayEnds - window) })}>Later</TextLink>
          ) : (
            <TextLink href={href({ date: addCalendarDays(date, 1), from: nightEnds })}>Next day</TextLink>
          )}
        </Group>
        {branches.length > 1 && (
          <Group gap="md" aria-label="Branches">
            {branch ? (
              <TextLink href={href({ branch: null })}>Every branch</TextLink>
            ) : (
              <Text size="sm" fw={500}>
                Every branch
              </Text>
            )}
            {branches.map((b) =>
              b.id === branch?.id ? (
                <Text key={b.id} size="sm" fw={500}>
                  {b.name}
                </Text>
              ) : (
                <TextLink key={b.id} href={href({ branch: b.id })}>
                  {b.name}
                </TextLink>
              ),
            )}
          </Group>
        )}
      </Stack>

      <TransitLineTimetable
        network={network}
        timetable={timetable}
        missing={nothingAllDay ? { checkWith: dayLeftOut ? detail.name : null } : null}
      />

      <TransitAttributionNote network={detail} />
    </Stack>
  );
}
