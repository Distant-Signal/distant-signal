import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { JourneyDetailView } from './JourneyDetailView';
import { journeyDetail, trainLeg, untrackedLeg } from '@/test/journeyFixtures';
import type { JourneyDetail, JourneyRepeat, RegularPlanOption, TrackedTrainState } from '@/lib/types';

/* "Track this journey again" and "Move this journey" on the journey page. */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/journeys/42',
  useSearchParams: () => new URLSearchParams(''),
}));

const KGX: [string, string] = ['KGX', 'London Kings Cross'];
const YRK: [string, string] = ['YRK', 'York'];

function journey(overrides: Partial<JourneyDetail> = {}): JourneyDetail {
  return {
    ...journeyDetail(42, [trainLeg(1, KGX, YRK, '2026-09-17T07:00:00Z', '2026-09-17T09:00:00Z')]),
    ...overrides,
  };
}

const view = (detail: JourneyDetail, at: string) => (
  <JourneyDetailView journey={detail} fetchedAt={at} origin="https://example.test" viaShareLink={false} />
);
const renderView = (detail: JourneyDetail, at: string) => renderWithMantine(view(detail, at));

/** The page as each refresh renders it. */
function Refreshing({ pages }: { pages: ReactNode[] }) {
  const [shown, setShown] = useState(0);
  return (
    <>
      <button onClick={() => setShown(shown + 1)}>Refresh</button>
      {pages[shown]}
    </>
  );
}

/** Opens the owner's actions menu and reads its items. `hidden`: jsdom
 * measures everything 0x0, so floating-ui hides the dropdown. */
async function ownerActions(): Promise<string[]> {
  fireEvent.click(screen.getByRole('button', { name: 'More actions for this journey' }));
  const items = await screen.findAllByRole('menuitem', { hidden: true });
  return items.map((item) => item.textContent);
}

describe('JourneyDetailView track again and move', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-17T05:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('offers the owner both before the journey starts', async () => {
    renderView(journey(), '2026-09-17T05:00:00Z');
    expect(await ownerActions()).toEqual(expect.arrayContaining(['Move this journey', 'Track this journey again']));
  });

  it('offers both for a journey of only Tube rides, until it starts', async () => {
    const tube = untrackedLeg(1, 'Waterloo', 'Bond Street', '2026-09-17T07:00:00Z', '2026-09-17T07:10:00Z', {
      transitNetwork: 'tfl',
      originStopId: '940GZZLUWLO',
      destinationStopId: '940GZZLUBND',
    });
    const { unmount } = renderView(journey({ legs: [tube] }), '2026-09-17T06:59:00Z');
    expect(await ownerActions()).toEqual(expect.arrayContaining(['Move this journey', 'Save this journey again']));
    unmount();
    renderView(journey({ legs: [tube] }), '2026-09-17T07:00:00Z');
    const started = await ownerActions();
    expect(started).not.toContain('Move this journey');
    expect(started).toContain('Save this journey again');
  });

  it('stops offering a move once the journey has started', async () => {
    vi.setSystemTime(new Date('2026-09-18T05:00:00Z'));
    renderView(journey(), '2026-09-18T05:00:00Z');
    const actions = await ownerActions();
    expect(actions).not.toContain('Move this journey');
    expect(actions).toContain('Track this journey again');
  });

  // Its answer lost, a move can still have happened: the page then refreshes
  // to the new plan, on another day or past the time to move it.
  it('keeps the move open, as it was, when the page refreshes', async () => {
    const option = {
      departure: '2026-09-18T07:00:00Z',
      arrival: '2026-09-18T09:00:00Z',
      changeCount: 0,
      legs: [
        {
          kind: 'train',
          trainUid: 'W00001',
          serviceDate: '2026-09-18',
          originCrs: 'KGX',
          originName: 'London Kings Cross',
          destinationCrs: 'YRK',
          destinationName: 'York',
          departure: '2026-09-18T07:00:00Z',
          arrival: '2026-09-18T09:00:00Z',
          operator: null,
          operatorName: null,
        },
      ],
    } satisfies RegularPlanOption;
    const plan: JourneyRepeat = {
      status: 'planned',
      unsupported: null,
      date: '2026-09-18',
      time: '08:00',
      originalTime: '08:00',
      reason: 'usual',
      choice: option,
      alternatives: [],
      via: [],
      missing: [],
      changeLimit: null,
      search: null,
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
      if (String(input).endsWith('/move')) throw new TypeError('Failed to fetch');
      return new Response(JSON.stringify(String(input).includes('/repeat') ? plan : []));
    });
    vi.stubGlobal('fetch', fetchMock);
    const moveKeys = () =>
      fetchMock.mock.calls
        .filter(([url]) => String(url).endsWith('/move'))
        .map(([, init]) => (init?.headers as Record<string, string>)['Idempotency-Key']);
    const plans = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/repeat')).length;
    const moved = (state?: Partial<TrackedTrainState>) =>
      journeyDetail(42, [
        trainLeg(1, KGX, YRK, '2026-09-18T07:00:00Z', '2026-09-18T09:00:00Z', { trainUid: 'W00001', ...state }),
      ]);
    const withLegAdded = journeyDetail(42, [
      ...moved().legs,
      trainLeg(2, YRK, KGX, '2026-09-18T15:00:00Z', '2026-09-18T17:00:00Z'),
    ]);
    renderWithMantine(
      <Refreshing
        pages={[
          view(journey(), '2026-09-17T05:00:00Z'),
          view(moved(), '2026-09-17T05:01:00Z'),
          view(moved({ status: 'en_route' }), '2026-09-17T05:02:00Z'),
          view(withLegAdded, '2026-09-17T05:03:00Z'),
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More actions for this journey' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move this journey', hidden: true }));
    fireEvent.click(await screen.findByRole('button', { name: /^Move to these trains/ }));
    expect(await screen.findByText("Couldn't move this journey. Try again.")).toBeInTheDocument();
    for (let refreshes = 0; refreshes < 2; refreshes += 1) {
      fireEvent.click(screen.getByText('Refresh'));
      expect(screen.getByText("Couldn't move this journey. Try again.")).toBeInTheDocument();
    }
    expect(plans()).toBe(1);

    // Then changed again, by nothing done here.
    fireEvent.click(screen.getByText('Refresh'));
    expect(
      screen.getByText('This journey has changed since we found these trains. Find trains again before you move it.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Move to these trains/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Move to these trains/ }));
    await waitFor(() => expect(moveKeys()).toHaveLength(2));
    expect(moveKeys()[1]).not.toBe(moveKeys()[0]);
    vi.unstubAllGlobals();
  });

  // The first move happens with its answer lost, and the page shows it before
  // or after the second is refused; or a ride is changed elsewhere.
  it.each(['before', 'after', 'elsewhere'] as const)('a second move that fails says so (%s)', async (when) => {
    const at = (hour: string) => `2026-09-18T${hour}:00:00Z`;
    const option = (uid: string, from: string, to: string): RegularPlanOption => ({
      departure: at(from),
      arrival: at(to),
      changeCount: 0,
      legs: [
        {
          kind: 'train',
          trainUid: uid,
          serviceDate: '2026-09-18',
          originCrs: 'KGX',
          originName: 'London Kings Cross',
          destinationCrs: 'YRK',
          destinationName: 'York',
          departure: at(from),
          arrival: at(to),
          operator: null,
          operatorName: null,
        },
      ],
    });
    const plan: JourneyRepeat = {
      status: 'planned',
      unsupported: null,
      date: '2026-09-18',
      time: '08:00',
      originalTime: '08:00',
      reason: 'usual',
      choice: option('W00001', '07', '09'),
      alternatives: [option('W00002', '10', '12')],
      via: [],
      missing: [],
      changeLimit: null,
      search: null,
    };
    let moves = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/move')) {
          moves += 1;
          if (moves === 1) throw new TypeError('Failed to fetch');
          return new Response('', { status: 503 });
        }
        return new Response(JSON.stringify(String(input).includes('/repeat') ? plan : []));
      }),
    );
    const ride = (overrides = {}) => untrackedLeg(2, 'York', 'Home', at('09'), at('10'), overrides);
    const first = trainLeg(1, KGX, YRK, at('07'), at('09'), { trainUid: 'W00001' });
    const now = when === 'elsewhere' ? [...journey().legs, ride({ lineName: 'Jubilee line' })] : [first];
    renderWithMantine(
      <Refreshing
        pages={[
          view(when === 'elsewhere' ? journey({ legs: [...journey().legs, ride()] }) : journey(), at('05')),
          view(journeyDetail(42, now), at('05')),
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'More actions for this journey' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Move this journey', hidden: true }));
    const buttons = () => screen.findAllByRole('button', { name: /^Move to these trains/ });
    fireEvent.click((await buttons())[0]!);
    const failed = "Couldn't move this journey. Try again.";
    expect(await screen.findByText(failed)).toBeInTheDocument();
    const changed = /^This journey has changed since/;
    if (when !== 'after') fireEvent.click(screen.getByText('Refresh'));
    if (when === 'elsewhere') {
      expect(screen.getByText(changed)).toBeInTheDocument();
    } else {
      fireEvent.click((await buttons())[1]!);
      await waitFor(() => expect(moves).toBe(2));
      expect(await screen.findByText(failed)).toBeInTheDocument();
      if (when === 'after') fireEvent.click(screen.getByText('Refresh'));
      expect(screen.getByText(failed)).toBeInTheDocument();
      expect(screen.queryByText(changed)).not.toBeInTheDocument();
    }
    vi.unstubAllGlobals();
  });

  it('never offers a move to someone who is not the owner', () => {
    renderView(journey({ isOwner: false }), '2026-09-17T05:00:00Z');
    expect(screen.queryByRole('button', { name: 'More actions for this journey' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Track this journey again' })).toBeInTheDocument();
  });
});
