import { afterEach, describe, it, expect, vi } from 'vitest';
import { screen, fireEvent, createEvent } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { DataFreshnessInfo } from './DataFreshnessInfo';
import type { DataFreshness } from '@/lib/types';

const freshness: DataFreshness = {
  stations: '2026-07-15T09:00:00Z',
  tocs: '2026-07-15T08:00:00Z',
  incidents: null,
  tfl: '2026-08-22T03:00:00Z',
  schedule_feed: '2026-08-30T04:00:00Z',
  corpus: '2026-09-01T03:00:00Z',
  irish_rail_timetable: null,
  irish_rail_live: null,
  northern_ireland_stations: null,
  darwin_pushport: null,
};

describe('DataFreshnessInfo', () => {
  it('renders an info icon', () => {
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    expect(screen.getByRole('button', { name: 'Data freshness' })).toBeInTheDocument();
  });

  it('renders a real SVG icon rather than the literal "ⓘ" glyph', () => {
    // The glyph hits an emoji/font fallback and renders as a broken-looking
    // box in most environments. It must be a drawn icon, not a character.
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    const button = screen.getByRole('button', { name: 'Data freshness' });
    expect(button.textContent).not.toContain('ⓘ');
    expect(button.querySelector('svg')).toBeInTheDocument();
  });

  it('shows a last-updated row for each present timestamp', async () => {
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    // Mantine's Tooltip doesn't mount its floating content into the DOM
    // at all until actually triggered — hover it first (same pattern as
    // LineDefinitionTooltip.test.tsx).
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    expect(await screen.findByText(/^Stations:/)).toBeInTheDocument();
    expect(screen.getByText(/^Operators:/)).toBeInTheDocument();
  });

  it('shows "never fetched" for a null timestamp', async () => {
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    expect(await screen.findByText(/^Incidents: never fetched/)).toBeInTheDocument();
  });

  it('shows a row for the TfL feed', async () => {
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    expect(await screen.findByText(/^TfL:/)).toBeInTheDocument();
  });

  it('shows a row for the schedule feed', async () => {
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    expect(await screen.findByText(/^Schedule feed:/)).toBeInTheDocument();
  });

  it('shows "never fetched" for a null schedule feed timestamp', async () => {
    renderWithMantine(<DataFreshnessInfo freshness={{ ...freshness, schedule_feed: null }} />);
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    expect(await screen.findByText(/^Schedule feed: never fetched/)).toBeInTheDocument();
  });

  it('shows a last-updated row for Network Rail CORPUS once a delivery has been received', async () => {
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    const row = await screen.findByText(/^Network Rail CORPUS:/);
    expect(row).toBeInTheDocument();
    expect(row.textContent).not.toMatch(/not yet received/);
  });

  it('shows "not yet received" when no CORPUS delivery has ever been loaded', async () => {
    renderWithMantine(<DataFreshnessInfo freshness={{ ...freshness, corpus: null }} />);
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    expect(await screen.findByText(/^Network Rail CORPUS: not yet received/)).toBeInTheDocument();
  });

  describe('live train data row', () => {
    const open = () => fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));

    // Row labels and group headings in document order.
    const rowOrder = () =>
      Array.from(document.querySelectorAll('.mantine-Tooltip-tooltip p'))
        .map((el) => /^(Great Britain|Ireland|[^:]+:)/.exec(el.textContent)?.[0])
        .filter((label): label is string => label !== undefined);

    afterEach(() => {
      vi.useRealTimers();
    });

    it('shows when live train data last arrived, however old', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T12:00:00Z') });
      renderWithMantine(<DataFreshnessInfo freshness={{ ...freshness, darwin_pushport: '2026-12-15T07:00:00Z' }} />);
      open();
      const row = await screen.findByText(/^Live train data:/);
      expect(row.textContent).not.toMatch(/not yet received/);
      expect(row.textContent).toBe('Live train data: 5 hr ago');
    });

    it('shows "not yet received" for null', async () => {
      renderWithMantine(<DataFreshnessInfo freshness={{ ...freshness, darwin_pushport: null }} />);
      open();
      expect(await screen.findByText('Live train data: not yet received')).toBeInTheDocument();
    });

    it('shows "not yet received" when an older api omits the field', async () => {
      const { darwin_pushport: _omitted, ...older } = freshness;
      renderWithMantine(<DataFreshnessInfo freshness={older as DataFreshness} />);
      open();
      expect(await screen.findByText('Live train data: not yet received')).toBeInTheDocument();
    });

    it('reads a time in the future as just now', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T12:00:00Z') });
      renderWithMantine(<DataFreshnessInfo freshness={{ ...freshness, darwin_pushport: '2026-12-15T12:02:00Z' }} />);
      open();
      const row = await screen.findByText(/^Live train data:/);
      expect(row.textContent).toBe('Live train data: just now');
      expect(row.textContent).not.toMatch(/future/);
    });

    it('reads a time far in the future as just now, never a negative or odd value', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T12:00:00Z') });
      renderWithMantine(<DataFreshnessInfo freshness={{ ...freshness, darwin_pushport: '2026-12-18T12:00:00Z' }} />);
      open();
      const row = await screen.findByText(/^Live train data:/);
      expect(row.textContent).toBe('Live train data: just now');
    });

    it('lists the row in the plain list when there is no Ireland group', async () => {
      renderWithMantine(<DataFreshnessInfo freshness={{ ...freshness, darwin_pushport: '2026-12-15T07:00:00Z' }} />);
      open();
      await screen.findByText(/^Live train data:/);
      expect(screen.queryByText('Great Britain')).not.toBeInTheDocument();
      expect(screen.queryByText('Ireland')).not.toBeInTheDocument();
      expect(rowOrder()).toEqual([
        'Stations:',
        'Operators:',
        'Incidents:',
        'TfL:',
        'Schedule feed:',
        'Network Rail CORPUS:',
        'Live train data:',
      ]);
    });

    it('puts the row under Great Britain, after CORPUS and before the Ireland heading', async () => {
      renderWithMantine(
        <DataFreshnessInfo
          freshness={{
            ...freshness,
            darwin_pushport: '2026-12-15T07:00:00Z',
            irish_rail_live: '2026-12-15T09:00:00Z',
          }}
        />,
      );
      open();
      await screen.findByText('Ireland');
      expect(rowOrder()).toEqual([
        'Great Britain',
        'Stations:',
        'Operators:',
        'Incidents:',
        'TfL:',
        'Schedule feed:',
        'Network Rail CORPUS:',
        'Live train data:',
        'Ireland',
        'Irish Rail live:',
      ]);
    });

    it('leaves the other rows as they were', async () => {
      renderWithMantine(<DataFreshnessInfo freshness={{ ...freshness, darwin_pushport: '2026-12-15T07:00:00Z' }} />);
      open();
      expect(await screen.findByText(/^Stations:/)).toBeInTheDocument();
      expect(screen.getByText(/^Operators:/)).toBeInTheDocument();
      expect(screen.getByText(/^Incidents: never fetched/)).toBeInTheDocument();
      expect(screen.getByText(/^TfL:/)).toBeInTheDocument();
      expect(screen.getByText(/^Schedule feed:/)).toBeInTheDocument();
      expect(screen.getByText(/^Network Rail CORPUS:/)).toBeInTheDocument();
    });
  });

  it('shows the freshness rows on a touch tap, not just mouse hover', async () => {
    // See the equivalent LastUpdated test for why a touch pointer must be
    // established with pointerdown first (and why it's done via a manually
    // tagged event rather than `fireEvent.pointerDown(el, { pointerType })`
    // -- jsdom has no PointerEvent constructor).
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    const button = screen.getByRole('button', { name: 'Data freshness' });
    const pointerDown = createEvent.pointerDown(button);
    Object.defineProperty(pointerDown, 'pointerType', { value: 'touch' });
    fireEvent(button, pointerDown);
    fireEvent.mouseEnter(button);
    expect(await screen.findByText(/^Stations:/)).toBeInTheDocument();
  });

  it('leaves the Irish feeds and the group headings out when none has reported', async () => {
    renderWithMantine(<DataFreshnessInfo freshness={freshness} />);
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    await screen.findByText(/^Stations:/);
    expect(screen.queryByText('Ireland')).not.toBeInTheDocument();
    expect(screen.queryByText('Great Britain')).not.toBeInTheDocument();
    expect(screen.queryByText(/^Irish Rail/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^NI Railways/)).not.toBeInTheDocument();
  });

  it('leaves the Irish feeds out for an older api that does not send them', async () => {
    const older = {
      stations: freshness.stations,
      tocs: freshness.tocs,
      incidents: freshness.incidents,
      tfl: freshness.tfl,
      schedule_feed: freshness.schedule_feed,
      corpus: freshness.corpus,
    } as DataFreshness;
    renderWithMantine(<DataFreshnessInfo freshness={older} />);
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    await screen.findByText(/^Stations:/);
    expect(screen.queryByText('Ireland')).not.toBeInTheDocument();
  });

  it('groups the Irish feeds that have reported under an Ireland heading', async () => {
    renderWithMantine(
      <DataFreshnessInfo
        freshness={{
          ...freshness,
          irish_rail_timetable: '2026-11-04T04:00:00Z',
          irish_rail_live: '2026-11-04T09:00:00Z',
          northern_ireland_stations: null,
        }}
      />,
    );
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    expect(await screen.findByText('Ireland')).toBeInTheDocument();
    expect(screen.getByText('Great Britain')).toBeInTheDocument();
    expect(screen.getByText(/^Irish Rail timetable:/)).toBeInTheDocument();
    expect(screen.getByText(/^Irish Rail live:/)).toBeInTheDocument();
    // Never reported here: hidden, not "never fetched".
    expect(screen.queryByText(/^NI Railways stations/)).not.toBeInTheDocument();
  });

  it('shows the NI Railways row once that feed has reported', async () => {
    renderWithMantine(
      <DataFreshnessInfo freshness={{ ...freshness, northern_ireland_stations: '2026-11-04T05:00:00Z' }} />,
    );
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Data freshness' }));
    expect(await screen.findByText(/^NI Railways stations:/)).toBeInTheDocument();
    expect(screen.queryByText(/^Irish Rail/)).not.toBeInTheDocument();
  });
});
