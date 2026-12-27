import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { DepartureOption } from './DepartureOption';
import type { TripPlanItinerary } from '@/lib/types';
import { ITINERARY_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';

const direct: TripPlanItinerary = {
  ...ITINERARY_DEFAULTS,
  legs: [
    plannedTrainLeg({
      trainUid: 'A1',
      serviceDate: '2026-10-24',
      originCrs: 'EUS',
      destinationCrs: 'MKC',
      scheduledDeparture: '09:17:00',
      scheduledArrival: '10:59:00',
      operator: 'VT',
    }),
  ],
  changeCount: 0,
  totalDurationMinutes: 102,
};

const LEG = '09:17 EUS to MKC 10:59';

function show(props: Partial<Parameters<typeof DepartureOption>[0]> = {}) {
  const onSelect = vi.fn();
  renderWithMantine(<DepartureOption itinerary={direct} selected={false} onSelect={onSelect} {...props} />);
  return onSelect;
}

describe('DepartureOption', () => {
  it('names the choice by its times, duration, changes and operator, with the legs closed', () => {
    show({ operatorName: () => 'Avanti West Coast' });
    const radio = screen.getByRole('radio', { name: /09:17 to 10:59.*1 h 42 min.*Direct.*Avanti West Coast/ });
    expect(radio).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Details of the 09:17 to 10:59, Avanti West Coast' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByText(LEG)).not.toBeVisible();
  });

  it('opens and closes without choosing the route', () => {
    const onSelect = show();
    const toggle = screen.getByRole('button', { name: /^Details/ });
    fireEvent.click(toggle);
    expect(screen.getByText(LEG)).toBeVisible();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(screen.getByText(LEG)).not.toBeVisible();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('opens when chosen', () => {
    const onSelect = show();
    fireEvent.click(screen.getByRole('radio'));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.getByText(LEG)).toBeVisible();
  });

  it('says on the closed card that the train is cancelled', () => {
    const cancelled = direct.legs.map((leg) => ({
      ...leg,
      live: {
        status: 'Cancelled' as const,
        cancelled: true,
        delayMinutes: null,
        arrivalDelayMinutes: null,
        reason: null,
        reasonSource: null,
        platform: null,
        observedAt: null,
        interchangeFeasible: null,
      },
    })) as TripPlanItinerary['legs'];
    show({ itinerary: { ...direct, legs: cancelled } });
    expect(screen.getByRole('radio', { name: /Cancelled/ })).toBeInTheDocument();
  });

  it.each([
    ['replacementBus', 'Rail replacement bus'],
    ['bus', 'Bus service'],
    ['ferry', 'Ferry'],
  ] as const)('says on the closed card that it is a %s', (serviceMode, label) => {
    const legs = direct.legs.map((leg) => ({ ...leg, serviceMode })) as TripPlanItinerary['legs'];
    show({ itinerary: { ...direct, legs } });
    expect(screen.getByRole('radio', { name: new RegExp(label) })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: `Details of the 09:17 to 10:59, ${label}` })).toBeInTheDocument();
    expect(screen.getByText(LEG)).not.toBeVisible();
    const summary = document.querySelector('[data-departure-summary]')!;
    expect(summary).toHaveTextContent(label);
  });

  it('says which train is which when two share their times', () => {
    show({ operatorName: () => 'Avanti West Coast' });
    show({ operatorName: () => 'London Northwestern Railway' });
    const names = screen.getAllByRole('button', { name: /^Details/ }).map((button) => button.textContent);
    expect(new Set(names).size).toBe(2);
  });

  it('cannot choose a route with no train', () => {
    show({
      itinerary: {
        ...direct,
        legs: [{ kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 12 }],
        totalDurationMinutes: 12,
      },
    });
    expect(screen.getByRole('radio', { name: /Leave at any time.*12 min/ })).toBeDisabled();
    expect(screen.getByText('This route needs no train, so there is nothing to track.')).toBeVisible();
  });
});
