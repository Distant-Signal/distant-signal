import { describe, it, expect } from 'vitest';
import { planDayPhrase, planOptionLegBodies, showsSuggestion } from './regularPlan';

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
