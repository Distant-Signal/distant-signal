import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  __resetIrelandStationsForTests,
  rankStationResults,
  searchKey,
  searchStationsAndStops,
  searchStationsAndStopsPage,
} from './stationSearch';
import type { Suggestion } from './types';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

describe('searchKey', () => {
  it('drops punctuation, folds case and spells & as and', () => {
    expect(searchKey("  King's Cross St. Pancras ")).toBe('kings cross st pancras');
    expect(searchKey('Elephant & Castle')).toBe('elephant and castle');
  });
});

describe('rankStationResults', () => {
  const rail = (code: string, name: string): Suggestion => ({ code, name });
  const tube = (id: string, name: string): Suggestion => ({
    code: `tfl:${id}`,
    name,
    place: { kind: 'tfl', stop: { id, name, modes: ['tube'], lines: [] } },
  });

  it('puts an exact Tube stop name ahead of station substring matches', () => {
    const ranked = rankStationResults('bank', [
      rail('BNK', 'Bankfoot'),
      rail('XYZ', 'Ashbank'),
      tube('940GZZLUBNK', 'Bank'),
    ]);
    expect(ranked.map((s) => s.name)).toEqual(['Bank', 'Bankfoot', 'Ashbank']);
  });

  it('keeps National Rail first within a tier, and a code match exact', () => {
    const ranked = rankStationResults('eus', [tube('940GZZLUEUS', 'Euston Square'), rail('EUS', 'London Euston')]);
    expect(ranked.map((s) => s.code)).toEqual(['EUS', 'tfl:940GZZLUEUS']);
    const same = rankStationResults('euston', [rail('EUS', 'Euston'), tube('940GZZLUEUS', 'Euston')]);
    expect(same.map((s) => s.code)).toEqual(['EUS', 'tfl:940GZZLUEUS']);
  });
});

describe('rankStationResults across sources', () => {
  const rail = (code: string, name: string): Suggestion => ({ code, name });
  const irish = (id: string, name: string): Suggestion => ({
    code: `ireland:${id}`,
    name,
    place: { kind: 'ireland', href: `/island-of-ireland/x/stations/${id}` },
  });

  it('lets the sources take turns within a tier, so the cap does not always cut the Irish rows', () => {
    const ranked = rankStationResults('dun', [
      rail('A', 'Dunbar'),
      rail('B', 'Dundee'),
      rail('C', 'Dunfermline'),
      irish('i1', 'Dundalk'),
    ]);
    expect(ranked.map((s) => s.code)).toEqual(['A', 'ireland:i1', 'B', 'C']);
  });

  it('keeps an exact Irish name ahead of looser rail matches', () => {
    const ranked = rankStationResults('bangor', [rail('X', 'Port Bangor Road'), irish('i', 'Bangor')]);
    expect(ranked[0]?.code).toBe('ireland:i');
  });
});

describe('searchStationsAndStops', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetIrelandStationsForTests();
  });

  it('adds Irish stations, named by network and leading to their pages, fetched once', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.startsWith('/api/stations')) return json([{ code: 'BNG', name: 'Bangor (Gwynedd)' }]);
      if (url === '/api/island-of-ireland/stations')
        return json([
          { id: 'nir-bangor', name: 'Bangor', network: 'northern-ireland', latitude: null, longitude: null },
          { id: 'nir-bangor-west', name: 'Bangor West', network: 'northern-ireland', latitude: null, longitude: null },
          {
            id: '8220IR0007',
            name: 'Dublin Connolly',
            network: 'republic-of-ireland',
            latitude: null,
            longitude: null,
          },
          { id: 'x', name: 'Bangor Mars', network: 'mars' },
        ]);
      return json({ networks: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    const results = await searchStationsAndStops('bangor');
    expect(results.map((s) => [s.code, s.name, s.detail])).toEqual([
      ['ireland:nir-bangor', 'Bangor', 'NI Railways station'],
      ['BNG', 'Bangor (Gwynedd)', undefined],
      ['ireland:nir-bangor-west', 'Bangor West', 'NI Railways station'],
    ]);
    expect(results[0]?.place).toEqual({ kind: 'ireland', href: '/island-of-ireland/ni-railways/stations/nir-bangor' });

    await searchStationsAndStops('connolly');
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/island-of-ireland/stations')).toHaveLength(1);
  });

  it('returns nothing for a blank query without fetching', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await searchStationsAndStops('  ')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('merges stations, TfL stops and transit stops, each labelled by mode', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/stations')) return json([{ code: 'UXX', name: 'Uxbridge Road' }]);
        if (url.startsWith('/api/tfl/stops'))
          return json([
            { id: '940GZZLUUXB', name: 'Uxbridge', modes: ['tube'], lines: [{ id: 'piccadilly', name: 'Piccadilly' }] },
          ]);
        if (url === '/api/transit/networks')
          return json({ networks: [{ id: 'metrolink', name: 'Metrolink', mode: 'tram' }] });
        if (url === '/api/transit/metrolink/stops')
          return json({
            stops: [
              { id: '9400ZZMAUXB', name: 'Uxbridge Lane', lines: [], railLinks: [] },
              { id: '9400ZZMAALT', name: 'Altrincham', lines: [], railLinks: [] },
            ],
          });
        return json({}, 404);
      }),
    );

    const results = await searchStationsAndStops('uxbridge');

    expect(results.map((s) => [s.code, s.name, s.detail])).toEqual([
      ['tfl:940GZZLUUXB', 'Uxbridge', 'Tube: Piccadilly'],
      ['UXX', 'Uxbridge Road', undefined],
      ['transit:metrolink:9400ZZMAUXB', 'Uxbridge Lane', 'Metrolink tram stop'],
    ]);
    expect(results[2]?.place).toEqual({ kind: 'transit', network: 'metrolink', stopId: '9400ZZMAUXB' });
  });

  it('still returns stations when the TfL and transit lookups fail', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/stations')) return json([{ code: 'WOK', name: 'Woking' }]);
        if (url.startsWith('/api/tfl/stops')) throw new TypeError('network down');
        return json({}, 500);
      }),
    );

    expect(await searchStationsAndStops('woking')).toEqual([{ code: 'WOK', name: 'Woking' }]);
  });

  it('lets an abort through, so a stale search is dropped', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/tfl/stops')) throw new DOMException('aborted', 'AbortError');
        if (url.startsWith('/api/stations')) return json([]);
        return json({ networks: [] });
      }),
    );

    await expect(searchStationsAndStops('bank')).rejects.toThrow('aborted');
  });
});

describe('the search cap', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    __resetIrelandStationsForTests();
  });

  function stubStations(railCount: number, irishCount: number) {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.startsWith('/api/stations'))
          return json(Array.from({ length: railCount }, (_, i) => ({ code: `R${i}`, name: `Alton ${i}` })));
        if (url === '/api/island-of-ireland/stations')
          return json(
            Array.from({ length: irishCount }, (_, i) => ({
              id: `i${i}`,
              name: `Alton Irish ${i}`,
              network: 'northern-ireland',
              latitude: null,
              longitude: null,
            })),
          );
        return json({ networks: [] });
      }),
    );
  }

  it('reports a capped list, and keeps some Irish stations in it', async () => {
    stubStations(25, 5);
    const page = await searchStationsAndStopsPage('alton');
    expect(page.results).toHaveLength(20);
    expect(page.capped).toBe(true);
    expect(page.results.some((s) => s.code.startsWith('ireland:'))).toBe(true);
  });

  it('reports no cap when everything fits', async () => {
    stubStations(10, 10);
    const page = await searchStationsAndStopsPage('alton');
    expect(page.results).toHaveLength(20);
    expect(page.capped).toBe(false);
  });

  it('keeps an exact code match when the list is capped', async () => {
    stubStations(30, 0);
    const page = await searchStationsAndStopsPage('R29');
    expect(page.results[0]?.code).toBe('R29');
  });
});
