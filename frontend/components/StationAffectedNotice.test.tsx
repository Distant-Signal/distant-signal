import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { StationAffectedNotice } from './StationAffectedNotice';
import type { LineStatusReport } from '@/lib/types';

function report(id: string, stops: string[] | null, severity = 6): LineStatusReport {
  return {
    $type: 'DistantSignal.LineStatusReport',
    attribution: [],
    id,
    name: id,
    modeName: 'national-rail',
    operators: ['GW'],
    lineStatuses: [
      {
        statusSeverity: severity,
        statusSeverityDescription: 'x',
        reason: 'Works',
        sampleAvailability: { state: 'no-coverage' },
        validityPeriods: [],
        ...(stops !== null && {
          disruption: {
            category: 'c',
            description: 'd',
            affectedStops: stops,
            affectedRoutes: [],
            source: null,
            impactType: null,
          },
        }),
      } as never,
    ],
    computedAt: '2026-11-28T00:00:00Z',
  };
}

const render = (reports: LineStatusReport[], crs = 'PAD') =>
  renderWithMantine(<StationAffectedNotice reports={reports} crs={crs} stationName="London Paddington" />);

describe('StationAffectedNotice', () => {
  it('shows the notice, the severity and the link on a positive match', () => {
    render([report('gwr', ['RDG', 'PAD'])]);
    const notice = screen.getByRole('status', { name: 'Service notice' });
    expect(notice).toHaveTextContent('Services at London Paddington may be affected by disruption.');
    expect(screen.getByRole('link', { name: 'See disruptions' })).toHaveAttribute('href', '#disruptions');
    expect(notice.querySelector('[data-status-badge]')).not.toBeNull();
  });

  it('shows nothing when no status names the station', () => {
    render([report('gwr', ['RDG']), report('other', null)]);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows nothing for no reports (an empty board or failed read is not evidence)', () => {
    render([]);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('matches the code case-insensitively and exactly', () => {
    render([report('gwr', ['pad'])]);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('does not match a code that merely contains the station code', () => {
    render([report('gwr', ['PADD', 'XPAD'])]);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows one notice for several matching lines', () => {
    render([report('a', ['PAD']), report('b', ['PAD']), report('c', ['PAD'])]);
    expect(screen.getAllByRole('status')).toHaveLength(1);
  });
});
