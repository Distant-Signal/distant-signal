import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import type { JourneyStop } from '@/lib/types';
import { JOURNEY_STOP_DEFAULTS } from '@/test/apiDefaults';
import { renderWithMantine } from '@/test/render';
import { RealTimeTrainsLink, realTimeTrainsUrl } from './RealTimeTrainsLink';

const W12345 = 'https://www.realtimetrains.co.uk/service/gb-nr:W12345/2026-08-31/detailed';

function stop(crs: string, scheduledDeparture: string): JourneyStop {
  return { ...JOURNEY_STOP_DEFAULTS, crs, name: null, kind: 'Intermediate', scheduledDeparture };
}

/** Leaves ZFA at 23:40 on 31 August and ZFB at 00:20 on 1 September (BST). */
const NIGHT_STOPS = [stop('ZFA', '2026-08-31T22:40:00Z'), stop('ZFB', '2026-08-31T23:20:00Z')];

function renderLink(state: Partial<Parameters<typeof RealTimeTrainsLink>[0]['state']> = {}) {
  renderWithMantine(
    <RealTimeTrainsLink
      state={{ trainUid: 'W12345', serviceDate: '2026-08-31', pinOriginCrs: 'ZFA', journeyStops: null, ...state }}
    />,
  );
  return screen.queryByRole('link');
}

describe('realTimeTrainsUrl', () => {
  it('names an ordinary train by its UID and service date, and nothing else', () => {
    expect(realTimeTrainsUrl('W12345', '2026-08-31')).toBe(W12345);
  });

  it.each([
    ['a train with no timetable id', null],
    ['an empty id', ''],
    ['an Irish train', 'ie:A101'],
    ['a tram trip', 'metrolink:12'],
    ['a Tube trip', 'tfl:1'],
    ['anything that could change the address', 'W1/../5'],
  ])('is null for %s', (_, uid) => {
    expect(realTimeTrainsUrl(uid, '2026-08-31')).toBeNull();
  });

  it('is null for anything but a plain date', () => {
    expect(realTimeTrainsUrl('W12345', '2026-08-31T00:20:00Z')).toBeNull();
  });
});

describe('RealTimeTrainsLink', () => {
  it('opens in a new tab, says so, and sends no referrer', () => {
    const link = renderLink();
    expect(link).toHaveAccessibleName('View on Realtime Trains (opens in a new tab)');
    expect(link).toHaveAttribute('href', W12345);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link?.querySelector('svg[data-icon="external-link"]')).toHaveAttribute('aria-hidden', 'true');
  });

  it('renders nothing without a train to link to', () => {
    expect(renderLink({ trainUid: null })).toBeNull();
  });

  it('keeps the date a night train left its origin', () => {
    expect(renderLink({ journeyStops: NIGHT_STOPS })).toHaveAttribute('href', W12345);
  });

  it('renders nothing for a night train dated by a stop after midnight, which may be the wrong day', () => {
    // Tracked from ZFB at 00:20 on 1 September: that date with this UID is
    // the next night's train.
    const nextNight = [stop('ZFA', '2026-09-01T22:40:00Z'), stop('ZFB', '2026-09-01T23:20:00Z')];
    expect(renderLink({ serviceDate: '2026-09-01', pinOriginCrs: 'ZFB', journeyStops: nextNight })).toBeNull();
  });

  it('links a train tracked from a later stop on the same day', () => {
    const stops = [stop('ZFA', '2026-08-31T10:00:00Z'), stop('ZFB', '2026-08-31T10:30:00Z')];
    expect(renderLink({ pinOriginCrs: 'ZFB', journeyStops: stops })).toHaveAttribute('href', W12345);
  });
});
