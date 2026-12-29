import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { DepartureOption } from './DepartureOption';
import type { TripPlanItinerary } from '@/lib/types';
import { ITINERARY_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';
import { TUBE_ONLY } from '@/test/transitPlanFixtures';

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

  it('says on the closed card that the trip ends on the Tube, and counts getting on it', () => {
    const train = (from: string, to: string, departs: string, arrives: string) =>
      plannedTrainLeg({
        trainUid: `${from}${to}`,
        serviceDate: '2026-10-24',
        originCrs: from,
        destinationCrs: to,
        scheduledDeparture: `${departs}:00`,
        scheduledArrival: `${arrives}:00`,
      });
    show({
      itinerary: {
        ...direct,
        legs: [
          train('RDG', 'OXF', '09:16', '09:39'),
          train('OXF', 'MYB', '10:03', '11:13'),
          { kind: 'transfer', mode: 'TUBE', line: 'Bakerloo', originCrs: 'MYB', destinationCrs: 'PAD', minutes: 10 },
        ],
        changeCount: 1,
      },
      stationNames: new Map([
        ['OXF', 'Oxford'],
        ['MYB', 'London Marylebone'],
      ]),
    });
    const radio = screen.getByRole('radio', {
      name: /09:16 to 11:23.*2 changes \(2 trains, 1 Tube train\).*Tube from London Marylebone/,
    });
    expect(radio).toBeInTheDocument();
    expect(document.querySelector('[data-departure-summary]')).toHaveTextContent(
      'Change at Oxford · Tube from London Marylebone',
    );
    expect(
      screen.getByRole('button', {
        name: 'Details of the 09:16 to 11:23, Change at Oxford, Tube from London Marylebone',
      }),
    ).toBeInTheDocument();
  });

  it.each([
    ['WALK', '0 changes', 'good'],
    ['TUBE', '1 change', 'neutral'],
  ])('with a %s before its one train, says "%s"', (mode, label, tone) => {
    const legs = [{ kind: 'transfer' as const, mode, originCrs: 'KGX', destinationCrs: 'EUS', minutes: 12 }];
    show({ itinerary: { ...direct, legs: [...legs, ...direct.legs] } });
    expect(screen.getByText(label).closest('[data-state-badge]')).toHaveAttribute('data-state-badge', tone);
  });

  it('says how to reach the first train before when to board it', () => {
    show({
      itinerary: {
        ...direct,
        legs: [
          { kind: 'transfer', mode: 'WALK', originCrs: 'KGX', destinationCrs: 'EUS', minutes: 12 },
          ...direct.legs,
        ],
      },
    });
    expect(screen.getByRole('radio', { name: /Walk to EUS · Board at 09:17/ })).toBeInTheDocument();
  });

  it('can choose a Tube ride with no train', () => {
    const onSelect = show({ itinerary: TUBE_ONLY });
    const radio = screen.getByRole('radio', { name: /08:14 to 08:22/ });
    expect(radio).toBeEnabled();
    fireEvent.click(radio);
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByText(/can't be saved/)).not.toBeInTheDocument();
  });

  it('cannot choose a walk on its own', () => {
    show({
      itinerary: {
        ...direct,
        legs: [{ kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 12 }],
        totalDurationMinutes: 12,
      },
    });
    expect(screen.getByRole('radio', { name: /Leave at any time.*12 min.*Walk to KGX/ })).toBeDisabled();
    expect(
      screen.getByText(
        'This route has no train, Tube, DLR or tram, so it can\'t be saved from a plan. Add it under "Tube, bus or walk" instead.',
      ),
    ).toBeVisible();
  });
});
