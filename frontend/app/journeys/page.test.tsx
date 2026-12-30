import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { expectShrinkGuarded, expectNoUnguardedNowrapBadges } from '@/test/shrinkGuard';
import JourneysPage from './page';
import * as api from '@/lib/api';
import type {
  TrackedTrainListItem,
  SharedGroupTrain,
  JourneyListItem,
  SharedVia,
  ReliabilityJourney,
} from '@/lib/types';
import { journeyDetail, journeyListItem } from '@/test/journeyFixtures';
import { ID_SHAPES } from '@/test/zeroNumericIds';
import { cardOf } from '@/test/clickableCard';
import { resetPendingDeletes, scheduleDelete } from '@/lib/pendingDeletes';
import { byVisibleText, visibleText } from '@/test/routeText';
import {
  DELAY_REPAY_ESTIMATE_DEFAULTS,
  GROUP_TRAIN_DEFAULTS,
  RELIABILITY_JOURNEY_DEFAULTS,
  JOURNEY_LIST_ITEM_DEFAULTS,
  RELIABILITY_TRAIN_DEFAULTS,
  TEMPLATE_TARGET_DEFAULTS,
  TRACKED_TRAIN_LIST_ITEM_DEFAULTS,
  testPublicId,
  testTemplateId,
  testTrackingId,
} from '@/test/apiDefaults';

vi.mock('@/lib/api');
// An async Server Component: outside one, React can't update the page after it.
vi.mock('@/components/RecentlyDeletedLink', () => ({ RecentlyDeletedLink: () => null }));
// The not-logged-in branch's LoginControl calls useLoginHref()
// (usePathname()/useSearchParams() under the hood) -- same stub
// AuthStatus.test.tsx uses for the same reason; the row menus call
// useRouter(), which throws outside an app router context.
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  usePathname: () => '/journeys',
  useSearchParams: () => new URLSearchParams(''),
}));

// These rows leave out `travelled` and `departsAt`, which the api always
// sends, so the page places them by their own times (its rule for a
// response from before those fields); the tests that set them say so.
const { travelled: _trainTravelled, departsAt: _trainDepartsAt, ...TRAIN_ROW } = TRACKED_TRAIN_LIST_ITEM_DEFAULTS;
const { travelled: _journeyTravelled, departsAt: _journeyDepartsAt, ...JOURNEY_ROW } = JOURNEY_LIST_ITEM_DEFAULTS;

function train(overrides: Partial<TrackedTrainListItem> = {}): TrackedTrainListItem {
  return {
    ...(TRAIN_ROW as typeof TRACKED_TRAIN_LIST_ITEM_DEFAULTS),
    id: 1,
    publicId: testTrackingId(1),
    serviceDate: '2026-08-31',
    pinOriginCrs: 'WAT',
    pinDestinationCrs: 'WOK',
    // null (bare-code rendering) by default -- see app/page.test.tsx's
    // `item()` for the same rationale. The name-rendering path gets its
    // own dedicated test below.
    pinOriginName: null,
    pinDestinationName: null,
    pinScheduledDeparture: '2026-08-31T18:32:00Z',
    resolutionStatus: 'resolved',
    trainUid: 'C21373',
    status: 'en_route',
    delayMinutes: 4,
    trackedAt: '2026-08-31T12:00:00Z',
    sharedGroupCount: 0,
    ...overrides,
    customName: overrides.customName ?? null,
    journeyPublicIds: overrides.journeyPublicIds ?? (overrides.journeyIds ?? []).map(testPublicId),
    singleLegJourneyPublicIds:
      overrides.singleLegJourneyPublicIds ?? (overrides.singleLegJourneyIds ?? []).map(testPublicId),
  };
}

function sharedTrain(overrides: Partial<SharedGroupTrain> = {}): SharedGroupTrain {
  return {
    ...GROUP_TRAIN_DEFAULTS,
    groupId: 'group-1',
    groupName: 'Family',
    trainSubscriptionId: 50,
    pinOriginCrs: 'PAD',
    pinDestinationCrs: 'RDG',
    pinOriginName: null,
    pinDestinationName: null,
    pinScheduledDeparture: '2026-08-31T07:15:00Z',
    serviceDate: '2026-08-31',
    resolutionStatus: 'resolved',
    trainUid: 'S99999',
    status: 'en_route',
    delayMinutes: null,
    customName: null,
    addedBy: null,
    addedByMemberId: 'member-2',
    addedByIsMe: false,
    addedByName: 'Sam',
    addedByTag: null,
    ...overrides,
    trainSubscriptionPublicId: testTrackingId(overrides.trainSubscriptionId ?? 50),
  };
}

describe('JourneysPage', () => {
  // Every pre-existing test predates group sharing and says nothing about
  // it -- default the third fetch to "no shared trains" so each of them
  // still describes exactly the scenario it was written for. The
  // group-shared cases below override this explicitly.
  // Same reasoning for the fourth fetch, `getMyJourneys` (added for the
  // 2026-09-22 review's C1): every pre-existing test predates the journeys
  // section, so default it to "no journeys" and let the journey cases
  // below override it explicitly.
  beforeEach(() => {
    vi.mocked(api.getSharedGroupTrains).mockResolvedValue([]);
    vi.mocked(api.getMyJourneys).mockResolvedValue([]);
    vi.mocked(api.getMyJourneyTemplates).mockResolvedValue([]);
    vi.mocked(api.getMyReliability).mockResolvedValue({ trains: [], journeys: [] });
    // The page puts rows from a past London day under "Past". Pin
    // "today" to the fixtures' own service date so they stay active.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-08-31T12:00:00Z'));
  });

  afterEach(() => {
    resetPendingDeletes();
    vi.useRealTimers();
  });

  it('null (not logged in): titles the page Journeys, with a log in button and no auto-opened modal', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue(null);
    renderWithMantine(await JourneysPage());
    expect(screen.getByRole('heading', { level: 1, name: 'Journeys' })).toBeInTheDocument();
    expect(screen.getByText('Log in to see your journeys and how your trains ran.')).toBeInTheDocument();
    expect(screen.queryByText('Log in required')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/account?return_to=%2Fjourneys');
  });

  it('null (not logged in): offers Plan a journey first, as a button, then a train search', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue(null);
    renderWithMantine(await JourneysPage());
    const newJourney = screen.getByRole('link', { name: 'Plan a journey' });
    expect(newJourney).toHaveAttribute('href', '/plan');
    expect(newJourney).toHaveClass('mantine-Button-root');
    expect(screen.getByRole('link', { name: 'Find a train' })).toHaveAttribute('href', '/trains');
    // One way in to the planner, not a button and a link as before DS-194.
    expect(screen.getAllByRole('link', { name: 'Plan a journey' })).toHaveLength(1);
    expect(screen.queryByRole('link', { name: 'Add a ticket' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Upcoming' })).toBeNull();
  });

  it('no trains: shows the empty state, under the Plan a journey button', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByText(/You have no journeys yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Plan a journey' })).toHaveAttribute('href', '/plan');
    expect(screen.queryByRole('heading', { name: 'Upcoming' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Past' })).toBeNull();
  });

  it('a train: renders just the train row, with no ticket content anywhere on the page', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
    expect(screen.queryByText(/Tickets not yet attached/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ticket/i })).toBeNull();
  });

  // Fix 2 (review finding C2), frontend half: an NR-primary subscription
  // (POST /Train/by-uid/{uid}/{date}/track) against a shared train with no
  // schedule data yet has BOTH pin fields null on the wire. The row must
  // still render -- named by its UID with a date-only label, never
  // "Unknown station" (DS-111: a normal state, not a missing station) --
  // rather than throwing or printing "Invalid Date".
  it('a subscription with null pin fields renders without crashing, degrading to a date-only label', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
      train({
        id: 9,
        pinOriginCrs: null,
        pinOriginName: null,
        pinDestinationCrs: null,
        pinDestinationName: null,
        pinScheduledDeparture: null,
        trainUid: 'W12345',
        resolutionStatus: 'pending',
        status: null,
        delayMinutes: null,
      }),
    ]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByText('Train W12345, 31 Aug 2026')).toBeInTheDocument();
    expect(screen.queryByText(/Unknown station/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Invalid Date/)).not.toBeInTheDocument();
  });

  it('resolved train with a trainUid: links to the canonical /train/{uid}/{date} URL', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByRole('link', { name: /WAT to WOK/ })).toHaveAttribute('href', '/train/C21373/2026-08-31');
    // The route keeps its arrow on screen; only the accessible text says "to".
    expect(screen.getByText(byVisibleText(/^WAT to WOK, /))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^More actions for WAT to WOK, / })).toBeInTheDocument();
  });

  it('pending train: links to the by-id detail route', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
      train({ resolutionStatus: 'pending', trainUid: null, status: null, delayMinutes: null }),
    ]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByRole('link', { name: /WAT to WOK/ })).toHaveAttribute(
      'href',
      `/train/by-id/${testTrackingId(1)}`,
    );
  });

  it('renders a delay badge for a resolved, delayed train', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train({ delayMinutes: 12 })]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByText('12 min late')).toBeInTheDocument();
  });

  // `trackedTrainDisplayName` already falls back to
  // `${route}, ${when}` when no custom name is set, so the row's own
  // heading ALREADY contains "31 Aug 2026" in that case -- a second,
  // separate dimmed line repeating just the date/time would print it
  // twice on screen.
  it('no custom name: the date/time is not printed a second time under the heading', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train({ customName: null })]);
    renderWithMantine(await JourneysPage());
    // Scoped to this row's own Card -- the reliability digest above it can
    // independently print the same calendar date in its own "most delayed
    // journeys" list, which isn't what this assertion is about.
    const card = screen.getByRole('link', { name: /WAT to WOK/ }).closest('.mantine-Card-root') as HTMLElement;
    // Once, inside the default "route, when" heading -- not a second time
    // as its own dimmed line.
    expect(within(card).getAllByText(/31 Aug 2026/)).toHaveLength(1);
  });

  // The opposite case: once a custom name has replaced the default
  // "route, when" heading, the dimmed date/time line is the ONLY place
  // that information appears, so it must still render.
  it('with a custom name: the dimmed date/time line still renders, since the heading no longer shows it', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train({ customName: 'My trip to York' })]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByText('My trip to York')).toBeInTheDocument();
    const card = screen.getByText('My trip to York').closest('.mantine-Card-root') as HTMLElement;
    expect(within(card).getAllByText(/31 Aug 2026/)).toHaveLength(1);
  });

  // WCAG 2.5.3: the row nests a `StatusRow` (title + status
  // badge) inside an outer `StatusRow` (that inner row + the
  // overflow-kebab menu) -- both `Group wrap="nowrap"`s. Neither the badge
  // nor the kebab trigger may be crushable, even with a very long custom
  // name.
  it('gives the status badge and the overflow-kebab trigger a shrink guard, even with a very long train name', async () => {
    const customName = 'An implausibly long custom train name chosen to threaten this row’s layout';
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
      train({
        delayMinutes: 12,
        customName,
      }),
    ]);
    const { container } = renderWithMantine(await JourneysPage());

    expectShrinkGuarded(screen.getByText('12 min late'));
    expectShrinkGuarded(screen.getByRole('button', { name: `More actions for ${customName}` }));
    expectNoUnguardedNowrapBadges(container);
  });

  it('renders station names when the backend resolved them, not just bare codes', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
      train({ pinOriginName: 'London Waterloo', pinDestinationName: 'Woking' }),
    ]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByText(byVisibleText(/London Waterloo \(WAT\) to Woking \(WOK\)/))).toBeInTheDocument();
  });

  it('falls back to the bare code, not "null" or an empty label, when a name did not resolve', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train({ pinOriginName: null, pinDestinationName: null })]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
    expect(screen.queryByText(/null/i)).not.toBeInTheDocument();
  });

  it('renders train rows in the same order getMyTrackedTrains returned them', async () => {
    const first = train({ id: 1, pinOriginCrs: 'WAT' });
    const second = train({ id: 2, pinOriginCrs: 'PAD' });
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([first, second]);
    renderWithMantine(await JourneysPage());

    const links = screen.getAllByRole('link');
    const originOrder = links
      .map((link) => link.textContent)
      .filter((text) => text.startsWith('WAT') || text.startsWith('PAD'));
    expect(originOrder).toEqual([expect.stringMatching(/^WAT/), expect.stringMatching(/^PAD/)]);
  });

  it('renders the reliability digest card when there is something to show', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByText('Your reliability')).toBeInTheDocument();
  });

  it('renders the digest from the reliability route for a caller with only finished journeys', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
    vi.mocked(api.getMyReliability).mockResolvedValue({
      trains: [
        {
          ...RELIABILITY_TRAIN_DEFAULTS,
          journeyId: 3,
          journeyPublicId: 'j_3',
          legId: 4,
          serviceDate: '2026-08-30',
          delayMinutes: 0,
        },
      ],
      journeys: [],
    });
    renderWithMantine(await JourneysPage());
    expect(screen.getByText('Your reliability')).toBeInTheDocument();
    expect(screen.getByText(/100% were on time/)).toBeInTheDocument();
  });

  it('a failing reliability fetch only hides the digest', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
    vi.mocked(api.getMyReliability).mockRejectedValue(new Error('boom'));
    renderWithMantine(await JourneysPage());
    expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
    expect(screen.getByText('Your reliability')).toBeInTheDocument();
    expect(screen.getByText(/check back once its trains have run/)).toBeInTheDocument();
  });

  it('does not render the digest card when nothingToShow (empty state)', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
    renderWithMantine(await JourneysPage());
    expect(screen.queryByText('Your reliability')).not.toBeInTheDocument();
  });

  it('heads the page Journeys, with Plan a journey and every other way to start beside it', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByRole('heading', { level: 1, name: 'Journeys' })).toBeInTheDocument();
    const newJourney = screen.getByRole('link', { name: 'Plan a journey' });
    expect(newJourney).toHaveAttribute('href', '/plan');
    expect(newJourney).toHaveClass('mantine-Button-root');
    expect(screen.queryByRole('link', { name: 'Track a journey' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Find a train' })).toHaveAttribute('href', '/trains');
    // Tickets are a journey leg's details now, added on the journey page.
    expect(screen.queryByRole('link', { name: 'Add a ticket' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Regular journeys' })).toHaveAttribute('href', '/journeys/regular');
  });

  it('starts a journey from a saved route: Plan a journey with its stations', async () => {
    vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
    vi.mocked(api.getMyJourneyTemplates).mockResolvedValue([
      {
        ...TEMPLATE_TARGET_DEFAULTS,
        id: 5,
        publicId: testTemplateId(5),
        customName: 'Office',
        createdAt: '2026-08-01T00:00:00Z',
        legCount: 1,
        firstOriginCrs: 'WOK',
        firstOriginName: 'Woking',
        lastDestinationCrs: 'WAT',
        lastDestinationName: 'London Waterloo',
        active: true,
        daysOfWeek: null,
        defaultMatchMode: 'manual',
        nextRunOn: null,
        hasOpenLegs: false,
        startsOn: null,
        endsOn: null,
      },
    ]);
    renderWithMantine(await JourneysPage());
    expect(screen.getByText('Start from a saved route')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Office' })).toHaveAttribute('href', '/plan?origin=WOK&destination=WAT');
  });

  // The reported bug: a train another member shared into a group the
  // caller belongs to never reached this page at all -- it only existed on
  // `/groups/{id}`. These cover it appearing here, and being tagged with
  // where it came from so it can't be mistaken for one the caller tracked.
  // DS-124: a tracked train is shared as its one-leg journey, so most
  // shares arrive through `GET /groups/shared-journeys`.
  // DS-178: journeys other members shared into the caller's groups come
  // from `GET /Journeys/mine?include=followed,shared`, merged with the
  // caller's own and in the api's travel order, each with `sharedVia`.
  describe('group-shared journeys', () => {
    function via(overrides: Partial<SharedVia> = {}): SharedVia {
      return {
        groupId: 'group-1',
        groupName: 'Family',
        addedByName: 'Sam',
        addedByTag: null,
        addedAt: '2026-08-30T08:00:00Z',
        ...overrides,
      };
    }

    function sharedJourney(id: number, sharedVia: SharedVia[], overrides: Partial<JourneyListItem> = {}) {
      return {
        ...journeyListItem(journeyDetail(id, [], 'Paddington to Reading')),
        sharedVia,
        trainSubscriptionId: null,
        ...overrides,
      };
    }

    it('asks the api for one merged list of own, followed and shared journeys', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockClear();

      renderWithMantine(await JourneysPage());

      expect(api.getMyJourneys).toHaveBeenCalledWith({ includeFollowed: true, includeShared: true });
      expect(api.getSharedGroupJourneys).not.toHaveBeenCalled();
    });

    it('lists a journey shared into two groups once, linked and tagged with both', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        sharedJourney(501, [via(), via({ groupId: 'group-2', groupName: 'Commute Club' })]),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.queryByText(/You have no journeys yet/)).not.toBeInTheDocument();
      const link = screen.getByRole('link', { name: /Paddington to Reading/ });
      expect(link).toHaveAttribute('href', `/journeys/${testPublicId(501)}`);
      expect(screen.getByText('From Family')).toBeInTheDocument();
      expect(screen.getByText('From Commute Club')).toBeInTheDocument();
      expect(screen.getByText('Shared by Sam')).toBeInTheDocument();
    });

    // DS-199: the api blanks the owner's `trainSubscriptionId` on a shared
    // or followed row, and the row used to read as having no train. The
    // owner's train is in its resolution and status; "Needs a train
    // picked" asks only the owner or a follower.
    it("shows the owner's train on a shared journey, and asks only the owner or a follower to pick one", async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      const followedFrom = {
        via: 'group',
        ownerName: 'Sam',
        ownerTag: null,
        groupId: 'group-1',
        groupName: 'Family',
        followedAt: '2026-08-30T08:00:00Z',
      } as const;
      const open = { matchMode: 'unmatched', resolutionStatus: null, status: null, travelled: false } as const;
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        sharedJourney(701, [via()], {
          customName: 'Shared with a train',
          resolutionStatus: 'resolved',
          status: 'en_route',
          delayMinutes: 0,
          travelled: false,
        }),
        sharedJourney(702, [via()], { ...open, customName: 'Shared, no train yet' }),
        { ...journeyListItem(journeyDetail(703, [], 'Followed, no train yet')), ...open, followedFrom },
        { ...journeyListItem(journeyDetail(704, [], 'Mine, no train yet')), ...open },
      ]);

      renderWithMantine(await JourneysPage());

      const upcoming = screen.getByRole('region', { name: 'Upcoming' });
      const rowOf = (name: string) => cardOf(within(upcoming).getByRole('link', { name }));
      expect(within(rowOf('Shared with a train')).getByText('On time')).toBeInTheDocument();
      expect(within(rowOf('Shared with a train')).queryByText('Needs a train picked')).not.toBeInTheDocument();
      expect(within(rowOf('Shared, no train yet')).getByText('No train picked yet')).toBeInTheDocument();
      expect(within(rowOf('Shared, no train yet')).queryByText('Needs a train picked')).not.toBeInTheDocument();
      expect(within(rowOf('Followed, no train yet')).getByText('Needs a train picked')).toBeInTheDocument();
      expect(within(rowOf('Mine, no train yet')).getByText('Needs a train picked')).toBeInTheDocument();
    });

    it('offers to follow a shared journey through its group', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([sharedJourney(501, [via()])]);

      renderWithMantine(await JourneysPage());

      const follow = screen.getByRole('button', { name: /^Follow this journey/ });
      // Named for its journey, so a list of them is not a row of identical buttons.
      expect(follow.getAttribute('aria-label')).toMatch(/^Follow this journey: .+/);
    });

    it("lists each section's rows as a named list, one item per row", async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([sharedJourney(501, [via()])]);

      renderWithMantine(await JourneysPage());

      const list = screen.getByRole('list', { name: 'Upcoming journeys' });
      expect(within(list).getAllByRole('listitem')).toHaveLength(1);
      expect(within(list).getByRole('button', { name: /^Follow this journey/ })).toBeInTheDocument();
    });

    it('credits a sharer with no name as "a member", never a raw id', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        sharedJourney(501, [via({ addedByName: null, addedByTag: '7f3a' })]),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText(/Shared by a member/)).toBeInTheDocument();
    });

    it("keeps the api's merged order in each list: shared journeys sit among the caller's own", async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        { ...journeyListItem(journeyDetail(601, [], 'Own soon')), travelled: false },
        sharedJourney(602, [via()], { customName: 'Shared later', travelled: false }),
        sharedJourney(603, [via()], { customName: 'Shared yesterday', travelled: true }),
        { ...journeyListItem(journeyDetail(604, [], 'Own last week')), travelled: true },
        sharedJourney(605, [via()], { customName: 'Shared last month', travelled: true }),
      ]);

      renderWithMantine(await JourneysPage());

      const hrefs = (name: string) =>
        within(screen.getByRole('region', { name }))
          .getAllByRole('link')
          .map((link) => link.getAttribute('href'));
      expect(hrefs('Upcoming')).toEqual([`/journeys/${testPublicId(601)}`, `/journeys/${testPublicId(602)}`]);
      expect(hrefs('Past')).toEqual([
        `/journeys/${testPublicId(603)}`,
        `/journeys/${testPublicId(604)}`,
        `/journeys/${testPublicId(605)}`,
      ]);
      // Each shared row keeps its badge; the caller's own rows have none.
      expect(within(screen.getByRole('region', { name: 'Past' })).getAllByText('From Family')).toHaveLength(2);
    });

    // DS-146: a followed journey comes back from `GET /Journeys/mine` with
    // the caller's own, so it lists once, in travel order with theirs,
    // labelled and with Unfollow.
    it("lists a followed journey in Upcoming and Past with the caller's own, saying whose it is", async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      const followedFrom = {
        via: 'group',
        ownerName: 'Sam',
        ownerTag: null,
        groupId: 'group-1',
        groupName: 'Family',
        followedAt: '2026-08-30T08:00:00Z',
      } as const;
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        { ...journeyListItem(journeyDetail(501, [], 'Sam to Reading')), followedFrom, travelled: false },
        { ...journeyListItem(journeyDetail(502, [], 'My trip')), travelled: false },
        {
          ...journeyListItem(journeyDetail(503, [], 'Old outing')),
          followedFrom: { ...followedFrom, via: 'link', ownerName: null, groupId: null, groupName: null },
          travelled: true,
        },
      ]);

      renderWithMantine(await JourneysPage());

      const upcoming = screen.getByRole('region', { name: 'Upcoming' });
      const links = within(upcoming)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'));
      expect(links).toEqual([`/journeys/${testPublicId(501)}`, `/journeys/${testPublicId(502)}`]);
      expect(within(upcoming).getByText('Shared by Sam')).toBeInTheDocument();
      expect(within(upcoming).getAllByRole('button', { name: /^Unfollow/ })).toHaveLength(1);
      expect(screen.queryByText('From Family')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Follow this journey/ })).not.toBeInTheDocument();
      const past = screen.getByRole('region', { name: 'Past' });
      expect(within(past).getByRole('link', { name: /Old outing/ })).toHaveAttribute(
        'href',
        `/journeys/${testPublicId(503)}`,
      );
      expect(within(past).getByText('Shared with you by link')).toBeInTheDocument();
    });

    it('a followed journey that is also group-shared lists as followed, with Unfollow and no Follow', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        sharedJourney(501, [via()], {
          followedFrom: {
            via: 'group',
            ownerName: 'Sam',
            ownerTag: null,
            groupId: 'group-1',
            groupName: 'Family',
            followedAt: '2026-08-30T08:00:00Z',
          },
        }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.queryByText('From Family')).not.toBeInTheDocument();
      expect(screen.getAllByText('Shared by Sam')).toHaveLength(1);
      expect(screen.getByRole('button', { name: /^Unfollow/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Follow this journey/ })).not.toBeInTheDocument();
    });
  });

  describe('group-shared trains', () => {
    it('renders a group-shared train alongside the caller’s own, tagged with its group and sharer', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([sharedTrain()]);

      renderWithMantine(await JourneysPage());

      // The caller's own row is still there...
      expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
      // ...and the shared one now is too, with both halves of its
      // attribution.
      expect(screen.getByText(byVisibleText(/PAD to RDG/))).toBeInTheDocument();
      expect(screen.getByText('From Family')).toBeInTheDocument();
      expect(screen.getByText('Shared by Sam')).toBeInTheDocument();
    });

    it('a caller who tracks nothing themselves still sees trains shared with them, not the empty state', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([sharedTrain()]);

      renderWithMantine(await JourneysPage());

      expect(screen.queryByText(/You have no journeys yet/)).not.toBeInTheDocument();
      expect(screen.getByText(byVisibleText(/PAD to RDG/))).toBeInTheDocument();
      expect(screen.getByText('From Family')).toBeInTheDocument();
    });

    it('a train shared into two of the caller’s groups renders once, tagged with both', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([
        sharedTrain({ groupId: 'g1', groupName: 'Family' }),
        sharedTrain({ groupId: 'g2', groupName: 'Commuters' }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getAllByText(byVisibleText(/PAD to RDG/))).toHaveLength(1);
      expect(screen.getByText('From Family')).toBeInTheDocument();
      expect(screen.getByText('From Commuters')).toBeInTheDocument();
    });

    it('a resolved shared train links to the public /train/{uid}/{date} page', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([sharedTrain()]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByRole('link', { name: /PAD to RDG/ })).toHaveAttribute('href', '/train/S99999/2026-08-31');
    });

    it('a shared train with a uid but a not-yet-resolved status is still linked', async () => {
      // `trains_id` (and so `trainUid`) lands well before the status
      // reaches `resolved`, and `/train/{uid}/{date}` is public the whole
      // time -- gating the link on `resolved` would render these as dead
      // text for no reason. The caller's own rows can afford the stricter
      // test only because they have an owner-scoped by-id fallback.
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([
        sharedTrain({ resolutionStatus: 'schedule_matched', trainUid: 'S99999', status: null }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByRole('link', { name: /PAD to RDG/ })).toHaveAttribute('href', '/train/S99999/2026-08-31');
    });

    it('a shared train with no uid is not linked at all — the by-id route is owner-scoped', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([
        sharedTrain({ resolutionStatus: 'pending', trainUid: null, status: null }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText(byVisibleText(/PAD to RDG/))).toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /PAD to RDG/ })).not.toBeInTheDocument();
      // The journey rollup's word for a train not yet reporting.
      expect(screen.getByText('Awaiting first report')).toBeInTheDocument();
    });

    // The reported mismatch: the owner's own row said "Planned" while the
    // same train, shared from a group, said "Pending match". The shared
    // row now carries the owner's `trackingPhase` and `serviceMode`.
    it('a shared train reads the same tracking phase and mode words as an own row', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([
        sharedTrain({
          trainSubscriptionId: 801,
          resolutionStatus: 'pending',
          status: null,
          delayMinutes: null,
          trackingPhase: 'planned',
        }),
        sharedTrain({
          trainSubscriptionId: 802,
          resolutionStatus: 'pending',
          trainUid: 'S99998',
          status: null,
          delayMinutes: null,
          trackingPhase: 'noTimetable',
        }),
        sharedTrain({
          trainSubscriptionId: 803,
          resolutionStatus: 'schedule_matched',
          trainUid: 'B99999',
          status: null,
          delayMinutes: null,
          trackingPhase: 'timetableOnly',
          serviceMode: 'bus',
          liveTracking: false,
        }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText('Planned')).toBeInTheDocument();
      expect(screen.getByText('Not in the timetable')).toBeInTheDocument();
      expect(screen.getByText('Bus service')).toBeInTheDocument();
      expect(screen.getByText('Timetabled only')).toBeInTheDocument();
      expect(screen.queryByText('Pending match')).not.toBeInTheDocument();
    });

    it('renders the shared train’s live status and delay badges, same as an own row', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([sharedTrain({ delayMinutes: 9 })]);

      renderWithMantine(await JourneysPage());

      // The delay badge alone, as on a journey row: no separate "En route".
      expect(screen.queryByText('En route')).not.toBeInTheDocument();
      expect(screen.getByText('9 min late')).toBeInTheDocument();
    });

    // WCAG 2.5.3: `SharedTrainListRow` pairs its heading with
    // `RowStatusBadge` in its own `Group wrap="nowrap"` (`StatusRow`),
    // separate from the own-row one covered above.
    it('gives the shared row’s status badges a shrink guard', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([sharedTrain({ delayMinutes: 9 })]);

      const { container } = renderWithMantine(await JourneysPage());

      expectShrinkGuarded(screen.getByText('9 min late'));
      expectNoUnguardedNowrapBadges(container);
    });

    it('a sharer with no name or username is credited as "a member", never a raw member id', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([
        sharedTrain({ addedBy: null, addedByMemberId: 'opaque-member-1234', addedByName: null }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText('Shared by a member')).toBeInTheDocument();
      expect(screen.queryByText(/opaque-member-1234/)).not.toBeInTheDocument();
    });

    /** A BLANK name, not a null one -- what an identity provider with no
     * name on file for the sharer actually sends. `??` treats `''` as a
     * usable label, so this row read "Shared by " with nothing after it.
     * The backend normalizes blanks away now; this guards the rows written
     * before it did, exactly as `/groups/{id}`'s own row does. */
    it('a sharer whose name is blank rather than null is still credited as "a member"', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([
        sharedTrain({ addedBy: null, addedByMemberId: 'opaque-member-1234', addedByName: '   ' }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText('Shared by a member')).toBeInTheDocument();
    });

    /** Two unnameable sharers -- the Entra-ID case, where the username
     * claim IS the user's email-shaped UPN so the backend can name nobody
     * -- must still credit two different people, or this list says every
     * shared train came from the same anonymous "a member". The tag is
     * derived from the sharer's opaque id, never from their address (see
     * `crates/api/src/data/users.rs`'s `MemberDisplay`), and matches the
     * one their row carries in the group's own member list. */
    it('credits two unnameable sharers distinguishably, still never an email or raw id', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([
        sharedTrain({
          trainSubscriptionId: 50,
          addedBy: null,
          addedByMemberId: 'opaque-member-1234',
          addedByName: null,
          addedByTag: 'a1b2c3',
        }),
        sharedTrain({
          trainSubscriptionId: 51,
          pinOriginCrs: 'WOK',
          pinDestinationCrs: 'WAT',
          addedBy: null,
          addedByMemberId: 'opaque-member-5678',
          addedByName: null,
          addedByTag: 'd4e5f6',
        }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText('Shared by a member (#a1b2c3)')).toBeInTheDocument();
      expect(screen.getByText('Shared by a member (#d4e5f6)')).toBeInTheDocument();
      expect(screen.queryByText(/opaque-member-/)).not.toBeInTheDocument();
      expect(screen.queryByText(/@/)).not.toBeInTheDocument();
    });

    it('offers no rename control on someone else’s shared train', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([sharedTrain()]);

      renderWithMantine(await JourneysPage());

      // Exactly one overflow-kebab (Rename/Stop tracking) trigger on the
      // page: the caller's own row's -- `SharedTrainListRow` never renders
      // one at all (see its own doc comment: none of its controls apply to
      // a train the caller doesn't own).
      expect(screen.getAllByRole('button', { name: /^More actions for/ })).toHaveLength(1);
    });

    it('a shared train row carries both tags in the same row, not stranded elsewhere on the page', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([sharedTrain()]);

      renderWithMantine(await JourneysPage());

      const sharedRow = screen.getByText(byVisibleText(/PAD to RDG/)).closest('.mantine-Card-root');
      expect(sharedRow).not.toBeNull();
      expect(within(sharedRow as HTMLElement).getByText('From Family')).toBeInTheDocument();
      expect(within(sharedRow as HTMLElement).getByText('Shared by Sam')).toBeInTheDocument();
    });

    it('a null (401) shared-trains response degrades to the caller’s own list, not a crash', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue(null);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
      expect(screen.queryByText(/^from /)).not.toBeInTheDocument();
    });

    it('renders the tracker’s own custom name on a shared row, not a recomputed route label', async () => {
      // Carrying the sharer's `customName` is the spec's headline reason
      // for sharing at all (§4: same computed default the tracker sees, or
      // their own name if they set one).
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([sharedTrain({ customName: 'School run' })]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText('School run')).toBeInTheDocument();
      expect(screen.queryByText(byVisibleText(/PAD to RDG/))).not.toBeInTheDocument();
    });

    it('merges shared trains with the caller’s own by departure, not in a block after them (DS-178)', async () => {
      // Own at 18:32; shared at 07:15 and 20:00 the same day, listed by the
      // group endpoint newest share first. Upcoming is soonest first.
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([
        sharedTrain({
          trainSubscriptionId: 51,
          customName: 'Shared evening',
          pinScheduledDeparture: '2026-08-31T20:00:00Z',
        }),
        sharedTrain({ trainSubscriptionId: 50, customName: 'Shared morning' }),
      ]);

      renderWithMantine(await JourneysPage());

      const rendered = [...document.querySelectorAll('.mantine-Card-root')].map((card) => visibleText(card));
      const morning = rendered.findIndex((text) => text.includes('Shared morning'));
      const own = rendered.findIndex((text) => text.includes('WAT to WOK'));
      const evening = rendered.findIndex((text) => text.includes('Shared evening'));
      expect(morning).toBeGreaterThanOrEqual(0);
      expect(morning).toBeLessThan(own);
      expect(own).toBeLessThan(evening);
    });

    it('a failing shared-trains fetch still renders the caller’s own list rather than erroring the page', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
      vi.mocked(api.getSharedGroupTrains).mockRejectedValue(new Error('API request failed: 500'));

      renderWithMantine(await JourneysPage());

      expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
      expect(screen.queryByText(/^from /)).not.toBeInTheDocument();
    });

    it('shared trains do not feed the personal reliability digest', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getSharedGroupTrains).mockResolvedValue([sharedTrain({ delayMinutes: 30 })]);

      renderWithMantine(await JourneysPage());

      // The digest is "Your reliability" -- someone else's train is not
      // the caller's own punctuality record, so the card renders off the
      // caller's own journeys only.
      expect(screen.getByText(byVisibleText(/PAD to RDG/))).toBeInTheDocument();
      expect(screen.queryByText('Your reliability')).not.toBeInTheDocument();
    });
  });
  // `getMyJourneys()` is the only way back to a journey created by
  // time-window search once its page is closed.
  describe('journeys (C1)', () => {
    // A one-leg journey: its whole-journey fields and counts follow its
    // current leg unless a test sets them.
    function journey(overrides: Partial<JourneyListItem> = {}): JourneyListItem {
      const row: JourneyListItem = {
        ...(JOURNEY_ROW as typeof JOURNEY_LIST_ITEM_DEFAULTS),
        id: 169,
        publicId: testPublicId(overrides.id ?? 169),
        customName: null,
        createdAt: '2026-09-22T18:13:54Z',
        legId: 194,
        originCrs: 'KGX',
        destinationCrs: 'EDB',
        serviceDate: '2026-09-22',
        firstServiceDate: '2026-09-22',
        originName: null,
        destinationName: null,
        matchMode: 'unmatched',
        trainSubscriptionId: null,
        resolutionStatus: null,
        status: null,
        delayMinutes: null,
        ...overrides,
      };
      return {
        ...row,
        firstOriginCrs: 'firstOriginCrs' in overrides ? row.firstOriginCrs : row.originCrs,
        firstOriginName: 'firstOriginName' in overrides ? row.firstOriginName : row.originName,
        lastDestinationCrs: 'lastDestinationCrs' in overrides ? row.lastDestinationCrs : row.destinationCrs,
        lastDestinationName: 'lastDestinationName' in overrides ? row.lastDestinationName : row.destinationName,
        firstServiceDate: 'firstServiceDate' in overrides ? row.firstServiceDate : row.serviceDate,
        // The api's counts: every leg a train leg, the current one counted.
        trainLegCount: overrides.trainLegCount ?? row.legCount,
        unmatchedLegCount: overrides.unmatchedLegCount ?? (row.trainSubscriptionId === null ? 1 : 0),
        cancelledLegCount: overrides.cancelledLegCount ?? (row.status === 'cancelled' ? 1 : 0),
        startedLegCount: overrides.startedLegCount ?? (row.status === 'en_route' || row.status === 'completed' ? 1 : 0),
        finishedLegCount: overrides.finishedLegCount ?? (row.status === 'completed' ? 1 : 0),
        finalArrivalDelayMinutes:
          'finalArrivalDelayMinutes' in overrides ? row.finalArrivalDelayMinutes : row.delayMinutes,
      };
    }

    it('leaves no heading over a list whose rows are all deleted', async () => {
      const past = { id: 170, serviceDate: '2026-08-01', travelled: true, status: 'completed' } as const;
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([journey(), journey(past)]);

      renderWithMantine(await JourneysPage());
      expect(screen.getByRole('list', { name: 'Upcoming journeys' })).toBeInTheDocument();
      expect(screen.getByRole('list', { name: 'Past journeys' })).toBeInTheDocument();

      act(() => {
        for (const id of [169, 170]) scheduleDelete({ kind: 'journey', id: testPublicId(id), message: '' });
      });
      expect(screen.queryByRole('list', { name: /journeys$/ })).not.toBeInTheDocument();
      expect(screen.getByText('No upcoming journeys.')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Past' })).not.toBeInTheDocument();
    });

    it('lists an unmatched window-search journey, linking to its own page', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([journey()]);

      renderWithMantine(await JourneysPage());

      const upcoming = screen.getByRole('region', { name: 'Upcoming' });
      const link = within(upcoming).getByRole('link', { name: /KGX to EDB/ });
      expect(link).toHaveAttribute('href', `/journeys/${testPublicId(169)}`);
      expect(screen.getByText('Needs a train picked')).toBeInTheDocument();
    });

    it('does not show the "you have not tracked anything" empty state when the only object is a journey', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([journey()]);

      renderWithMantine(await JourneysPage());

      expect(screen.queryByText(/You have no journeys yet/)).not.toBeInTheDocument();
    });

    it('renders station names and a formatted date when the backend resolved them', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        journey({ originName: 'London Kings Cross', destinationName: 'Edinburgh' }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText(byVisibleText(/London Kings Cross \(KGX\) to Edinburgh \(EDB\)/))).toBeInTheDocument();
      // `formatDate`, not the raw ISO `serviceDate` the wire carries.
      expect(screen.queryByText(/2026-09-22/)).not.toBeInTheDocument();
    });

    // The reported bug: a planned journey with no tracking data yet read as
    // running from its origin to its FIRST leg's destination. The row's
    // `originCrs`/`destinationCrs` are the current leg's; the name comes
    // from the whole-journey fields.
    it('names a planned three-leg journey by its real final destination, with a leg count', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        journey({
          originCrs: 'KGX',
          originName: 'London Kings Cross',
          destinationCrs: 'YRK',
          destinationName: 'York',
          firstOriginCrs: 'KGX',
          firstOriginName: 'London Kings Cross',
          lastDestinationCrs: 'EDB',
          lastDestinationName: 'Edinburgh',
          firstServiceDate: '2026-09-22',
          legCount: 3,
        }),
      ]);

      renderWithMantine(await JourneysPage());

      const link = screen.getByRole('link', { name: 'London Kings Cross (KGX) to Edinburgh (EDB), 22 Sep 2026' });
      expect(link).toHaveAttribute('href', `/journeys/${testPublicId(169)}`);
      expect(screen.getByText('3 legs')).toBeInTheDocument();
      expect(screen.queryByText(/to York/)).not.toBeInTheDocument();
    });

    it('names a journey part-way through by its whole route and first day, not the current leg', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        journey({
          originCrs: 'YRK',
          destinationCrs: 'EDB',
          serviceDate: '2026-09-23',
          firstOriginCrs: 'KGX',
          lastDestinationCrs: 'EDB',
          firstServiceDate: '2026-09-22',
          legCount: 2,
          matchMode: 'auto',
          trainSubscriptionId: 295,
          resolutionStatus: 'resolved',
          status: 'en_route',
          delayMinutes: 0,
        }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByRole('link', { name: 'KGX to EDB, 22 Sep 2026' })).toBeInTheDocument();
      expect(screen.getByText('2 legs')).toBeInTheDocument();
    });

    it('shows a custom name, with the whole route and date beneath it', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        journey({
          customName: 'Trip north',
          firstOriginCrs: 'KGX',
          lastDestinationCrs: 'EDB',
          firstServiceDate: '2026-09-22',
          legCount: 1,
        }),
      ]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByRole('link', { name: 'Trip north' })).toHaveAttribute(
        'href',
        `/journeys/${testPublicId(169)}`,
      );
      expect(screen.getByText('KGX to EDB, 22 Sep 2026')).toBeInTheDocument();
    });

    it("reflects a matched leg's delay in the journey row's badge", async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        journey({
          matchMode: 'auto',
          trainSubscriptionId: 295,
          resolutionStatus: 'resolved',
          status: 'en_route',
          delayMinutes: 22,
        }),
      ]);

      renderWithMantine(await JourneysPage());

      // The delay badge, worded the same as on a lone train's row.
      expect(screen.getByText('22 min late')).toBeInTheDocument();
    });

    it('gives a journey and a lone train in the same state the same badge', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train({ id: 7, delayMinutes: 6, journeyIds: [] })]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        journey({
          matchMode: 'auto',
          trainSubscriptionId: 295,
          resolutionStatus: 'resolved',
          status: 'en_route',
          delayMinutes: 6,
        }),
      ]);

      renderWithMantine(await JourneysPage());

      const badges = screen.getAllByText('6 min late');
      expect(badges).toHaveLength(2);
      expect(badges[0]?.closest('[data-delay-badge]')).toHaveAttribute('data-delay-badge', 'late');
      expect(badges[1]?.closest('[data-delay-badge]')).toHaveAttribute('data-delay-badge', 'late');
    });

    // DS-115: Upcoming and Past, with one cut-off. Fixtures come in the api's
    // travel order (`GET /Journeys/mine`, `GET /Train/mine`): still to come
    // or under way, soonest first, then travelled, most recent first.
    describe('Upcoming and Past', () => {
      const region = (name: string) => screen.getByRole('region', { name });

      it('splits journeys and trains into Upcoming and Past, keeping cancellations red', async () => {
        vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
          train({ id: 8, pinOriginCrs: 'GLD', pinDestinationCrs: 'WOK', journeyIds: [] }),
          train({ id: 7, status: 'completed', delayMinutes: 3, journeyIds: [] }),
        ]);
        vi.mocked(api.getMyJourneys).mockResolvedValue([
          journey({ id: 171, originCrs: 'YRK', destinationCrs: 'NCL' }),
          journey({
            id: 170,
            serviceDate: '2026-08-30',
            legCount: 2,
            matchMode: 'auto',
            trainSubscriptionId: 296,
            resolutionStatus: 'resolved',
            status: 'cancelled',
          }),
        ]);

        renderWithMantine(await JourneysPage());

        const upcoming = region('Upcoming');
        expect(within(upcoming).getByRole('link', { name: /YRK to NCL/ })).toHaveAttribute(
          'href',
          `/journeys/${testPublicId(171)}`,
        );
        expect(within(upcoming).getByText('Needs a train picked')).toBeInTheDocument();
        expect(within(upcoming).getByText(byVisibleText(/GLD to WOK/))).toBeInTheDocument();

        const past = region('Past');
        expect(within(past).getByRole('link', { name: /KGX to EDB/ })).toHaveAttribute(
          'href',
          `/journeys/${testPublicId(170)}`,
        );
        expect(within(past).getByText('Part cancelled').closest('[data-state-badge]')).toHaveAttribute(
          'data-state-badge',
          'critical',
        );
        expect(within(past).getByText('Completed')).toBeInTheDocument();
        expect(within(past).getByText('3 min late')).toBeInTheDocument();
        expect(within(past).queryByText(byVisibleText(/GLD to WOK/))).toBeNull();
        expect(within(upcoming).queryByRole('link', { name: /KGX to EDB/ })).toBeNull();
        expect(screen.queryByRole('heading', { name: 'Finished' })).toBeNull();
      });

      it('puts Your reliability below Past', async () => {
        vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
          train({ id: 8, pinOriginCrs: 'GLD', pinDestinationCrs: 'WOK', journeyIds: [] }),
          train({ id: 7, status: 'completed', delayMinutes: 3, journeyIds: [] }),
        ]);

        renderWithMantine(await JourneysPage());

        const upcoming = screen.getByRole('heading', { name: 'Upcoming' });
        const reliability = screen.getByRole('heading', { name: 'Your reliability' });
        const past = screen.getByRole('heading', { name: 'Past' });
        expect(upcoming.compareDocumentPosition(past) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(past.compareDocumentPosition(reliability) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // Neither list holds it.
        expect(within(region('Upcoming')).queryByRole('heading', { name: 'Your reliability' })).toBeNull();
        expect(within(region('Past')).queryByRole('heading', { name: 'Your reliability' })).toBeNull();
      });

      describe('Delay Repay notice and row badges', () => {
        const claim = (
          journeyId: number,
          serviceDate: string,
          over: Partial<ReliabilityJourney> = {},
        ): ReliabilityJourney => ({
          ...RELIABILITY_JOURNEY_DEFAULTS,
          journeyId,
          journeyPublicId: testPublicId(journeyId),
          serviceDate,
          delayMinutes: 35,
          estimate: {
            ...DELAY_REPAY_ESTIMATE_DEFAULTS,
            scheme: 'DR30',
            bandMinutes: 30,
            percentage: 50,
            disclaimer: 'e',
          },
          ...over,
        });

        beforeEach(() => {
          vi.setSystemTime(new Date('2026-09-30T12:00:00Z'));
          vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
        });

        it('marks recent journeys that may qualify, with a notice directly under the Past heading', async () => {
          vi.mocked(api.getMyJourneys).mockResolvedValue([
            journey({ id: 301, serviceDate: '2026-09-20' }),
            journey({ id: 302, serviceDate: '2026-09-25' }),
          ]);
          vi.mocked(api.getMyReliability).mockResolvedValue({
            trains: [],
            journeys: [claim(301, '2026-09-20'), claim(302, '2026-09-25', { estimate: null, delayMinutes: 1 })],
          });

          renderWithMantine(await JourneysPage());

          const past = within(region('Past'));
          const note = past.getByRole('note');
          expect(note).toHaveTextContent('1 recent journey may qualify for Delay Repay');
          expect(past.getAllByText('May qualify for Delay Repay')).toHaveLength(1);
          const heading = past.getByRole('heading', { name: 'Past' });
          expect(heading.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        });

        it.each(ID_SHAPES)(
          'marks only the journey that may qualify when numeric ids are zeroed (%s)',
          async (_n, shape) => {
            vi.mocked(api.getMyJourneys).mockResolvedValue(
              shape([
                journey({ id: 305, serviceDate: '2026-09-20' }),
                journey({ id: 306, serviceDate: '2026-09-25' }),
                journey({ id: 307, serviceDate: '2026-09-26' }),
              ]),
            );
            vi.mocked(api.getMyReliability).mockResolvedValue(
              shape({
                trains: [],
                journeys: [
                  claim(305, '2026-09-20'),
                  claim(306, '2026-09-25', { estimate: null, delayMinutes: 1 }),
                  claim(307, '2026-09-26', { estimate: null, delayMinutes: 1 }),
                ],
              }),
            );

            renderWithMantine(await JourneysPage());

            expect(screen.getAllByText('May qualify for Delay Repay')).toHaveLength(1);
            expect(screen.getByRole('note')).toHaveTextContent('1 recent journey may qualify');
          },
        );

        it('labels a provisional estimate with its own badge, apart from the may-qualify one', async () => {
          vi.mocked(api.getMyJourneys).mockResolvedValue([
            journey({ id: 310, serviceDate: '2026-09-20' }),
            journey({ id: 311, serviceDate: '2026-09-25' }),
          ]);
          vi.mocked(api.getMyReliability).mockResolvedValue({
            trains: [],
            journeys: [claim(310, '2026-09-20'), claim(311, '2026-09-25', { provisional: true })],
          });

          renderWithMantine(await JourneysPage());

          // Text, not colour alone, tells the two apart.
          expect(screen.getAllByText('May qualify for Delay Repay')).toHaveLength(1);
          expect(screen.getAllByText('Provisional Delay Repay estimate')).toHaveLength(1);
          const note = screen.getByRole('note');
          expect(note).toHaveTextContent('1 recent journey may qualify for Delay Repay');
          expect(note).toHaveTextContent('Also 1 recent journey has a provisional estimate');
        });

        it('shows a provisional-only journey with its badge and no may-qualify claim', async () => {
          vi.mocked(api.getMyJourneys).mockResolvedValue([journey({ id: 312, serviceDate: '2026-09-25' })]);
          vi.mocked(api.getMyReliability).mockResolvedValue({
            trains: [],
            journeys: [claim(312, '2026-09-25', { provisional: true })],
          });

          renderWithMantine(await JourneysPage());

          expect(screen.getByText('Provisional Delay Repay estimate')).toBeInTheDocument();
          expect(screen.queryByText('May qualify for Delay Repay')).toBeNull();
          expect(screen.getByRole('note')).toHaveTextContent('1 recent journey has a provisional Delay Repay estimate');
          expect(screen.getByRole('note')).not.toHaveTextContent('may qualify');
        });

        it('counts 28 days from the service date and stops at 29', async () => {
          vi.mocked(api.getMyJourneys).mockResolvedValue([
            journey({ id: 303, serviceDate: '2026-09-02' }),
            journey({ id: 304, serviceDate: '2026-09-01' }),
          ]);
          vi.mocked(api.getMyReliability).mockResolvedValue({
            trains: [],
            journeys: [claim(303, '2026-09-02'), claim(304, '2026-09-01')],
          });

          renderWithMantine(await JourneysPage());

          expect(screen.getAllByText('May qualify for Delay Repay')).toHaveLength(1);
          expect(screen.getByRole('note')).toHaveTextContent('1 recent journey may qualify');
        });

        it('says "journeys" for several, and shows neither notice nor badge once none are recent', async () => {
          vi.mocked(api.getMyJourneys).mockResolvedValue([
            journey({ id: 305, serviceDate: '2026-09-20' }),
            journey({ id: 306, serviceDate: '2026-09-21' }),
          ]);
          vi.mocked(api.getMyReliability).mockResolvedValue({
            trains: [],
            journeys: [claim(305, '2026-09-20'), claim(306, '2026-09-21')],
          });
          const first = renderWithMantine(await JourneysPage());
          expect(screen.getByRole('note')).toHaveTextContent('2 recent journeys may qualify for Delay Repay');
          first.unmount();

          vi.setSystemTime(new Date('2026-12-30T12:00:00Z'));
          renderWithMantine(await JourneysPage());
          expect(screen.queryByRole('note')).toBeNull();
          expect(screen.queryByText('May qualify for Delay Repay')).toBeNull();
        });

        it('uses the London service date, not UTC', async () => {
          // 00:30 on 30 Sep in London (BST) is still 29 Sep in UTC.
          vi.setSystemTime(new Date('2026-09-29T23:30:00Z'));
          vi.mocked(api.getMyJourneys).mockResolvedValue([journey({ id: 307, serviceDate: '2026-09-01' })]);
          vi.mocked(api.getMyReliability).mockResolvedValue({ trains: [], journeys: [claim(307, '2026-09-01')] });
          renderWithMantine(await JourneysPage());
          // 29 days on in London: not marked.
          expect(screen.queryByRole('note')).toBeNull();
        });
      });

      it('still shows Upcoming, saying it is empty, when everything is past', async () => {
        vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
        vi.mocked(api.getMyJourneys).mockResolvedValue([journey({ id: 170, serviceDate: '2026-08-20' })]);

        renderWithMantine(await JourneysPage());

        expect(within(region('Upcoming')).getByText('No upcoming journeys.')).toBeInTheDocument();
        expect(within(region('Past')).getByRole('link', { name: /KGX to EDB/ })).toBeInTheDocument();
      });

      it('leaves Past out when nothing is over yet', async () => {
        vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
        vi.mocked(api.getMyJourneys).mockResolvedValue([journey()]);

        renderWithMantine(await JourneysPage());

        expect(screen.getByRole('heading', { name: 'Upcoming' })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Past' })).toBeNull();
        expect(screen.queryByText('No upcoming journeys.')).toBeNull();
      });

      it('counts a journey whose every leg has arrived as past, even on its own day', async () => {
        vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
        vi.mocked(api.getMyJourneys).mockResolvedValue([
          journey({ id: 180, originCrs: 'YRK', destinationCrs: 'NCL', serviceDate: '2026-08-31', status: 'en_route' }),
          journey({
            id: 181,
            serviceDate: '2026-08-31',
            legCount: 2,
            trainLegCount: 2,
            cancelledLegCount: 0,
            unmatchedLegCount: 0,
            finishedLegCount: 2,
            startedLegCount: 2,
            matchMode: 'auto',
            trainSubscriptionId: 296,
            resolutionStatus: 'resolved',
            status: 'completed',
          }),
        ]);

        renderWithMantine(await JourneysPage());

        expect(within(region('Upcoming')).getByRole('link', { name: /YRK to NCL/ })).toBeInTheDocument();
        expect(within(region('Past')).getByRole('link', { name: /KGX to EDB/ })).toHaveAttribute(
          'href',
          `/journeys/${testPublicId(181)}`,
        );
      });

      // The api orders by its own arrival rule, which a list row has no
      // times to repeat: a row it put after a later-starting one has been
      // travelled, whatever its last status said.
      it('reads the cut-off from the api order when a row has no times of its own', async () => {
        vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
        vi.mocked(api.getMyJourneys).mockResolvedValue([
          journey({ id: 190, originCrs: 'YRK', destinationCrs: 'NCL', serviceDate: '2026-09-01' }),
          // Today's, still "en route" (no arrival report yet), but after
          // tomorrow's in the api's order: the api has it as arrived.
          journey({
            id: 191,
            serviceDate: '2026-08-31',
            matchMode: 'auto',
            trainSubscriptionId: 296,
            resolutionStatus: 'resolved',
            status: 'en_route',
          }),
          // And everything after a past row is past.
          journey({
            id: 192,
            originCrs: 'PAD',
            destinationCrs: 'RDG',
            serviceDate: '2026-08-31',
            matchMode: 'auto',
            trainSubscriptionId: 297,
            resolutionStatus: 'resolved',
            status: 'en_route',
          }),
        ]);

        renderWithMantine(await JourneysPage());

        const upcoming = region('Upcoming');
        const past = region('Past');
        expect(within(upcoming).getByRole('link', { name: /YRK to NCL/ })).toBeInTheDocument();
        expect(within(past).getByRole('link', { name: /KGX to EDB/ })).toHaveAttribute(
          'href',
          `/journeys/${testPublicId(191)}`,
        );
        expect(within(past).getByRole('link', { name: /PAD to RDG/ })).toHaveAttribute(
          'href',
          `/journeys/${testPublicId(192)}`,
        );
      });

      it('keeps a journey that starts after today, and every row before it, upcoming', async () => {
        vi.mocked(api.getMyTrackedTrains).mockResolvedValue([]);
        vi.mocked(api.getMyJourneys).mockResolvedValue([
          // A trip whose first leg was yesterday and whose return is next
          // week: not over, so the api lists it first.
          journey({ id: 200, firstServiceDate: '2026-08-30', serviceDate: '2026-08-30', legCount: 2 }),
          journey({ id: 201, originCrs: 'YRK', destinationCrs: 'NCL', serviceDate: '2026-09-05' }),
        ]);

        renderWithMantine(await JourneysPage());

        const upcoming = region('Upcoming');
        expect(within(upcoming).getByRole('link', { name: /KGX to EDB/ })).toHaveAttribute(
          'href',
          `/journeys/${testPublicId(200)}`,
        );
        expect(within(upcoming).getByRole('link', { name: /YRK to NCL/ })).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Past' })).toBeNull();
      });

      // The api's own verdict, when it sends one (`travelled`): no
      // guessing from dates, so a train still running after midnight stays
      // upcoming, as on the home page.
      it("splits by the api's travelled when every row has it", async () => {
        vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
          // Yesterday's, still running: travelled false despite its past day.
          train({ id: 8, serviceDate: '2026-08-30', pinOriginCrs: 'GLD', journeyIds: [], travelled: false }),
          train({ id: 7, journeyIds: [], travelled: true }),
        ]);
        vi.mocked(api.getMyJourneys).mockResolvedValue([
          journey({ id: 210, originCrs: 'YRK', destinationCrs: 'NCL', serviceDate: '2026-08-30', travelled: false }),
          // Today's and still "en route", but the api has it as arrived.
          journey({
            id: 211,
            serviceDate: '2026-08-31',
            matchMode: 'auto',
            trainSubscriptionId: 296,
            resolutionStatus: 'resolved',
            status: 'en_route',
            travelled: true,
          }),
        ]);

        renderWithMantine(await JourneysPage());

        const upcoming = region('Upcoming');
        const past = region('Past');
        expect(within(upcoming).getByRole('link', { name: /YRK to NCL/ })).toHaveAttribute(
          'href',
          `/journeys/${testPublicId(210)}`,
        );
        expect(within(upcoming).getByText(byVisibleText(/GLD to WOK/))).toBeInTheDocument();
        expect(within(past).getByRole('link', { name: /KGX to EDB/ })).toHaveAttribute(
          'href',
          `/journeys/${testPublicId(211)}`,
        );
        expect(within(past).getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
      });

      it('places each shared train by its own status, among the caller’s own rows by departure', async () => {
        vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train({ journeyIds: [] })]);
        vi.mocked(api.getSharedGroupTrains).mockResolvedValue([
          sharedTrain({
            trainSubscriptionId: 60,
            serviceDate: '2026-08-20',
            pinOriginCrs: 'BTN',
            pinDestinationCrs: 'VIC',
          }),
          sharedTrain({ trainSubscriptionId: 61 }),
        ]);

        renderWithMantine(await JourneysPage());

        const upcoming = region('Upcoming');
        expect(within(upcoming).getByText(byVisibleText(/PAD to RDG/))).toBeInTheDocument();
        // The shared train leaves at 07:15, the caller's own at 18:32:
        // soonest first, so the shared one leads.
        const ownRow = within(upcoming).getByText(byVisibleText(/WAT to WOK/));
        const sharedRow = within(upcoming).getByText(byVisibleText(/PAD to RDG/));
        expect(sharedRow.compareDocumentPosition(ownRow) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(within(region('Past')).getByText(byVisibleText(/BTN to VIC/))).toBeInTheDocument();
      });
    });

    it("does not list a journey leg's own train a second time as a standalone tracked train", async () => {
      // The api names the train's journeys (`journeyIds`).
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train({ id: 295, journeyIds: [169] })]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([
        journey({
          matchMode: 'auto',
          trainSubscriptionId: 295,
          resolutionStatus: 'resolved',
          status: 'en_route',
          delayMinutes: 0,
        }),
      ]);

      renderWithMantine(await JourneysPage());

      // The journey row is the one that survives; the bare train row for
      // the same subscription is suppressed.
      expect(screen.getByRole('link', { name: /KGX to EDB/ })).toHaveAttribute(
        'href',
        `/journeys/${testPublicId(169)}`,
      );
      expect(screen.queryByText(byVisibleText(/WAT to WOK/))).not.toBeInTheDocument();
    });

    // The reported bug: legs 2 onward came back as standalone tracked
    // trains, because only the current leg's train was matched.
    it("folds every leg's train into its journey, not just the current leg's", async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
        train({ id: 295, journeyIds: [169] }),
        train({ id: 296, pinOriginCrs: 'YRK', pinDestinationCrs: 'NCL', journeyIds: [169] }),
        train({ id: 297, pinOriginCrs: 'NCL', pinDestinationCrs: 'EDB', journeyIds: [169] }),
        train({ id: 7, pinOriginCrs: 'PAD', pinDestinationCrs: 'RDG', journeyIds: [] }),
      ]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([journey({ matchMode: 'manual', trainSubscriptionId: 295 })]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByRole('link', { name: /KGX to EDB/ })).toHaveAttribute(
        'href',
        `/journeys/${testPublicId(169)}`,
      );
      expect(screen.queryByText(byVisibleText(/WAT to WOK/))).not.toBeInTheDocument();
      expect(screen.queryByText(byVisibleText(/YRK to NCL/))).not.toBeInTheDocument();
      expect(screen.queryByText(byVisibleText(/NCL to EDB/))).not.toBeInTheDocument();
      expect(screen.getByText(byVisibleText(/PAD to RDG/))).toBeInTheDocument();
    });

    it('lists a train whose journey is not on the page as a standalone row, rather than hiding it', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([
        train({ id: 296, journeyIds: [12], singleLegJourneyIds: [] }),
      ]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([journey()]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
      // Its menu knows that the journey keeps it.
      fireEvent.click(screen.getByRole('button', { name: /^More actions for/ }));
      fireEvent.click(await screen.findByRole('menuitem', { name: 'Stop tracking', hidden: true }));
      expect(await screen.findByText(/part of a journey, so it stays tracked there/)).toBeInTheDocument();
    });

    it('still lists tracked trains that belong to no journey', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train({ id: 7 })]);
      vi.mocked(api.getMyJourneys).mockResolvedValue([journey({ matchMode: 'auto', trainSubscriptionId: 295 })]);

      renderWithMantine(await JourneysPage());

      expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
    });

    it('survives a failing journeys fetch without losing the rest of the page', async () => {
      vi.mocked(api.getMyTrackedTrains).mockResolvedValue([train()]);
      vi.mocked(api.getMyJourneys).mockRejectedValue(new Error('API request failed: 500'));

      renderWithMantine(await JourneysPage());

      expect(screen.getByText(byVisibleText(/WAT to WOK/))).toBeInTheDocument();
      expect(within(screen.getByRole('region', { name: 'Upcoming' })).queryAllByRole('link', { name: /^KGX/ })).toEqual(
        [],
      );
    });
  });
});
