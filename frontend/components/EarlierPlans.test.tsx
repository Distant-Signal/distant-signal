import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { OperatorNamesProvider } from './OperatorNamesContext';
import { EarlierPlans } from './EarlierPlans';
import type { Revision, RevisionLeg } from '@/lib/types';
import { REVISION_LEG_DEFAULTS } from '@/test/apiDefaults';

const refreshMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: refreshMock }),
  usePathname: () => '/journeys/42',
  useSearchParams: () => new URLSearchParams(''),
}));

function revisionLeg(overrides: Partial<RevisionLeg> = {}): RevisionLeg {
  return {
    ...REVISION_LEG_DEFAULTS,
    position: 0,
    sourceLegId: 7,
    kind: 'train',
    trainUid: 'L1',
    serviceDate: '2026-09-17',
    atocCode: 'GR',
    originCrs: 'YRK',
    originName: 'York',
    destinationCrs: 'EDB',
    destinationName: 'Edinburgh',
    bookedDeparture: '2026-09-17T08:52:00Z',
    bookedArrival: '2026-09-17T11:19:00Z',
    transitMode: null,
    originPlace: null,
    destinationPlace: null,
    lineName: null,
    plannedDeparture: null,
    plannedArrival: null,
    fate: 'planned',
    ...overrides,
  };
}

function revision(overrides: Partial<Revision> = {}): Revision {
  return {
    revisionNo: 1,
    createdAt: '2026-09-16T18:00:00Z',
    reason: 'booked',
    cause: null,
    fault: null,
    breakId: null,
    breakPublicId: null,
    actor: 'owner',
    isCompensationBaseline: true,
    canRevert: false,
    legs: [revisionLeg()],
    ...overrides,
  };
}

const revisions: Revision[] = [
  revision({
    revisionNo: 3,
    reason: 'replace',
    legs: [revisionLeg({ trainUid: 'L3', bookedDeparture: '2026-09-17T09:04:00Z' })],
  }),
  revision({
    revisionNo: 2,
    reason: 'replace',
    canRevert: true,
    legs: [revisionLeg({ trainUid: 'L2', bookedDeparture: '2026-09-17T08:58:00Z', fate: 'not_used' })],
  }),
  revision({ revisionNo: 1, legs: [revisionLeg({ fate: 'cancelled' }), revisionLeg({ position: 1, fate: 'missed' })] }),
];

let fetchMock: Mock<typeof fetch>;

beforeEach(() => {
  refreshMock.mockReset();
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/Journeys/42/revisions') return new Response(JSON.stringify({ revisions }), { status: 200 });
    if (url === '/api/Journeys/42/revisions/2/revert' && init?.method === 'POST') {
      return new Response(JSON.stringify({ journeyId: 42, revisionNo: 4, newLegIds: [9], undoRevisionNo: 3 }));
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('EarlierPlans', () => {
  it('renders nothing with only the booked plan', () => {
    renderWithMantine(<EarlierPlans journeyId="42" revisionCount={1} />);
    expect(screen.queryByText(/Earlier plans/)).not.toBeInTheDocument();
  });

  it('loads the earlier plans only when opened, with their fates', async () => {
    renderWithMantine(
      <OperatorNamesProvider names={{ GR: 'London North Eastern Railway' }}>
        <EarlierPlans journeyId="42" revisionCount={3} />
      </OperatorNamesProvider>,
    );
    const toggle = screen.getByRole('button', { name: 'Earlier plans (2)' });
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(toggle);

    const booked = (await screen.findByText('Booked plan')).closest('[data-revision]') as HTMLElement;
    expect(within(booked).getByText('Booked')).toBeInTheDocument();
    expect(within(booked).getByText('Cancelled')).toBeInTheDocument();
    expect(within(booked).getByText('Missed')).toBeInTheDocument();
    expect(within(booked).queryByRole('button', { name: 'Go back to this plan' })).not.toBeInTheDocument();

    // The current plan (the newest) is the page itself, not an earlier one.
    expect(screen.queryByText(/^10:04 York to Edinburgh/)).not.toBeInTheDocument();
    // Each train says who ran it, name and code.
    const changed = screen
      .getByText('09:58 York to Edinburgh, London North Eastern Railway (GR)')
      .closest('[data-revision]') as HTMLElement;
    expect(within(changed).getByText('Not used')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('goes back to an earlier plan', async () => {
    renderWithMantine(<EarlierPlans journeyId="42" revisionCount={3} />);
    fireEvent.click(screen.getByRole('button', { name: 'Earlier plans (2)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Go back to this plan' }));
    await vi.waitFor(() => expect(refreshMock).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/Journeys/42/revisions/2/revert',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('says the plan is back, with focus, and no longer offers it', async () => {
    const plan = (revisionNo: number, trainUid: string) =>
      revision({ revisionNo, canRevert: true, legs: [revisionLeg({ trainUid })] });
    let now = [plan(3, 'L3'), plan(2, 'L2'), plan(1, 'L1')];
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const back = /revisions\/(\d)\/revert$/.exec(String(input));
      if (!back) return new Response(JSON.stringify({ revisions: now }));
      const revisionNo = now.length + 1;
      now = [plan(revisionNo, `L${back[1]}`), ...now];
      return new Response(JSON.stringify({ revisionNo, newLegIds: [9] }));
    });
    renderWithMantine(<EarlierPlans journeyId="42" revisionCount={3} />);
    fireEvent.click(screen.getByRole('button', { name: 'Earlier plans (2)' }));
    const card = (no: number) => document.querySelector<HTMLElement>(`[data-revision="${no}"]`)!;
    const goBack = (no: number) => within(card(no)).queryByRole('button', { name: 'Go back to this plan' });
    await screen.findAllByRole('button', { name: 'Go back to this plan' });
    fireEvent.click(goBack(2)!);
    const said = await screen.findByRole('group', { name: 'Your earlier plan is back.' });
    expect(said).toHaveFocus();
    // The plan just left has joined the list, and can be gone back to.
    await vi.waitFor(() => expect(goBack(3)).toBeEnabled());
    expect(goBack(2)).toBeNull();

    // Then to another, and this one is offered again.
    await vi.waitFor(() => expect(goBack(1)).toBeEnabled());
    fireEvent.click(goBack(1)!);
    await vi.waitFor(() => expect(goBack(1)).toBeNull());
    expect(await screen.findByRole('group', { name: 'Your earlier plan is back.' })).toHaveFocus();
    await vi.waitFor(() => expect(goBack(2)).toBeEnabled());
  });

  describe('when the journey changes', () => {
    const plan = (revisionNo: number, trainUid: string) =>
      revision({ revisionNo, canRevert: true, legs: [revisionLeg({ trainUid })] });
    const said = () => screen.queryByRole('group', { name: 'Your earlier plan is back.' });
    const toggle = () => fireEvent.click(screen.getByRole('button', { name: /^Earlier plans/ }));
    const offered = () =>
      screen
        .queryAllByRole('button', { name: 'Go back to this plan' })
        .map((button) => button.closest('[data-revision]')?.getAttribute('data-revision'));
    let now: Revision[];
    let setCount: (count: number) => void;

    function Page() {
      const [count, set] = useState(3);
      setCount = set;
      return <EarlierPlans journeyId="42" revisionCount={count} />;
    }

    /** The page after a change made anywhere but in this list. */
    const change = (trainUid: string) => {
      now = [plan(now.length + 1, trainUid), ...now];
      act(() => setCount(now.length));
    };

    /** Goes back to plan 2, which makes plan 4. */
    async function goBack() {
      renderWithMantine(<Page />);
      toggle();
      await vi.waitFor(() => expect(offered()).toEqual(['2', '1']));
      fireEvent.click(document.querySelector('[data-revision="2"] button')!);
      await vi.waitFor(() => expect(said()).toHaveFocus());
      act(() => setCount(4));
      expect(offered()).toEqual(['3', '1']);
    }

    beforeEach(() => {
      now = [plan(3, 'L3'), plan(2, 'L2'), plan(1, 'L1')];
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        const back = /revisions\/(\d)\/revert$/.exec(String(input));
        if (!back) return new Response(JSON.stringify({ revisions: now }));
        now = [plan(now.length + 1, `L${back[1]}`), ...now];
        return new Response(JSON.stringify({ revisionNo: now.length, newLegIds: [9] }));
      });
    });

    it('keeps the message, and reads nothing more, as the page shows the plan gone back to', async () => {
      await goBack();
      expect(said()).toBeInTheDocument();
      // The first read, the going back and the read after it.
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('reads the plans again and says nothing is back', async () => {
      await goBack();
      change('L9');
      expect(said()).toBeNull();
      await vi.waitFor(() => expect(offered()).toEqual(['4', '3', '2', '1']));
      expect(said()).toBeNull();
    });

    it('reads them on the next opening when it is closed', async () => {
      await goBack();
      toggle();
      const before = fetchMock.mock.calls.length;
      change('L9');
      expect(fetchMock).toHaveBeenCalledTimes(before);
      toggle();
      await vi.waitFor(() => expect(offered()).toEqual(['4', '3', '2', '1']));
      expect(said()).toBeNull();
    });

    it('ignores an older read that answers last', async () => {
      const answers: (() => void)[] = [];
      fetchMock.mockImplementation(() => {
        const body = JSON.stringify({ revisions: now });
        return new Promise((resolve) => answers.push(() => resolve(new Response(body))));
      });
      renderWithMantine(<Page />);
      toggle();
      change('L9');
      expect(answers).toHaveLength(2);
      await act(async () => answers[1]!());
      await vi.waitFor(() => expect(offered()).toEqual(['3', '2', '1']));
      await act(async () => answers[0]!());
      expect(offered()).toEqual(['3', '2', '1']);
    });

    it.each(['wheel', 'touchmove', 'pointerdown', 'keydown'])('stops keeping it in view on a %s', async (move) => {
      const grown: (() => void)[] = [];
      vi.stubGlobal(
        'ResizeObserver',
        class {
          readonly callback: () => void;
          constructor(callback: () => void) {
            this.callback = callback;
          }
          observe(target: Element) {
            if (target === document.body) grown.push(this.callback);
          }
          disconnect() {
            const at = grown.indexOf(this.callback);
            if (at !== -1) grown.splice(at, 1);
          }
        },
      );
      const scroll = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(() => {});
      try {
        await goBack();
        scroll.mockClear();
        grown.forEach((callback) => callback());
        expect(scroll).toHaveBeenCalledTimes(1);
        fireEvent(document.body, new Event(move, { bubbles: true }));
        expect(grown).toHaveLength(0);
      } finally {
        scroll.mockRestore();
      }
    });
  });

  it('never offers the plan the journey has now', async () => {
    const same = [revisionLeg({ trainUid: 'L9' })];
    const plans = [
      revision({ revisionNo: 3, reason: 'revert', legs: same }),
      revision({ revisionNo: 2, canRevert: true }),
      revision({ revisionNo: 1, canRevert: true, legs: same }),
    ];
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ revisions: plans })));
    renderWithMantine(<EarlierPlans journeyId="42" revisionCount={3} />);
    fireEvent.click(screen.getByRole('button', { name: 'Earlier plans (2)' }));
    const offered = await screen.findAllByRole('button', { name: 'Go back to this plan' });
    expect(offered.map((button) => button.closest('[data-revision]')?.getAttribute('data-revision'))).toEqual(['2']);
  });

  it('says when it could not go back', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/revisions')) return new Response(JSON.stringify({ revisions }), { status: 200 });
      return new Response('revision_gone', { status: 409 });
    });
    renderWithMantine(<EarlierPlans journeyId="42" revisionCount={3} />);
    fireEvent.click(screen.getByRole('button', { name: 'Earlier plans (2)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Go back to this plan' }));
    expect(
      await screen.findByText("Couldn't go back to this plan. It changed in the meantime. Reload and try again."),
    ).toBeInTheDocument();
  });

  it('says when it could not load them', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 500 }));
    renderWithMantine(<EarlierPlans journeyId="42" revisionCount={2} />);
    fireEvent.click(screen.getByRole('button', { name: 'Earlier plans (1)' }));
    expect(await screen.findByText("Couldn't load earlier plans. Try again.")).toBeInTheDocument();
  });
});
