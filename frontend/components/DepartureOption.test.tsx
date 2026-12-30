import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { renderWithMantine } from '@/test/render';
import { DepartureOption } from './DepartureOption';
import type { TripPlanItinerary, TripPlanLegLive } from '@/lib/types';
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

/** Two trains, with 13 minutes to change at Crewe. */
const changing: TripPlanItinerary = {
  ...direct,
  legs: [
    plannedTrainLeg({
      trainUid: 'A1',
      serviceDate: '2026-10-24',
      originCrs: 'EUS',
      destinationCrs: 'CRE',
      scheduledDeparture: '09:17:00',
      scheduledArrival: '10:20:00',
      operator: 'VT',
    }),
    plannedTrainLeg({
      trainUid: 'A2',
      serviceDate: '2026-10-24',
      originCrs: 'CRE',
      destinationCrs: 'MKC',
      scheduledDeparture: '10:33:00',
      scheduledArrival: '10:59:00',
      operator: 'NT',
    }),
  ],
  changeCount: 1,
};
const TO_CHANGE = '13 min to change';

const live = (fields: Partial<TripPlanLegLive>): TripPlanLegLive => ({
  status: 'OnTime',
  cancelled: false,
  delayMinutes: 0,
  arrivalDelayMinutes: 0,
  reason: null,
  reasonSource: null,
  platform: null,
  observedAt: null,
  interchangeFeasible: null,
  ...fields,
});

/** `direct`, with these fields on its train. */
const directWith = (fields: object): TripPlanItinerary => ({
  ...direct,
  legs: direct.legs.map((leg) => ({ ...leg, ...fields })),
});

function show(props: Partial<Parameters<typeof DepartureOption>[0]> = {}) {
  const onSelect = vi.fn();
  renderWithMantine(<DepartureOption itinerary={direct} selected={false} onSelect={onSelect} {...props} />);
  return onSelect;
}

describe('DepartureOption', () => {
  it('names the choice by its times, duration, changes and operator', () => {
    show({ operatorName: () => 'Avanti West Coast' });
    const radio = screen.getByRole('radio', { name: /09:17 to 10:59.*1 h 42 min.*Direct.*Avanti West Coast/ });
    expect(radio).not.toBeChecked();
  });

  it('has no details for one train, whose card says it all', () => {
    show();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio'));
    expect(document.querySelector('[data-departure-details]')).toBeNull();
  });

  it.each([
    ['the booked platform', { bookedDeparturePlatform: '3' }, /Platform 3 \(booked, not confirmed\)$/],
    [
      'a changed platform',
      { bookedDeparturePlatform: '3', live: live({ platform: '5' }) },
      /Platform 5 \(changed from 3\)$/,
    ],
    ['a live platform', { bookedDeparturePlatform: '3', live: live({ platform: '3' }) }, /Platform 3$/],
  ])('says %s of one train', (_name, fields, spoken) => {
    show({ itinerary: directWith(fields) });
    expect(screen.getByRole('radio', { name: spoken })).toBeInTheDocument();
  });

  it('sends nobody to the booked platform of a cancelled train', () => {
    show({ itinerary: directWith({ bookedDeparturePlatform: '3', live: live({ cancelled: true }) }) });
    expect(screen.queryByText(/Platform/)).not.toBeInTheDocument();
  });

  it('describes a late train, its reason and where it passes without putting them in its name', () => {
    show({
      itinerary: directWith({
        live: live({ status: 'Late', delayMinutes: 9, arrivalDelayMinutes: 9, reason: 'a points failure' }),
      }),
      viaPasses: [{ crs: 'WFJ', matchedCrs: 'WFJ', segment: 0, leg: 0, how: 'pass' }],
    });
    const radio = screen.getByRole('radio');
    expect(radio).toHaveAccessibleDescription(
      'Expected departure 09:26, 9 min late Expected arrival 11:08, 9 min late A points failure Passes through WFJ without stopping',
    );
    expect(radio).not.toHaveAccessibleName(/points failure|Expected/);
  });

  it.each<[string, Partial<TripPlanLegLive>, string]>([
    [
      'a little late',
      { status: 'Late', delayMinutes: 2, arrivalDelayMinutes: 9 },
      'Expected departure 09:19, 2 min late Expected arrival 11:08, 9 min late',
    ],
    [
      'on time',
      { delayMinutes: 0, arrivalDelayMinutes: 9 },
      'Expected departure 09:17, on time Expected arrival 11:08, 9 min late',
    ],
    [
      'having left on time',
      { status: 'Departed', arrivalDelayMinutes: 9 },
      'Left 09:17, on time Expected arrival 11:08, 9 min late',
    ],
    [
      'with nothing known of that',
      { status: 'Scheduled', delayMinutes: null, arrivalDelayMinutes: 9 },
      'Booked departure 09:17 Expected arrival 11:08, 9 min late',
    ],
    [
      'at a time not known, whatever was last reported',
      { status: 'Delayed', delayMinutes: 2, arrivalDelayMinutes: 2 },
      'Departure delayed, new time not known',
    ],
  ])('says when one train leaves as well as arrives: %s', (_name, fields, description) => {
    show({ itinerary: directWith({ live: live(fields) }) });
    expect(screen.getByRole('radio')).toHaveAccessibleDescription(description);
  });

  it.each<[Partial<TripPlanLegLive>, string]>([
    [
      { delayMinutes: 9, arrivalDelayMinutes: 9 },
      'Expected departure 09:26, 9 min late Expected arrival 11:08, 9 min late',
    ],
    [{ delayMinutes: 0, arrivalDelayMinutes: 0 }, 'Expected departure 09:17, on time'],
  ])('keeps the departure when the train may no longer do, and says so in full (%o)', (fields, description) => {
    show({ itinerary: { ...directWith({ live: live(fields) }), liveFeasible: false } });
    const radio = screen.getByRole('radio', { name: /May no longer work/ });
    expect(radio).toHaveAccessibleDescription(`Live data says this route may no longer work ${description}`);
  });

  it('says that a change may no longer work when the api has not judged it', () => {
    const [first, second] = changing.legs;
    show({
      itinerary: {
        ...changing,
        legs: [
          { ...first, live: live({ status: 'Late', arrivalDelayMinutes: 14 }) },
          second,
        ] as TripPlanItinerary['legs'],
      },
      initiallyOpen: true,
    });
    expect(screen.getByRole('radio', { name: /May no longer work.*Change at CRE$/ })).toBeInTheDocument();
    expect(screen.getByText('Live data says this route may no longer work')).toBeVisible();
    expect(screen.getByText('This change may no longer work')).toBeVisible();
  });

  it("allows for the traveller's extra time to change, closed and open", () => {
    const [first, second] = changing.legs;
    const legs = [
      { ...first, scheduledArrival: '10:10:00', live: live({ status: 'Late', arrivalDelayMinutes: 1 }) },
      second,
    ] as TripPlanItinerary['legs'];
    const itinerary = { ...changing, legs, liveFeasible: false };
    show({ itinerary, extraChangeMinutes: 10, initiallyOpen: true });
    expect(screen.getByRole('radio', { name: /Change at CRE$/ })).toBeInTheDocument();
    expect(screen.getByText('This change may no longer work')).toBeVisible();
  });

  it('says a delayed train before a known delay on another', () => {
    const [first, second] = changing.legs;
    const legs = [
      { ...first, live: live({ status: 'Delayed', delayMinutes: null, arrivalDelayMinutes: null }) },
      { ...second, live: live({ status: 'Late', delayMinutes: 3, arrivalDelayMinutes: 3 }) },
    ] as TripPlanItinerary['legs'];
    show({ itinerary: { ...changing, legs } });
    expect(screen.getByRole('radio', { name: /Delayed.*Change at CRE$/ })).toBeInTheDocument();
  });

  it('says how long there is to change with the legs closed', () => {
    show({ itinerary: changing, operatorName: () => 'Avanti West Coast' });
    expect(screen.getByRole('radio', { name: /Change at CRE, 13 min · Avanti West Coast$/ })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Details of the 09:17 to 10:59, Change at CRE, 13 min, Avanti West Coast' }),
    ).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText(TO_CHANGE)).not.toBeVisible();
  });

  it('opens and closes without choosing the route', () => {
    const onSelect = show({ itinerary: changing });
    const toggle = screen.getByRole('button', { name: /^Details/ });
    fireEvent.click(toggle);
    expect(screen.getByText(TO_CHANGE)).toBeVisible();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(screen.getByText(TO_CHANGE)).not.toBeVisible();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('opens when chosen', () => {
    const onSelect = show({ itinerary: changing });
    fireEvent.click(screen.getByRole('radio'));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.getByText(TO_CHANGE)).toBeVisible();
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
    show({ itinerary: { ...direct, legs: cancelled, liveFeasible: false } });
    expect(screen.getByRole('radio', { name: /Cancelled/ })).toBeInTheDocument();
    expect(screen.queryByText(/may no longer work/i)).not.toBeInTheDocument();
  });

  it.each([
    ['replacementBus', 'Rail replacement bus'],
    ['bus', 'Bus service'],
    ['ferry', 'Ferry'],
  ] as const)('says on the closed card that it is a %s', (serviceMode, label) => {
    const legs = direct.legs.map((leg) => ({ ...leg, serviceMode })) as TripPlanItinerary['legs'];
    show({ itinerary: { ...direct, legs } });
    expect(screen.getByRole('radio', { name: new RegExp(label) })).toBeInTheDocument();
    const summary = document.querySelector('[data-departure-summary]')!;
    expect(summary).toHaveTextContent(label);
  });

  it('says which train is which when two share their times', () => {
    show({ itinerary: changing, operatorName: () => 'Avanti West Coast' });
    show({ itinerary: changing, operatorName: () => 'London Northwestern Railway' });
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
      'Change at Oxford, 24 min · Tube from London Marylebone',
    );
    expect(
      screen.getByRole('button', {
        name: 'Details of the 09:16 to 11:23, Change at Oxford, 24 min, Tube from London Marylebone',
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
    expect(screen.getByRole('button', { name: /^Details/ })).toBeInTheDocument();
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

  it('says what a Compare options route is on the closed card, describing the radio but not naming it', () => {
    show({
      itinerary: {
        ...changing,
        labels: [
          { kind: 'fastest' },
          { kind: 'fewestChanges' },
          { kind: 'alternative', viaCrs: 'CRE' },
          { kind: 'otherOperator', operators: ['LM'] },
          { kind: 'operatorOnly', operators: ['VT'] },
          { kind: 'moreTimeToChange' },
          { kind: 'laterTrain' },
        ],
      },
      stationNames: new Map([['CRE', 'Crewe']]),
      operatorName: (code) => (code === 'LM' ? 'London Northwestern Railway' : 'Avanti West Coast'),
      operatorOnlyLabel: (operators) => `${operators.join()} by name only`,
    });
    const badges = [...document.querySelectorAll('[data-option-labels] [data-state-badge]')];
    expect(badges.map((badge) => badge.textContent)).toEqual([
      'Fastest',
      'Fewest train changes',
      'Via Crewe',
      'With London Northwestern Railway',
      'VT by name only',
      'More time to change',
      'Later departure',
    ]);
    // What it is best at stands out from how it differs.
    expect(badges.map((badge) => badge.getAttribute('data-state-badge'))).toEqual([
      'action',
      'action',
      ...Array<string>(5).fill('neutral'),
    ]);
    const radio = screen.getByRole('radio', { name: /^09:17 to 10:59/ });
    expect(radio).toHaveAccessibleDescription(/^Fastest Fewest train changes Via Crewe .* Later departure$/);
    expect(radio).not.toHaveAccessibleName(/Fastest|Later departure/);
    expect(screen.getByText('Via Crewe')).toBeVisible();
  });

  it('has no labels or description when there is nothing to say', () => {
    show();
    expect(document.querySelector('[data-option-labels]')).toBeNull();
    expect(screen.getByRole('radio')).not.toHaveAttribute('aria-describedby');
  });

  it('warns of more changes than usual on the closed card, and describes the radio by it', () => {
    show({ itinerary: { ...changing, exceedsRecommendedChanges: true } });
    expect(screen.getByText('More train changes than usually recommended')).toBeVisible();
    expect(screen.getByRole('radio')).toHaveAccessibleDescription('More train changes than usually recommended');
  });

  it("can't be chosen for the reason given, and can when there is none", () => {
    const walk: TripPlanItinerary = {
      ...direct,
      legs: [{ kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 12 }],
    };
    show({ refusal: 'Not this one.' });
    expect(screen.getByRole('radio')).toBeDisabled();
    expect(screen.getByText('Not this one.')).toBeVisible();
    cleanup();
    show({ itinerary: walk, refusal: null });
    expect(screen.getByRole('radio')).toBeEnabled();
  });

  it.each([
    ['one train', direct],
    ['a route with changes', changing],
  ])('says on the closed card where %s stopped for a group to call at', (_name, itinerary) => {
    show({
      itinerary,
      stationNames: new Map([['EUS', 'London Euston']]),
      waypointStops: [{ crs: 'group:LON', matchedCrs: 'EUS', segment: 0, how: 'origin' }],
      groups: [
        { group: 'LON', code: 'group:LON', name: 'London Terminals', members: [{ crs: 'EUS', name: 'London Euston' }] },
      ],
    });
    const words = 'Starts at London Euston (one of the London Terminals)';
    expect(screen.getByText(words)).toBeVisible();
    expect(screen.getByRole('radio')).toHaveAccessibleDescription(words);
  });
});
