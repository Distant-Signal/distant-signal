import { useState, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { testBreakId, testLegId, testPublicId } from '@/test/apiDefaults';
import { breakResponse, suggestionSet } from '@/test/replanFixtures';
import { trainLeg } from '@/test/journeyFixtures';
import type { JourneyDetail } from '@/lib/types';
import { saveRegularJourneyDraft } from '@/lib/regularJourneys';
import { AddJourneyLegButton } from './AddJourneyLegButton';
import { AlternativesSheet } from './AlternativesSheet';
import { EarlierPlans } from './EarlierPlans';
import { RegularJourneyForm } from './RegularJourneyForm';
import { SaveAsTemplateButton } from './SaveAsTemplateButton';
import { TrackThisTrainButton } from './TrackThisTrainButton';
import { TrackTrainForm } from './TrackTrainForm';
import { UntrackedLegStartForm } from './UntrackedLegStartForm';

// Each way of saving, sent again after a lost answer (`postSave`): with the
// same key, so that nothing is saved twice, and with a new one once answered.
// The plan page and "Track this journey again" have their own tests.

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/journeys/42',
  useSearchParams: () => new URLSearchParams(''),
}));

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const button = (name: string | RegExp) => screen.findByRole('button', { name });
const press = async (name: string | RegExp) => {
  fireEvent.click(await button(name));
};

interface Case {
  name: string;
  path: string;
  element: () => ReactElement;
  /** Fills in what the form needs. */
  prepare?: () => Promise<void>;
  save: string | RegExp;
  /** What the page asks for besides. */
  reads?: Record<string, unknown>;
}

const WOK: [string, string] = ['WOK', 'Woking'];
const WAT: [string, string] = ['WAT', 'London Waterloo'];
const FIRST_LEG = trainLeg(1, WOK, WAT, '2099-09-07T07:00:00Z', '2099-09-07T07:30:00Z');

const TIMES = { origin: 'WOK', destination: 'WAT' };

const CASES: Case[] = [
  {
    name: 'Track this train',
    path: '/api/Journeys',
    element: () => <TrackThisTrainButton uid="C11052" date="2099-09-07" />,
    save: 'Track this train',
  },
  {
    name: 'the train form',
    path: '/api/Journeys',
    element: () => <TrackTrainForm initialOrigin={TIMES.origin} initialDestination={TIMES.destination} />,
    save: 'Track this train',
  },
  {
    name: 'a time window',
    path: '/api/Journeys',
    element: () => (
      <TrackTrainForm
        initialMode="window"
        initialOrigin={TIMES.origin}
        initialDestination={TIMES.destination}
        initialDepartAfter="08:00"
        initialDepartBefore="09:00"
      />
    ),
    save: 'Search for a train',
  },
  {
    name: 'a first leg by Tube, bus or walk',
    path: '/api/Journeys',
    element: () => <UntrackedLegStartForm onCreated={() => undefined} />,
    prepare: async () => {
      fireEvent.change(screen.getByLabelText('Leaves'), { target: { value: '09:00' } });
      fireEvent.change(screen.getByLabelText('Arrives'), { target: { value: '09:20' } });
    },
    save: 'Start journey',
  },
  {
    name: 'Add a leg',
    path: '/api/Journeys/42/legs',
    element: () => <AddJourneyLegButton journeyId="42" priorDestinationCrs="WAT" />,
    prepare: async () => {
      await press('Add a leg');
      fireEvent.click(await screen.findByRole('radio', { name: 'I know the train' }));
      fireEvent.change(await screen.findByLabelText('Train UID'), { target: { value: 'C11052' } });
    },
    save: 'Add leg',
  },
  {
    name: 'Make this a regular journey',
    path: '/api/JourneyTemplates',
    element: () => <SaveAsTemplateButton journeyId="42" legs={[]} />,
    prepare: () => press('Make this a regular journey'),
    save: 'Save regular journey',
  },
  {
    name: 'a new regular journey',
    path: '/api/JourneyTemplates',
    element: () => {
      saveRegularJourneyDraft({
        originCrs: 'WOK',
        destinationCrs: 'WAT',
        target: { kind: 'depart_after', time: '07:45', dayOffset: 0 },
        planOptions: {},
        usualItinerary: {
          legs: [
            {
              kind: 'train',
              trainUid: 'W12345',
              originCrs: 'WOK',
              destinationCrs: 'WAT',
              departs: '07:48',
              departsDayOffset: 0,
              arrivesDayOffset: 0,
            },
          ],
        },
        usualSummary: '07:48 Woking to London Waterloo',
      });
      return <RegularJourneyForm />;
    },
    save: 'Save regular journey',
    reads: {
      '/api/preferences': { bankHolidayDivision: 'england-and-wales' },
      '/api/JourneyTemplates/preview-dates': { nextDate: '2099-01-05', upcomingDates: [] },
    },
  },
  {
    name: 'taking another train at a break',
    path: '/api/Journeys/42/replan/accept',
    element: () => (
      <AlternativesSheet
        journeyId="42"
        mode={{ kind: 'break', breakId: testBreakId(5) }}
        opened
        onClose={() => undefined}
        fallbackTitle="Connection missed"
      />
    ),
    save: /^Take this one: 10:04/,
    reads: { '/api/Journeys/42/breaks/current': breakResponse() },
  },
  {
    name: 'taking another train by choice',
    path: `/api/Journeys/42/legs/${testLegId(7)}/replace`,
    element: () => (
      <AlternativesSheet
        journeyId="42"
        mode={{ kind: 'alternatives', legId: testLegId(7), cause: 'choice' }}
        opened
        onClose={() => undefined}
        fallbackTitle="Other trains"
      />
    ),
    save: /^Take this one: 10:04/,
    reads: { [`/api/Journeys/42/legs/${testLegId(7)}/alternatives?cause=choice`]: suggestionSet() },
  },
];

describe('a save sent again after a lost answer', () => {
  beforeEach(() => window.sessionStorage.clear());
  afterEach(() => vi.unstubAllGlobals());

  it.each(CASES)('keeps its key: $name', async ({ path, element, prepare, save, reads = {} }) => {
    let answers = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === path && init?.method === 'POST') {
        answers += 1;
        if (answers === 1) throw new TypeError('Failed to fetch');
        return json({
          journeyPublicId: testPublicId(99),
          templateId: 5,
          newLegIds: [11],
          newLegPublicIds: [testLegId(11)],
          undoRevisionNo: null,
        });
      }
      // Taking another train again asks whether the journey still has it.
      if (url === '/api/Journeys/42') return json({ legs: [{ publicId: testLegId(11) }] });
      return json(reads[url] ?? []);
    });
    vi.stubGlobal('fetch', fetchMock);
    const sent = () =>
      fetchMock.mock.calls
        .filter(([url, init]) => url === path && init?.method === 'POST')
        .map(([, init]) => ({
          key: (init?.headers as Record<string, string>)['Idempotency-Key'],
          body: init?.body,
        }));
    renderWithMantine(element());
    await prepare?.();
    await waitFor(async () => expect(await button(save)).toBeEnabled());
    await press(save);
    await waitFor(() => expect(sent()).toHaveLength(1));
    await screen.findByText(/^Couldn't .* Try again\.$/);
    await press(save);
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[0]?.key).toMatch(/^\S{8,}$/);
    expect(sent()[1]).toEqual(sent()[0]);
  });

  /** Saves a journey as a regular one, the answer lost, and again once the
   * page has it with `legs`. */
  async function regularTwice(legs: JourneyDetail['legs']) {
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);
    function Page() {
      const [shown, setShown] = useState([FIRST_LEG]);
      return (
        <>
          <button onClick={() => setShown(legs)}>Refresh</button>
          <SaveAsTemplateButton journeyId="42" legs={shown} />
        </>
      );
    }
    renderWithMantine(<Page />);
    await press('Make this a regular journey');
    await press('Save regular journey');
    await screen.findByText(/^Couldn't .* Try again\.$/);
    fireEvent.click(screen.getByText('Refresh'));
    await press('Save regular journey');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    return fetchMock.mock.calls.map(([, init]) => (init?.headers as Record<string, string>)['Idempotency-Key']);
  }

  it('has a new key for a regular journey once the journey has a leg more', async () => {
    const [first, second] = await regularTwice([FIRST_LEG, { ...FIRST_LEG, id: 2, publicId: testLegId(2) }]);
    expect(second).not.toBe(first);
  });

  it('keeps it when only its train has moved on', async () => {
    const running = trainLeg(1, WOK, WAT, '2099-09-07T07:00:00Z', '2099-09-07T07:30:00Z', { status: 'en_route' });
    const [first, second] = await regularTwice([running]);
    expect(second).toBe(first);
  });

  const REVERT = '/api/Journeys/42/revisions/3/revert';
  const UNDOS = [
    {
      name: 'Undo',
      element: CASES.find(({ name }) => name === 'taking another train by choice')?.element(),
      prepare: () => press(/^Take this one: 10:04/),
      button: 'Undo',
      changed: 'This journey has changed since you first tried that. Close this to see it as it is now.',
    },
    {
      name: 'Go back to this plan',
      element: <EarlierPlans journeyId="42" revisionCount={2} />,
      prepare: () => press('Earlier plans (1)'),
      button: 'Go back to this plan',
      changed: "This journey has changed since you first tried that. It's shown above as it is now.",
    },
  ];

  const plan = (revisionNo: number, ...trains: string[]) => ({
    revisionNo,
    reason: 'booked',
    createdAt: '2026-09-17T08:00:00Z',
    canRevert: true,
    legs: trains.map((trainUid, position) => ({ position, kind: 'train', trainUid, serviceDate: '2026-09-17' })),
  });

  /** Presses an undo to plan 3 twice, its first answer lost. It made plan 5,
   * by taking a leg off the end, so its answer names no new leg. The
   * journey's plans then start with `since`. */
  async function undoTwice(
    { element, prepare, button: name }: (typeof UNDOS)[number],
    ...since: ReturnType<typeof plan>[]
  ) {
    const keys: (string | undefined)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === REVERT) {
          keys.push((init?.headers as Record<string, string>)['Idempotency-Key']);
          if (keys.length === 1) throw new TypeError('Failed to fetch');
          return json({ revisionNo: 5, newLegIds: [], newLegPublicIds: [], undoRevisionNo: null });
        }
        if (url === '/api/Journeys/42') return json({ legs: [{ publicId: testLegId(1) }] });
        if (url.endsWith('/replace')) {
          return json({ newLegIds: [11], newLegPublicIds: [testLegId(11)], undoRevisionNo: 3 });
        }
        if (url.endsWith('/revisions')) {
          const before = [plan(4, 'W1', 'W2'), plan(3, 'W1')];
          return json({ revisions: keys.length > 0 ? [...since, plan(5, 'W1'), ...before] : before });
        }
        return json(suggestionSet());
      }),
    );
    renderWithMantine(element);
    await prepare();
    await press(name);
    await screen.findByText(/^Couldn't (undo this change|go back to this plan)\. Try again\.$/);
    await press(name);
    await waitFor(() => expect(keys).toHaveLength(2));
    expect(keys[0]).toMatch(/^\S{8,}$/);
    expect(keys[1]).toBe(keys[0]);
  }

  it.each(UNDOS)('$name keeps its key, and is done when the journey has that plan', async (undo) => {
    router.refresh.mockClear();
    await undoTwice(undo);
    expect(await screen.findByText('Your earlier plan is back.')).toBeInTheDocument();
    if (undo.name !== 'Undo') await waitFor(() => expect(router.refresh).toHaveBeenCalled());
    expect(screen.queryByText(undo.changed)).not.toBeInTheDocument();
  });

  it.each(UNDOS)('$name says so when the journey was changed in between', async (undo) => {
    await undoTwice(undo, plan(6, 'W1', 'W3'));
    expect(await screen.findByText(undo.changed)).toBeInTheDocument();
    expect(screen.queryByText('Your earlier plan is back.')).not.toBeInTheDocument();
  });

  // As a new plan, or, before the journey starts, in the one plan rewritten.
  it.each([
    ['a new plan', 2, [plan(3, 'W3'), plan(2, 'W2'), plan(1, 'W1')]],
    ['the plan rewritten', 1, [plan(1, 'W3')]],
  ])('says so when a train taken again has been changed since: %s', async (_, revisionNo, revisions) => {
    let tries = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/revisions')) return json({ revisions });
        if (url === '/api/Journeys/42') return json({ legs: [{ publicId: testLegId(12) }] });
        if (!url.endsWith('/replace')) return json(suggestionSet());
        tries += 1;
        if (tries === 1) throw new TypeError('Failed to fetch');
        return json({ revisionNo, newLegIds: [11], newLegPublicIds: [testLegId(11)], undoRevisionNo: 1 });
      }),
    );
    renderWithMantine(CASES.find(({ name }) => name === 'taking another train by choice')?.element());
    await press(/^Take this one: 10:04/);
    await screen.findByText(/^Couldn't .* Try again\.$/);
    await press(/^Take this one: 10:04/);
    expect(await screen.findByText(/^This journey has changed since you first tried that\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
  });
});
