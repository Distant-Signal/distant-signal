import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { LINE, NETWORK, TFL_BRANCHED_LINE, TFL_LINE, TFL_NETWORK, TIMETABLE } from '@/test/transitFixtures';
import * as api from '@/lib/api';
import TransitTimetablePage from './page';

vi.mock('@/lib/api', async () => {
  const actual = await vi.importActual<typeof import('@/lib/api')>('@/lib/api');
  return { ...actual, getTransitNetwork: vi.fn(), getTransitLine: vi.fn(), getTransitLineTimetable: vi.fn() };
});

const notFoundMock = vi.fn(() => {
  throw new Error('NEXT_NOT_FOUND');
});
vi.mock('next/navigation', () => ({ notFound: () => notFoundMock() }));

async function render(search: Record<string, string>) {
  const element = await TransitTimetablePage({
    params: Promise.resolve({ network: 'metrolink', line: 'blue' }),
    searchParams: Promise.resolve(search),
  });
  return renderWithMantine(element);
}

describe('/transit/[network]/lines/[line]/timetable', () => {
  beforeEach(() => {
    cleanup();
    vi.mocked(api.getTransitNetwork).mockResolvedValue(NETWORK);
    vi.mocked(api.getTransitLine).mockResolvedValue(LINE);
    vi.mocked(api.getTransitLineTimetable).mockResolvedValue(TIMETABLE);
  });

  it("shows an Underground line's hour, by branch", async () => {
    vi.mocked(api.getTransitNetwork).mockResolvedValue(TFL_NETWORK);
    vi.mocked(api.getTransitLine).mockResolvedValue(TFL_BRANCHED_LINE);
    vi.mocked(api.getTransitLineTimetable).mockResolvedValue({ ...TIMETABLE, branch: 'outbound-2' });
    const element = await TransitTimetablePage({
      params: Promise.resolve({ network: 'tfl', line: 'northern' }),
      searchParams: Promise.resolve({ date: '2026-10-30', from: '08:00', branch: 'outbound-2' }),
    });
    renderWithMantine(element);
    expect(api.getTransitLineTimetable).toHaveBeenLastCalledWith('tfl', 'northern', {
      date: '2026-10-30',
      direction: 'outbound',
      from: '08:00',
      to: '09:00',
      branch: 'outbound-2',
    });
    expect(screen.getByText(/^Morden to High Barnet, /)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Every branch' }).getAttribute('href')).toBe(
      '/transit/tfl/lines/northern/timetable?date=2026-10-30&direction=outbound&from=08%3A00',
    );
    expect(screen.getByRole('link', { name: 'Morden to Edgware' }).getAttribute('href')).toBe(
      '/transit/tfl/lines/northern/timetable?date=2026-10-30&direction=outbound&from=08%3A00&branch=outbound-1',
    );
    expect(screen.getByRole('link', { name: 'Later' }).getAttribute('href')).toContain(
      'from=09%3A00&branch=outbound-2',
    );
  });

  it('shows a stops-by-trips grid for the window, labelled as not live', async () => {
    await render({ date: '2026-10-14', from: '07:00' });
    expect(api.getTransitLineTimetable).toHaveBeenLastCalledWith('metrolink', 'blue', {
      date: '2026-10-14',
      direction: 'outbound',
      from: '07:00',
      to: '10:00',
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Blue Line timetable' })).toBeTruthy();
    expect(screen.getByText('Scheduled times, not live')).toBeTruthy();
    const eccles = screen.getByRole('rowheader', { name: 'Eccles' }).closest('tr')!;
    expect(eccles.textContent).toContain('07:32');
    expect(eccles.textContent).toContain("Doesn't call");
    expect(screen.getByRole('rowheader', { name: 'Eccles' }).querySelector('a')?.getAttribute('href')).toBe(
      '/transit/metrolink/stops/9400ZZMAECC',
    );
  });

  it('links the other direction and the next and previous windows', async () => {
    await render({ date: '2026-10-14', from: '07:00' });
    expect(screen.getByRole('link', { name: 'Towards Piccadilly' }).getAttribute('href')).toBe(
      '/transit/metrolink/lines/blue/timetable?date=2026-10-14&direction=inbound&from=07%3A00',
    );
    expect(screen.getByRole('link', { name: 'Earlier' }).getAttribute('href')).toContain('from=04%3A00');
    expect(screen.getByRole('link', { name: 'Later' }).getAttribute('href')).toContain('from=10%3A00');
  });

  it("runs on past midnight to the end of the night's trams", async () => {
    await render({ date: '2027-01-08', from: '22:00' });
    expect(api.getTransitLineTimetable).toHaveBeenLastCalledWith(
      'metrolink',
      'blue',
      expect.objectContaining({ date: '2027-01-08', from: '22:00', to: '25:00' }),
    );
    expect(screen.getByText(/, 22:00–01:00$/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Later' }).getAttribute('href')).toContain('from=25%3A00');
    cleanup();
    // The last window: the same service day, after midnight.
    await render({ date: '2027-01-08', from: '25:00' });
    expect(api.getTransitLineTimetable).toHaveBeenLastCalledWith(
      'metrolink',
      'blue',
      expect.objectContaining({ date: '2027-01-08', from: '25:00', to: '28:00' }),
    );
    expect(screen.getByText(/, 01:00–04:00 the next morning$/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Later' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Earlier' }).getAttribute('href')).toContain('from=22%3A00');
    expect(screen.getByRole('link', { name: 'Next day' }).getAttribute('href')).toBe(
      '/transit/metrolink/lines/blue/timetable?date=2027-01-09&direction=outbound&from=04%3A00',
    );
    // A time past the end of the night is no time: the day's usual start.
    cleanup();
    await render({ date: '2027-01-08', from: '29:00' });
    expect(api.getTransitLineTimetable).toHaveBeenLastCalledWith(
      'metrolink',
      'blue',
      expect.objectContaining({ from: '06:00' }),
    );
  });

  describe('opened now', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      // A Saturday evening, then the same night after midnight: still
      // Saturday's trams until 04:00.
      ['2027-01-09T23:30:00Z', '2027-01-09', '22:00', '25:00'],
      ['2027-01-10T00:20:00Z', '2027-01-09', '23:00', '26:00'],
      ['2027-01-10T03:59:00Z', '2027-01-09', '25:00', '28:00'],
      ['2027-01-10T04:00:00Z', '2027-01-10', '03:00', '06:00'],
      ['2027-01-10T09:15:00Z', '2027-01-10', '08:00', '11:00'],
      // The clocks go back at 02:00 on 25 October 2026: 01:30, both times
      // round, and 02:30 after it.
      ['2026-10-25T00:30:00Z', '2026-10-24', '24:00', '27:00'],
      ['2026-10-25T01:30:00Z', '2026-10-24', '24:00', '27:00'],
      ['2026-10-25T02:30:00Z', '2026-10-24', '25:00', '28:00'],
      // They go forward at 01:00 on 28 March 2027: 00:30, then 02:30.
      ['2027-03-28T00:30:00Z', '2027-03-27', '23:00', '26:00'],
      ['2027-03-28T01:30:00Z', '2027-03-27', '25:00', '28:00'],
    ])('at %s it shows the service day %s from %s to %s', async (now, date, from, to) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
      await render({});
      expect(api.getTransitLineTimetable).toHaveBeenLastCalledWith(
        'metrolink',
        'blue',
        expect.objectContaining({ date, from, to }),
      );
    });
  });

  describe('opened now on a TfL line', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      // The hour it is, not one that has gone.
      ['2027-01-10T09:15:00Z', '2027-01-10', '09:00', '10:00'],
      // TfL's new day starts at 03:00.
      ['2027-01-10T02:59:00Z', '2027-01-09', '26:00', '27:00'],
      ['2027-01-10T03:00:00Z', '2027-01-10', '03:00', '04:00'],
    ])('at %s it shows the service day %s from %s to %s', async (now, date, from, to) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
      vi.mocked(api.getTransitNetwork).mockResolvedValue(TFL_NETWORK);
      vi.mocked(api.getTransitLine).mockResolvedValue(TFL_BRANCHED_LINE);
      const element = await TransitTimetablePage({
        params: Promise.resolve({ network: 'tfl', line: 'northern' }),
        searchParams: Promise.resolve({}),
      });
      renderWithMantine(element);
      expect(api.getTransitLineTimetable).toHaveBeenLastCalledWith(
        'tfl',
        'northern',
        expect.objectContaining({ date, from, to }),
      );
      const nextDay = screen.queryByRole('link', { name: 'Next day' })?.getAttribute('href');
      if (to === '27:00') expect(nextDay).toContain('date=2027-01-10&direction=outbound&from=03%3A00');
      else expect(nextDay).toBeUndefined();
    });
  });

  it('says when the timetable has nothing on the line all day', async () => {
    const empty = { date: '2027-01-02', outsideHorizon: false, directions: [] };
    vi.mocked(api.getTransitLineTimetable).mockResolvedValue({ ...TIMETABLE, trips: [] });
    vi.mocked(api.getTransitLine).mockResolvedValue({ ...LINE, frequency: empty });
    await render({ date: '2027-01-02' });
    expect(api.getTransitLine).toHaveBeenCalledWith('metrolink', 'blue', '2027-01-02');
    expect(
      screen.getByText(
        'The timetable lists no departures on this line on this day. It can miss days when trams do run, so check with Manchester Metrolink before you travel.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText('No scheduled departures in this window.')).toBeNull();
  });

  it('does not doubt the timetable on a day only this line has nothing', async () => {
    // The Green line's Sunday: the Blue line runs.
    const day = { date: '2027-01-10', outsideHorizon: false };
    const running = TFL_LINE.frequency!.directions;
    vi.mocked(api.getTransitLineTimetable).mockResolvedValue({ ...TIMETABLE, trips: [] });
    vi.mocked(api.getTransitLine).mockImplementation((_network, line) =>
      Promise.resolve({ ...LINE, frequency: { ...day, directions: line === 'green' ? running : [] } }),
    );
    await render({ date: '2027-01-10' });
    expect(api.getTransitLine).toHaveBeenCalledWith('metrolink', 'green', '2027-01-10');
    expect(screen.getByText('The timetable lists no departures on this line on this day.')).toBeTruthy();
    // Nor when the other lines can't be read.
    cleanup();
    vi.mocked(api.getTransitLine).mockImplementation((_network, line) =>
      line === 'green'
        ? Promise.reject(new Error('down'))
        : Promise.resolve({ ...LINE, frequency: { ...day, directions: [] } }),
    );
    await render({ date: '2027-01-10' });
    expect(screen.getByText('The timetable lists no departures on this line on this day.')).toBeTruthy();
  });

  it('says when there are no departures or no published timetable', async () => {
    vi.mocked(api.getTransitLineTimetable).mockResolvedValue({ ...TIMETABLE, trips: [] });
    await render({ date: '2026-10-14', from: '02:00' });
    expect(screen.getByText('No scheduled departures in this window.')).toBeTruthy();
    cleanup();
    vi.mocked(api.getTransitLineTimetable).mockResolvedValue({ ...TIMETABLE, trips: [], outsideHorizon: true });
    await render({ date: '2027-06-01' });
    expect(screen.getByText("The timetable for this date isn't published yet.")).toBeTruthy();
  });
});
