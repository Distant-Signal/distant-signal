import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { RepeatJourneyDialog } from './RepeatJourneyDialog';
import type { JourneyRepeat, RegularPlanOption } from '@/lib/types';
import { testLegId, testPublicId } from '@/test/apiDefaults';

const pushMock = vi.fn();
const refreshMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
  usePathname: () => '/journeys/9',
  useSearchParams: () => new URLSearchParams(''),
}));

/** A bus to Woking 20 minutes before the train, then the train to London
 * Waterloo; UTC times (BST is +1). */
function option(uid: string, departs: string, arrives: string): RegularPlanOption {
  const at = (time: string, minutes = 0) =>
    new Date(Date.parse(`2099-08-05T${time}:00Z`) + minutes * 60_000).toISOString().replace('.000Z', 'Z');
  return {
    departure: at(departs, -20),
    arrival: at(arrives),
    changeCount: 0,
    legs: [
      {
        kind: 'untracked',
        transitMode: 'bus',
        originName: 'Home',
        destinationName: 'Woking',
        lineName: null,
        originStopId: null,
        destinationStopId: null,
        plannedDeparture: at(departs, -20),
        plannedArrival: at(departs, -5),
      },
      {
        kind: 'train',
        trainUid: uid,
        serviceDate: '2099-08-05',
        originCrs: 'WOK',
        originName: 'Woking',
        destinationCrs: 'WAT',
        destinationName: 'London Waterloo',
        departure: at(departs),
        arrival: at(arrives),
        operator: 'SW',
        operatorName: 'South Western Railway',
      },
    ],
  };
}

function repeat(overrides: Partial<JourneyRepeat> = {}): JourneyRepeat {
  return {
    status: 'planned',
    unsupported: null,
    date: '2099-08-05',
    time: '07:50',
    originalTime: '07:50',
    reason: 'usual',
    choice: option('W00001', '06:50', '07:20'),
    alternatives: [option('W00002', '07:20', '07:50')],
    via: [],
    ...overrides,
  };
}

function respond(status: number, body: unknown) {
  return Promise.resolve(
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: typeof body === 'string' ? {} : { 'Content-Type': 'application/json' },
    }),
  );
}

function open(
  mode: 'repeat' | 'move' = 'repeat',
  trackHref: string | null = '/track?mode=pick&origin=WOK',
  initialDate: string | null = null,
) {
  const onClose = vi.fn();
  renderWithMantine(
    <RepeatJourneyDialog
      journeyId="9"
      mode={mode}
      customName={mode === 'repeat' ? 'Commute' : null}
      trackHref={trackHref}
      initialDate={initialDate}
      opened
      onClose={onClose}
    />,
  );
  return onClose;
}

const CHANGED = 'This journey has changed since we found these trains. Find trains again before you move it.';

describe('RepeatJourneyDialog', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    pushMock.mockClear();
    refreshMock.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows the same trains with the default date and time, and the others under them', async () => {
    vi.mocked(fetch).mockReturnValueOnce(respond(200, repeat()));
    open();
    expect(screen.getByText('Finding trains')).toBeInTheDocument();
    expect(await screen.findByText('The same trains as before.')).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith('/api/Journeys/9/repeat');
    expect(screen.getByLabelText('Time')).toHaveValue('07:50');
    expect(screen.getByText('Your first departure was at 07:50.')).toBeInTheDocument();
    expect(screen.getByText('07:30 Home to London Waterloo')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Track this journey, the 07:30 Home to London Waterloo' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Track this journey, the / })).toHaveLength(2);
  });

  it('plans again for the date and time chosen', async () => {
    vi.mocked(fetch)
      .mockReturnValueOnce(respond(200, repeat()))
      .mockReturnValueOnce(respond(200, repeat({ time: '08:20', reason: 'same_operator' })));
    open();
    await screen.findByText('The same trains as before.');
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '08:20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    expect(await screen.findByText('The same operator, close to your time.')).toBeInTheDocument();
    expect(fetch).toHaveBeenLastCalledWith('/api/Journeys/9/repeat?date=2099-08-05&time=08%3A20');
  });

  it('saves a new journey with the trains picked, its name kept, and opens it', async () => {
    vi.mocked(fetch)
      .mockReturnValueOnce(respond(200, repeat()))
      .mockReturnValueOnce(respond(201, { journeyId: 42, journeyPublicId: testPublicId(42) }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: /^Track this journey, the 07:30/ }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(`/journeys/${testPublicId(42)}`));
    const [url, init] = vi.mocked(fetch).mock.calls[1] as [string, RequestInit];
    expect(url).toBe('/api/Journeys/itinerary');
    expect(JSON.parse(init.body as string)).toEqual({
      customName: 'Commute',
      legs: [
        {
          kind: 'untracked',
          transitMode: 'bus',
          originName: 'Home',
          destinationName: 'Woking',
          plannedDeparture: '2099-08-05T06:30:00Z',
          plannedArrival: '2099-08-05T06:45:00Z',
        },
        {
          trainUid: 'W00001',
          serviceDate: '2099-08-05',
          originCrs: 'WOK',
          destinationCrs: 'WAT',
          bookedDeparture: '2099-08-05T06:50:00Z',
          bookedArrival: '2099-08-05T07:20:00Z',
        },
      ],
    });
  });

  describe('a save that is tried again', () => {
    const press = async () =>
      fireEvent.click(await screen.findByRole('button', { name: /^Track this journey, the 07:30/ }));
    const keys = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => url === '/api/Journeys/itinerary')
        .map(([, init]) => (init?.headers as Record<string, string>)['Idempotency-Key']);
    const created = () => respond(201, { journeyId: 42, journeyPublicId: testPublicId(42) });

    it('keeps its key after a lost answer, so it is not saved twice', async () => {
      vi.mocked(fetch)
        .mockReturnValueOnce(respond(200, repeat()))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockReturnValueOnce(created());
      open();
      await press();
      await screen.findByText("Couldn't track this journey. Try again.");
      await press();
      await waitFor(() => expect(pushMock).toHaveBeenCalledWith(`/journeys/${testPublicId(42)}`));
      expect(keys()[0]).toMatch(/\S{8,}/);
      expect(keys()[1]).toBe(keys()[0]);
    });

    it("can't look for other trains until the save ends", async () => {
      let end = (_response: Response) => {};
      vi.mocked(fetch)
        .mockReturnValueOnce(respond(200, repeat()))
        .mockReturnValueOnce(new Promise((resolve) => (end = resolve)));
      open();
      await press();
      const controls = () => [
        screen.getByLabelText('Date'),
        screen.getByLabelText('Time'),
        screen.getByRole('button', { name: 'Find trains' }),
      ];
      for (const control of controls()) expect(control).toBeDisabled();
      end(await respond(400, 'Too many trains.'));
      await screen.findByText('Too many trains.');
      for (const control of controls()) expect(control).toBeEnabled();
    });

    it('has a new key after a refusal', async () => {
      vi.mocked(fetch)
        .mockReturnValueOnce(respond(200, repeat()))
        .mockReturnValueOnce(respond(400, 'Too many trains.'))
        .mockReturnValueOnce(created());
      open();
      await press();
      await screen.findByText('Too many trains.');
      await press();
      await waitFor(() => expect(pushMock).toHaveBeenCalledOnce());
      expect(keys()[1]).not.toBe(keys()[0]);
    });

    it('keeps the key of each option, whichever is tried between', async () => {
      const other = async () => fireEvent.click(await screen.findByRole('button', { name: /the 08:00/ }));
      vi.mocked(fetch)
        .mockReturnValueOnce(respond(200, repeat()))
        .mockImplementation(() => respond(503, ''));
      open();
      for (const [index, choose] of [press, other, press].entries()) {
        await choose();
        await waitFor(() => expect(keys()).toHaveLength(index + 1));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Find trains' })).toBeEnabled());
      }
      expect(keys()[1]).not.toBe(keys()[0]);
      expect(keys()[2]).toBe(keys()[0]);
    });
  });

  describe('a move that is tried again', () => {
    /** The keys of moves to `options`, each answered by a 503. */
    async function keysOfMoves(...options: RegExp[]) {
      const moves = () => vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/Journeys/9/move');
      vi.mocked(fetch)
        .mockReturnValueOnce(respond(200, repeat()))
        .mockImplementation(() => respond(503, ''));
      open('move', null, '2099-08-05');
      for (const [index, name] of options.entries()) {
        fireEvent.click(await screen.findByRole('button', { name }));
        await waitFor(() => expect(moves()).toHaveLength(index + 1));
        await waitFor(() => expect(screen.getByRole('button', { name: 'Find trains' })).toBeEnabled());
      }
      return moves().map(([, init]) => (init?.headers as Record<string, string>)['Idempotency-Key']);
    }

    it('keeps its key', async () => {
      const [first, second] = await keysOfMoves(/the 07:30/, /the 07:30/);
      expect(first).toMatch(/\S{8,}/);
      expect(second).toBe(first);
    });

    /** A move whose first answer was lost, tried again; the journey then has
     * the legs `now`. */
    async function retry(now: number[]) {
      const moved = { journeyId: 9, revisionNo: 1, newLegIds: [3], newLegPublicIds: [testLegId(3)] };
      vi.mocked(fetch)
        .mockReturnValueOnce(respond(200, repeat({ alternatives: [] })))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockReturnValueOnce(respond(200, { ...moved, undoRevisionNo: null }))
        .mockReturnValueOnce(respond(200, { legs: now.map((id) => ({ publicId: testLegId(id) })) }));
      const onClose = open('move', null, '2099-08-05');
      fireEvent.click(await screen.findByRole('button', { name: /^Move to these trains/ }));
      await screen.findByText("Couldn't move this journey. Try again.");
      fireEvent.click(screen.getByRole('button', { name: /^Move to these trains/ }));
      await waitFor(() => expect(refreshMock).toHaveBeenCalledOnce());
      expect(fetch).toHaveBeenLastCalledWith('/api/Journeys/9');
      return onClose;
    }

    it('closes when the journey has those trains', async () => {
      expect(await retry([3])).toHaveBeenCalledOnce();
    });

    it('says so when the journey was moved elsewhere in between', async () => {
      expect(await retry([7])).not.toHaveBeenCalled();
      expect(screen.getByText(CHANGED)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Move to these trains/ })).not.toBeInTheDocument();
      vi.mocked(fetch).mockReturnValueOnce(respond(200, repeat()));
      fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
      expect(await screen.findAllByRole('button', { name: /^Move to these trains/ })).toHaveLength(2);
      expect(screen.queryByText(CHANGED)).not.toBeInTheDocument();
    });

    // The first move answered again would hide that the journey was moved to
    // the other since.
    it('has a new key after a move to another option', async () => {
      const [first, , third] = await keysOfMoves(/the 07:30/, /the 08:00/, /the 07:30/);
      expect(third).not.toBe(first);
    });
  });

  it('moves this journey, previewing the plan as it stands', async () => {
    vi.mocked(fetch)
      .mockReturnValueOnce(respond(200, repeat()))
      .mockReturnValueOnce(respond(200, { journeyId: 9, revisionNo: 1, newLegIds: [3, 4], undoRevisionNo: null }));
    const onClose = open('move', null, '2099-08-05');
    expect(await screen.findByRole('dialog', { name: 'Move this journey' })).toBeInTheDocument();
    // On the journey's own day.
    expect(fetch).toHaveBeenCalledWith('/api/Journeys/9/repeat?basis=current&date=2099-08-05');
    fireEvent.click(await screen.findByRole('button', { name: /^Move to these trains, the 07:30/ }));
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
    expect(onClose).toHaveBeenCalled();
    expect(vi.mocked(fetch).mock.calls[1]?.[0]).toBe('/api/Journeys/9/move');
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("says the api's reason when a move is refused", async () => {
    vi.mocked(fetch)
      .mockReturnValueOnce(respond(200, repeat()))
      .mockReturnValueOnce(respond(409, "This journey has started, so it can't be moved."));
    open('move');
    fireEvent.click(await screen.findByRole('button', { name: /^Move to these trains, the 07:30/ }));
    expect(await screen.findByText("This journey has started, so it can't be moved.")).toBeInTheDocument();
  });

  it('says when the timetable for the day is not out yet', async () => {
    vi.mocked(fetch).mockReturnValueOnce(respond(200, repeat({ status: 'pending', choice: null, alternatives: [] })));
    open();
    expect(
      await screen.findByText("The timetable for that day isn't out yet. Try an earlier date."),
    ).toBeInTheDocument();
  });

  it('says when there is no way there that day', async () => {
    vi.mocked(fetch).mockReturnValueOnce(
      respond(200, repeat({ status: 'no_service', reason: null, choice: null, alternatives: [] })),
    );
    open();
    expect(
      await screen.findByText("There's no way to make this journey that day. Try another date or time."),
    ).toBeInTheDocument();
  });

  describe('a plan with nothing soon enough', () => {
    /** Asked for 23:30 on 5 August; both leave the next morning. */
    const later = (status: 'no_service' | 'pending', alternatives = [option('W00003', '05:00', '05:30')]) =>
      repeat({
        status,
        reason: null,
        choice: null,
        time: '23:30',
        alternatives: alternatives.map((way) => nextDay(way)),
      });
    const nextDay = (way: RegularPlanOption): RegularPlanOption =>
      JSON.parse(JSON.stringify(way).replaceAll('2099-08-05', '2099-08-06')) as RegularPlanOption;

    it.each([
      ['no_service', 'Nothing suitable leaves soon enough after 23:30. These leave later.'],
      [
        'pending',
        "Part of that day's timetable isn't out yet. We found nothing suitable that leaves soon enough after 23:30. These leave later.",
      ],
    ] as const)('offers the later ways when the answer is %s, with their day', async (status, text) => {
      const ways = [option('W00003', '05:00', '05:30'), option('W00004', '06:00', '06:30')];
      vi.mocked(fetch)
        .mockReturnValueOnce(respond(200, later(status, ways)))
        .mockReturnValueOnce(respond(201, { journeyId: 42, journeyPublicId: testPublicId(42) }));
      open();
      expect(await screen.findByText(text)).toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Leaving later' })).toBeInTheDocument();
      expect(screen.getByText('Leaves Thu 6 Aug, arrives 06:30, 1 change')).toBeInTheDocument();
      expect(screen.queryByText(/no way to make this journey|Try an earlier date/)).not.toBeInTheDocument();
      fireEvent.click(
        screen.getByRole('button', { name: 'Track this journey, the 06:40 Home to London Waterloo on Thu 6 Aug' }),
      );
      await waitFor(() => expect(pushMock).toHaveBeenCalledWith(`/journeys/${testPublicId(42)}`));
      const init = vi.mocked(fetch).mock.calls[1]?.[1];
      const body = JSON.parse(init?.body as string) as { legs: { trainUid?: string; serviceDate?: string }[] };
      expect(body.legs[1]).toMatchObject({ trainUid: 'W00004', serviceDate: '2099-08-06' });
    });

    it('moves a journey to a later way', async () => {
      vi.mocked(fetch)
        .mockReturnValueOnce(respond(200, later('no_service')))
        .mockReturnValueOnce(respond(200, { journeyId: 9, revisionNo: 1, newLegIds: [3, 4], undoRevisionNo: null }));
      open('move', null, '2099-08-05');
      expect(
        await screen.findByText('Nothing suitable leaves soon enough after 23:30. This leaves later.'),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /^Move to these trains, the 05:40 .* on Thu 6 Aug$/ }));
      await waitFor(() => expect(refreshMock).toHaveBeenCalled());
      const [url, init] = vi.mocked(fetch).mock.calls[1] as [string, RequestInit];
      expect(url).toBe('/api/Journeys/9/move');
      expect(JSON.parse(init.body as string)).toEqual({
        legs: [
          {
            kind: 'untracked',
            transitMode: 'bus',
            originName: 'Home',
            destinationName: 'Woking',
            plannedDeparture: '2099-08-06T04:40:00Z',
            plannedArrival: '2099-08-06T04:55:00Z',
          },
          {
            trainUid: 'W00003',
            serviceDate: '2099-08-06',
            originCrs: 'WOK',
            destinationCrs: 'WAT',
            bookedDeparture: '2099-08-06T05:00:00Z',
            bookedArrival: '2099-08-06T05:30:00Z',
          },
        ],
      });
    });
  });

  describe('a way with no train', () => {
    /** A tram all the way. */
    const tram: RegularPlanOption = {
      departure: '2099-08-05T07:00:00Z',
      arrival: '2099-08-05T07:25:00Z',
      changeCount: 0,
      legs: [
        {
          kind: 'untracked',
          transitMode: 'tram',
          originName: 'Eastmere',
          destinationName: 'Westmere',
          lineName: null,
          originStopId: null,
          destinationStopId: null,
          plannedDeparture: '2099-08-05T07:00:00Z',
          plannedArrival: '2099-08-05T07:25:00Z',
        },
      ],
    };
    const NOT_LIVE = "It has no train, so we can't track it live.";

    it('is saved, not tracked, beside trains that are', async () => {
      vi.mocked(fetch)
        .mockReturnValueOnce(respond(200, repeat({ alternatives: [tram] })))
        .mockReturnValueOnce(respond(503, ''));
      open();
      // A heading that is true of both.
      expect(await screen.findByRole('region', { name: 'Routes' })).toBeInTheDocument();
      expect(screen.getAllByText(NOT_LIVE)).toHaveLength(1);
      expect(screen.getAllByRole('button', { name: /^Track this journey, the 07:30 / })).toHaveLength(1);
      fireEvent.click(screen.getByRole('button', { name: 'Save this journey, the 08:00 Eastmere to Westmere' }));
      expect(await screen.findByText("Couldn't save this journey. Try again.")).toBeInTheDocument();
    });

    it('is a route to move to', async () => {
      vi.mocked(fetch).mockReturnValueOnce(respond(200, repeat({ choice: tram, reason: 'best', alternatives: [] })));
      open('move');
      expect(
        await screen.findByRole('button', { name: 'Move to this route, the 08:00 Eastmere to Westmere' }),
      ).toBeInTheDocument();
      expect(screen.getByText(NOT_LIVE)).toBeInTheDocument();
    });

    it("isn't mentioned when every way has a train", async () => {
      vi.mocked(fetch).mockReturnValueOnce(respond(200, repeat()));
      open();
      expect(await screen.findByRole('region', { name: 'Trains' })).toBeInTheDocument();
      expect(screen.queryByText(NOT_LIVE)).not.toBeInTheDocument();
    });
  });

  it('says the day of a planned way that leaves on another, and of no other', async () => {
    const next = option('W00005', '23:50', '23:59');
    vi.mocked(fetch).mockReturnValueOnce(respond(200, repeat({ alternatives: [next] })));
    open();
    // 23:30 UTC is 00:30 the next day in London.
    expect(await screen.findByText(/^Leaves Thu 6 Aug, arrives 00:59/)).toBeInTheDocument();
    expect(screen.getByText(/^Arrives 08:20/)).toBeInTheDocument();
  });

  it('offers Track a train for a journey it cannot plan again', async () => {
    vi.mocked(fetch).mockReturnValueOnce(
      respond(
        200,
        repeat({ status: 'unsupported', unsupported: 'waypoints', originalTime: null, choice: null, alternatives: [] }),
      ),
    );
    open();
    expect(await screen.findByText("We can't plan a journey with a stop on the way again yet.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Track a train instead' })).toHaveAttribute(
      'href',
      '/track?mode=pick&origin=WOK',
    );
    expect(screen.queryByLabelText('Time')).not.toBeInTheDocument();
  });

  it('says it could not plan, and asks a logged-out visitor to log in', async () => {
    vi.mocked(fetch).mockReturnValueOnce(respond(503, 'busy'));
    open();
    expect(await screen.findByText("Couldn't plan this journey again. Try again.")).toBeInTheDocument();
    // Find trains still works with no day known yet: the api's default.
    vi.mocked(fetch).mockReturnValueOnce(respond(401, ''));
    fireEvent.click(screen.getByRole('button', { name: 'Find trains' }));
    expect(await screen.findByRole('link', { name: 'Log in to track this journey again' })).toBeInTheDocument();
  });
});
