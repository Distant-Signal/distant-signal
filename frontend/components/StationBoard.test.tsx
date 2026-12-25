import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { visibleText } from '@/test/routeText';
import { StationBoard } from './StationBoard';
import type { StationBoard as Board, StationBoardArrival, StationBoardDeparture } from '@/lib/types';

function departure(overrides: Partial<StationBoardDeparture>): StationBoardDeparture {
  return {
    uid: 'G1',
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

function board(departures: StationBoardDeparture[], extra: Partial<Board> = {}): Board {
  return {
    crs: 'PAD',
    liveDataAvailable: true,
    name: 'London Paddington',
    serviceDate: '2026-11-28',
    generatedAt: '2026-11-28T10:00:07Z',
    board: 'departures',
    departures,
    hasMore: false,
    attribution: [{ licence: 'x', text: 'powered by NationalRail (Train Information Services Ltd)' }],
    ...extra,
  };
}

function renderBoard(
  data: Board,
  extra: {
    operator?: string | null;
    operators?: { value: string; label: string }[];
    operatorRejected?: boolean;
    now?: number;
  } = {},
) {
  return renderWithMantine(<StationBoard board={data} crs="PAD" fallbackName="London Paddington" {...extra} />);
}

const TWO_OPERATORS = [
  { value: 'GW', label: 'Great Western Railway' },
  { value: 'XC', label: 'CrossCountry' },
];

const LIKELY_NOTE = 'A platform marked likely or possible is our best guess and can change shortly before departure.';

describe('StationBoard', () => {
  it('says once that a likely platform is a guess when departures have likely rows', () => {
    renderBoard(
      board([
        departure({ uid: 'L1', platform: '6', platformStatus: 'likely' }),
        departure({ uid: 'L2', platform: '7', platformStatus: 'likely' }),
      ]),
    );
    expect(screen.getAllByText(LIKELY_NOTE)).toHaveLength(1);
  });

  it('says the note for possible rows alone', () => {
    renderBoard(board([departure({ uid: 'W1', platform: '6', platformStatus: 'likely', platformConfidence: 'weak' })]));
    expect(screen.getAllByText(LIKELY_NOTE)).toHaveLength(1);
  });

  it('shows each confidence tier with its word, outline class and spoken text', () => {
    renderBoard(
      board([
        departure({ uid: 'T1', platform: '1', platformStatus: 'likely', platformConfidence: 'strong' }),
        departure({ uid: 'T2', platform: '2', platformStatus: 'likely', platformConfidence: 'standard' }),
        departure({ uid: 'T3', platform: '3', platformStatus: 'likely', platformConfidence: 'weak' }),
        departure({ uid: 'T4', platform: '4', platformStatus: 'likely', platformConfidence: null }),
        departure({ uid: 'T5', platform: '5', platformStatus: 'confirmed' }),
      ]),
    );
    const [, strong, standard, weak, unknown, confirmed] = screen.getAllByRole('row');
    const box = (row: HTMLElement) => row.querySelector('[class*="platformBox"]')!;

    expect(strong!).toHaveTextContent('Platform 1, likely');
    expect(box(strong!).className).toMatch(/likely/);
    expect(box(strong!).className).toMatch(/strong/);
    expect(visibleText(strong!)).toContain('likely');

    expect(standard!).toHaveTextContent('Platform 2, likely');
    expect(box(standard!).className).toMatch(/likely/);
    expect(box(standard!).className).not.toMatch(/strong|possible/);

    expect(weak!).toHaveTextContent('Platform 3, possible');
    expect(box(weak!).className).toMatch(/possible/);
    expect(box(weak!).className).not.toMatch(/likely|strong/);
    expect(visibleText(weak!)).toContain('possible');
    expect(visibleText(weak!)).not.toContain('likely');

    expect(unknown!).toHaveTextContent('Platform 4, likely');
    expect(box(unknown!).className).toBe(box(standard!).className);

    expect(box(confirmed!).className).not.toMatch(/strong|likely|possible/);
  });

  it('shows a loop departure with its via', () => {
    renderBoard(board([departure({ destinationName: 'London Waterloo', via: 'Hounslow' })]));
    expect(screen.getByText('London Waterloo via Hounslow')).toBeInTheDocument();
  });

  it('leaves the likely note out without likely rows', () => {
    renderBoard(
      board([
        departure({ uid: 'C', platform: '1', platformStatus: 'confirmed' }),
        departure({ uid: 'E', platform: '2', platformStatus: 'expected' }),
        departure({ uid: 'T', platformStatus: 'toBeAnnounced' }),
      ]),
    );
    expect(screen.queryByText(LIKELY_NOTE)).not.toBeInTheDocument();
  });

  const rows = [
    departure({
      uid: 'A',
      scheduled: '10:06',
      expected: '10:09',
      expectedDayOffset: 0,
      platform: '4',
      platformStatus: 'confirmed',
      status: 'delayed',
      delayMinutes: 3,
    }),
    departure({
      uid: 'B',
      scheduled: '10:15',
      destinationName: 'Oxford',
      platform: '9',
      platformStatus: 'booked',
      status: 'booked',
    }),
    departure({
      uid: 'C',
      scheduled: '10:30',
      destinationName: 'Reading',
      platformStatus: 'toBeAnnounced',
      status: 'cancelled',
      isCancelled: true,
      cancelReason: 'A fault with the train',
    }),
    departure({
      uid: 'D',
      scheduled: '00:15',
      dayOffset: 1,
      destinationName: 'Penzance',
      platform: '2',
      platformStatus: 'expected',
      status: 'onTime',
      delayMinutes: 0,
    }),
  ];

  it('is a table named for the station, with column headers', () => {
    renderBoard(board(rows));
    const table = screen.getByRole('table', { name: 'Departures from London Paddington' });
    const headers = within(table).getAllByRole('columnheader');
    expect(headers.map((h) => h.textContent)).toEqual(['Time', 'Destination', 'Operator', 'Platform', 'Status']);
    for (const header of headers) expect(header).toHaveAttribute('scope', 'col');
    expect(within(table).getAllByRole('row')).toHaveLength(rows.length + 1);
  });

  it('words each row: times, platform, status', () => {
    renderBoard(board(rows));
    const [, delayed, booked, cancelled, onTime] = screen.getAllByRole('row');
    expect(within(delayed!).getAllByRole('cell')[0]!).toHaveTextContent(/^10:06$/);
    expect(delayed!).toHaveTextContent('Platform 4');
    expect(delayed!).not.toHaveTextContent('Platform 4, booked');
    expect(visibleText(delayed!)).toContain('Exp 10:09');
    expect(delayed!).toHaveTextContent('Expected 10:09, 3 minutes late');
    expect(visibleText(delayed!)).not.toContain('Delayed');

    expect(booked!).toHaveTextContent('Platform 9, booked');
    expect(visibleText(booked!)).toContain('booked');
    expect(visibleText(booked!)).not.toMatch(/on time/i);
    expect(visibleText(booked!)).toContain('Booked');

    expect(visibleText(cancelled!)).toContain('To be announced');
    expect(visibleText(cancelled!)).toContain('Cancelled');
    expect(visibleText(cancelled!)).toContain('A fault with the train');

    expect(visibleText(onTime!)).toContain('00:15+1');
    expect(onTime!).toHaveTextContent('next day');
    expect(visibleText(onTime!)).toContain('On time');
    expect(onTime!).toHaveTextContent('Platform 2, expected');
    expect(visibleText(onTime!)).toContain('expected');
    expect(visibleText(delayed!)).not.toMatch(/expected|booked/);
  });

  it('says an expected time once, in the status, and never under the booked time', () => {
    renderBoard(
      board([departure({ uid: 'L1', status: 'delayed', delayMinutes: 13, expected: '10:19', expectedDayOffset: 0 })]),
    );
    const [, row] = screen.getAllByRole('row');
    const [time, , , , status] = within(row!).getAllByRole('cell');
    expect(time!).toHaveTextContent(/^10:06$/);
    expect(time!).not.toHaveTextContent(/exp/i);
    expect(visibleText(row!).match(/Exp /g)).toHaveLength(1);
    expect(visibleText(status!)).toBe('Exp 10:19');
    expect(status!).toHaveTextContent('Expected 10:19, 13 minutes late');
  });

  it('adds "N min late" under the expected time of a very late train, and the +1 of a later day', () => {
    renderBoard(
      board([
        departure({ uid: 'V1', status: 'delayed', delayMinutes: 25, expected: '10:31', expectedDayOffset: 0 }),
        departure({
          uid: 'V2',
          scheduled: '23:50',
          status: 'delayed',
          delayMinutes: 20,
          expected: '00:10',
          expectedDayOffset: 1,
        }),
        departure({ uid: 'V3', status: 'delayed', delayMinutes: null }),
      ]),
    );
    const [, veryLate, pastMidnight, unknown] = screen.getAllByRole('row');
    expect(visibleText(veryLate!)).toContain('Exp 10:31');
    expect(visibleText(veryLate!)).toContain('25 min late');
    expect(visibleText(pastMidnight!)).toContain('Exp 00:10+1');
    expect(pastMidnight!).toHaveTextContent('Expected 00:10 next day, 20 minutes late');
    expect(visibleText(unknown!)).toContain('Delayed');
  });

  it('shows a cancellation with its reason when there is one', () => {
    renderBoard(
      board([
        departure({ uid: 'X1', status: 'cancelled', isCancelled: true, cancelReason: 'A fault with the train' }),
        departure({ uid: 'X2', status: 'cancelled', isCancelled: true }),
      ]),
    );
    const [, withReason, without] = screen.getAllByRole('row');
    expect(visibleText(withReason!)).toContain('Cancelled');
    expect(visibleText(withReason!)).toContain('A fault with the train');
    expect(visibleText(without!)).toContain('Cancelled');
    expect(without!.querySelector('[class*="statusDetail"]')).toBeNull();
    expect(withReason!.querySelector('[class*="struck"]')).not.toBeNull();
    expect(withReason!.querySelector('[data-icon="cross"]')).toHaveAttribute('aria-hidden', 'true');
  });

  it('keeps the icons out of the accessible name and sets the status text on one line', () => {
    renderBoard(board(rows));
    for (const row of screen.getAllByRole('row').slice(1)) {
      const status = within(row).getAllByRole('cell')[4]!;
      for (const icon of status.querySelectorAll('svg')) expect(icon).toHaveAttribute('aria-hidden', 'true');
      expect(status.querySelector('[class*="statusLine"]')).not.toBeNull();
    }
  });

  it('sets a colour tone per severity alongside the words and a different icon for each', () => {
    renderBoard(
      board([
        departure({ uid: 'T1', status: 'onTime', delayMinutes: 0 }),
        departure({ uid: 'T2', status: 'delayed', delayMinutes: 4, expected: '10:10', expectedDayOffset: 0 }),
        departure({ uid: 'T3', status: 'delayed', delayMinutes: 12, expected: '10:18', expectedDayOffset: 0 }),
        departure({ uid: 'T4', status: 'delayed', delayMinutes: 40, expected: '10:46', expectedDayOffset: 0 }),
        departure({ uid: 'T5', status: 'cancelled', isCancelled: true }),
        departure({ uid: 'T6', status: 'booked' }),
      ]),
    );
    const rows = screen.getAllByRole('row').slice(1);
    const tones = rows.map((row) => row.querySelector('[data-tone]')!.getAttribute('data-tone'));
    expect(tones).toEqual(['good', 'mild', 'late', 'severe', 'severe', 'neutral']);
    expect(visibleText(rows[1]!)).toContain('Exp 10:10');
    expect(rows[0]!.querySelector('svg')).not.toBeNull();
    expect(rows[1]!.querySelector('[data-icon="warning"]')).not.toBeNull();
    expect(rows[2]!.querySelector('[data-icon="warning"]')).not.toBeNull();
    expect(rows[3]!.querySelector('[data-icon="severe"]')).toHaveAttribute('aria-hidden', 'true');
    expect(rows[3]!.querySelector('[data-icon="warning"]')).toBeNull();
    expect(rows[4]!.querySelector('[data-icon="cross"]')).not.toBeNull();
    expect(rows[5]!.querySelector('[data-icon="clock"]')).not.toBeNull();
    expect(rows[4]!.className).toMatch(/rowCancelled/);
    expect(rows[3]!.className).not.toMatch(/rowCancelled/);
  });

  it('shows each platform state with its own box and word, and a missing one as a dash', () => {
    renderBoard(
      board([
        departure({ uid: 'P1', platform: '1', platformStatus: 'confirmed' }),
        departure({ uid: 'P2', platform: '2', platformStatus: 'expected' }),
        departure({ uid: 'P3', platform: '3', platformStatus: 'booked' }),
        departure({ uid: 'P6', platform: '6', platformStatus: 'likely' }),
        departure({ uid: 'P4', platformStatus: 'toBeAnnounced' }),
        departure({ uid: 'P5', platformStatus: 'none' }),
      ]),
    );
    const [, confirmed, expected, booked, likely, tba, none] = screen.getAllByRole('row');
    const box = (row: HTMLElement) => row.querySelector('[class*="platformBox"]');

    expect(confirmed!).toHaveTextContent('Platform 1');
    expect(confirmed!).not.toHaveTextContent('Platform 1,');
    expect(box(confirmed!)!.className).toMatch(/confirmed/);
    expect(visibleText(confirmed!)).not.toMatch(/expected|booked/);

    expect(expected!).toHaveTextContent('Platform 2, expected');
    expect(box(expected!)!.className).toMatch(/expected/);
    expect(visibleText(expected!)).toContain('expected');

    expect(booked!).toHaveTextContent('Platform 3, booked');
    expect(box(booked!)!.className).toMatch(/booked/);

    expect(likely!).toHaveTextContent('Platform 6, likely');
    expect(box(likely!)!.className).toMatch(/likely/);
    expect(visibleText(likely!)).toContain('likely');
    expect(likely!).not.toHaveTextContent('confirmed');

    expect(visibleText(tba!)).toContain('To be announced');
    expect(box(tba!)).toBeNull();
    expect(none!).toHaveTextContent('No platform information');
    // Still heard on a narrow board, whose platform is a line under the
    // destination; the column's dash isn't repeated there.
    const underDestination = none!.querySelector<HTMLElement>('td:nth-child(2)')!;
    expect(underDestination).toHaveTextContent('No platform information');
    expect(visibleText(underDestination)).not.toContain('-');
    expect(box(none!)).toBeNull();
  });

  it('links to the train search for later trains and credits National Rail verbatim', () => {
    renderBoard(board(rows));
    expect(screen.getByRole('link', { name: 'Later trains' })).toHaveAttribute('href', '/trains?station=PAD');
    expect(screen.getByText('Updated 10:00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /powered by NationalRail/ })).toBeInTheDocument();
    expect(visibleText(document.querySelector('[data-nre-credit]')!)).toContain(
      'powered by NationalRail (Train Information Services Ltd)',
    );
  });

  it('shows any further credit the api asks for', () => {
    renderBoard(board(rows, { attribution: [{ licence: 'y', text: 'Contains other data' }] }));
    expect(screen.getByText('Contains other data')).toBeInTheDocument();
  });

  it('keeps the operator in the destination cell for a phone and in its own column for a desktop', () => {
    renderBoard(board([rows[0]!]));
    expect(screen.getAllByText('Great Western Railway')).toHaveLength(2);
  });

  it('says so, not an empty table, when no more trains are listed', () => {
    renderBoard(board([]));
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText('No departures are scheduled from this station right now.')).toBeInTheDocument();
  });

  describe('operator filter', () => {
    it('is a labelled select and a Show button in a GET form, with every operator and All operators', () => {
      renderBoard(board(rows), { operators: TWO_OPERATORS });
      const select = screen.getByRole('combobox', { name: 'Operator' });
      expect(select).toHaveAttribute('name', 'operator');
      expect(select).toHaveValue('');
      expect(
        within(select)
          .getAllByRole('option')
          .map((o) => o.textContent),
      ).toEqual(['All operators', 'Great Western Railway', 'CrossCountry']);
      const form = select.closest('form');
      expect(form).toHaveAttribute('method', 'get');
      expect(form).toHaveAttribute('action', '/stations/PAD#board');
      expect(within(form as HTMLElement).getByRole('button', { name: 'Show' })).toHaveAttribute('type', 'submit');
    });

    it('is hidden when the board has fewer than two operators', () => {
      renderBoard(board(rows), { operators: [TWO_OPERATORS[0]!] });
      expect(screen.queryByRole('combobox', { name: 'Operator' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Show' })).toBeNull();
    });

    it('stays with a note when a requested operator was rejected, even for one operator', () => {
      renderBoard(board(rows), { operators: [TWO_OPERATORS[0]!], operatorRejected: true });
      expect(screen.getByRole('combobox', { name: 'Operator' })).toHaveValue('');
      expect(screen.getByText("We don't have trains for that operator here.")).toBeInTheDocument();
    });

    it('has no note when the picker is simply shown', () => {
      renderBoard(board(rows), { operators: TWO_OPERATORS });
      expect(screen.queryByText("We don't have trains for that operator here.")).toBeNull();
    });

    it('names the chosen operator in the heading, selects it, and says so when it has no rows', () => {
      renderBoard(board([]), { operator: 'GW', operators: TWO_OPERATORS });
      expect(
        screen.getByRole('heading', { name: 'Departures from London Paddington, Great Western Railway' }),
      ).toBeInTheDocument();
      expect(screen.getByRole('combobox', { name: 'Operator' })).toHaveValue('GW');
      expect(screen.getByText('No more departures listed for Great Western Railway today.')).toBeInTheDocument();
    });
  });
});

describe('StationBoard arrivals and the board switch', () => {
  const arrival: StationBoardArrival = {
    uid: 'A1',
    stationCrs: 'PAD',
    stationLabel: null,
    serviceDate: '2026-11-28',
    scheduled: '10:20',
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
    platform: '3',
    platformStatus: 'likely',
    platformBasis: 'inbound',
    platformConfidence: null,
    via: null,
    status: 'booked',
    delayMinutes: null,
    overdue: false,
    isCancelled: false,
    cancelReason: null,
  };
  const arrivalsBoard = (rows: StationBoardArrival[]): Board => board([], { board: 'arrivals', arrivals: rows });

  it('has two real links in a Board type nav, the departures one current by default', () => {
    renderBoard(board([departure({})]));
    const nav = screen.getByRole('navigation', { name: 'Board type' });
    expect(within(nav).getByRole('link', { name: 'Departures' })).toHaveAttribute('href', '/stations/PAD#board');
    expect(within(nav).getByRole('link', { name: 'Departures' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Arrivals' })).toHaveAttribute(
      'href',
      '/stations/PAD?board=arrivals#board',
    );
    expect(within(nav).getByRole('link', { name: 'Arrivals' })).not.toHaveAttribute('aria-current');
  });

  it('marks the arrivals link current on the arrivals board and keeps the operator', () => {
    renderBoard(arrivalsBoard([arrival]), { operator: 'GW', operators: TWO_OPERATORS });
    const nav = screen.getByRole('navigation', { name: 'Board type' });
    expect(within(nav).getByRole('link', { name: 'Arrivals' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Departures' })).toHaveAttribute(
      'href',
      '/stations/PAD?operator=GW#board',
    );
    expect(within(nav).getByRole('link', { name: 'Arrivals' })).toHaveAttribute(
      'href',
      '/stations/PAD?operator=GW&board=arrivals#board',
    );
  });

  it('shows the arrivals table with From, the origin and the likely platform', () => {
    renderBoard(arrivalsBoard([arrival]));
    const section = screen.getByRole('region', { name: 'Arrivals at London Paddington' });
    const table = within(section).getByRole('table', { name: 'Arrivals at London Paddington' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Time', 'From', 'Operator', 'Platform', 'Status']);
    const text = visibleText(table);
    expect(text).toContain('Bristol Temple Meads');
    expect(text).toContain('10:20');
    // In its own column, and in the line under the origin that replaces the
    // column on a narrow board.
    const spoken = within(table).getAllByText('Platform 3, likely');
    expect(spoken).toHaveLength(2);
    expect(spoken[0]!.closest('td')).toBe(within(table).getByRole('link').closest('td'));
    expect(within(section).getByRole('link', { name: 'Later trains' })).toHaveAttribute(
      'href',
      '/trains?station=PAD&board=arrivals',
    );
  });

  it('shows the likely platform note once on arrivals when a row is likely', () => {
    renderBoard(arrivalsBoard([arrival, { ...arrival, uid: 'A2' }]));
    expect(screen.getAllByText(LIKELY_NOTE)).toHaveLength(1);
  });

  it('leaves the likely note out of an arrivals board without likely rows', () => {
    renderBoard(arrivalsBoard([{ ...arrival, platformStatus: 'confirmed' }]));
    expect(screen.queryByText(LIKELY_NOTE)).not.toBeInTheDocument();
  });

  it('shows a loop arrival as origin via apex', () => {
    renderBoard(
      arrivalsBoard([
        { ...arrival, originName: 'London Waterloo', destinationName: 'London Waterloo', via: 'Hounslow' },
      ]),
    );
    expect(screen.getByText('London Waterloo via Hounslow')).toBeInTheDocument();
  });

  it('keeps the arrivals board when the operator picker is submitted', () => {
    const { container } = renderBoard(arrivalsBoard([arrival]), { operator: 'GW', operators: TWO_OPERATORS });
    expect(container.querySelector('input[type="hidden"][name="board"]')).toHaveValue('arrivals');
  });

  it('says there are no arrivals, with and without an operator', () => {
    const { unmount } = renderBoard(arrivalsBoard([]));
    expect(screen.getByText('No arrivals are scheduled at this station right now.')).toBeInTheDocument();
    unmount();
    renderBoard(arrivalsBoard([]), { operator: 'GW', operators: TWO_OPERATORS });
    expect(screen.getByText('No more arrivals listed for Great Western Railway today.')).toBeInTheDocument();
  });

  it('labels a booked row whose time has passed as No live information, not on time', () => {
    renderBoard(board([departure({ uid: 'P1', scheduled: '10:06' }), departure({ uid: 'P2', scheduled: '10:45' })]), {
      now: Date.parse('2026-11-28T10:30:00Z'),
    });
    const [, past, future] = screen.getAllByRole('row');
    expect(past!).toHaveTextContent('No live information');
    expect(past!).not.toHaveTextContent(/on time|cancelled/i);
    expect(past!.querySelector('[data-tone="neutral"]')).not.toBeNull();
    expect(future!).toHaveTextContent('Booked');
    expect(future!).not.toHaveTextContent('No live information');
  });

  it('says Unknown operator for an operator-less row, in both operator places', () => {
    renderBoard(board([departure({ operator: '', operatorName: null })]));
    expect(screen.getAllByText('Unknown operator')).toHaveLength(2);
  });

  it('says Operator ZZ for a code with no name, in both places and in the picker', () => {
    renderBoard(board([departure({ operator: 'ZZ', operatorName: null })]), {
      operators: [{ value: 'ZZ', label: 'Operator ZZ' }],
    });
    expect(screen.getAllByText('Operator ZZ').length).toBeGreaterThanOrEqual(2);
  });

  it('says there are more trains only when the board has more', () => {
    const { unmount } = renderBoard(board([departure({})], { hasMore: true }));
    expect(screen.getByText(/There are more trains after these/)).toBeInTheDocument();
    unmount();
    renderBoard(board([departure({})], { hasMore: false }));
    expect(screen.queryByText(/There are more trains/)).not.toBeInTheDocument();
  });
});

describe('StationBoard group boards', () => {
  const arrival: StationBoardArrival = {
    uid: 'A2',
    stationCrs: 'PAD',
    stationLabel: null,
    serviceDate: '2026-11-28',
    scheduled: '10:20',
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
  };

  it('labels a row at another station with its label, as text', () => {
    renderBoard(board([departure({ uid: 'X1', stationCrs: 'PDX', stationLabel: 'Crossrail platforms' })]));
    expect(screen.getByText('Crossrail platforms')).toBeVisible();
    expect(visibleText(document.body)).toContain('Crossrail platforms');
  });

  it('falls back to Other platforms when the row has no label', () => {
    renderBoard(board([departure({ uid: 'X2', stationCrs: 'SPL', stationLabel: null })]));
    expect(screen.getByText('Other platforms')).toBeVisible();
    expect(screen.queryByText('SPL')).not.toBeInTheDocument();
  });

  it('shows nothing on a row at the page station', () => {
    renderBoard(board([departure({ stationCrs: 'PAD', stationLabel: 'High level' })]));
    expect(screen.queryByText('High level')).not.toBeInTheDocument();
    expect(screen.queryByText('Other platforms')).not.toBeInTheDocument();
  });

  it('labels arrivals too', () => {
    renderBoard(
      board([], {
        board: 'arrivals',
        arrivals: [
          { ...arrival, stationCrs: 'PDX', stationLabel: 'Crossrail platforms' },
          { ...arrival, uid: 'A3', stationCrs: 'PAD' },
        ],
      }),
    );
    expect(screen.getAllByText('Crossrail platforms')).toHaveLength(1);
    expect(screen.queryByText('Other platforms')).not.toBeInTheDocument();
  });

  it('links to the group page with its name when given a parent', () => {
    renderWithMantine(
      <StationBoard
        board={board([departure({})], { crs: 'SPL', parentCrs: 'STP' })}
        crs="SPL"
        fallbackName="St Pancras Thameslink"
        parent={{ crs: 'STP', name: 'London St Pancras International' }}
      />,
    );
    expect(screen.getByRole('link', { name: 'See all trains at London St Pancras International' })).toHaveAttribute(
      'href',
      '/stations/STP',
    );
  });

  it('uses the code when the parent has no known name', () => {
    renderWithMantine(
      <StationBoard
        board={board([departure({})], { crs: 'SPL', parentCrs: 'STP' })}
        crs="SPL"
        fallbackName="x"
        parent={{ crs: 'STP', name: null }}
      />,
    );
    expect(screen.getByRole('link', { name: 'See all trains at STP' })).toBeVisible();
  });

  it('has no parent link without a parent', () => {
    renderBoard(board([departure({})]));
    expect(screen.queryByRole('link', { name: /See all trains at/ })).not.toBeInTheDocument();
  });
});

describe('StationBoard train links', () => {
  const arrival: StationBoardArrival = {
    uid: 'A9',
    stationCrs: 'PAD',
    stationLabel: null,
    serviceDate: '2026-11-28',
    scheduled: '10:20',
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
    platform: '3',
    platformStatus: 'confirmed',
    platformBasis: null,
    platformConfidence: null,
    via: null,
    status: 'onTime',
    delayMinutes: null,
    overdue: false,
    isCancelled: false,
    cancelReason: null,
  };

  it('links a departure to its train for the row service date, named for what it is', () => {
    renderBoard(
      board([
        departure({
          uid: 'C12345',
          destinationName: 'Manchester Piccadilly',
          scheduled: '14:35',
          platform: '7',
          platformStatus: 'confirmed',
          status: 'onTime',
        }),
      ]),
    );
    const link = screen.getByRole('link', {
      name: 'Train to Manchester Piccadilly, 14:35, Platform 7, On time: view train',
    });
    expect(link).toHaveAttribute('href', '/train/C12345/2026-11-28');
    expect(link).toHaveTextContent('Manchester Piccadilly');
  });

  it('uses the service date, not the clock date, for an after-midnight row', () => {
    renderBoard(board([departure({ uid: 'N1', scheduled: '00:15', dayOffset: 1, status: 'onTime' })]));
    const link = screen.getByRole('link', { name: /^Train to Bristol Temple Meads, 00:15 next day/ });
    expect(link).toHaveAttribute('href', '/train/N1/2026-11-28');
  });

  it('links cancelled and booked rows too', () => {
    renderBoard(
      board([
        departure({ uid: 'K1', status: 'cancelled', isCancelled: true, cancelReason: 'A fault' }),
        departure({ uid: 'B1', status: 'booked' }),
      ]),
    );
    expect(screen.getByRole('link', { name: /Cancelled: view train$/ })).toHaveAttribute(
      'href',
      '/train/K1/2026-11-28',
    );
    expect(screen.getByRole('link', { name: /Booked: view train$/ })).toHaveAttribute('href', '/train/B1/2026-11-28');
  });

  it('encodes the uid in the address', () => {
    renderBoard(board([departure({ uid: 'A/B 1' })]));
    expect(screen.getByRole('link', { name: /view train$/ })).toHaveAttribute('href', '/train/A%2FB%201/2026-11-28');
  });

  it('renders a row without a uid as plain text, not a link', () => {
    renderBoard(board([departure({ uid: '' })]));
    const [, row] = screen.getAllByRole('row');
    expect(within(row!).queryByRole('link')).not.toBeInTheDocument();
    expect(row!).toHaveTextContent('Bristol Temple Meads');
  });

  it('links an arrival from its origin', () => {
    renderBoard(board([], { board: 'arrivals', arrivals: [arrival] }));
    const link = screen.getByRole('link', {
      name: 'Train from Bristol Temple Meads, 10:20, Platform 3, On time: view train',
    });
    expect(link).toHaveAttribute('href', '/train/A9/2026-11-28');
  });

  it('keeps a group member row labelled and linked', () => {
    renderBoard(board([departure({ uid: 'X1', stationCrs: 'PDX', stationLabel: 'Crossrail platforms' })]));
    const [, row] = screen.getAllByRole('row');
    expect(row!).toHaveTextContent('Crossrail platforms');
    const link = within(row!).getByRole('link');
    expect(link).toHaveAttribute('href', '/train/X1/2026-11-28');
    expect(link).toHaveAccessibleName(/Crossrail platforms/);
  });

  it('has one link per row and none inside another', () => {
    renderBoard(board([departure({ uid: 'P1' }), departure({ uid: 'P2' })]));
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('link')).toHaveLength(2);
    expect(table.querySelector('a a')).toBeNull();
    for (const row of within(table).getAllByRole('row').slice(1)) {
      expect(within(row).getAllByRole('link')).toHaveLength(1);
    }
  });
});
