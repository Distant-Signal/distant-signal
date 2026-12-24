import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  boardDepartureDateTime,
  boardPickPlatforms,
  cifDepartureDateTime,
  fetchBoardPickerRows,
  pinOriginOverride,
  type BoardPickerRow,
  type CifPickerRow,
} from './departurePicker';

function boardRow(overrides: Partial<BoardPickerRow>): BoardPickerRow {
  return {
    uid: 'W34101',
    serviceDate: '2026-11-28',
    scheduled: '10:06',
    dayOffset: 0,
    expected: null,
    expectedDayOffset: null,
    stationCrs: 'PAD',
    stationLabel: null,
    destinationCrs: 'BRI',
    destinationName: 'Bristol Temple Meads',
    via: null,
    operator: 'GW',
    operatorName: null,
    headcode: null,
    platform: '12',
    platformStatus: 'confirmed',
    platformBasis: null,
    platformConfidence: null,
    status: 'onTime',
    delayMinutes: 0,
    overdue: false,
    isCancelled: false,
    cancelReason: null,
    ...overrides,
  };
}

describe('boardDepartureDateTime', () => {
  it("reads the row's own service date and day offset", () => {
    expect(boardDepartureDateTime(boardRow({}))).toBe('2026-11-28 10:06:00');
    expect(boardDepartureDateTime(boardRow({ scheduled: '00:07', dayOffset: 1 }))).toBe('2026-11-29 00:07:00');
  });
});

describe('pinOriginOverride', () => {
  it("is the row's member station when it is not the typed code", () => {
    expect(pinOriginOverride('STP', 'SPL')).toBe('SPL');
    expect(pinOriginOverride(' stp ', 'spl')).toBe('SPL');
  });

  it('is null at the typed station, in any case, or when the row names none', () => {
    expect(pinOriginOverride('STP', 'STP')).toBeNull();
    expect(pinOriginOverride('stp', 'STP')).toBeNull();
    expect(pinOriginOverride('STP', undefined)).toBeNull();
    expect(pinOriginOverride('STP', null)).toBeNull();
    expect(pinOriginOverride('STP', '')).toBeNull();
    expect(pinOriginOverride('STP', 'ABCD')).toBeNull();
  });
});

describe('boardPickPlatforms', () => {
  it('keeps Darwin platforms as the platform, the timetable as the planned one, and drops predictions', () => {
    expect(boardPickPlatforms(boardRow({ platformStatus: 'confirmed' }))).toEqual({
      platform: '12',
      plannedPlatform: null,
    });
    expect(boardPickPlatforms(boardRow({ platformStatus: 'expected' }))).toEqual({
      platform: '12',
      plannedPlatform: null,
    });
    expect(boardPickPlatforms(boardRow({ platformStatus: 'booked' }))).toEqual({
      platform: null,
      plannedPlatform: '12',
    });
    expect(boardPickPlatforms(boardRow({ platformStatus: 'likely', platformConfidence: 'weak' }))).toEqual({
      platform: null,
      plannedPlatform: null,
    });
    expect(boardPickPlatforms(boardRow({ platform: null, platformStatus: 'toBeAnnounced' }))).toEqual({
      platform: null,
      plannedPlatform: null,
    });
  });
});

describe('fetchBoardPickerRows', () => {
  afterEach(() => vi.unstubAllGlobals());
  const signal = new AbortController().signal;

  it('asks for the api maximum and returns the rows and hasMore', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify({ departures: [boardRow({})], hasMore: true }), { status: 200 })),
    );
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchBoardPickerRows('PAD', signal);
    expect(fetchMock).toHaveBeenCalledWith('/api/stations/PAD/board?limit=30', { signal });
    expect(result?.rows).toHaveLength(1);
    expect(result?.hasMore).toBe(true);
  });

  it('carries the live-times note only when the api says they are unavailable', async () => {
    const ask = async (extra: object) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(() =>
          Promise.resolve(new Response(JSON.stringify({ departures: [boardRow({})], hasMore: false, ...extra }))),
        ),
      );
      return fetchBoardPickerRows('PAD', signal);
    };
    expect((await ask({}))?.live).toBeNull();
    expect((await ask({ liveDataAvailable: true }))?.live).toBeNull();
    expect((await ask({ liveDataAvailable: false, liveDataAsOf: '2026-07-01T11:05:00Z' }))?.live).toEqual({
      asOf: '2026-07-01T11:05:00Z',
    });
  });

  it('is null for a 404, a 503, a non-board body and a network error', async () => {
    for (const respond of [
      () => Promise.resolve(new Response('', { status: 404 })),
      () => Promise.resolve(new Response('', { status: 503 })),
      () => Promise.resolve(new Response(JSON.stringify([]), { status: 200 })),
      () => Promise.resolve(new Response('not json', { status: 200 })),
      () => Promise.reject(new TypeError('network')),
    ]) {
      vi.stubGlobal('fetch', vi.fn(respond));
      expect(await fetchBoardPickerRows('PAD', signal)).toBeNull();
    }
  });

  it('rethrows an abort rather than falling back', async () => {
    const controller = new AbortController();
    controller.abort();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new DOMException('aborted', 'AbortError'))),
    );
    await expect(fetchBoardPickerRows('PAD', controller.signal)).rejects.toThrow();
  });
});

function row(overrides: Partial<CifPickerRow>): CifPickerRow {
  return {
    uid: 'C01355',
    stationCrs: 'WAT',
    stationLabel: null,
    scheduled: '18:15',
    publicDeparture: '18:15',
    dayOffset: 0,
    workingDeparture: null,
    workingDayOffset: 0,
    destinationCrs: 'WVH',
    destinationName: null,
    originCrs: null,
    originName: null,
    live: null,
    serviceMode: 'train',
    liveTracking: true,
    serviceDate: '2026-10-20',
    ...overrides,
  };
}

describe('cifDepartureDateTime', () => {
  // Schedule matching keys on the working time, so a pin made from a row
  // keeps using it now that `scheduled` is the public time (2026-10-20).
  it('pins the working departure when the row has one', () => {
    expect(cifDepartureDateTime(row({ workingDeparture: '18:18', workingDayOffset: 0 }))).toBe('2026-10-20 18:18:00');
  });

  it("uses the working time's own day when rounding crosses midnight", () => {
    expect(
      cifDepartureDateTime(row({ scheduled: '23:59', dayOffset: 0, workingDeparture: '00:01', workingDayOffset: 1 })),
    ).toBe('2026-10-21 00:01:00');
  });

  it('falls back to scheduled and dayOffset from an older backend', () => {
    expect(cifDepartureDateTime(row({ scheduled: '00:07', dayOffset: 1 }))).toBe('2026-10-21 00:07:00');
  });
});
