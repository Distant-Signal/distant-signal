import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { BOARD, LIFT, NETWORK, STOP } from '@/test/transitFixtures';
import * as api from '@/lib/api';
import { ApiNotFoundError } from '@/lib/api';
import type { TransitStopFirstLast } from '@/lib/types';
import TransitStopPage from './page';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return {
    ...actual,
    getTransitNetwork: vi.fn(),
    getTransitNetworks: vi.fn(),
    getTransitStop: vi.fn(),
    getTransitDepartures: vi.fn(),
  };
});

const notFoundMock = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
const redirectMock = vi.fn((to: string) => {
  throw new Error(`NEXT_REDIRECT ${to}`);
});
vi.mock('next/navigation', () => ({
  notFound: () => notFoundMock(),
  permanentRedirect: (to: string) => redirectMock(to),
}));

async function render(search: Record<string, string> = {}, stop = '9400ZZMAPIC') {
  const element = await TransitStopPage({
    params: Promise.resolve({ network: 'metrolink', stop }),
    searchParams: Promise.resolve(search),
  });
  return renderWithMantine(element);
}

describe('/transit/tfl/stops/[stop]', () => {
  it("redirects to TfL's stop page, keeping the day and page", async () => {
    await expect(
      TransitStopPage({
        params: Promise.resolve({ network: 'tfl', stop: '9400ZZLUKSX' }),
        searchParams: Promise.resolve({ date: '2026-10-30', cursor: 'c1' }),
      }),
    ).rejects.toThrow('NEXT_REDIRECT /tfl/stops/940GZZLUKSX?date=2026-10-30&cursor=c1#timetable');
    await expect(TransitStopPage({ params: Promise.resolve({ network: 'tfl', stop: '940GZZLUKSX' }) })).rejects.toThrow(
      /^NEXT_REDIRECT \/tfl\/stops\/940GZZLUKSX$/,
    );
  });
});

const FIRST_LAST: TransitStopFirstLast[] = [
  { line: NETWORK.lines[0]!, direction: 'outbound', towards: 'Eccles', first: '05:58', last: '00:20' },
];

describe('/transit/[network]/stops/[stop]', () => {
  beforeEach(() => {
    cleanup();
    vi.mocked(api.getTransitNetwork).mockResolvedValue(NETWORK);
    vi.mocked(api.getTransitNetworks).mockResolvedValue([NETWORK]);
    vi.mocked(api.getTransitStop).mockResolvedValue(STOP);
    vi.mocked(api.getTransitDepartures).mockResolvedValue(BOARD);
  });

  it('shows the scheduled board, labelled as not live, with no status or delay', async () => {
    await render();
    expect(screen.getByRole('heading', { level: 1, name: 'Piccadilly' })).toBeTruthy();
    expect(screen.getByText('Scheduled times, not live')).toBeTruthy();
    const rows = within(screen.getByRole('list', { name: 'Scheduled departures' })).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain('07:02');
    expect(rows[0]!.textContent).toContain('Eccles');
    expect(rows[0]!.textContent).toContain('Blue Line · To Ashton');
    for (const row of rows) {
      expect(row.textContent).not.toMatch(/late|early|on time|cancelled|expected/i);
    }
    // A replacement bus says so.
    expect(rows[1]!.textContent).toContain('Replacement bus');
    // The lines calling here link to their pages.
    expect(screen.getByRole('link', { name: 'Green Line' }).getAttribute('href')).toBe(
      '/transit/metrolink/lines/green',
    );
  });

  it('has the page share icon in the header row beside the title', async () => {
    await render();
    const share = screen.getByRole('button', { name: 'Share this page' });
    expect(screen.getByRole('heading', { level: 1 }).parentElement?.parentElement).toContainElement(share);
  });

  it('links the National Rail station to change to', async () => {
    vi.mocked(api.getTransitStop).mockResolvedValue({
      ...STOP,
      railLinks: [
        { crs: 'MAN', tiploc: 'MNCRPIC', kind: 'interchange', note: null, stationName: 'Manchester Piccadilly' },
      ],
    });
    await render();
    expect(screen.getByText(/Change for National Rail/).textContent).toBe(
      'Change for National Rail at Manchester Piccadilly.',
    );
    expect(screen.getByRole('link', { name: 'Manchester Piccadilly' }).getAttribute('href')).toBe('/stations/MAN');
    cleanup();
    vi.mocked(api.getTransitStop).mockResolvedValue({ ...STOP, railLinks: [] });
    await render();
    expect(screen.queryByText(/National Rail/)).toBeNull();
  });

  it("shows the stop's notices above the board, and nothing without any", async () => {
    vi.mocked(api.getTransitStop).mockResolvedValue({ ...STOP, notices: [LIFT] });
    await render();
    expect(screen.getByRole('heading', { name: 'Notices' })).toBeTruthy();
    expect(screen.getByText(LIFT.summary)).toBeTruthy();
    cleanup();
    vi.mocked(api.getTransitStop).mockResolvedValue({ ...STOP, notices: [] });
    await render();
    expect(screen.queryByRole('heading', { name: 'Notices' })).toBeNull();
  });

  it('pages with the cursor and offers the next day', async () => {
    await render();
    expect(screen.getByRole('link', { name: 'Later departures' }).getAttribute('href')).toBe(
      '/transit/metrolink/stops/9400ZZMAPIC?date=2026-10-14&cursor=25800.B1.9400ZZMAPIC1',
    );
    expect(screen.getByRole('link', { name: 'Next day' }).getAttribute('href')).toBe(
      '/transit/metrolink/stops/9400ZZMAPIC?date=2026-10-15',
    );
    cleanup();
    await render({ date: '2026-10-14', cursor: '25800.B1.9400ZZMAPIC1' });
    expect(api.getTransitDepartures).toHaveBeenLastCalledWith('metrolink', '9400ZZMAPIC', {
      date: '2026-10-14',
      cursor: '25800.B1.9400ZZMAPIC1',
    });
  });

  it('says when the board is empty or the date is outside the timetable', async () => {
    vi.mocked(api.getTransitStop).mockResolvedValue({ ...STOP, firstLast: FIRST_LAST });
    vi.mocked(api.getTransitDepartures).mockResolvedValue({ ...BOARD, departures: [], nextCursor: null });
    await render();
    expect(screen.getByText('No more scheduled departures this day.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Later departures' })).toBeNull();
    cleanup();
    vi.mocked(api.getTransitDepartures).mockResolvedValue({
      ...BOARD,
      departures: [],
      nextCursor: null,
      outsideHorizon: true,
    });
    await render();
    expect(screen.getByText("The timetable for this date isn't published yet.")).toBeTruthy();
  });

  describe('the end of the day', () => {
    beforeEach(() => {
      vi.mocked(api.getTransitStop).mockResolvedValue({ ...STOP, firstLast: FIRST_LAST });
    });

    const late = (tripId: string, at: string) => ({ ...BOARD.departures[0]!, tripId, scheduledDeparture: at });
    const LAST = {
      ...BOARD,
      date: '2027-01-09',
      departures: [late('T1', '2027-01-09T23:56:00+00:00')],
      nextCursor: null,
    };
    const NEXT = {
      ...BOARD,
      date: '2027-01-10',
      departures: [
        late('T2', '2027-01-10T00:11:00+00:00'),
        late('T3', '2027-01-10T01:19:00+00:00'),
        late('T4', '2027-01-10T06:02:00+00:00'),
      ],
      nextCursor: null,
    };

    it("goes on past midnight with the night's last trams, under the next date", async () => {
      vi.mocked(api.getTransitDepartures).mockResolvedValueOnce(LAST).mockResolvedValueOnce(NEXT);
      await render();
      expect(api.getTransitDepartures).toHaveBeenLastCalledWith('metrolink', '9400ZZMAPIC', { date: '2027-01-10' });
      const night = within(screen.getByRole('list', { name: 'Scheduled departures after midnight' }));
      expect(night.getAllByRole('listitem').map((row) => row.textContent.slice(0, 5))).toEqual(['00:11', '01:19']);
      expect(screen.getByRole('heading', { level: 3, name: 'After midnight, 10 Jan 2027' })).toBeTruthy();
      expect(within(screen.getByRole('list', { name: 'Scheduled departures' })).getAllByRole('listitem')).toHaveLength(
        1,
      );
    });

    it('says nothing of midnight while the day has more to page, or when no tram runs after it', async () => {
      vi.mocked(api.getTransitDepartures).mockClear();
      await render();
      expect(api.getTransitDepartures).toHaveBeenCalledTimes(1);
      cleanup();
      vi.mocked(api.getTransitDepartures)
        .mockResolvedValueOnce(LAST)
        .mockResolvedValueOnce({ ...NEXT, departures: NEXT.departures.slice(2) });
      await render();
      expect(screen.queryByText(/After midnight/)).toBeNull();
    });

    it('still shows the day when the next one fails to load', async () => {
      vi.mocked(api.getTransitDepartures).mockResolvedValueOnce(LAST).mockRejectedValueOnce(new Error('500'));
      await render();
      expect(screen.getByRole('list', { name: 'Scheduled departures' })).toBeTruthy();
      expect(screen.queryByText(/After midnight/)).toBeNull();
    });
  });

  it('does not call a day the timetable leaves out one with no more trams', async () => {
    vi.mocked(api.getTransitDepartures).mockResolvedValue({ ...BOARD, departures: [], nextCursor: null });
    await render({ date: '2027-01-02' });
    expect(
      screen.getByText(
        'The timetable lists no departures from this stop on this day. It can miss days when trams do run, so check with Manchester Metrolink before you travel.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('No more scheduled departures this day.')).toBeNull();
    // Today, with no first or last tram either.
    cleanup();
    await render();
    expect(screen.getByText(/^The timetable lists no departures from this stop on this day\./)).toBeTruthy();
    // The evening before's last trams are not the day's own.
    cleanup();
    vi.mocked(api.getTransitDepartures).mockResolvedValue({
      ...BOARD,
      departures: [{ ...BOARD.departures[0]!, scheduledDeparture: '2027-01-02T00:20:00+00:00' }],
      nextCursor: null,
    });
    await render({ date: '2027-01-02' });
    expect(screen.getByText(/^The timetable lists no other departures from this stop on this day\./)).toBeTruthy();
    vi.mocked(api.getTransitDepartures).mockResolvedValue({ ...BOARD, departures: [], nextCursor: null });
    // Past the last page of a day that had some.
    cleanup();
    await render({ date: '2027-01-02', cursor: '85000.T9.9400ZZMAPIC1' });
    expect(screen.getByText('No more scheduled departures this day.')).toBeTruthy();
  });

  it('is not found for an unknown or malformed stop', async () => {
    await expect(render({}, 'piccadilly')).rejects.toThrow('NEXT_NOT_FOUND');
    vi.mocked(api.getTransitStop).mockRejectedValue(new ApiNotFoundError('404'));
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('offers to plan a journey from the stop only when the planner routes over its network', async () => {
    await render();
    expect(screen.queryByRole('link', { name: 'Plan a journey from here' })).toBeNull();
    cleanup();
    vi.mocked(api.getTransitNetworks).mockResolvedValue([{ ...NETWORK, tripPlanning: true }]);
    await render();
    expect(screen.getByRole('link', { name: 'Plan a journey from here' }).getAttribute('href')).toBe(
      '/plan?origin=9400ZZMAPIC',
    );
  });
});
