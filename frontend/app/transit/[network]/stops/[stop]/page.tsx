import { Group, Stack, Text } from '@mantine/core';
import { notFound, permanentRedirect } from 'next/navigation';
import type { Metadata } from 'next';
import { LinkSentence } from '@/components/LinkSentence';
import { SectionTitle } from '@/components/SectionTitle';
import { PageHeader } from '@/components/PageHeader';
import { ShareButton } from '@/components/ShareButton';
import { TextLink } from '@/components/TextLink';
import { TransitAttributionNote } from '@/components/TransitAttributionNote';
import { TransitStopNotices } from '@/components/TransitDisruptions';
import { StopRailLinks } from '@/components/TransitRailLinks';
import { TransitStopBoard } from '@/components/TransitStopBoard';
import { getTransitDepartures, getTransitNetwork, getTransitNetworks, getTransitStop } from '@/lib/api';
import { formatDate } from '@/lib/dateFormat';
import { addCalendarDays, londonToday } from '@/lib/londonWallClock';
import { pageMetadata, previewImageAlt } from '@/lib/pageMetadata';
import { transitStopPreviewCard, transitStopPreviewImage } from '@/lib/transitPreview';
import { departureClock, localLineId, orNotFound, TRANSIT_ID, TRANSIT_STOP_ID } from '@/lib/transit';
import { tflStopIdOf } from '@/lib/transitStops';
import type { TransitDeparture } from '@/lib/types';

interface Params {
  params: Promise<{ network: string; stop: string }>;
}

interface Search {
  searchParams?: Promise<{ date?: string | string[]; cursor?: string | string[] }>;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Whether a departure is one of the last of the evening before: between
 * midnight and 04:00, when no day's first trams have started. */
function isNight(departure: TransitDeparture): boolean {
  return departureClock(departure.scheduledDeparture) < '04:00';
}

/** The trams after midnight at the end of `date`'s evening, with the
 * address of the rest when there is more than a page of them. An extra: a
 * failure leaves them out. */
async function loadNight(network: string, stop: string, date: string) {
  try {
    const board = await getTransitDepartures(network, stop, { date });
    const departures = board.departures.filter(isNight);
    const all = departures.length < board.departures.length;
    return { date, departures, nextCursor: all ? null : board.nextCursor };
  } catch {
    return null;
  }
}

async function load(network: string, stop: string) {
  if (!TRANSIT_ID.test(network) || !TRANSIT_STOP_ID.test(stop)) notFound();
  return Promise.all([orNotFound(getTransitNetwork(network)), orNotFound(getTransitStop(network, stop))]);
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { network, stop } = await params;
  const [detail, stopDetail] = await load(network, stop);
  const title = `${stopDetail.name}, ${detail.name}`;
  return pageMetadata(title, `Scheduled departures from ${stopDetail.name}.`, {
    path: `/transit/${encodeURIComponent(network)}/stops/${encodeURIComponent(stop)}`,
    image: transitStopPreviewImage(
      network,
      stop,
      transitStopPreviewCard(stopDetail, detail.name),
      previewImageAlt(title),
    ),
  });
}

/** `/transit/[network]/stops/[stop]`: a tram stop's scheduled departures
 * and the lines that call there. `?date=` picks another day, `?cursor=`
 * the next page. */
export default async function TransitStopPage({ params, searchParams }: Params & Search) {
  const { network, stop } = await params;
  const search = (await searchParams) ?? {};
  const date = single(search.date);
  const cursor = single(search.cursor);
  // The TfL network's stations are TfL's stops: one page each, TfL's,
  // which carries the timetable too (the TfL transit design §8.4).
  const tflStop = TRANSIT_STOP_ID.test(stop) ? tflStopIdOf(network, stop) : null;
  if (tflStop) {
    const query = new URLSearchParams();
    if (date) query.set('date', date);
    if (cursor) query.set('cursor', cursor);
    const suffix = query.size > 0 ? `?${query.toString()}#timetable` : '';
    permanentRedirect(`/tfl/stops/${encodeURIComponent(tflStop)}${suffix}`);
  }
  const [[detail, stopDetail], networks] = await Promise.all([load(network, stop), getTransitNetworks()]);
  // Only a network the trip planner routes over can be planned from
  // (`tripPlanning`, on the networks list; transit trip planning §5.2).
  const plannable = networks.find((n) => n.id === network)?.tripPlanning === true;
  const board = await orNotFound(
    getTransitDepartures(network, stop, {
      date: date && DATE.test(date) ? date : undefined,
      cursor: cursor && cursor.length <= 256 ? cursor : undefined,
    }),
  );
  const lineNames = new Map(detail.lines.map((line) => [line.id, line]));
  const base = `/transit/${network}/stops/${stop}`;
  const nextDay = addCalendarDays(board.date, 1);
  // The day's own trams are none (what the night before left aside): on a
  // day asked for, its first page has nothing else; today, whose board
  // starts from now, has no first and last either.
  const isToday = !date || date === londonToday();
  const missing =
    !cursor &&
    !board.outsideHorizon &&
    !board.nextCursor &&
    board.departures.every(isNight) &&
    (!isToday || stopDetail.firstLast.length === 0);
  // The end of the day's list is not the end of the evening's trams.
  const night = board.nextCursor || board.outsideHorizon || missing ? null : await loadNight(network, stop, nextDay);
  const later = board.nextCursor
    ? { date: board.date, cursor: board.nextCursor }
    : night?.nextCursor
      ? { date: night.date, cursor: night.nextCursor }
      : null;
  const laterHref = later ? `${base}?${new URLSearchParams(later).toString()}` : null;

  return (
    <Stack p="lg" gap="lg">
      <PageHeader
        title={stopDetail.name}
        actions={<ShareButton path={`/transit/${encodeURIComponent(network)}/stops/${encodeURIComponent(stop)}`} />}
      >
        <TextLink href={`/transit/${network}`}>{detail.name}</TextLink>
        <LinkSentence
          lead={stopDetail.lines.length > 1 ? 'Lines here: ' : 'Line here: '}
          links={stopDetail.lines.map((id) => ({
            href: `/transit/${network}/lines/${localLineId(id)}`,
            label: lineNames.get(id)?.name ?? localLineId(id),
          }))}
        />
        {plannable && (
          <TextLink href={`/plan?${new URLSearchParams({ origin: stopDetail.id }).toString()}`}>
            Plan a journey from here
          </TextLink>
        )}
      </PageHeader>

      <StopRailLinks links={stopDetail.railLinks} />

      <TransitStopNotices notices={stopDetail.notices} network={network} />

      <Stack gap="sm" id="departures">
        <SectionTitle>Departures</SectionTitle>
        <Text size="sm">{formatDate(board.date)}</Text>
        <TransitStopBoard
          board={board}
          laterHref={laterHref}
          night={night}
          missing={missing ? { networkName: detail.name } : null}
        />
        <Group>
          <TextLink href={`${base}?date=${nextDay}`}>Next day</TextLink>
        </Group>
      </Stack>

      <TransitAttributionNote network={detail} />
    </Stack>
  );
}
