import { describe, expect, it } from 'vitest';
import {
  boardPlatform,
  boardRow,
  boardStatus,
  boardView,
  operatorOptions,
  parseOperatorParam,
  showOperatorFilter,
  arrivalRow,
  parseBoardParam,
  statusIcon,
  boardRowsOf,
} from './stationBoard';
import type { StationBoard, StationBoardArrival, StationBoardDeparture } from './types';

function departure(overrides: Partial<StationBoardDeparture> = {}): StationBoardDeparture {
  return {
    uid: 'G12345',
    stationCrs: 'PAD',
    stationLabel: null,
    serviceDate: '2026-11-28',
    scheduled: '10:06',
    dayOffset: 0,
    expected: null,
    expectedDayOffset: null,
    destinationCrs: 'BRI',
    destinationName: 'Bristol Temple Meads',
    operator: 'GW',
    operatorName: 'Great Western Railway',
    headcode: '1A23',
    platform: null,
    platformStatus: 'none',
    platformBasis: null,
    platformConfidence: null,
    via: null,
    status: 'booked',
    delayMinutes: null,
    overdue: false,
    isCancelled: false,
    cancelReason: null,
    ...overrides,
  };
}

describe('boardPlatform', () => {
  it.each([
    ['confirmed', 'Platform 4', null],
    ['expected', 'Platform 4, expected', 'expected'],
    ['likely', 'Platform 4, likely', 'likely'],
    ['booked', 'Platform 4, booked', 'booked'],
  ] as const)('words a %s platform', (platformStatus, spoken, note) => {
    expect(boardPlatform(departure({ platform: '4', platformStatus: platformStatus as never }))).toEqual({
      kind: 'platform',
      label: '4',
      spoken,
      status: platformStatus,
      strong: false,
      note,
    });
  });

  it.each([
    ['strong', 'Platform 4, likely', 'likely', true],
    ['standard', 'Platform 4, likely', 'likely', false],
    ['weak', 'Platform 4, possible', 'possible', false],
    [null, 'Platform 4, likely', 'likely', false],
    ['someFutureTier', 'Platform 4, likely', 'likely', false],
  ] as const)('words a likely platform of %s confidence', (confidence, spoken, status, strong) => {
    const row = departure({ platform: '4', platformStatus: 'likely', platformConfidence: confidence as never });
    expect(boardPlatform(row)).toEqual({ kind: 'platform', label: '4', spoken, status, strong, note: status });
  });

  it('ignores a confidence on a platform that is not likely', () => {
    const row = departure({ platform: '4', platformStatus: 'expected', platformConfidence: 'weak' });
    expect(boardPlatform(row)).toMatchObject({ status: 'expected', strong: false });
  });

  it('never reads an unknown platform status as confirmed', () => {
    const row = departure({ platform: '4', platformStatus: 'someFutureValue' as never });
    expect(boardPlatform(row)).toMatchObject({ spoken: 'Platform 4, likely', status: 'likely', note: 'likely' });
    expect(boardPlatform({ ...row, platform: null })).toMatchObject({ kind: 'none' });
  });

  it('says "To be announced" and leaves a row with no platform empty', () => {
    expect(boardPlatform(departure({ platformStatus: 'toBeAnnounced' }))).toEqual({
      kind: 'toBeAnnounced',
      text: 'To be announced',
    });
    expect(boardPlatform(departure({ platformStatus: 'none' }))).toMatchObject({ kind: 'none' });
  });

  it('treats a platform status with no platform as none', () => {
    expect(boardPlatform(departure({ platformStatus: 'confirmed', platform: null }))).toMatchObject({ kind: 'none' });
  });
});

describe('boardStatus', () => {
  it('words on time quietly, and never calls a train with no live data on time', () => {
    expect(boardStatus(departure({ status: 'onTime', delayMinutes: 0 }))).toEqual({
      kind: 'onTime',
      tone: 'good',
      text: 'On time',
      marker: null,
      spoken: 'On time',
      detail: null,
    });
    expect(boardStatus(departure({ status: 'booked' }))).toEqual({
      kind: 'booked',
      tone: 'neutral',
      text: 'Booked',
      marker: null,
      spoken: 'Booked',
      detail: null,
    });
  });

  it('makes the expected time the status of a late train, with the delay for a screen reader', () => {
    expect(
      boardStatus(departure({ status: 'delayed', delayMinutes: 3, expected: '10:09', expectedDayOffset: 0 })),
    ).toEqual({
      kind: 'delayed',
      tone: 'mild',
      text: 'Exp 10:09',
      marker: null,
      spoken: 'Expected 10:09, 3 minutes late',
      detail: null,
    });
    expect(
      boardStatus(departure({ status: 'delayed', delayMinutes: 1, expected: '10:07', expectedDayOffset: 0 })).spoken,
    ).toBe('Expected 10:07, 1 minute late');
  });

  it('adds a visible "min late" line from 15 minutes', () => {
    const at14 = boardStatus(
      departure({ status: 'delayed', delayMinutes: 14, expected: '10:20', expectedDayOffset: 0 }),
    );
    expect(at14.detail).toBeNull();
    const at15 = boardStatus(
      departure({ status: 'delayed', delayMinutes: 15, expected: '10:21', expectedDayOffset: 0 }),
    );
    expect(at15).toMatchObject({ text: 'Exp 10:21', detail: '15 min late' });
    expect(at15.spoken).toBe('Expected 10:21, 15 minutes late');
  });

  it('carries the "+1" and "next day" for an expected time past midnight', () => {
    const status = boardStatus(
      departure({ scheduled: '23:50', status: 'delayed', delayMinutes: 20, expected: '00:10', expectedDayOffset: 1 }),
    );
    expect(status.text).toBe('Exp 00:10');
    expect(status.marker).toEqual({ short: '+1', spoken: 'next day' });
    expect(status.spoken).toBe('Expected 00:10 next day, 20 minutes late');
  });

  it('falls back to the minutes, then to "Delayed", when there is no expected time', () => {
    expect(boardStatus(departure({ status: 'delayed', delayMinutes: 7 }))).toMatchObject({
      text: '7 min late',
      spoken: '7 minutes late',
      detail: null,
    });
    expect(
      boardStatus(departure({ status: 'delayed', delayMinutes: 7, expected: '10:06', expectedDayOffset: 0 })).text,
    ).toBe('7 min late');
    expect(boardStatus(departure({ status: 'delayed', delayMinutes: null }))).toMatchObject({
      text: 'Delayed',
      spoken: 'Delayed',
    });
    expect(boardStatus(departure({ status: 'delayed', delayMinutes: 0 })).text).toBe('Delayed');
  });

  it('says only the expected time when the delay is not known', () => {
    expect(
      boardStatus(departure({ status: 'delayed', delayMinutes: null, expected: '10:09', expectedDayOffset: 0 })),
    ).toMatchObject({ text: 'Exp 10:09', spoken: 'Expected 10:09', detail: null });
  });

  it.each([
    [1, 'mild'],
    [9, 'mild'],
    [10, 'late'],
    [29, 'late'],
    [30, 'severe'],
    [95, 'severe'],
  ] as const)('tones a %i minute delay %s', (delayMinutes, tone) => {
    expect(boardStatus(departure({ status: 'delayed', delayMinutes })).tone).toBe(tone);
  });

  it('tones a delay of unknown length mild', () => {
    expect(boardStatus(departure({ status: 'delayed', delayMinutes: null })).tone).toBe('mild');
  });

  it('carries the cancellation reason, or none', () => {
    expect(
      boardStatus(departure({ status: 'cancelled', isCancelled: true, cancelReason: 'A fault with the train' })),
    ).toEqual({
      kind: 'cancelled',
      tone: 'severe',
      text: 'Cancelled',
      marker: null,
      spoken: 'Cancelled',
      detail: 'A fault with the train',
    });
    expect(boardStatus(departure({ status: 'cancelled', isCancelled: true })).detail).toBeNull();
  });
});

describe('boardRow', () => {
  it('has no expected time of its own: the status carries it', () => {
    const row = boardRow(departure({ status: 'delayed', delayMinutes: 3, expected: '10:09', expectedDayOffset: 0 }), 0);
    expect(row).not.toHaveProperty('expected');
    expect(row.scheduled).toEqual({ text: '10:06', marker: null });
    expect(row.status.text).toBe('Exp 10:09');
  });

  it('marks times past midnight with the "+1" convention', () => {
    const row = boardRow(departure({ scheduled: '00:15', dayOffset: 1 }), 0);
    expect(row.scheduled.marker).toEqual({ short: '+1', spoken: 'next day' });
  });

  it('strikes through a cancelled train and shows no expected time', () => {
    const row = boardRow(
      departure({ status: 'cancelled', isCancelled: true, expected: '10:09', expectedDayOffset: 0 }),
      0,
    );
    expect(row.struck).toBe(true);
    expect(row.status.text).toBe('Cancelled');
  });

  it('names the destination and the operator, falling back to codes', () => {
    expect(boardRow(departure(), 0)).toMatchObject({
      destination: 'Bristol Temple Meads',
      operator: 'Great Western Railway',
    });
    expect(boardRow(departure({ destinationName: null, operatorName: null }), 0)).toMatchObject({
      destination: 'BRI',
      operator: 'Operator GW',
    });
    expect(
      boardRow(departure({ destinationName: null, destinationCrs: null, operator: null, operatorName: null }), 0),
    ).toMatchObject({ destination: 'Unknown destination', operator: 'Unknown operator' });
  });
});

describe('boardView', () => {
  const board: StationBoard = {
    crs: 'PAD',
    liveDataAvailable: true,
    name: 'London Paddington',
    serviceDate: '2026-11-28',
    generatedAt: '2026-11-28T10:00:07Z',
    board: 'departures',
    hasMore: false,
    departures: [departure()],
    attribution: [{ licence: 'x', text: 'powered by NationalRail (Train Information Services Ltd)' }],
  };

  it('words the heading and the freshness line, in UK time', () => {
    const view = boardView(board, 'PAD');
    expect(view.heading).toBe('Departures from London Paddington');
    expect(view.updated).toBe('Updated 10:00');
    expect(boardView({ ...board, generatedAt: '2026-07-01T10:00:07Z' }, 'PAD').updated).toBe('Updated 11:00');
  });

  it('falls back to the station name the page knows', () => {
    expect(boardView({ ...board, name: null }, 'London Paddington').heading).toBe('Departures from London Paddington');
  });
});

describe('operator filter', () => {
  it('reads only a two-letter upper-case code from the query', () => {
    expect(parseOperatorParam('GW')).toBe('GW');
    expect(parseOperatorParam(['SW', 'GW'])).toBe('SW');
    for (const bad of [undefined, '', 'gw', 'G', 'GWR', 'G1', 'GW,SW', ' GW', 'GW\n']) {
      expect(parseOperatorParam(bad)).toBeNull();
    }
  });

  it('lists each operator on the rows once, sorted by name', () => {
    const options = operatorOptions([
      departure({ operator: 'GW', operatorName: 'Great Western Railway' }),
      departure({ operator: 'SW', operatorName: 'South Western Railway' }),
      departure({ operator: 'GW', operatorName: 'Great Western Railway' }),
      departure({ operator: 'XC', operatorName: null }),
      departure({ operator: null, operatorName: null }),
      departure({ operator: 'GR', operatorName: 'LNER' }),
    ]);
    expect(options).toEqual([
      { value: 'GW', label: 'Great Western Railway' },
      { value: 'GR', label: 'LNER' },
      { value: 'XC', label: 'Operator XC' },
      { value: 'SW', label: 'South Western Railway' },
    ]);
  });

  it('shows the picker for two operators or a filtered board, not for one', () => {
    const one = [{ value: 'GW', label: 'Great Western Railway' }];
    expect(showOperatorFilter(one, null)).toBe(false);
    expect(showOperatorFilter([], null)).toBe(false);
    expect(showOperatorFilter([...one, { value: 'SW', label: 'South Western Railway' }], null)).toBe(true);
    expect(showOperatorFilter(one, 'GW')).toBe(true);
    expect(showOperatorFilter(one, null, true)).toBe(true);
  });

  it('puts the operator in the heading', () => {
    const board: StationBoard = {
      crs: 'PAD',
      liveDataAvailable: true,
      name: 'London Paddington',
      serviceDate: '2026-11-28',
      generatedAt: '2026-11-28T10:00:07Z',
      board: 'departures',
      hasMore: false,
      departures: [],
      attribution: [],
    };
    expect(boardView(board, 'PAD', 'Great Western Railway').heading).toBe(
      'Departures from London Paddington, Great Western Railway',
    );
  });
});

function arrival(overrides: Partial<StationBoardArrival> = {}): StationBoardArrival {
  return {
    uid: 'G54321',
    stationCrs: 'PAD',
    stationLabel: null,
    serviceDate: '2026-11-28',
    scheduled: '10:06',
    dayOffset: 0,
    expected: null,
    expectedDayOffset: null,
    originCrs: 'BRI',
    originName: 'Bristol Temple Meads',
    destinationCrs: 'PAD',
    destinationName: 'London Paddington',
    terminates: true,
    operator: 'GW',
    operatorName: 'Great Western Railway',
    headcode: '1A23',
    platform: null,
    platformStatus: 'none',
    platformBasis: null,
    platformConfidence: null,
    via: null,
    status: 'booked',
    delayMinutes: null,
    overdue: false,
    isCancelled: false,
    cancelReason: null,
    ...overrides,
  };
}

describe('arrivals', () => {
  const arrivals: StationBoard = {
    crs: 'PAD',
    liveDataAvailable: true,
    name: 'London Paddington',
    serviceDate: '2026-11-28',
    generatedAt: '2026-11-28T10:00:07Z',
    board: 'arrivals',
    hasMore: false,
    departures: [],
    arrivals: [arrival()],
    attribution: [],
  };

  it('reads ?board= as arrivals only for the word arrivals', () => {
    expect(parseBoardParam('arrivals')).toBe('arrivals');
    expect(parseBoardParam(['arrivals', 'x'])).toBe('arrivals');
    for (const other of [undefined, '', 'departures', 'Arrivals', 'x', ['x', 'arrivals']]) {
      expect(parseBoardParam(other)).toBe('departures');
    }
  });

  it('shows the origin, the arrival time and the status of a row', () => {
    const row = arrivalRow(
      arrival({ scheduled: '10:06', expected: '10:09', expectedDayOffset: 0, status: 'delayed', delayMinutes: 3 }),
      0,
    );
    expect(row.destination).toBe('Bristol Temple Meads');
    expect(row.scheduled).toEqual({ text: '10:06', marker: null });
    expect(row.status).toMatchObject({ kind: 'delayed', text: 'Exp 10:09', spoken: 'Expected 10:09, 3 minutes late' });
  });

  it('falls back to the origin code, then to a plain word', () => {
    expect(arrivalRow(arrival({ originName: null }), 0).destination).toBe('BRI');
    expect(arrivalRow(arrival({ originName: null, originCrs: null }), 0).destination).toBe('Unknown origin');
  });

  it('says a cancelled arrival is cancelled', () => {
    const row = arrivalRow(arrival({ isCancelled: true, status: 'cancelled', cancelReason: 'A fault' }), 0);
    expect(row.struck).toBe(true);
    expect(row.status).toMatchObject({ kind: 'cancelled', tone: 'severe', detail: 'A fault' });
  });

  it('words the platform as confirmed, expected, booked and likely, as on departures', () => {
    const platform = (overrides: Partial<StationBoardArrival>) => arrivalRow(arrival(overrides), 0).platform;
    expect(platform({ platform: '4', platformStatus: 'confirmed' })).toMatchObject({
      spoken: 'Platform 4',
      note: null,
    });
    expect(platform({ platform: '4', platformStatus: 'expected' })).toMatchObject({
      spoken: 'Platform 4, expected',
      note: 'expected',
    });
    expect(platform({ platform: '4', platformStatus: 'booked' })).toMatchObject({
      spoken: 'Platform 4, booked',
      note: 'booked',
    });
    expect(platform({ platform: '4', platformStatus: 'likely', platformBasis: 'inbound' })).toMatchObject({
      status: 'likely',
      spoken: 'Platform 4, likely',
      note: 'likely',
    });
  });

  it('builds the arrivals view with its heading, rows and empty messages', () => {
    const view = boardView(arrivals, 'PAD');
    expect(view.kind).toBe('arrivals');
    expect(view.heading).toBe('Arrivals at London Paddington');
    expect(view.rows).toHaveLength(1);
    expect(view.empty).toBe('No arrivals are scheduled at this station right now.');
    expect(boardView(arrivals, 'PAD', 'Great Western Railway')).toMatchObject({
      heading: 'Arrivals at London Paddington, Great Western Railway',
      empty: 'No more arrivals listed for Great Western Railway today.',
    });
  });

  it('keeps the departures empty messages', () => {
    const { arrivals: _unused, ...rest } = arrivals;
    const departures: StationBoard = { ...rest, board: 'departures' };
    expect(boardView(departures, 'PAD').empty).toBe('No departures are scheduled from this station right now.');
    expect(boardView(departures, 'PAD', 'GWR').empty).toBe('No more departures listed for GWR today.');
  });

  it('lists the rows of whichever board the api answered with', () => {
    expect(boardRowsOf(arrivals)).toEqual([arrival()]);
    expect(boardRowsOf({ ...arrivals, board: 'departures', departures: [departure()] })).toEqual([departure()]);
  });
});

describe('statusIcon', () => {
  const icon = (overrides: Partial<StationBoardDeparture>) => statusIcon(boardStatus(departure(overrides)));

  it('gives each tone its own glyph, the severe delay a shape apart from the milder ones', () => {
    expect(icon({ status: 'onTime' })).toBe('check');
    expect(icon({ status: 'booked' })).toBe('clock');
    expect(icon({ status: 'delayed', delayMinutes: 3 })).toBe('warning');
    expect(icon({ status: 'delayed', delayMinutes: null })).toBe('warning');
    expect(icon({ status: 'delayed', delayMinutes: 29 })).toBe('warning');
    expect(icon({ status: 'delayed', delayMinutes: 30 })).toBe('severe');
    expect(icon({ status: 'delayed', delayMinutes: 90 })).toBe('severe');
    expect(icon({ status: 'cancelled', isCancelled: true })).toBe('cross');
  });
});

describe('via on a loop service', () => {
  it('puts the apex after a departure destination', () => {
    const row = boardRow(departure({ destinationName: 'London Waterloo', via: 'Hounslow' }), 0);
    expect(row.destination).toBe('London Waterloo via Hounslow');
  });

  it('leaves a departure without a via as it was', () => {
    expect(boardRow(departure({ via: null }), 0).destination).toBe('Bristol Temple Meads');
  });

  it('puts the apex after the origin of a loop arrival', () => {
    const row = arrivalRow(
      arrival({ originName: 'London Waterloo', destinationName: 'London Waterloo', via: 'Hounslow' }),
      0,
    );
    expect(row.destination).toBe('London Waterloo via Hounslow');
  });

  it('leaves an arrival without a via, or not a loop, as it was', () => {
    expect(arrivalRow(arrival({ via: null }), 0).destination).toBe('Bristol Temple Meads');
    expect(arrivalRow(arrival({ via: 'Hounslow' }), 0).destination).toBe('Bristol Temple Meads');
  });
});

describe('booked rows past their time', () => {
  // 10:30 on 2026-11-28 in London (GMT), so 10:06 is past and 10:45 is not.
  const NOW = Date.parse('2026-11-28T10:30:00Z');

  it('says there is no live information, neutral, never on time', () => {
    const status = boardStatus(departure({ status: 'booked', scheduled: '10:06' }), NOW);
    expect(status).toMatchObject({ kind: 'unconfirmed', text: 'No live information', tone: 'neutral' });
    expect(status.spoken).toBe('No live information');
    expect(statusIcon(status)).toBe('clock');
  });

  it('leaves a booked row still to come as Booked', () => {
    expect(boardStatus(departure({ status: 'booked', scheduled: '10:45' }), NOW).kind).toBe('booked');
  });

  it('leaves a booked row as Booked when no clock is given', () => {
    expect(boardStatus(departure({ status: 'booked', scheduled: '10:06' })).kind).toBe('booked');
  });

  it('does not touch live statuses', () => {
    expect(boardStatus(departure({ status: 'onTime', scheduled: '10:06' }), NOW).kind).toBe('onTime');
  });

  it('reads the day offset and the UK clock in summer', () => {
    // 00:30 UK on 2026-07-02 is 23:30Z on the 1st.
    const summer = Date.parse('2026-07-01T23:30:00Z');
    expect(boardStatus(departure({ serviceDate: '2026-07-01', scheduled: '23:50', dayOffset: 0 }), summer).kind).toBe(
      'unconfirmed',
    );
    expect(boardStatus(departure({ serviceDate: '2026-07-01', scheduled: '00:10', dayOffset: 1 }), summer).kind).toBe(
      'unconfirmed',
    );
    expect(boardStatus(departure({ serviceDate: '2026-07-01', scheduled: '00:45', dayOffset: 1 }), summer).kind).toBe(
      'booked',
    );
  });
});

describe('operators', () => {
  it('names an operator-less row Unknown operator', () => {
    expect(boardRow(departure({ operator: '', operatorName: null }), 0).operator).toBe('Unknown operator');
    expect(boardRow(departure({ operator: null, operatorName: '  ' }), 0).operator).toBe('Unknown operator');
  });

  it('keeps an operator code with no name, and a name', () => {
    expect(boardRow(departure({ operator: 'ZZ', operatorName: null }), 0).operator).toBe('Operator ZZ');
    expect(boardRow(departure(), 0).operator).toBe('Great Western Railway');
  });

  it('keeps the empty operator out of the picker, so it cannot clash with All operators', () => {
    const options = operatorOptions([departure({ operator: '', operatorName: null }), departure({ operator: 'XC' })]);
    expect(options.map((o) => o.value)).toEqual(['XC']);
  });
});

describe('hasMore', () => {
  const view = (hasMore: boolean) =>
    boardView(
      {
        crs: 'PAD',
        liveDataAvailable: true,
        name: 'London Paddington',
        serviceDate: '2026-11-28',
        generatedAt: '2026-11-28T10:00:07Z',
        board: 'departures',
        departures: [departure()],
        hasMore,
        attribution: [],
      },
      'x',
    );

  it('adds a note only when more rows exist', () => {
    expect(view(true).moreNote).toBe('There are more trains after these. Use Later trains to see them.');
    expect(view(false).moreNote).toBeNull();
  });
});
