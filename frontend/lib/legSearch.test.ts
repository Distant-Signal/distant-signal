import { describe, it, expect } from 'vitest';
import {
  legSearchDraftFromLeg,
  legSearchFromDraft,
  legSearchPickBody,
  legSearchPrefill,
  prefillDepartAfter,
  legSearchQuery,
  remindPickSearch,
} from './legSearch';
import { londonDateTime } from './journeyLegChaining';
import { trainLeg } from '@/test/journeyFixtures';

const leg = {
  originCrs: 'KGX',
  destinationCrs: 'YRK',
  serviceDate: '2026-10-23',
  departAfter: '08:00:00',
  departBefore: null,
  arriveAfter: '10:00:00',
  arriveBefore: '11:30:00',
};

describe('legSearch', () => {
  it('starts from every setting stored on the leg, times to the minute', () => {
    expect(legSearchDraftFromLeg(leg)).toEqual({
      origin: 'KGX',
      destination: 'YRK',
      serviceDate: '2026-10-23',
      departAfter: '08:00',
      departBefore: '',
      arriveAfter: '10:00',
      arriveBefore: '11:30',
    });
    expect(legSearchDraftFromLeg({ ...leg, originCrs: null, destinationCrs: null })).toMatchObject({
      origin: '',
      destination: '',
    });
  });

  it('is a search only with both stations, a date, and at least one time in order', () => {
    const draft = legSearchDraftFromLeg(leg);
    const stations = { origin: 'KGX', destination: 'YRK' };
    expect(legSearchFromDraft(draft, stations)).toEqual({
      originCrs: 'KGX',
      destinationCrs: 'YRK',
      serviceDate: '2026-10-23',
      departAfter: '08:00',
      departBefore: null,
      arriveAfter: '10:00',
      arriveBefore: '11:30',
      filters: null,
    });
    expect(legSearchFromDraft(draft, { ...stations, destination: null })).toBeNull();
    expect(legSearchFromDraft({ ...draft, serviceDate: '' }, stations)).toBeNull();
    const noTimes = { ...draft, departAfter: '', arriveAfter: '', arriveBefore: ' ' };
    expect(legSearchFromDraft(noTimes, stations)).toBeNull();
    expect(legSearchFromDraft({ ...draft, arriveAfter: '12:00' }, stations)).toBeNull();
    expect(legSearchFromDraft({ ...draft, departBefore: '07:00' }, stations)).toBeNull();
    expect(legSearchFromDraft({ ...draft, departAfter: '8am' }, stations)).toBeNull();
  });

  it('sends the set bounds as query and as the pick body', () => {
    const search = legSearchFromDraft(legSearchDraftFromLeg(leg), { origin: 'KGX', destination: 'YRK' });
    expect(search).not.toBeNull();
    if (search === null) return;
    expect(legSearchQuery(search).toString()).toBe(
      'origin=KGX&destination=YRK&serviceDate=2026-10-23&departAfter=08%3A00&arriveAfter=10%3A00&arriveBefore=11%3A30',
    );
    expect(legSearchPickBody(search)).toEqual({
      originCrs: 'KGX',
      destinationCrs: 'YRK',
      departWindow: { after: '08:00', before: null },
      arriveWindow: { after: '10:00', before: '11:30' },
      filters: null,
    });
  });
});

describe('legSearch with Between stations filters (DS-215)', () => {
  it('sends the filters as the query and saves them with the pick', () => {
    const filters = { operator: 'SW', startsAt: 'WOK', callsAt: 'CLJ,VXH' };
    const search = legSearchFromDraft(legSearchDraftFromLeg(leg), { origin: 'KGX', destination: 'YRK' }, filters);
    expect(search?.filters).toEqual(filters);
    if (search === null) return;
    expect(legSearchQuery(search).toString()).toBe(
      'origin=KGX&destination=YRK&serviceDate=2026-10-23&departAfter=08%3A00&arriveAfter=10%3A00&arriveBefore=11%3A30' +
        '&operator=SW&startsAt=WOK&callsAt=CLJ%2CVXH',
    );
    expect(legSearchPickBody(search).filters).toEqual(filters);
  });
});

describe('legSearchPrefill: Change train on a leg never window-searched', () => {
  const KGX: [string, string] = ['KGX', 'London Kings Cross'];
  const YRK: [string, string] = ['YRK', 'York'];

  it("searches the leg's stations and date, from its train's timetabled departure", () => {
    expect(legSearchPrefill(trainLeg(1, KGX, YRK, '2026-09-17T09:00:00Z', '2026-09-17T11:00:00Z'))).toEqual({
      originCrs: 'KGX',
      destinationCrs: 'YRK',
      serviceDate: '2026-09-17',
      departAfter: '10:00',
      departBefore: null,
      arriveAfter: null,
      arriveBefore: null,
      filters: null,
    });
  });

  it("falls back to the train's pin for stations the leg doesn't store", () => {
    const leg = { ...trainLeg(1, KGX, YRK, '2026-09-17T09:00:00Z', '2026-09-17T11:00:00Z'), originCrs: null };
    expect(legSearchPrefill(leg)).toMatchObject({ originCrs: 'KGX', destinationCrs: 'YRK' });
  });

  it("starts at the date's last minute for a departure after its midnight, still the same rail day", () => {
    const leg = { ...trainLeg(1, KGX, YRK, '2026-09-17T23:30:00Z', '2026-09-18T01:00:00Z'), serviceDate: '2026-09-17' };
    expect(legSearchPrefill(leg)).toMatchObject({ departAfter: '23:59' });
  });

  it("starts at midnight when the departure is a day or more from the leg's date", () => {
    const leg = { ...trainLeg(1, KGX, YRK, '2026-09-18T23:30:00Z', '2026-09-19T01:00:00Z'), serviceDate: '2026-09-17' };
    expect(legSearchPrefill(leg)).toMatchObject({ departAfter: '00:00' });
  });

  it('is null for a window-searched leg, which has its own search', () => {
    const leg = { ...trainLeg(1, KGX, YRK, '2026-09-17T09:00:00Z', '2026-09-17T11:00:00Z'), windowSearched: true };
    expect(legSearchPrefill(leg)).toBeNull();
  });
});

describe('prefillDepartAfter: the rail day runs past midnight', () => {
  const at = (serviceDate: string, instant: string) => prefillDepartAfter(serviceDate, londonDateTime(instant));

  it('keeps a departure on the date as it is: 23:50', () => {
    expect(at('2026-09-17', '2026-09-17T22:50:00Z')).toBe('23:50');
  });

  it('starts an after-midnight departure of the same rail day at the end of the date: 00:10, 03:30, 04:30', () => {
    expect(at('2026-09-17', '2026-09-17T23:10:00Z')).toBe('23:59'); // 00:10 BST on the 18th
    expect(at('2026-09-17', '2026-09-18T02:30:00Z')).toBe('23:59'); // 03:30 BST
    expect(at('2026-09-17', '2026-09-18T03:30:00Z')).toBe('23:59'); // 04:30 BST
  });

  it('does not reach two dates on, nor a date before', () => {
    expect(at('2026-09-17', '2026-09-19T00:30:00Z')).toBe('00:00');
    expect(at('2026-09-17', '2026-09-16T10:00:00Z')).toBe('00:00');
  });

  it('starts at midnight without a departure', () => {
    expect(prefillDepartAfter('2026-09-17', null)).toBe('00:00');
  });

  it('counts calendar dates across a month and a year end', () => {
    expect(prefillDepartAfter('2026-12-31', { date: '2027-01-01', time: '00:10' })).toBe('23:59');
    expect(prefillDepartAfter('2028-02-28', { date: '2028-02-29', time: '00:10' })).toBe('23:59');
  });

  it('follows London on the spring clock change (31 March 2024, 01:00 to 02:00)', () => {
    // 00:10 GMT on the 31st, still service date the 30th.
    expect(at('2024-03-30', '2024-03-31T00:10:00Z')).toBe('23:59');
    // 03:30 BST on the 31st (02:30Z): after the change, same rail day of the 30th.
    expect(at('2024-03-30', '2024-03-31T02:30:00Z')).toBe('23:59');
    // The 31st's own 03:30 BST train.
    expect(at('2024-03-31', '2024-03-31T02:30:00Z')).toBe('03:30');
    // 23:50 BST on the 30th is 23:50 GMT: no shift before the change.
    expect(at('2024-03-30', '2024-03-30T23:50:00Z')).toBe('23:50');
  });

  it('follows London on the autumn clock change (27 October 2024, 02:00 to 01:00)', () => {
    // 23:50 BST on the 26th is 22:50Z.
    expect(at('2024-10-26', '2024-10-26T22:50:00Z')).toBe('23:50');
    // 00:10 BST on the 27th (23:10Z on the 26th): after midnight, same rail day.
    expect(at('2024-10-26', '2024-10-26T23:10:00Z')).toBe('23:59');
    // 01:30 happens twice on the 27th: BST (00:30Z) and GMT (01:30Z). Both are the 27th.
    expect(at('2024-10-26', '2024-10-27T00:30:00Z')).toBe('23:59');
    expect(at('2024-10-26', '2024-10-27T01:30:00Z')).toBe('23:59');
    // 03:30 and 04:30 GMT on the 27th (03:30Z, 04:30Z).
    expect(at('2024-10-26', '2024-10-27T03:30:00Z')).toBe('23:59');
    expect(at('2024-10-26', '2024-10-27T04:30:00Z')).toBe('23:59');
    // The 27th's own 04:30 GMT train.
    expect(at('2024-10-27', '2024-10-27T04:30:00Z')).toBe('04:30');
  });
});

describe('remindPickSearch', () => {
  const KGX: [string, string] = ['KGX', 'London Kings Cross'];
  const YRK: [string, string] = ['YRK', 'York'];
  const window = (departAfter: string, departBefore: string) => ({
    ...trainLeg(1, KGX, YRK, '2026-09-17T09:00:00Z', '2026-09-17T11:00:00Z'),
    originCrs: 'kgx',
    destinationCrs: 'YRK',
    serviceDate: '2026-09-17',
    windowSearched: true,
    departAfter,
    departBefore,
    arriveAfter: null,
    arriveBefore: null,
    searchFilters: { operator: 'GR' },
  });

  it("looks from half an hour before to an hour after the usual train, with the leg's filters", () => {
    expect(remindPickSearch(window('08:07:00', '08:17:00'))).toEqual({
      originCrs: 'KGX',
      destinationCrs: 'YRK',
      serviceDate: '2026-09-17',
      departAfter: '07:42',
      departBefore: '09:12',
      arriveAfter: null,
      arriveBefore: null,
      filters: { operator: 'GR' },
    });
  });

  it('stays within the day', () => {
    expect(remindPickSearch(window('00:00:00', '00:10:00'))).toMatchObject({
      departAfter: '00:00',
      departBefore: '01:05',
    });
    expect(remindPickSearch(window('23:30:00', '23:40:00'))).toMatchObject({
      departAfter: '23:05',
      departBefore: '23:59',
    });
  });

  it("keeps a leg's own search when it isn't the usual train's narrow window", () => {
    expect(remindPickSearch(window('07:00:00', '09:00:00'))).toBeNull();
    expect(remindPickSearch({ ...window('08:07:00', '08:17:00'), arriveBefore: '09:00:00' })).toBeNull();
    expect(remindPickSearch({ ...window('08:07:00', '08:17:00'), windowSearched: false })).toBeNull();
    expect(remindPickSearch({ ...window('08:07:00', '08:17:00'), departBefore: null })).toBeNull();
  });
});
