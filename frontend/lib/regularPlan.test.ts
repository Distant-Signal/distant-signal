import { describe, it, expect } from 'vitest';
import {
  planDayPhrase,
  planOptionDay,
  planOptionDetail,
  planOptionLegBodies,
  showsSuggestion,
  summarisePlanOption,
} from './regularPlan';

describe('planDayPhrase', () => {
  it('says today, tomorrow or the date', () => {
    expect(planDayPhrase('2026-11-10', '2026-11-10')).toBe('today');
    expect(planDayPhrase('2026-11-11', '2026-11-10')).toBe('tomorrow');
    expect(planDayPhrase('2026-11-12', '2026-11-10')).toBe('on 12 Nov 2026');
  });
});

describe('showsSuggestion', () => {
  it('only for a suggestion not yet taken', () => {
    const choice = { departure: '', arrival: '', changeCount: 0, legs: [] };
    const base = { plannedAt: null, reason: 'usual' as const, alternatives: [], acceptedIndex: null };
    expect(showsSuggestion({ ...base, status: 'suggested', choice })).toBe(true);
    expect(showsSuggestion({ ...base, status: 'committed', choice })).toBe(false);
    expect(showsSuggestion({ ...base, status: 'suggested', choice: null })).toBe(false);
    expect(showsSuggestion(null)).toBe(false);
  });
});

describe('planOptionLegBodies', () => {
  const body = (ends: { originCrs: string | null; destinationCrs: string | null }) =>
    planOptionLegBodies({
      departure: '2026-11-10T23:40:00Z',
      arrival: '2026-11-11T00:10:00Z',
      changeCount: 0,
      legs: [
        {
          kind: 'train',
          trainUid: 'W00001',
          serviceDate: '2026-11-10',
          ...ends,
          originName: null,
          destinationName: null,
          departure: '2026-11-10T23:40:00Z',
          arrival: '2026-11-11T00:10:00Z',
          operator: null,
          operatorName: null,
        },
      ],
    });

  it('sends the timetabled times of the calls planned', () => {
    expect(body({ originCrs: 'WOK', destinationCrs: 'WAT' })).toEqual([
      {
        trainUid: 'W00001',
        serviceDate: '2026-11-10',
        originCrs: 'WOK',
        destinationCrs: 'WAT',
        bookedDeparture: '2026-11-10T23:40:00Z',
        bookedArrival: '2026-11-11T00:10:00Z',
      },
    ]);
  });

  it('sends neither time without a station at each end', () => {
    expect(body({ originCrs: 'WOK', destinationCrs: null })).toEqual([
      { trainUid: 'W00001', serviceDate: '2026-11-10', originCrs: 'WOK' },
    ]);
  });
});

describe('planOptionDay', () => {
  const leaving = (departure: string) => ({ departure, arrival: departure, changeCount: 0, legs: [] });

  it("gives the London day when it isn't the day planned", () => {
    expect(planOptionDay(leaving('2026-08-05T22:59:00Z'), '2026-08-05')).toBeNull();
    expect(planOptionDay(leaving('2026-08-05T23:00:00Z'), '2026-08-05')).toBe('Thu 6 Aug');
    expect(planOptionDay(leaving('2026-12-31T06:10:00Z'), '2026-12-30')).toBe('Thu 31 Dec');
  });
});

describe('planOptionDetail', () => {
  it('counts a Tube ride the api leaves out, but no walk', () => {
    const times = { departure: '2026-11-10T08:00:00Z', arrival: '2026-11-10T09:00:00Z' };
    const train = {
      kind: 'train' as const,
      ...times,
      trainUid: 'W00001',
      serviceDate: '2026-11-10',
      originCrs: 'WOK',
      originName: 'Woking',
      destinationCrs: 'WAT',
      destinationName: 'London Waterloo',
      operator: null,
      operatorName: null,
    };
    const onward = (transitMode: 'tube' | 'walk') => ({
      kind: 'untracked' as const,
      transitMode,
      originName: 'London Waterloo',
      destinationName: 'London Bridge',
      lineName: null,
      originStopId: null,
      destinationStopId: null,
      plannedDeparture: times.arrival,
      plannedArrival: times.arrival,
    });
    const detail = (transitMode: 'tube' | 'walk') =>
      planOptionDetail(summarisePlanOption({ ...times, changeCount: 0, legs: [train, onward(transitMode)] }));
    expect(detail('tube')).toBe('Arrives 09:00, 1 change');
    expect(detail('walk')).toBe('Arrives 09:00');
  });

  it('names a way that starts or ends with a platform walk by the station alone', () => {
    const at = '2026-11-10T09:00:00Z';
    const walk = {
      kind: 'untracked' as const,
      transitMode: 'walk' as const,
      originName: 'London St Pancras International (SPL)',
      destinationName: 'London St Pancras International (STP)',
      lineName: null,
      originStopId: null,
      destinationStopId: null,
      plannedDeparture: at,
      plannedArrival: at,
    };
    const summary = summarisePlanOption({ departure: at, arrival: at, changeCount: 0, legs: [walk] });
    expect(summary.from).toBe('London St Pancras International');
    expect(summary.to).toBe('London St Pancras International');
  });
});
