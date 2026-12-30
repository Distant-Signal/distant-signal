import { Box, Card, Flex, Group, Stack, Text } from '@mantine/core';
import { ButtonLink } from '@/components/ButtonLink';
import { CardTitleLink, ClickableCard } from '@/components/ClickableCard';
import { RegularJourneyLine } from '@/components/RegularJourneyLine';
import { DelayBadge } from '@/components/DelayBadge';
import { JourneyBreakBanner } from '@/components/JourneyBreakBanner';
import { JourneyStatusGroupBadge } from '@/components/JourneyStatusBadge';
import { LeaveByCountdown } from '@/components/LeaveByCountdown';
import { instantLateDepartureTimes, LateDepartureNote } from '@/components/LateDepartureNote';
import { LoginControl } from '@/components/LoginControl';
import { HideWhenDeleted, UnlessAllDeleted } from '@/components/HideWhenDeleted';
import { SectionTitle } from '@/components/SectionTitle';
import { StatusRow } from '@/components/StatusRow';
import { TextLink } from '@/components/TextLink';
import { TrackFeatureArea } from '@/components/TrackFeatureArea';
import { NoTrainPickedYetBadge, TrackedRowStatusBadge } from '@/components/TrackedRowStatusBadge';
import { formatTime } from '@/lib/dateFormat';
import { describeFailure } from '@/lib/failure';
import { followedFromLabel } from '@/lib/followedFrom';
import { JOURNEYS_DESTINATION, PLAN_JOURNEY_HREF, PLAN_JOURNEY_LABEL } from '@/lib/navLinks';
import { tokens } from '@/lib/theme';
import {
  currentLeg,
  homeJourneyStatusGroup,
  isLoneTrain,
  MAX_SHARED_JOURNEYS,
  MAX_UPCOMING_JOURNEYS,
  nextLateDepartureReliance,
  type HomeCurrent,
  type HomeEntry,
  type HomeJourney,
  type HomeLoneTrain,
} from '@/lib/homeJourneys';
import { legDepartureInstant, legExpectedArrivalInstant } from '@/lib/journeyLegChaining';
import { legDestinationArrivalLabel, legEndpointName } from '@/lib/journeyLegLabel';
import {
  journeyDisplayName,
  journeyListItemNameInput,
  journeyNameInputFromLegs,
  journeyPreviewLine,
} from '@/lib/journeyName';
import { legStatusGroup, type JourneySummaryGroup } from '@/lib/journeyStatus';
import { routeLabel, stationLabel } from '@/lib/stationLabel';
import { isInertWalkLeg, shownLegPosition } from '@/lib/legCollapse';
import { journeyRef, optionalTemplateRef, trackingRef } from '@/lib/publicId';
import { memberLabel, MEMBER_PLACEHOLDER_INLINE } from '@/lib/memberLabel';
import { journeyListItemCancellation, viewerCanPickTrain } from '@/lib/trackedRowStatus';
import { trackedTrainDisplayName, trackedTrainHref, trackedTrainRouteLabel } from '@/lib/trackingName';
import {
  isUntrackedLeg,
  untrackedLegPlaceNames,
  untrackedLegPlaces,
  untrackedLegTimes,
  untrackedLegTitle,
  type UntrackedLegNeighbours,
} from '@/lib/untrackedLeg';
import type { DeleteKind } from '@/lib/storedDeletes';
import type { JourneyDetail, JourneyLegDetail, SharedVia } from '@/lib/types';

/* The logged-in home page's journey sections: "Current journey" (the one
 * under way now) and "Upcoming journeys". A train tracked on its own is a
 * one-leg journey in both, drawn from its list row with the Track list's
 * own badge (`TrackedRowStatusBadge`). `lib/homeJourneys.ts` decides which
 * goes where; this file only draws them. Server-rendered, like the rest
 * of the home page. */

/** What the traveller is doing now: the current leg's route and time ("York
 * (YRK) to Newcastle (NCL) · 14:02"), or an untracked leg's mode, places
 * and planned times ("Tube: Victoria line, Euston to Victoria · 08:05 to
 * 08:20"). */
function legNowText(leg: JourneyLegDetail, neighbours: UntrackedLegNeighbours = {}): string {
  if (isUntrackedLeg(leg)) {
    const places = untrackedLegPlaces(leg, neighbours);
    const times = untrackedLegTimes(leg);
    const what = places ? `${untrackedLegTitle(leg)}, ${places}` : untrackedLegTitle(leg);
    return times ? `${what} · ${times}` : what;
  }
  // The server-resolved names first, as the journey's name uses them, then
  // the calling-point table's (`legEndpointName`), so the leg and the name
  // above it never disagree.
  const state = leg.trackedTrainState;
  const stops = state?.journeyStops;
  const route = routeLabel(
    leg.originCrs,
    leg.originName ?? legEndpointName(leg.originCrs, stops, state, 'origin'),
    leg.destinationCrs,
    leg.destinationName ?? legEndpointName(leg.destinationCrs, stops, state, 'destination'),
  );
  const departure = legDepartureInstant(leg);
  return departure ? `${route} · ${formatTime(departure)}` : route;
}

/** Where the current leg ends, by name and code ("York (YRK)"), or its
 * place name for an untracked leg. `null` when nothing names it. */
function legEndText(leg: JourneyLegDetail, neighbours: UntrackedLegNeighbours = {}): string | null {
  if (leg.destinationCrs) return stationLabel(leg.destinationCrs, leg.destinationName);
  const place = isUntrackedLeg(leg) ? untrackedLegPlaceNames(leg, neighbours).destinationName : leg.destinationName;
  return place?.trim() || leg.trackedTrainState?.scheduleDestinationName || null;
}

/** "arrive 15:22" (reported) or "arrive est. 15:22" for the current leg's
 * own destination. An untracked leg's planned arrival is an estimate too. */
function legArrivalText(leg: JourneyLegDetail): string | null {
  if (isUntrackedLeg(leg)) {
    const arrival = legExpectedArrivalInstant(leg);
    return arrival ? `arrive est. ${formatTime(arrival)}` : null;
  }
  return legDestinationArrivalLabel(leg, leg.trackedTrainState?.journeyStops);
}

/** The journey's first train's expected lateness, for its leave-by. */
function firstTrainDelay(detail: JourneyDetail): number | null {
  const train = detail.legs.find((leg) => !isUntrackedLeg(leg));
  return train?.trackedTrainState?.delayMinutes ?? null;
}

/** The current leg's own live status, secondary to the journey's: its
 * delay in minutes where a running train has one ("12 min late"),
 * otherwise its status badge. `null` when that would only repeat the
 * journey's own badge (`headline`). */
function LegStatus({ leg, headline }: { leg: JourneyLegDetail; headline: JourneySummaryGroup }) {
  const group = legStatusGroup(leg);
  const delay = leg.trackedTrainState?.delayMinutes ?? null;
  if (group === 'delayed' && delay !== null) return <DelayBadge delayMinutes={delay} />;
  if (group === headline) return null;
  return <JourneyStatusGroupBadge group={group} />;
}

/** The journey under way now, drawn to stand out from everything else on
 * the page: a 2px brand border and roomier padding (`.currentJourneyCard`),
 * the journey's name at a larger size and its headline status, which is
 * the whole journey's (`homeJourneyStatusGroup`), never only the train
 * under way. Secondary to that, two facts: the leg the traveller is on
 * with its own live delay or status, and the next change or the arrival.
 * The whole card links to the journey page. */
export function CurrentJourneyCard({ journey, now }: { journey: HomeJourney & { detail: JourneyDetail }; now: Date }) {
  const { detail } = journey;
  const name = journeyNameInputFromLegs(
    detail.customName,
    detail.legs.map((leg) => ({ ...leg, trainUid: leg.trackedTrainState?.trainUid ?? null })),
  );
  const preview = journeyPreviewLine(name);
  const headline = homeJourneyStatusGroup(journey);
  const leg = currentLeg(detail, now);
  const sourceTemplate = optionalTemplateRef(journey.item.sourceTemplatePublicId, journey.item.sourceTemplateId);
  const legIndex = leg === null ? -1 : detail.legs.indexOf(leg);
  // Numbered as the journey page numbers it: only the legs it shows as rows.
  const legNumber =
    leg === null
      ? null
      : shownLegPosition(detail.legs, leg, (candidate) => isInertWalkLeg(candidate, detail.openBreak ?? null));
  const isLastLeg = legIndex === detail.legs.length - 1;
  const neighbours = { previous: detail.legs[legIndex - 1], next: detail.legs[legIndex + 1] };
  const end = leg === null ? null : legEndText(leg, neighbours);
  const arrival = leg === null ? null : legArrivalText(leg);
  const endFact = [end, arrival].filter((part): part is string => part !== null).join(', ');
  const reliance = leg === null ? null : nextLateDepartureReliance(detail, leg, now);

  return (
    <ClickableCard padding="lg" className="currentJourneyCard">
      <Stack gap="sm">
        {/* The preview line sits under the row, not beside the badge, so
              on a phone it gets the card's full width. */}
        <Stack gap={4}>
          <StatusRow
            align="flex-start"
            title={
              <Text fw={700} fz="lg" className="ds-break-anywhere">
                <CardTitleLink href={`/journeys/${detail.publicId}`}>{journeyDisplayName(name)}</CardTitleLink>
              </Text>
            }
            trailing={
              <JourneyStatusGroupBadge group={headline} cancellation={journeyListItemCancellation(journey.item)} />
            }
          />
          {preview && (
            <Text size="sm" c="dimmed">
              {preview}
            </Text>
          )}
          {/* A journey the traveller follows (DS-146): whose it is. */}
          {journey.item.followedFrom && (
            <Text size="sm" c="dimmed">
              {followedFromLabel(journey.item.followedFrom)}
            </Text>
          )}
          {/* When to leave (regular journeys): hidden once its train has left. */}
          {detail.leaveBy && (
            <LeaveByCountdown
              leaveBy={detail.leaveBy}
              delayMinutes={firstTrainDelay(detail)}
              initialNow={now.toISOString()}
            />
          )}
          {/* Made from a regular journey: under way, so no "Skip". */}
          {sourceTemplate !== null && (
            <RegularJourneyLine templateId={sourceTemplate} date={journey.item.firstServiceDate} canSkip={false} />
          )}
        </Stack>
        {leg !== null && (
          <dl className="keyFacts keyFacts--compact">
            <div>
              <dt>{legNumber ? `Now, leg ${legNumber.position} of ${legNumber.total}` : 'Now'}</dt>
              <dd>
                <Group gap="xs" wrap="wrap">
                  <span>{legNowText(leg, neighbours)}</span>
                  <LegStatus leg={leg} headline={headline} />
                </Group>
              </dd>
            </div>
            {endFact !== '' && (
              <div>
                <dt>{isLastLeg ? 'Destination' : 'Next change'}</dt>
                <dd>{endFact}</dd>
              </div>
            )}
          </dl>
        )}
        {reliance && <LateDepartureNote {...instantLateDepartureTimes(reliance)} subject="the next train" />}
      </Stack>
    </ClickableCard>
  );
}

/** One journey in a compact list: its name, the route and date a custom
 * name hides (`journeyPreviewLine`), its departure time when it was read
 * in full, whose it is when the traveller follows it rather than owns it
 * (DS-146), and its whole-journey status (`homeJourneyStatusGroup`). Links
 * to the journey page. */
export function HomeJourneyRow({ journey, now }: { journey: HomeJourney; now?: Date | undefined }) {
  const name = journeyListItemNameInput(journey.item);
  const followed = journey.item.followedFrom;
  const group = homeJourneyStatusGroup(journey);
  const details = [
    journeyPreviewLine(name),
    journey.departure ? `Departs ${formatTime(journey.departure)}` : null,
    followed ? followedFromLabel(followed) : sharedViaLabel(journey.item.sharedVia ?? []),
  ]
    .filter((part): part is string => part !== null)
    .join(' · ');
  const templateId = optionalTemplateRef(journey.item.sourceTemplatePublicId, journey.item.sourceTemplateId);
  return (
    <ClickableCard>
      <Stack gap="xs">
        <StatusRow
          align="flex-start"
          title={
            <Text fw={500} className="ds-break-anywhere">
              <CardTitleLink href={`/journeys/${journey.item.publicId}`}>{journeyDisplayName(name)}</CardTitleLink>
            </Text>
          }
          subtitle={
            details !== '' && (
              <Text size="sm" c="dimmed">
                {details}
              </Text>
            )
          }
          trailing={
            // "Needs a train picked" asks only someone who can pick one: the
            // owner, or a follower (DS-199).
            group === 'unmatched' && !viewerCanPickTrain(journey.item) ? (
              <NoTrainPickedYetBadge />
            ) : (
              <JourneyStatusGroupBadge group={group} cancellation={journeyListItemCancellation(journey.item)} />
            )
          }
        />
        {/* When to leave (regular journeys), before the journey starts:
            its current leg is then its first, so the row's delay is the
            first train's. */}
        {journey.item.leaveBy && journey.item.startedLegCount === 0 && (
          <LeaveByCountdown
            leaveBy={journey.item.leaveBy}
            delayMinutes={journey.item.kind === 'train' ? journey.item.delayMinutes : null}
            initialNow={now?.toISOString()}
          />
        )}
        {/* Made from a regular journey: "Skip" until it sets off. */}
        {templateId !== null && (
          <RegularJourneyLine
            templateId={templateId}
            date={journey.item.firstServiceDate}
            canSkip={journey.item.startedLegCount === 0 && !journey.item.travelled}
          />
        )}
      </Stack>
    </ClickableCard>
  );
}

/** Who shared a journey into the caller's groups, and where: "Shared by
 * Olive in Family", with "and 1 more" when it reached them through several
 * groups. The Journeys page row's "From <group>" and "Shared by" in one
 * dimmed line. `null` for a journey with no group share. */
export function sharedViaLabel(sharedVia: readonly SharedVia[]): string | null {
  const [first] = sharedVia;
  if (first === undefined) return null;
  const sharer = memberLabel(first.addedByName, first.addedByTag, MEMBER_PLACEHOLDER_INLINE);
  const others = sharedVia.length - 1;
  return `Shared by ${sharer} in ${first.groupName}${others > 0 ? ` and ${others} more` : ''}`;
}

/** A lone train's default name (route, date and time), the line under a
 * custom name, as `journeyPreviewLine` gives a journey's. */
function loneTrainDefaultName(entry: HomeLoneTrain): string {
  return trackedTrainDisplayName({ ...entry.train, customName: null });
}

/** A lone train under way, drawn like `CurrentJourneyCard` for a one-leg
 * journey: its name and status badge, then the train it is (route and
 * timetabled departure) and its destination with the arrival ("York
 * (YRK), arrive est. 12:12"). Read in full (`entry.leg`), both facts come
 * from the same helpers as a journey's leg; otherwise from the list row,
 * which has no arrival time. The whole card links to the train's page. */
export function CurrentTrainCard({ entry }: { entry: HomeLoneTrain }) {
  const { train, leg } = entry;
  const route = trackedTrainRouteLabel(train);
  const nowText =
    leg !== null
      ? legNowText(leg)
      : train.pinScheduledDeparture
        ? `${route} · ${formatTime(train.pinScheduledDeparture)}`
        : route;
  const destination = [
    train.pinDestinationCrs ? stationLabel(train.pinDestinationCrs, train.pinDestinationName) : null,
    leg === null ? null : legArrivalText(leg),
  ]
    .filter((part): part is string => part !== null)
    .join(', ');
  return (
    <ClickableCard padding="lg" className="currentJourneyCard">
      <Stack gap="sm">
        <Stack gap={4}>
          <StatusRow
            align="flex-start"
            title={
              <Text fw={700} fz="lg" className="ds-break-anywhere">
                <CardTitleLink href={trackedTrainHref(train)}>{trackedTrainDisplayName(train)}</CardTitleLink>
              </Text>
            }
            trailing={<TrackedRowStatusBadge status={entry.status} />}
          />
          {train.customName && (
            <Text size="sm" c="dimmed">
              {loneTrainDefaultName(entry)}
            </Text>
          )}
        </Stack>
        <dl className="keyFacts keyFacts--compact">
          <div>
            <dt>Now</dt>
            <dd>{nowText}</dd>
          </div>
          {destination !== '' && (
            <div>
              <dt>Destination</dt>
              <dd>{destination}</dd>
            </div>
          )}
        </dl>
      </Stack>
    </ClickableCard>
  );
}

/** A lone train in a compact list, as `HomeJourneyRow` draws a journey:
 * its name (by default its route, date and time), that default under a
 * custom name, and its badge. Links to the train's page. */
export function HomeTrainRow({ entry }: { entry: HomeLoneTrain }) {
  const { train } = entry;
  return (
    <ClickableCard>
      <StatusRow
        align="flex-start"
        title={
          <Text fw={500} className="ds-break-anywhere">
            <CardTitleLink href={trackedTrainHref(train)}>{trackedTrainDisplayName(train)}</CardTitleLink>
          </Text>
        }
        subtitle={
          train.customName && (
            <Text size="sm" c="dimmed">
              {loneTrainDefaultName(entry)}
            </Text>
          )
        }
        trailing={<TrackedRowStatusBadge status={entry.status} />}
      />
    </ClickableCard>
  );
}

/** One row of either section: a journey or a lone train. */
function HomeEntryRow({ entry, now }: { entry: HomeEntry; now?: Date | undefined }) {
  return (
    <HideWhenDeleted {...entryRef(entry)}>
      {isLoneTrain(entry) ? <HomeTrainRow entry={entry} /> : <HomeJourneyRow journey={entry} now={now} />}
    </HideWhenDeleted>
  );
}

function entryRef(entry: HomeEntry): { kind: DeleteKind; id: string } {
  return isLoneTrain(entry)
    ? { kind: 'train', id: trackingRef(entry.train) }
    : { kind: 'journey', id: journeyRef(entry.item) };
}

/** A React key unique across journeys and trains, whose ids are separate
 * spaces. */
function entryKey(entry: HomeEntry): string {
  const { kind, id } = entryRef(entry);
  return `${kind}-${id}`;
}

/** "Current journey": the soonest-arriving journey (or lone train) under
 * way, then any others under way at the same time as compact rows.
 * Rendered only when there is one. */
export function CurrentJourneySection({
  current,
  alsoInProgress,
  now,
}: {
  current: HomeCurrent;
  alsoInProgress: readonly HomeEntry[];
  now: Date;
}) {
  const card = (
    <Stack gap="md">
      {isLoneTrain(current) ? <CurrentTrainCard entry={current} /> : <CurrentJourneyCard journey={current} now={now} />}
      {/* An open break (spec 2026-10-22 §8.1), under the card: the card is
          one link, so the alert's "See options" can't sit inside it. */}
      {!isLoneTrain(current) && current.detail.openBreak && (
        <JourneyBreakBanner
          journeyId={current.detail.publicId}
          openBreak={current.detail.openBreak}
          legs={current.detail.legs}
          isOwner={current.detail.isOwner}
          suggestionsMuted={current.detail.suggestionsMuted ?? false}
        />
      )}
    </Stack>
  );
  const section = (
    <Stack component="section" aria-labelledby="current-journey-heading" gap="md">
      <SectionTitle id="current-journey-heading">Current journey</SectionTitle>
      {alsoInProgress.length > 0 ? <HideWhenDeleted {...entryRef(current)}>{card}</HideWhenDeleted> : card}
      {alsoInProgress.length > 0 && (
        <UnlessAllDeleted rows={alsoInProgress.map(entryRef)}>
          <Stack gap="xs">
            <SectionTitle order={3}>Also in progress</SectionTitle>
            {alsoInProgress.map((entry) => (
              <HomeEntryRow key={entryKey(entry)} entry={entry} now={now} />
            ))}
          </Stack>
        </UnlessAllDeleted>
      )}
    </Stack>
  );
  // Deleted, it takes its heading along unless there are others.
  return alsoInProgress.length > 0 ? (
    <UnlessAllDeleted rows={[current, ...alsoInProgress].map(entryRef)}>{section}</UnlessAllDeleted>
  ) : (
    <HideWhenDeleted {...entryRef(current)}>{section}</HideWhenDeleted>
  );
}

/** "Upcoming journeys": journeys and trains tracked on their own together,
 * soonest first, capped at `MAX_UPCOMING_JOURNEYS` with "View all" to the
 * Journeys page, which lists every one. Its header carries "Plan a
 * journey", one of the two ways in to `/plan` now the nav has none (DS-194),
 * so the section is rendered for every logged-in visitor: with nothing
 * upcoming it says so, and still offers "Plan a journey" where a new user
 * would look for it. When `loadFailed` (the journeys couldn't be read), it
 * says that instead of claiming there are none, and still lists any lone
 * trains under it.
 *
 * Under the caller's own, "Shared with you" (DS-199): journeys other
 * members shared into the caller's groups that they don't follow
 * (`sharedHomeJourneys`), under way or still to come, each saying who
 * shared it and in which group. The first `MAX_SHARED_JOURNEYS`, then a
 * line pointing to the Journeys page for the rest. Following one moves it
 * up among the caller's own. Rendered only when there is one. */
export function UpcomingJourneysSection({
  upcoming,
  shared = [],
  loadFailed = false,
  now,
}: {
  upcoming: readonly HomeEntry[];
  shared?: readonly HomeJourney[];
  loadFailed?: boolean;
  /** When the page was rendered, for the leave-by countdowns. */
  now?: Date | undefined;
}) {
  const shown = upcoming.slice(0, MAX_UPCOMING_JOURNEYS);
  const hidden = upcoming.length - shown.length;
  const sharedShown = shared.slice(0, MAX_SHARED_JOURNEYS);
  const sharedHidden = shared.length - sharedShown.length;
  const none = (
    <Text c="dimmed">{sharedShown.length > 0 ? 'No upcoming journeys of your own.' : 'No upcoming journeys.'}</Text>
  );
  return (
    <Stack component="section" aria-labelledby="upcoming-journeys-heading" gap="md">
      <Group justify="space-between" gap="sm">
        <SectionTitle id="upcoming-journeys-heading">Upcoming journeys</SectionTitle>
        <Group gap="md">
          {(shown.length > 0 || sharedShown.length > 0) && (
            <TextLink href={JOURNEYS_DESTINATION.href}>View all</TextLink>
          )}
          <ButtonLink href={PLAN_JOURNEY_HREF} variant="light">
            {PLAN_JOURNEY_LABEL}
          </ButtonLink>
        </Group>
      </Group>
      {loadFailed ? <Text c="dimmed">{describeFailure('load', 'your journeys')}</Text> : shown.length === 0 && none}
      {shown.length > 0 && (
        // All being deleted: as with none, unless a line below says more.
        <UnlessAllDeleted rows={shown.map(entryRef)} fallback={!loadFailed && hidden === 0 && none}>
          <Stack gap="xs">
            {shown.map((entry) => (
              <HomeEntryRow key={entryKey(entry)} entry={entry} now={now} />
            ))}
          </Stack>
        </UnlessAllDeleted>
      )}
      {hidden > 0 && (
        <Text size="sm" c="dimmed">
          {hidden} more upcoming {hidden === 1 ? 'journey is' : 'journeys are'} on the Journeys page.
        </Text>
      )}
      {sharedShown.length > 0 && (
        // Counted (DS-190) as shown, and when one of its journeys is opened.
        <TrackFeatureArea feature="shared_journeys" shown="shown" linkOpened="opened">
          <Stack gap="xs">
            <SectionTitle order={3}>Shared with you</SectionTitle>
            {sharedShown.map((journey) => (
              <HomeJourneyRow key={`journey-${journeyRef(journey.item)}`} journey={journey} />
            ))}
            {sharedHidden > 0 && (
              <Text size="sm" c="dimmed">
                {sharedHidden} more shared {sharedHidden === 1 ? 'journey is' : 'journeys are'} on the Journeys page.
              </Text>
            )}
          </Stack>
        </TrackFeatureArea>
      )}
    </Stack>
  );
}

/** The logged-out home page's "Upcoming journeys": the signed-in section's
 * frame (same heading and id, a link where "View all" sits) around one flat
 * card in the place the journey rows would be, saying what tracking a
 * journey gives you and offering the way in. No example row: the page shows
 * real data or nothing (docs/style-guide.md, "Honest data" and the Empty
 * state), so the card describes a journey rather than drawing a made-up
 * one. Not dismissible: no other prompt on the site is.
 *
 * One button, "Log in or sign up": Authentik's one flow both logs in and
 * enrols a new account (`crates/api/src/routes/auth.rs`), so there is no
 * separate sign-up entry to link. The planner needs no account, so it is a
 * plain link beside the heading. */
export function UpcomingJourneysTeaser() {
  return (
    <Stack component="section" aria-labelledby="upcoming-journeys-heading" gap="md">
      <Group justify="space-between" gap="sm">
        <SectionTitle id="upcoming-journeys-heading">Upcoming journeys</SectionTitle>
        <TextLink href={PLAN_JOURNEY_HREF}>{PLAN_JOURNEY_LABEL}</TextLink>
      </Group>
      <Card {...tokens.card.static} padding="lg">
        {/* One row from `sm` up: the text at a readable measure (`maw`) on
            the left, the button on the right, so the card reads as full
            width. On a phone it stacks, start-aligned, as every card on
            the site is. The button keeps its natural width (`flex="none"`). */}
        <Flex
          direction={{ base: 'column', sm: 'row' }}
          gap="md"
          align={{ base: 'flex-start', sm: 'center' }}
          justify="space-between"
        >
          <Stack gap="xs" maw={640}>
            <SectionTitle order={3}>Track a journey to see it here</SectionTitle>
            <Text c="dimmed" size="sm">
              Live delays and connection warnings for every leg, plus help claiming Delay Repay.
            </Text>
          </Stack>
          {/* `maw` keeps the LEG-1 consent note, once published, from
              widening the row. */}
          <Box flex="none" maw={{ base: '100%', sm: 280 }}>
            <LoginControl variant="button">Log in or sign up</LoginControl>
          </Box>
        </Flex>
      </Card>
    </Stack>
  );
}
