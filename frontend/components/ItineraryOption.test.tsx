import { screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithMantine } from '@/test/render';
import { ItineraryOption } from './ItineraryOption';
import type { TripPlanAccessLeg, TripPlanItinerary, TripPlanLeg, TripPlanResponse } from '@/lib/types';
import { byVisibleText } from '@/test/routeText';
import {
  RAIL_TRAM_RAIL,
  REPLACEMENT_BUS_LEG,
  TRAIN_INTO_MAN,
  TRAM_LEG,
  TRAM_ONLY,
  TUBE_LEG,
  WALK_TO_TRAM,
  WALK_TO_TUBE,
} from '@/test/transitPlanFixtures';
import { ITINERARY_DEFAULTS, plannedTrainLeg } from '@/test/apiDefaults';

type TrainLeg = Extract<TripPlanLeg, { kind: 'train' }>;

const trainItinerary: TripPlanItinerary = {
  ...ITINERARY_DEFAULTS,
  legs: [
    plannedTrainLeg({
      kind: 'train',
      trainUid: 'C11052',
      serviceDate: '2026-09-23',
      originCrs: 'EUS',
      destinationCrs: 'MKC',
      scheduledDeparture: '08:00:00',
      scheduledArrival: '08:50:00',
      arrivalDayOffset: 0,
    }),
  ],
  changeCount: 0,
  totalDurationMinutes: 50,
};

const fixedLinkOnlyItinerary: TripPlanItinerary = {
  ...ITINERARY_DEFAULTS,
  legs: [{ kind: 'transfer', mode: 'TUBE', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 5 }],
  changeCount: 0,
  totalDurationMinutes: 5,
};

describe('ItineraryOption', () => {
  it("shows a Compare options journey's labels, naming an alternative's station", () => {
    const { unmount } = renderWithMantine(
      <ItineraryOption
        itinerary={{ ...trainItinerary, labels: [{ kind: 'fastest' }, { kind: 'fewestChanges' }] }}
        selected={false}
        onSelect={() => {}}
      />,
    );
    expect(screen.getByText('Fastest')).toBeInTheDocument();
    expect(screen.getByText('Fewest train changes')).toBeInTheDocument();
    unmount();

    renderWithMantine(
      <ItineraryOption
        itinerary={{ ...trainItinerary, labels: [{ kind: 'alternative', viaCrs: 'MYB' }] }}
        selected={false}
        onSelect={() => {}}
        stationNames={new Map([['MYB', 'London Marylebone']])}
      />,
    );
    expect(screen.getByText('Via London Marylebone')).toBeInTheDocument();
    expect(screen.queryByText('Fastest')).not.toBeInTheDocument();
  });

  it('names the train company of an option with another one, with every other label', () => {
    renderWithMantine(
      <ItineraryOption
        itinerary={{
          ...trainItinerary,
          labels: [{ kind: 'otherOperator', operators: ['LM'] }, { kind: 'moreTimeToChange' }, { kind: 'laterTrain' }],
        }}
        selected={false}
        onSelect={() => {}}
        operatorName={(code) => (code === 'LM' ? 'London Northwestern Railway' : code)}
      />,
    );
    expect(screen.getByText('With London Northwestern Railway')).toBeInTheDocument();
    expect(screen.getByText('More time to change')).toBeInTheDocument();
    expect(screen.getByText('Later departure')).toBeInTheDocument();
  });

  it('describes the radio by the badges beside it', () => {
    renderWithMantine(
      <>
        {(['fastest', 'laterTrain'] as const).map((kind) => (
          <ItineraryOption
            key={kind}
            itinerary={{ ...trainItinerary, labels: [{ kind }, { kind: 'moreTimeToChange' }] }}
            selected={false}
            onSelect={() => {}}
          />
        ))}
      </>,
    );
    const [first, second] = screen.getAllByRole('radio');
    for (const said of ['Fastest', 'More time to change', 'Direct']) {
      expect(first).toHaveAccessibleDescription(expect.stringContaining(said));
    }
    expect(second).toHaveAccessibleDescription(expect.stringContaining('Later departure'));
    expect(second).not.toHaveAccessibleDescription(expect.stringContaining('Fastest'));
  });

  it('shows no labels for a fastest-mode itinerary', () => {
    const { container } = renderWithMantine(
      <ItineraryOption itinerary={trainItinerary} selected={false} onSelect={() => {}} />,
    );
    expect(container.querySelector('[data-option-labels]')).toBeNull();
  });

  it('says "Direct" in green for one train, as the closed cards do', () => {
    renderWithMantine(<ItineraryOption itinerary={trainItinerary} selected={false} onSelect={() => {}} />);
    expect(screen.getByText('Direct').closest('[data-state-badge]')).toHaveAttribute('data-state-badge', 'good');
  });

  it('renders a train leg summary and allows selection', () => {
    const onSelect = vi.fn();
    renderWithMantine(<ItineraryOption itinerary={trainItinerary} selected={false} onSelect={onSelect} />);
    expect(screen.getByText(byVisibleText(/08:00 EUS to MKC 08:50/))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio'));
    expect(onSelect).toHaveBeenCalled();
  });

  it('notes a leg whose change relies on the train running late, and only that leg', () => {
    const live = {
      status: 'Late' as const,
      cancelled: false,
      delayMinutes: 15,
      arrivalDelayMinutes: 15,
      reason: null,
      reasonSource: null,
      platform: null,
      observedAt: null,
      interchangeFeasible: true,
    };
    const first = trainItinerary.legs[0]!;
    const onward = {
      ...first,
      trainUid: 'C11053',
      originCrs: 'MKC',
      destinationCrs: 'BHM',
      scheduledDeparture: '08:52:00',
      scheduledArrival: '09:40:00',
      live: {
        ...live,
        reliesOnLateDeparture: {
          scheduledDeparture: '08:52:00',
          expectedDeparture: '09:07:00',
          delayMinutes: 15,
          slackIfOnTimeMinutes: -3,
        },
      },
    } as typeof first;
    const { unmount } = renderWithMantine(
      <ItineraryOption
        itinerary={{ ...trainItinerary, legs: [first, onward], changeCount: 1, liveFeasible: true }}
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    const notes = screen.getAllByText(
      "Relies on this train running late. It's due to leave at 09:07, booked 08:52. It could leave earlier.",
    );
    expect(notes).toHaveLength(1);
    unmount();

    // Late, but the change works on time too: no note.
    renderWithMantine(
      <ItineraryOption
        itinerary={{ ...trainItinerary, legs: [first, { ...onward, live } as typeof first], changeCount: 1 }}
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.queryByText(/Relies on this train running late/)).not.toBeInTheDocument();
  });

  it('flags an itinerary that exceeds the recommended change count', () => {
    renderWithMantine(
      <ItineraryOption
        itinerary={{ ...trainItinerary, changeCount: 3, exceedsRecommendedChanges: true }}
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText('More train changes than usually recommended')).toBeInTheDocument();
  });

  it('annotates a late or cancelled leg and an itinerary live data breaks', () => {
    const live = {
      status: 'Late' as const,
      cancelled: false,
      delayMinutes: 12,
      arrivalDelayMinutes: 9,
      reason: null,
      reasonSource: null,
      platform: null,
      observedAt: null,
      interchangeFeasible: null,
    };
    const leg = trainItinerary.legs[0]!;
    const { unmount } = renderWithMantine(
      <ItineraryOption
        itinerary={{ ...trainItinerary, legs: [{ ...leg, live } as typeof leg], liveFeasible: true }}
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText(byVisibleText(/08:00 EUS to MKC 08:50 · 12 min late/))).toBeInTheDocument();
    expect(screen.queryByText('Live data says this route may no longer work')).not.toBeInTheDocument();
    unmount();

    const early = renderWithMantine(
      <ItineraryOption
        itinerary={{ ...trainItinerary, legs: [{ ...leg, live: { ...live, delayMinutes: -3 } } as typeof leg] }}
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText(byVisibleText(/08:00 EUS to MKC 08:50 · 3 min early/))).toBeInTheDocument();
    early.unmount();

    renderWithMantine(
      <ItineraryOption
        itinerary={{
          ...trainItinerary,
          legs: [{ ...leg, live: { ...live, status: 'Cancelled', cancelled: true } } as typeof leg],
          liveFeasible: false,
        }}
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText(/08:50 · Cancelled/)).toBeInTheDocument();
    expect(screen.getByText('Live data says this route may no longer work')).toBeInTheDocument();
  });

  it("shows each train leg's expected arrival under it, for every leg of the plan", () => {
    const live = {
      status: 'Late' as const,
      cancelled: false,
      delayMinutes: 12,
      arrivalDelayMinutes: 9,
      reason: null,
      reasonSource: null,
      platform: null,
      observedAt: null,
      interchangeFeasible: null,
    };
    const first = trainItinerary.legs[0]!;
    const onward = {
      ...first,
      trainUid: 'C11053',
      originCrs: 'MKC',
      destinationCrs: 'BHM',
      scheduledDeparture: '08:55:00',
      scheduledArrival: '09:40:00',
      live: { ...live, delayMinutes: 9, arrivalDelayMinutes: 4, interchangeFeasible: true },
    } as typeof first;
    const { container } = renderWithMantine(
      <ItineraryOption
        itinerary={{
          ...trainItinerary,
          legs: [{ ...first, live } as typeof first, onward],
          changeCount: 1,
          liveFeasible: true,
        }}
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    const notes = [...container.querySelectorAll('[data-leg-live-arrival]')].map((node) => node.textContent);
    expect(notes).toEqual(['Expected 08:59, 9 min late', 'Expected 09:44, 4 min late']);
  });

  it('shows no expected arrival for a leg with no live data, a cancelled one or one with no arrival delay', () => {
    const live = {
      status: 'Late' as const,
      cancelled: false,
      delayMinutes: 12,
      arrivalDelayMinutes: 9,
      reason: null,
      reasonSource: null,
      platform: null,
      observedAt: null,
      interchangeFeasible: null,
    };
    const leg = trainItinerary.legs[0]!;
    for (const variant of [
      undefined,
      { ...live, status: 'Cancelled' as const, cancelled: true },
      { ...live, arrivalDelayMinutes: null },
      { ...live, status: 'OnTime' as const, delayMinutes: 0, arrivalDelayMinutes: 0 },
    ]) {
      const { container, unmount } = renderWithMantine(
        <ItineraryOption
          itinerary={{ ...trainItinerary, legs: [{ ...leg, live: variant } as typeof leg] }}
          selected={false}
          onSelect={vi.fn()}
        />,
      );
      expect(container.querySelector('[data-leg-live-arrival]')).toBeNull();
      expect(container.textContent).not.toMatch(/Expected/);
      unmount();
    }
  });

  it("says a delayed leg's expected arrival in the card's accessible name too", () => {
    const leg = trainItinerary.legs[0]!;
    renderWithMantine(
      <ItineraryOption
        itinerary={{
          ...trainItinerary,
          legs: [
            {
              ...leg,
              live: {
                status: 'Late',
                cancelled: false,
                delayMinutes: 12,
                arrivalDelayMinutes: 9,
                reason: null,
                reasonSource: null,
                platform: null,
                observedAt: null,
                interchangeFeasible: null,
              },
            } as typeof leg,
          ],
        }}
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: /Expected 08:59, 9 min late/ })).toBeInTheDocument();
  });

  it("says an arrived leg's arrival in the card's accessible name too", () => {
    const leg = trainItinerary.legs[0]!;
    const { container } = renderWithMantine(
      <ItineraryOption
        itinerary={{
          ...trainItinerary,
          legs: [
            {
              ...leg,
              live: {
                status: 'Departed',
                cancelled: false,
                delayMinutes: 12,
                arrivalDelayMinutes: 9,
                arrivalIsActual: true,
                reason: null,
                reasonSource: null,
                platform: null,
                observedAt: null,
                interchangeFeasible: null,
              },
            } as typeof leg,
          ],
        }}
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByRole('radio', { name: /Arrived 08:59, 9 min late/ })).toBeInTheDocument();
    expect(container.querySelector('[data-leg-live-arrival]')?.textContent).toBe('Arrived 08:59, 9 min late');
  });

  it('disables selection for a fixed Tube link alone, which has no times to save', () => {
    renderWithMantine(<ItineraryOption itinerary={fixedLinkOnlyItinerary} selected={false} onSelect={vi.fn()} />);
    expect(screen.getByRole('radio')).toBeDisabled();
    expect(
      screen.getByText(
        'This route has no set times, so it can\'t be saved from a plan. Add it under "Tube, bus or walk" instead.',
      ),
    ).toBeInTheDocument();
  });

  it.each([
    [50, '50 min'],
    [60, '1 h'],
    [107, '1 h 47 min'],
  ])('says %i minutes in all as a route card does', (totalDurationMinutes, text) => {
    renderWithMantine(
      <ItineraryOption itinerary={{ ...trainItinerary, totalDurationMinutes }} selected={false} onSelect={vi.fn()} />,
    );
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it('renders "CODE · Name" for each leg end once stationNames resolves a name', () => {
    const stationNames = new Map([
      ['EUS', 'London Euston'],
      ['MKC', 'Milton Keynes Central'],
    ]);
    renderWithMantine(
      <ItineraryOption itinerary={trainItinerary} selected={false} onSelect={vi.fn()} stationNames={stationNames} />,
    );
    expect(
      screen.getByText(byVisibleText('08:00 EUS · London Euston to MKC · Milton Keynes Central 08:50')),
    ).toBeInTheDocument();
  });

  it('renders "CODE · Name" for a transfer leg once stationNames resolves a name', () => {
    const stationNames = new Map([
      ['EUS', 'London Euston'],
      ['KGX', 'London Kings Cross'],
    ]);
    renderWithMantine(
      <ItineraryOption
        itinerary={fixedLinkOnlyItinerary}
        selected={false}
        onSelect={vi.fn()}
        stationNames={stationNames}
      />,
    );
    expect(
      screen.getByText(byVisibleText('Tube EUS · London Euston to KGX · London Kings Cross, 5 min')),
    ).toBeInTheDocument();
  });

  it("names a transfer's line when the planner knows it", () => {
    const itinerary: TripPlanItinerary = {
      ...ITINERARY_DEFAULTS,
      legs: [
        { kind: 'transfer', mode: 'TUBE', originCrs: 'VXH', destinationCrs: 'EUS', minutes: 22, line: 'Victoria' },
      ],
      changeCount: 0,
      totalDurationMinutes: 22,
    };
    renderWithMantine(<ItineraryOption itinerary={itinerary} selected={false} onSelect={vi.fn()} />);
    expect(screen.getByText(byVisibleText('Tube (Victoria line) VXH to EUS, 22 min'))).toBeInTheDocument();
  });

  it("shows a Tube hop's walks to and from its Tube stations as rows of their own", () => {
    const itinerary: TripPlanItinerary = {
      ...ITINERARY_DEFAULTS,
      legs: [
        {
          kind: 'transfer',
          mode: 'TUBE',
          originCrs: 'VXH',
          destinationCrs: 'EUS',
          minutes: 22,
          line: 'Victoria',
          operator: 'LT',
          originStop: { id: '940GZZLUVXL', name: 'Vauxhall', modes: ['tube'], lines: [] },
          destinationStop: { id: '940GZZLUEUS', name: 'Euston', modes: ['tube'], lines: [] },
          stationWalks: { originMinutes: 2, destinationMinutes: 3 },
        },
      ],
      changeCount: 0,
      totalDurationMinutes: 22,
    };
    const stationNames = new Map([
      ['VXH', 'Vauxhall'],
      ['EUS', 'London Euston'],
    ]);
    renderWithMantine(
      <ItineraryOption itinerary={itinerary} selected={false} onSelect={vi.fn()} stationNames={stationNames} />,
    );
    expect(
      screen.getByText(byVisibleText('Walk VXH · Vauxhall (National Rail) to Vauxhall (Tube), 2 min')),
    ).toBeInTheDocument();
    expect(
      screen.getByText(byVisibleText('Tube (Victoria line) VXH · Vauxhall to EUS · London Euston, 17 min')),
    ).toBeInTheDocument();
    expect(
      screen.getByText(byVisibleText('Walk Euston (Tube) to EUS · London Euston (National Rail), 3 min')),
    ).toBeInTheDocument();
  });

  // #95: the card said "Change" for a TRANSFER between two stations, which
  // saves as a "Transfer" leg (or a Tube one, when it is a known Tube hop).
  it('says Transfer for a TRANSFER between stations, Tube for a known Tube hop, Change within a station', () => {
    const victoria = { id: '940GZZLUVIC', name: 'Victoria', modes: ['tube'], lines: [] };
    const euston = { id: '940GZZLUEUS', name: 'Euston', modes: ['tube'], lines: [] };
    const card = (leg: TripPlanItinerary['legs'][number]) => {
      const view = renderWithMantine(
        <ItineraryOption
          itinerary={{
            ...ITINERARY_DEFAULTS,
            legs: [leg],
            changeCount: 0,
            totalDurationMinutes: leg.kind === 'transfer' ? leg.minutes : 0,
          }}
          selected={false}
          onSelect={vi.fn()}
        />,
      );
      return view;
    };
    const base = { kind: 'transfer' as const, mode: 'TRANSFER', originCrs: 'EUS', destinationCrs: 'VIC', minutes: 19 };

    let view = card(base);
    expect(screen.getByText(byVisibleText('Transfer EUS to VIC, 19 min'))).toBeInTheDocument();
    view.unmount();

    view = card({ ...base, operator: 'LT', line: 'Victoria' });
    expect(screen.getByText(byVisibleText('Tube (Victoria line) EUS to VIC, 19 min'))).toBeInTheDocument();
    view.unmount();

    view = card({ ...base, originStop: euston, destinationStop: victoria });
    expect(screen.getByText(byVisibleText('Tube EUS to VIC, 19 min'))).toBeInTheDocument();
    view.unmount();

    card({ ...base, destinationCrs: 'EUS', minutes: 5 });
    expect(screen.getByText(byVisibleText('Change EUS to EUS, 5 min'))).toBeInTheDocument();
  });

  it("keeps the other end's name when a station has none", () => {
    const stationNames = new Map([
      ['EUS', 'London Euston'],
      ['MKC', null],
    ]);
    renderWithMantine(
      <ItineraryOption itinerary={trainItinerary} selected={false} onSelect={vi.fn()} stationNames={stationNames} />,
    );
    expect(
      screen.getByText(byVisibleText('08:00 EUS · London Euston to MKC · Unnamed station 08:50')),
    ).toBeInTheDocument();
  });

  it('says a walk between two platforms of one station is a change of platforms', () => {
    const [trainLeg] = trainItinerary.legs;
    const platforms = { kind: 'transfer', mode: 'WALK', originCrs: 'SPL', destinationCrs: 'STP', minutes: 5 } as const;
    const stationNames = new Map([
      ['SPL', 'London St Pancras International'],
      ['STP', 'London St Pancras International'],
    ]);
    const itinerary: TripPlanItinerary = {
      ...trainItinerary,
      legs: [platforms, trainLeg!, platforms, trainLeg!, platforms],
    };
    renderWithMantine(
      <ItineraryOption itinerary={itinerary} selected={false} onSelect={vi.fn()} stationNames={stationNames} />,
    );
    // Folded, and the leg inside it.
    expect(screen.getAllByText('Change platforms at London St Pancras International, 5 min')).toHaveLength(2);
    expect(screen.getAllByText('Walk to the platforms at London St Pancras International, 5 min')).toHaveLength(2);
    expect(screen.getAllByText('Walk from the platforms at London St Pancras International, 5 min')).toHaveLength(2);
  });

  it('renders bare codes when stationNames is omitted (default empty map)', () => {
    renderWithMantine(<ItineraryOption itinerary={trainItinerary} selected={false} onSelect={vi.fn()} />);
    expect(screen.getByText(byVisibleText('08:00 EUS to MKC 08:50'))).toBeInTheDocument();
  });
});

describe('ItineraryOption: bus and ferry legs', () => {
  it('labels a bus and a ferry leg, and leaves a train leg unlabelled', () => {
    const [trainLeg] = trainItinerary.legs;
    if (trainLeg?.kind !== 'train') throw new Error('fixture');
    const itinerary: TripPlanItinerary = {
      ...ITINERARY_DEFAULTS,
      legs: [
        { ...trainLeg, serviceMode: 'train', liveTracking: true },
        { ...trainLeg, trainUid: 'C30818', serviceMode: 'replacementBus', liveTracking: false },
        { ...trainLeg, trainUid: 'S00001', serviceMode: 'ferry', liveTracking: false },
      ],
      changeCount: 2,
      totalDurationMinutes: 50,
    };
    renderWithMantine(<ItineraryOption itinerary={itinerary} selected={false} onSelect={vi.fn()} />);
    expect(screen.getByText('Rail replacement bus')).toBeInTheDocument();
    expect(screen.getByText('Ferry')).toBeInTheDocument();
    expect(screen.queryByText('Bus service')).not.toBeInTheDocument();
    // A bus/ferry leg is still a selectable, trackable leg.
    expect(screen.getByRole('radio')).not.toBeDisabled();
  });
});

describe('ItineraryOption: station groups (2026-10-07)', () => {
  const london = {
    group: 'LON',
    code: 'group:LON',
    name: 'London Terminals',
    members: [{ crs: 'EUS', name: 'London Euston' }],
  };

  it('names the member a group via and a group stop used', () => {
    renderWithMantine(
      <ItineraryOption
        itinerary={trainItinerary}
        selected={false}
        onSelect={vi.fn()}
        stationNames={new Map([['EUS', 'London Euston']])}
        viaPasses={[{ crs: 'group:LON', matchedCrs: 'EUS', segment: 0, leg: 0, how: 'call' }]}
        waypointStops={[{ crs: 'group:LON', matchedCrs: 'EUS', segment: 0, how: 'origin' }]}
        groups={[london]}
      />,
    );
    expect(screen.getByText('Calls at London Euston (one of the London Terminals)')).toBeInTheDocument();
    expect(screen.getByText('Starts at London Euston (one of the London Terminals)')).toBeInTheDocument();
  });

  it('keeps a single-station via as it was', () => {
    renderWithMantine(
      <ItineraryOption
        itinerary={trainItinerary}
        selected={false}
        onSelect={vi.fn()}
        viaPasses={[{ crs: 'MKC', matchedCrs: 'MKC', segment: 0, leg: 0, how: 'call' }]}
      />,
    );
    expect(screen.getByText('Calls at MKC')).toBeInTheDocument();
  });

  it('names a TfL stop end and says its access leg is an estimate (DS-135)', () => {
    const uxbridge = {
      id: '940GZZLUUXB',
      name: 'Uxbridge',
      modes: ['tube'],
      lines: [{ id: 'metropolitan', name: 'Metropolitan' }],
    };
    const harrow = { ...uxbridge, id: '940GZZLUHOH', name: 'Harrow-on-the-Hill' };
    renderWithMantine(
      <ItineraryOption
        itinerary={{
          ...ITINERARY_DEFAULTS,
          legs: [
            {
              kind: 'transfer',
              mode: 'TUBE',
              originCrs: null,
              destinationCrs: 'HOH',
              minutes: 30,
              line: 'Metropolitan',
              originStop: uxbridge,
              destinationStop: harrow,
              access: { end: 'origin', basis: 'line', distanceMetres: 11_400 },
            },
            {
              ...(trainItinerary.legs[0] as TrainLeg),
              originCrs: 'HOH',
              destinationCrs: 'MYB',
            },
          ],
          changeCount: 0,
          totalDurationMinutes: 70,
        }}
        selected={false}
        onSelect={vi.fn()}
        stationNames={new Map([['HOH', 'Harrow-on-the-Hill']])}
      />,
    );
    expect(
      screen.getByText(
        byVisibleText(/Tube \(Metropolitan line\) Uxbridge \(Tube\) to HOH · Harrow-on-the-Hill, 30 min/),
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Estimated time for about 11.4 km along the line')).toBeInTheDocument();
    // The itinerary has a train, so it can be chosen.
    expect(screen.getByRole('radio')).not.toBeDisabled();
  });

  // Uxbridge to Heathrow rides two branches of the Piccadilly: the change
  // at Acton Town is part of the route, in the radio's name too, so it
  // never reads as one train. The stop count comes from the candidate.
  describe('an access ride with a change or another stop area (DS-191)', () => {
    const tube = (id: string, name: string) => ({
      id,
      name,
      modes: ['tube'],
      lines: [{ id: 'piccadilly', name: 'Piccadilly' }],
    });
    const uxbridge = tube('940GZZLUUXB', 'Uxbridge');
    const heathrow = tube('940GZZLUHR4', 'Heathrow Terminal 4');
    const actonTown = tube('940GZZLUACT', 'Acton Town');

    function renderAccess(
      access: TripPlanAccessLeg,
      stopAccess?: TripPlanResponse['access'],
      line = 'Piccadilly',
      accessChangeCount?: number,
    ) {
      renderWithMantine(
        <ItineraryOption
          itinerary={{
            ...ITINERARY_DEFAULTS,
            legs: [
              { ...(trainItinerary.legs[0] as TrainLeg), destinationCrs: 'HXX' },
              {
                kind: 'transfer',
                mode: 'TUBE',
                originCrs: 'HXX',
                destinationCrs: null,
                minutes: 45,
                line,
                originStop: uxbridge,
                destinationStop: heathrow,
                access,
              },
            ],
            changeCount: 0,
            ...(accessChangeCount !== undefined && { accessChangeCount }),
            totalDurationMinutes: 95,
          }}
          selected={false}
          onSelect={vi.fn()}
          stationNames={new Map([['HXX', 'Heathrow Terminals 2 & 3']])}
          stopAccess={stopAccess}
        />,
      );
    }

    it("says where the ride changes trains, in the route and the radio's accessible name", () => {
      renderAccess({ end: 'destination', basis: 'line', distanceMetres: 20_100, changeAt: actonTown });
      expect(
        screen.getByText(
          byVisibleText(/Tube \(Piccadilly line\) .* to Heathrow Terminal 4 \(Tube\), change at Acton Town, 45 min/),
        ),
      ).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /change at Acton Town/ })).toBeInTheDocument();
    });

    // The badge counts each vehicle after the first, and says what they
    // are in its tooltip and to screen readers.
    it("counts the ride's change in the changes badge", () => {
      renderAccess(
        { end: 'destination', basis: 'line', distanceMetres: 20_100, changeAt: actonTown },
        undefined,
        'Piccadilly',
        1,
      );
      const badge = screen.getByText('2 changes');
      expect(badge.closest('[data-state-badge]')).toHaveAttribute('data-state-badge', 'neutral');
      expect(badge.closest('[data-state-badge]')).toHaveAttribute('title', '1 train, 2 Tube trains');
      expect(screen.getByText('(1 train, 2 Tube trains)')).toBeInTheDocument();
    });

    it('reads as one train without a change', () => {
      renderAccess({ end: 'destination', basis: 'line', distanceMetres: 20_100 }, undefined, 'Piccadilly', 0);
      expect(screen.queryByText(/change at/)).not.toBeInTheDocument();
      expect(screen.getByText('1 change').closest('[data-state-badge]')).toHaveAttribute(
        'title',
        '1 train, 1 Tube train',
      );
    });

    it("counts the stops from the leg's candidate", () => {
      renderAccess(
        { end: 'destination', basis: 'line', distanceMetres: 20_100, changeAt: actonTown },
        {
          origin: null,
          destination: {
            stop: heathrow,
            candidates: [
              { crs: 'HXX', mode: 'WALK', minutes: 30, basis: 'walk', distanceMetres: 2_000 },
              {
                crs: 'HXX',
                mode: 'TUBE',
                minutes: 45,
                basis: 'line',
                line: 'Piccadilly',
                distanceMetres: 20_100,
                stopCount: 17,
                changeAt: actonTown,
              },
            ],
          },
        },
      );
      expect(screen.getByText('Estimated time for about 20.1 km along the line, 17 stops')).toBeInTheDocument();
    });

    it('names another stop area it boards or leaves at', () => {
      renderAccess({
        end: 'destination',
        basis: 'line',
        distanceMetres: 5_000,
        boardStop: tube('940GZZLUPAH', 'Paddington (H&C Line)'),
        alightStop: tube('940GZZLUBNK', 'Bank'),
      });
      expect(screen.getByText('Board at Paddington (H&C Line). Leave at Bank.')).toBeInTheDocument();
      expect(screen.getByRole('radio', { name: /Board at Paddington \(H&C Line\)/ })).toBeInTheDocument();
    });
  });

  it('says a walk to a nearby station is an estimate', () => {
    renderWithMantine(
      <ItineraryOption
        itinerary={{
          ...ITINERARY_DEFAULTS,
          legs: [
            { ...(trainItinerary.legs[0] as TrainLeg), destinationCrs: 'WRU' },
            {
              kind: 'transfer',
              mode: 'WALK',
              originCrs: 'WRU',
              destinationCrs: null,
              minutes: 12,
              destinationStop: { id: '940GZZLURSM', name: 'Ruislip', modes: ['tube'], lines: [] },
              access: { end: 'destination', basis: 'walk', distanceMetres: 650 },
            },
          ],
          changeCount: 0,
          totalDurationMinutes: 62,
        }}
        selected={false}
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText(byVisibleText(/Walk WRU to Ruislip \(Tube\), 12 min/))).toBeInTheDocument();
    expect(screen.getByText('Estimated walk: the station is about 0.7 km away')).toBeInTheDocument();
  });

  describe('a tram leg', () => {
    function renderPlan(itinerary: TripPlanItinerary, stationNames = new Map<string, string>()) {
      return renderWithMantine(
        <ItineraryOption itinerary={itinerary} selected={false} onSelect={vi.fn()} stationNames={stationNames} />,
      );
    }

    it('reads "08:14 Tram (Blue Line) Piccadilly to Victoria 08:22" in the line colour, with how often trams run', () => {
      const { container } = renderPlan(RAIL_TRAM_RAIL);
      expect(
        screen.getByText(byVisibleText('08:14 Tram (Blue Line) Piccadilly to Victoria 08:22')),
      ).toBeInTheDocument();
      expect(screen.getByText('About every 6 min')).toBeInTheDocument();
      expect(container.querySelector('[data-line-swatch]')).not.toBeNull();
      expect(container.querySelector('[data-service-mode="tram"]')?.textContent).toBe('Tram');
      // Never a live word.
      expect(container.textContent).not.toMatch(/on time|late|expected|cancelled/i);
    });

    it('says the times are scheduled, not live, only when the itinerary is scheduled only', () => {
      const { unmount } = renderPlan(RAIL_TRAM_RAIL);
      expect(screen.getByText('Scheduled times, not live')).toBeInTheDocument();
      unmount();
      renderPlan(trainItinerary);
      expect(screen.queryByText('Scheduled times, not live')).not.toBeInTheDocument();
    });

    it('leaves out the frequency when the api has too few trams to say', () => {
      const { headwayMinutes: _omitted, ...withoutHeadway } = TRAM_LEG;
      renderPlan({ ...RAIL_TRAM_RAIL, legs: [TRAIN_INTO_MAN, WALK_TO_TRAM, withoutHeadway] });
      expect(screen.queryByText(/About every/)).not.toBeInTheDocument();
    });

    it('names a Tube ride on the TfL network by its mode, and the walk to its TfL station', () => {
      const { container } = renderPlan({ ...RAIL_TRAM_RAIL, legs: [TRAIN_INTO_MAN, WALK_TO_TUBE, TUBE_LEG] });
      expect(
        screen.getByText(byVisibleText("08:14 Tube (Victoria) King's Cross St. Pancras to Brixton 08:22")),
      ).toBeInTheDocument();
      expect(container.querySelector('[data-service-mode="tube"]')?.textContent).toBe('Tube');
      expect(screen.getByText("Walk KGX to King's Cross St. Pancras (Tube), 6 min")).toBeInTheDocument();
    });

    // DS-239: a walk between a National Rail station and its TfL station
    // never reads "Vauxhall to Vauxhall".
    describe('a walk between a National Rail station and a TfL station', () => {
      const walk = (stop: { id: string; name: string; modes?: string[] }, crs: string): TripPlanLeg => ({
        kind: 'transfer',
        mode: 'WALK',
        originCrs: crs,
        destinationCrs: null,
        minutes: 4,
        transitWalk: { network: 'tfl', stop, towardsStop: true, walkMinutes: 2, estimated: true },
      });
      const render = (leg: TripPlanLeg, names: [string, string][]) =>
        renderPlan({ ...RAIL_TRAM_RAIL, legs: [TRAIN_INTO_MAN, leg] }, new Map(names));

      it('says which end is National Rail and which the Tube when the names are the same', () => {
        render(walk({ id: '940GZZLUVXL', name: 'Vauxhall', modes: ['tube'] }, 'VXH'), [['VXH', 'Vauxhall']]);
        expect(screen.getByText('Walk VXH · Vauxhall (National Rail) to Vauxhall (Tube), 4 min')).toBeInTheDocument();
      });

      it('treats "London Euston" and "Euston" as alike', () => {
        render(walk({ id: '940GZZLUEUS', name: 'Euston', modes: ['tube'] }, 'EUS'), [['EUS', 'London Euston']]);
        expect(
          screen.getByText('Walk EUS · London Euston (National Rail) to Euston (Tube), 4 min'),
        ).toBeInTheDocument();
      });

      it('names a DLR-only station DLR, never the Tube, from its id when the api sends no modes', () => {
        render(walk({ id: '940GZZDLSTD', name: 'Stratford' }, 'SRA'), [['SRA', 'Stratford']]);
        expect(screen.getByText('Walk SRA · Stratford (National Rail) to Stratford (DLR), 4 min')).toBeInTheDocument();
      });

      it('names a London tram stop a tram stop', () => {
        render(walk({ id: '940GZZCRWMB', name: 'Wimbledon', modes: ['tram'] }, 'WIM'), [['WIM', 'Wimbledon']]);
        expect(screen.getByText('Walk WIM · Wimbledon (National Rail) to Wimbledon (tram), 4 min')).toBeInTheDocument();
      });

      it('leaves the National Rail end plain when the names differ', () => {
        render(walk({ id: '940GZZLUKSX', name: "King's Cross St. Pancras", modes: ['tube'] }, 'KGX'), [
          ['KGX', 'London Kings Cross'],
        ]);
        expect(
          screen.getByText("Walk KGX · London Kings Cross to King's Cross St. Pancras (Tube), 4 min"),
        ).toBeInTheDocument();
      });

      it('tags an access walk from a TfL stop From when the names match', () => {
        render(
          {
            kind: 'transfer',
            mode: 'WALK',
            originCrs: null,
            destinationCrs: 'VXH',
            minutes: 4,
            originStop: { id: '940GZZLUVXL', name: 'Vauxhall', modes: ['tube'], lines: [] },
            access: { end: 'origin', basis: 'hub', distanceMetres: 0 },
          },
          [['VXH', 'Vauxhall']],
        );
        expect(screen.getByText('Walk Vauxhall (Tube) to VXH · Vauxhall (National Rail), 4 min')).toBeInTheDocument();
      });

      it('a walk between two TfL stations of one hub says each mode', () => {
        render(
          {
            kind: 'transfer',
            mode: 'WALK',
            originCrs: null,
            destinationCrs: null,
            minutes: 2,
            originStop: { id: '940GZZDLCGT', name: 'Canning Town', modes: ['dlr'], lines: [] },
            destinationStop: { id: '940GZZLUCGT', name: 'Canning Town', modes: ['tube'], lines: [] },
          },
          [],
        );
        expect(screen.getByText('Walk Canning Town (DLR) to Canning Town (Tube), 2 min')).toBeInTheDocument();
      });

      it('a walk between two National Rail stations is unchanged', () => {
        render({ kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 12 }, [
          ['EUS', 'London Euston'],
          ['KGX', 'London Kings Cross'],
        ]);
        expect(screen.getByText('Walk EUS · London Euston to KGX · London Kings Cross, 12 min')).toBeInTheDocument();
      });
    });

    it('names a replacement bus, which has no line', () => {
      const { container } = renderPlan({
        ...RAIL_TRAM_RAIL,
        legs: [TRAIN_INTO_MAN, WALK_TO_TRAM, REPLACEMENT_BUS_LEG],
      });
      expect(screen.getByText('08:15 Replacement bus Piccadilly to Victoria 08:31')).toBeInTheDocument();
      expect(container.querySelector('[data-service-mode="replacementBus"]')?.textContent).toBe('Replacement bus');
      expect(container.querySelector('[data-line-swatch]')).toBeNull();
    });

    it("shows a disruption on the leg's line under it", () => {
      const disrupted = {
        ...TRAM_LEG,
        notices: [
          {
            kind: 'disruption' as const,
            lineId: 'metrolink:blue',
            severity: 9,
            description: 'Minor Delays',
            message: 'Disruption reported on the Blue Line',
            reason: 'A fault with the overhead wires at Market Street',
          },
        ],
      };
      const { container } = renderPlan({ ...RAIL_TRAM_RAIL, legs: [TRAIN_INTO_MAN, WALK_TO_TRAM, disrupted] });
      const notice = container.querySelector('[data-transit-leg-notice]');
      expect(notice?.textContent).toContain('Disruption reported on the Blue Line');
      expect(notice?.textContent).toContain('A fault with the overhead wires at Market Street');
      expect(notice?.querySelector('[data-status-badge]')).not.toBeNull();
    });

    it('names the tram stop on a walk to or from it, with the estimate', () => {
      renderPlan(RAIL_TRAM_RAIL, new Map([['MAN', 'Manchester Piccadilly']]));
      expect(screen.getByText('Walk MAN · Manchester Piccadilly to Piccadilly tram stop, 6 min')).toBeInTheDocument();
      expect(screen.getByText('About 4 min walk, estimated')).toBeInTheDocument();
      expect(screen.getByText('Walk Victoria tram stop to MCV, 5 min')).toBeInTheDocument();
      expect(screen.getByText('About 3 min walk, estimated')).toBeInTheDocument();
    });

    it('a tram-only route can be picked, a replacement bus alone cannot', () => {
      const { unmount } = renderPlan(TRAM_ONLY);
      expect(screen.getByRole('radio')).toBeEnabled();
      unmount();
      renderPlan({ ...TRAM_ONLY, legs: [REPLACEMENT_BUS_LEG] });
      expect(screen.getByRole('radio')).toBeDisabled();
      expect(
        screen.getByText(
          'This route has no train, Tube, DLR or tram, so it can\'t be saved from a plan. Add it under "Tube, bus or walk" instead.',
        ),
      ).toBeInTheDocument();
    });

    it("a tram-only route can't be a regular journey's usual train", () => {
      renderWithMantine(<ItineraryOption itinerary={TRAM_ONLY} selected={false} onSelect={vi.fn()} needsTrain />);
      expect(screen.getByRole('radio')).toBeDisabled();
      expect(screen.getByText("This route has no train, so it can't be your usual train.")).toBeInTheDocument();
    });
  });

  describe('walking legs (DS-590)', () => {
    it('folds a walk between two trains into one closed row with its minutes', () => {
      renderWithMantine(
        <ItineraryOption
          itinerary={{
            ...trainItinerary,
            legs: [
              ...trainItinerary.legs,
              { kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 7 },
              ...trainItinerary.legs,
            ],
          }}
          selected={false}
          onSelect={() => {}}
          stationNames={new Map([['KGX', 'London Kings Cross']])}
        />,
      );
      const toggle = screen.getByRole('button', { name: 'Walk to London Kings Cross, 7 min' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByText(/Walk EUS/)).not.toBeVisible();
      fireEvent.click(toggle);
      expect(screen.getByText(/Walk EUS/)).toBeVisible();
    });

    it('does not select the option when the row is opened', () => {
      const onSelect = vi.fn();
      renderWithMantine(
        <ItineraryOption
          itinerary={{
            ...trainItinerary,
            legs: [
              ...trainItinerary.legs,
              { kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 7 },
              ...trainItinerary.legs,
            ],
          }}
          selected={false}
          onSelect={onSelect}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: /^Walk to/ }));
      expect(onSelect).not.toHaveBeenCalled();
    });

    it('leaves a Tube ride and a route of nothing but a walk as they are', () => {
      const { unmount } = renderWithMantine(
        <ItineraryOption itinerary={fixedLinkOnlyItinerary} selected={false} onSelect={() => {}} />,
      );
      expect(screen.queryByRole('button', { name: /^(Walk|Transfer)/ })).not.toBeInTheDocument();
      unmount();
      renderWithMantine(
        <ItineraryOption
          itinerary={{
            ...fixedLinkOnlyItinerary,
            legs: [{ kind: 'transfer', mode: 'WALK', originCrs: 'EUS', destinationCrs: 'KGX', minutes: 7 }],
          }}
          selected={false}
          onSelect={() => {}}
        />,
      );
      expect(screen.queryByRole('button', { name: /^Walk to/ })).not.toBeInTheDocument();
      expect(screen.getByText(/Walk EUS/)).toBeVisible();
    });
  });
});
