import { afterEach, describe, it, expect, vi } from 'vitest';
import { act, screen, fireEvent, createEvent } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { MantineProvider } from '@mantine/core';
import { renderWithMantine } from '@/test/render';
import { DataFreshnessInfo } from './DataFreshnessInfo';
import { isLate, LastUpdated } from './LastUpdated';
import type { DataFreshness } from '@/lib/types';

const NOW = '2026-12-15T12:00:00Z';

const freshness: DataFreshness = {
  stations: '2026-12-15T09:00:00Z',
  tocs: '2026-12-15T08:00:00Z',
  incidents: null,
  tfl: '2026-12-15T11:55:00Z',
  schedule_feed: '2026-12-15T04:00:00Z',
  corpus: '2026-12-01T03:00:00Z',
  irish_rail_timetable: null,
  irish_rail_live: null,
  northern_ireland_stations: null,
  darwin_pushport: '2026-12-15T11:58:00Z',
  station_samples: '2026-12-15T11:57:00Z',
  timetables_published: '2026-12-15T04:30:00Z',
};

const open = () => fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));

/** The text of every row and heading in the open panel, in document order. */
const panelLines = () =>
  Array.from(document.querySelectorAll('.mantine-Tooltip-tooltip p')).map((el) => el.textContent);

const labelsInOrder = () =>
  panelLines()
    .map((line) => /^(Live|Timetables|Reference|Ireland)$|^[^:]+:/.exec(line)?.[0])
    .filter((label): label is string => label !== undefined);

async function row(label: string): Promise<string> {
  return (await screen.findByText(new RegExp(`^${label}:`))).textContent;
}

afterEach(() => {
  vi.useRealTimers();
});

function renderAt(now: string, value: DataFreshness | null) {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
  renderWithMantine(<DataFreshnessInfo freshness={value} />);
  open();
}

describe('DataFreshnessInfo', () => {
  it('renders an info icon, drawn rather than the literal glyph', () => {
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    const button = screen.getByRole('button', { name: 'Data freshness' });
    expect(button.textContent).not.toContain('ⓘ');
    expect(button.querySelector('svg')).toBeInTheDocument();
  });

  it('shows the freshness rows on a touch tap, not just mouse hover', async () => {
    // A touch pointer must be established with pointerdown first, tagged by
    // hand (jsdom has no PointerEvent constructor).
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    const button = screen.getByRole('button', { name: 'Data freshness' });
    const pointerDown = createEvent.pointerDown(button);
    Object.defineProperty(pointerDown, 'pointerType', { value: 'touch' });
    fireEvent(button, pointerDown);
    fireEvent.mouseEnter(button);
    expect(await screen.findByText(/^Stations:/)).toBeInTheDocument();
  });

  describe('rows and order', () => {
    it('groups Live, Timetables and Reference with plain labels, and drops the CORPUS row', async () => {
      renderAt(NOW, freshness);
      await screen.findByText(/^Stations:/);
      expect(labelsInOrder()).toEqual([
        'Live',
        'Live train data:',
        'Station boards:',
        'Incidents:',
        'Tube and TfL line status:',
        'Timetables',
        'Timetables published:',
        'Timetable files received:',
        'Reference',
        'Stations:',
        'Operators:',
      ]);
      expect(screen.queryByText(/CORPUS/)).not.toBeInTheDocument();
      expect(screen.queryByText('Great Britain')).not.toBeInTheDocument();
    });

    it('puts the Ireland group last, keeping its own order', async () => {
      renderAt(NOW, {
        ...freshness,
        irish_rail_timetable: '2026-12-15T04:00:00Z',
        irish_rail_live: '2026-12-15T11:50:00Z',
        northern_ireland_stations: '2026-12-15T05:00:00Z',
      });
      await screen.findByText('Ireland');
      expect(labelsInOrder().slice(-4)).toEqual([
        'Ireland',
        'Irish Rail timetable:',
        'Irish Rail live:',
        'NI Railways stations:',
      ]);
    });

    it('leaves out an Irish feed that has not reported, not "never fetched"', async () => {
      renderAt(NOW, { ...freshness, irish_rail_live: '2026-12-15T11:50:00Z' });
      await screen.findByText('Ireland');
      expect(screen.getByText(/^Irish Rail live:/)).toBeInTheDocument();
      expect(screen.queryByText(/^Irish Rail timetable/)).not.toBeInTheDocument();
      expect(screen.queryByText(/^NI Railways/)).not.toBeInTheDocument();
    });
  });

  describe('missing timestamps', () => {
    const missing: [string, keyof DataFreshness, string][] = [
      ['Live train data', 'darwin_pushport', 'not yet received'],
      ['Station boards', 'station_samples', 'not yet received'],
      ['Incidents', 'incidents', 'never fetched'],
      ['Tube and TfL line status', 'tfl', 'never fetched'],
      ['Timetables published', 'timetables_published', 'not yet received'],
      ['Timetable files received', 'schedule_feed', 'not yet received'],
      ['Stations', 'stations', 'never fetched'],
      ['Operators', 'tocs', 'never fetched'],
    ];

    it.each(missing)('%s: null reads "%s" fallback and is never late', async (label, field, text) => {
      renderAt(NOW, { ...freshness, [field]: null });
      expect(await row(label)).toBe(`${label}: ${text}`);
    });

    it.each(missing)('%s: an older api that omits the field reads the same as null', async (label, field, text) => {
      const { [field]: _omitted, ...older } = freshness;
      renderAt(NOW, older as DataFreshness);
      expect(await row(label)).toBe(`${label}: ${text}`);
    });
  });

  describe('future timestamps', () => {
    it.each(['darwin_pushport', 'station_samples'] as const)(
      '%s up to two minutes ahead reads just now',
      async (field) => {
        renderAt(NOW, { ...freshness, [field]: '2026-12-15T12:02:00Z' });
        const label = field === 'darwin_pushport' ? 'Live train data' : 'Station boards';
        expect(await row(label)).toBe(`${label}: just now`);
      },
    );

    it('a time far in the future reads just now, never late or odd', async () => {
      renderAt(NOW, { ...freshness, darwin_pushport: '2026-12-18T12:00:00Z' });
      expect(await row('Live train data')).toBe('Live train data: just now');
    });
  });

  describe('late cue', () => {
    it('says ", late" in words once past the expected age', async () => {
      renderAt(NOW, { ...freshness, darwin_pushport: '2026-12-15T09:00:00Z' });
      expect(await row('Live train data')).toBe('Live train data: 3 hr ago, late');
    });

    it('is not shown at or inside the expected age', async () => {
      renderAt(NOW, { ...freshness, darwin_pushport: '2026-12-15T11:45:00Z' });
      expect(await row('Live train data')).toBe('Live train data: 15 min ago');
    });

    it.each([
      ['Incidents', 'incidents', '2026-12-15T11:30:00Z', 'Incidents: 30 min ago, late'],
      ['Tube and TfL line status', 'tfl', '2026-12-15T11:30:00Z', 'Tube and TfL line status: 30 min ago, late'],
      ['Station boards', 'station_samples', '2026-12-15T11:30:00Z', 'Station boards: 30 min ago, late'],
      ['Timetables published', 'timetables_published', '2026-12-14T05:00:00Z', 'Timetables published: 1 day ago, late'],
      [
        'Timetable files received',
        'schedule_feed',
        '2026-12-14T05:00:00Z',
        'Timetable files received: 1 day ago, late',
      ],
      ['Stations', 'stations', '2026-12-12T12:00:00Z', 'Stations: 3 days ago, late'],
      ['Operators', 'tocs', '2026-12-12T12:00:00Z', 'Operators: 3 days ago, late'],
    ] as const)('%s past its expected age', async (label, field, at, text) => {
      renderAt(NOW, { ...freshness, [field]: at });
      expect(await row(label)).toBe(text);
    });

    it.each([
      ['Timetables published', 'timetables_published', '2026-12-14T07:00:00Z', 'Timetables published: 1 day ago'],
      ['Stations', 'stations', '2026-12-13T13:00:00Z', 'Stations: 1 day ago'],
    ] as const)('%s inside its expected age is not late', async (label, field, at, text) => {
      renderAt(NOW, { ...freshness, [field]: at });
      expect(await row(label)).toBe(text);
    });

    it('uses 30 minutes for Irish Rail live and 2 days for the Irish timetable', async () => {
      renderAt(NOW, {
        ...freshness,
        irish_rail_live: '2026-12-15T11:20:00Z',
        irish_rail_timetable: '2026-12-13T11:00:00Z',
        northern_ireland_stations: '2026-12-13T13:00:00Z',
      });
      expect(await row('Irish Rail live')).toBe('Irish Rail live: 40 min ago, late');
      expect(await row('Irish Rail timetable')).toBe('Irish Rail timetable: 2 days ago, late');
      expect(await row('NI Railways stations')).toBe('NI Railways stations: 1 day ago');
    });

    it('is not in the server markup: the first render is the absolute time, with no cue', () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
      // `renderToString` runs no effects, so `useMounted` stays false, as on
      // the server and in the client's hydrating render.
      const html = renderToString(
        <MantineProvider>
          <LastUpdated timestamp="2026-12-15T01:00:00Z" label="Live train data:" maxAgeMinutes={15} />
        </MantineProvider>,
      );
      expect(html).toContain('Live train data:');
      expect(html).not.toMatch(/late|ago/);
    });

    it('shows the cue once mounted and effects have run (the pre-mount markup is the renderToString test above)', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) });
      renderWithMantine(<DataFreshnessInfo freshness={{ ...freshness, darwin_pushport: '2026-12-15T01:00:00Z' }} />);
      open();
      await act(async () => {});
      expect(await row('Live train data')).toBe('Live train data: 11 hr ago, late');
    });

    it('drops the dimmed shade for a late row but keeps the words', async () => {
      renderAt(NOW, { ...freshness, darwin_pushport: '2026-12-15T09:00:00Z', incidents: '2026-12-15T11:58:00Z' });
      const late = await screen.findByText(/^Live train data:/);
      const fine = screen.getByText(/^Incidents:/);
      expect(fine.getAttribute('style')).toMatch(/dimmed/);
      expect(late.getAttribute('style') ?? '').not.toMatch(/dimmed/);
    });
  });

  describe('overnight lull', () => {
    it('does not call Live train data late inside the 02:00 to 03:00 UTC lull under 90 minutes', async () => {
      renderAt('2026-12-15T02:50:00Z', { ...freshness, darwin_pushport: '2026-12-15T01:40:00Z' });
      expect(await row('Live train data')).toBe('Live train data: 1 hr ago');
    });

    it('does not call Station boards late in the lull either', async () => {
      renderAt('2026-12-15T02:30:00Z', { ...freshness, station_samples: '2026-12-15T01:30:00Z' });
      expect(await row('Station boards')).toBe('Station boards: 1 hr ago');
    });

    it('still exempts just after the lull while the quiet gap is under 90 minutes old', async () => {
      renderAt('2026-12-15T03:20:00Z', { ...freshness, darwin_pushport: '2026-12-15T02:05:00Z' });
      expect(await row('Live train data')).toBe('Live train data: 1 hr ago');
    });

    it('is late in the lull once the age reaches 90 minutes', async () => {
      renderAt('2026-12-15T02:50:00Z', { ...freshness, darwin_pushport: '2026-12-15T01:20:00Z' });
      expect(await row('Live train data')).toBe('Live train data: 1 hr ago, late');
    });

    it('is late outside the lull at the same age', async () => {
      renderAt('2026-12-15T14:50:00Z', { ...freshness, darwin_pushport: '2026-12-15T13:40:00Z' });
      expect(await row('Live train data')).toBe('Live train data: 1 hr ago, late');
    });

    it('does not exempt incidents or line status', async () => {
      renderAt('2026-12-15T02:50:00Z', {
        ...freshness,
        incidents: '2026-12-15T01:40:00Z',
        tfl: '2026-12-15T01:40:00Z',
      });
      expect(await row('Incidents')).toBe('Incidents: 1 hr ago, late');
      expect(await row('Tube and TfL line status')).toBe('Tube and TfL line status: 1 hr ago, late');
    });
  });

  describe('outage', () => {
    it('says it could not load, in one line with no rows', async () => {
      renderAt(NOW, null);
      expect(await screen.findByText(/^Couldn't load data freshness\./)).toBeInTheDocument();
      expect(panelLines()).toHaveLength(1);
      expect(screen.queryByText(/never fetched|not yet received/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Data freshness' })).toBeInTheDocument();
    });
  });
});

describe('isLate', () => {
  const at = (iso: string) => new Date(iso);

  it('is false at the limit and true past it', () => {
    expect(isLate(at('2026-12-15T11:45:00Z'), at(NOW), 15)).toBe(false);
    expect(isLate(at('2026-12-15T11:44:00Z'), at(NOW), 15)).toBe(true);
  });

  it('is never late for a future time', () => {
    expect(isLate(at('2026-12-15T12:02:00Z'), at(NOW), 15)).toBe(false);
  });

  it('exempts only an age that overlaps the lull', () => {
    // 00:20 UTC, last heard 23:30: the lull has not begun, so it is late.
    expect(isLate(at('2026-12-14T23:30:00Z'), at('2026-12-15T00:20:00Z'), 15, 90)).toBe(true);
    // 03:30 UTC, last heard at 02:20: 70 minutes across the lull.
    expect(isLate(at('2026-12-15T02:20:00Z'), at('2026-12-15T03:30:00Z'), 15, 90)).toBe(false);
  });
});
