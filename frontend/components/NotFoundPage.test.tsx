import { describe, expect, it } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import IncidentNotFound from '@/app/incidents/[id]/not-found';
import IrelandNotFound from '@/app/island-of-ireland/not-found';
import IrelandTrainNotFound from '@/app/island-of-ireland/[network]/trains/[train]/[date]/not-found';
import NotFound from '@/app/not-found';
import StationNotFound from '@/app/stations/[crs]/not-found';
import TrackedTrainByIdNotFound from '@/app/train/by-id/[trackingId]/not-found';
import TrainByUidNotFound from '@/app/train/[uid]/[date]/not-found';
import TransitNotFound from '@/app/transit/not-found';

// `app/lines/[id]/not-found.tsx` reads the session: its own test covers it.
describe('not-found pages', () => {
  it.each([
    ['any address', NotFound, '/'],
    ['an incident', IncidentNotFound, '/incidents'],
    ['a station', StationNotFound, '/stations'],
    ['a train', TrainByUidNotFound, '/trains'],
    ['a tracked train', TrackedTrainByIdNotFound, '/track'],
    ['a tram or metro page', TransitNotFound, '/lines'],
    ['an Irish page', IrelandNotFound, '/lines'],
    ['an Irish train', IrelandTrainNotFound, '/island-of-ireland'],
  ])('%s: three different ways out, the closest one first', (_name, Page, first) => {
    renderWithMantine(<Page />);
    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(hrefs[0]).toBe(first);
    expect(new Set(hrefs).size).toBe(3);
    expect(hrefs).toContain('/');
    expect(screen.queryByText('Back to your dashboard')).not.toBeInTheDocument();
  });
});
