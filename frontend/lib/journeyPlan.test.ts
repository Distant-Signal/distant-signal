import { afterEach, describe, expect, it, vi } from 'vitest';
import { journeyHasLegs, journeyPlan, movedPlan, samePlan } from './journeyPlan';
import { trainLeg, untrackedLeg } from '@/test/journeyFixtures';
import { REVISION_LEG_DEFAULTS, testLegId } from '@/test/apiDefaults';
import type { RevisionLeg } from './types';

const KGX: [string, string] = ['KGX', 'London Kings Cross'];
const YRK: [string, string] = ['YRK', 'York'];
const train = (id: number, uid: string, state = {}) =>
  trainLeg(id, KGX, YRK, '2026-09-17T07:00:00Z', '2026-09-17T09:00:00Z', { trainUid: uid, ...state });
const walk = untrackedLeg(2, 'York', 'Home', '2026-09-17T09:05:00Z', '2026-09-17T09:20:00Z');

describe('journeyPlan', () => {
  it('is the same however its trains are running', () => {
    expect(journeyPlan([train(1, 'W1', { status: 'en_route', delayMinutes: 9 })])).toBe(journeyPlan([train(1, 'W1')]));
  });

  it('changes with a leg more, another train, or a ride at another time', () => {
    const before = journeyPlan([train(1, 'W1'), walk]);
    expect(journeyPlan([train(1, 'W1')])).not.toBe(before);
    expect(journeyPlan([train(1, 'W2'), walk])).not.toBe(before);
    expect(journeyPlan([train(1, 'W1'), { ...walk, plannedArrival: '2026-09-17T09:30:00Z' }])).not.toBe(before);
  });

  it("changes with a ride's places or line, or a search's filters", () => {
    const before = journeyPlan([walk]);
    for (const change of [{ originName: 'Leeds' }, { destinationName: 'Work' }, { lineName: 'Jubilee' }]) {
      expect(journeyPlan([{ ...walk, ...change }])).not.toBe(before);
    }
    const search = { ...train(1, 'W1'), trackedTrainState: null };
    expect(journeyPlan([{ ...search, searchFilters: { operator: 'GR' } }])).not.toBe(journeyPlan([search]));
  });

  it('is the same when the api left out where a ride is in the timetable', () => {
    const ids = { originStopId: '940GZZLUWLO', destinationStopId: '940GZZLUBND' };
    const ride = { ...walk, ...ids, transitNetwork: 'tfl', transitLineId: 'jubilee', headsign: 'Stanmore' };
    expect(journeyPlan([ride])).toBe(journeyPlan([walk]));
  });

  it('is what a move to the same trains and rides leaves', () => {
    expect(
      movedPlan([
        { trainUid: 'W1', serviceDate: '2026-09-17', originCrs: 'KGX', destinationCrs: 'YRK' },
        {
          kind: 'untracked',
          transitMode: walk.transitMode ?? 'walk',
          originName: 'York ',
          destinationName: 'Home',
          lineName: 'Victoria line',
          plannedDeparture: '2026-09-17T09:05:00.000Z',
          plannedArrival: '2026-09-17T09:20:00.000Z',
        },
      ]),
    ).toBe(journeyPlan([train(1, 'W1'), walk]));
  });
});

describe('samePlan', () => {
  const leg = (overrides: Partial<RevisionLeg>): RevisionLeg => ({
    ...REVISION_LEG_DEFAULTS,
    position: 1,
    sourceLegId: 1,
    kind: 'train',
    trainUid: 'W1',
    serviceDate: '2026-09-17',
    atocCode: null,
    originCrs: 'KGX',
    originName: null,
    destinationCrs: 'YRK',
    destinationName: null,
    bookedDeparture: null,
    bookedArrival: null,
    transitMode: null,
    originPlace: null,
    destinationPlace: null,
    lineName: null,
    plannedDeparture: null,
    plannedArrival: null,
    fate: 'planned',
    ...overrides,
  });
  const same = (a: RevisionLeg[], b: RevisionLeg[]) => samePlan({ legs: a }, { legs: b });
  const ride = { kind: 'untracked', trainUid: null, transitMode: 'tube', originPlace: 'York' } as const;

  it('is the same trains and rides, whatever became of them', () => {
    expect(same([leg({}), leg(ride)], [leg({ fate: 'missed', sourceLegId: 9 }), leg(ride)])).toBe(true);
    expect(same([leg({})], [leg({}), leg(ride)])).toBe(false);
    expect(same([leg({})], [leg({ trainUid: 'W2' })])).toBe(false);
    expect(same([leg(ride)], [leg({ ...ride, originPlace: 'Leeds' })])).toBe(false);
  });

  it('is never one with a leg that has no train yet', () => {
    expect(same([leg({ trainUid: null })], [leg({ trainUid: null })])).toBe(false);
  });
});

describe('journeyHasLegs', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (response: Response) => vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));

  it('says whether they are all still there', async () => {
    answer(new Response(JSON.stringify({ legs: [train(1, 'W1'), walk] })));
    expect(await journeyHasLegs('42', [testLegId(1)])).toBe(true);
    answer(new Response(JSON.stringify({ legs: [walk] })));
    expect(await journeyHasLegs('42', [testLegId(1), testLegId(2)])).toBe(false);
  });

  it('throws when the journey could not be read', async () => {
    answer(new Response('', { status: 503 }));
    await expect(journeyHasLegs('42', [])).rejects.toThrow();
  });
});
