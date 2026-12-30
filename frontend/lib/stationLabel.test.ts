import { describe, it, expect } from 'vitest';
import {
  stationLabel,
  routeLabel,
  codeStationLabel,
  planStationLabel,
  isGroupCode,
  normalizeLocationCode,
  parseGroupCode,
} from './stationLabel';

describe('stationLabel', () => {
  it('renders "Name (CRS)" when a name resolved', () => {
    expect(stationLabel('KGX', 'London Kings Cross')).toBe('London Kings Cross (KGX)');
  });

  it('falls back to the bare code when name is null', () => {
    expect(stationLabel('KGX', null)).toBe('KGX');
  });

  it('falls back to the bare code when name is undefined', () => {
    expect(stationLabel('KGX', undefined)).toBe('KGX');
  });
});

describe('routeLabel', () => {
  it('renders both ends with names when both resolved', () => {
    expect(routeLabel('KGX', 'London Kings Cross', 'EDB', 'Edinburgh Waverley')).toBe(
      'London Kings Cross (KGX) to Edinburgh Waverley (EDB)',
    );
  });

  it('renders just the origin when there is no destination (a pre-match pin)', () => {
    expect(routeLabel('KGX', 'London Kings Cross', null, null)).toBe('London Kings Cross (KGX)');
  });

  it('renders just the origin when destination is undefined', () => {
    expect(routeLabel('KGX', 'London Kings Cross', undefined, undefined)).toBe('London Kings Cross (KGX)');
  });

  it('falls back to bare codes on both ends when neither name resolved', () => {
    expect(routeLabel('KGX', null, 'EDB', null)).toBe('KGX to EDB');
  });

  // Both of the next two used to mix forms -- one end got "Name (CODE)",
  // the other a bare code -- which read as a data error rather than a
  // degraded lookup. Now one unresolved name forces BOTH ends to bare codes,
  // so the string is never internally inconsistent.
  it('falls back to bare codes on both ends when only the origin name is unresolved', () => {
    expect(routeLabel('KGX', null, 'EDB', 'Edinburgh Waverley')).toBe('KGX to EDB');
  });

  it('falls back to bare codes on both ends when only the destination name is unresolved', () => {
    expect(routeLabel('KGX', 'London Kings Cross', 'EDB', null)).toBe('KGX to EDB');
  });

  // Fix 2 (review finding C2): an NR-primary subscription whose shared
  // train has no schedule data yet genuinely has no origin CRS at all --
  // not merely no origin *name*.
  it('renders a placeholder when the origin CRS itself is null', () => {
    expect(routeLabel(null, null, null, null)).toBe('Unknown station');
  });

  it('still renders a known destination when the origin CRS is null', () => {
    expect(routeLabel(null, null, 'EDB', 'Edinburgh Waverley')).toBe('Unknown station to Edinburgh Waverley (EDB)');
  });
});

describe('codeStationLabel', () => {
  it('renders "CODE · Name" when a name resolved', () => {
    expect(codeStationLabel('EUS', 'London Euston')).toBe('EUS · London Euston');
  });

  it('falls back to the bare code when name is null', () => {
    expect(codeStationLabel('EUS', null)).toBe('EUS');
  });

  it('falls back to the bare code when name is undefined', () => {
    expect(codeStationLabel('EUS', undefined)).toBe('EUS');
  });
});

describe('planStationLabel', () => {
  it('is the code, then the name', () => {
    expect(planStationLabel('EUS', 'London Euston')).toBe('EUS · London Euston');
  });

  it('is the code until its name is looked up', () => {
    expect(planStationLabel('EUS', undefined)).toBe('EUS');
  });

  it('says when a station has no name, or no code either', () => {
    expect(planStationLabel('EUS', null)).toBe('EUS · Unnamed station');
    expect(planStationLabel(null, null)).toBe('Unnamed station');
    expect(planStationLabel(null, undefined)).toBe('Unnamed station');
  });

  it("does not show an unnamed bus stop's code", () => {
    expect(planStationLabel('tiploc:KESWBUS', null)).toBe('Unnamed stop');
  });
});

describe('station group codes (2026-10-07)', () => {
  it('recognises and normalizes group:NAME', () => {
    expect(isGroupCode('Group:lon')).toBe(true);
    expect(isGroupCode('KGX')).toBe(false);
    expect(isGroupCode(null)).toBe(false);
    expect(normalizeLocationCode(' group:lon ')).toBe('group:LON');
    expect(normalizeLocationCode('kgx')).toBe('KGX');
    expect(parseGroupCode('GROUP:lon')).toBe('group:LON');
    expect(parseGroupCode('group:')).toBeNull();
    expect(parseGroupCode('group:L')).toBeNull();
    expect(parseGroupCode('group:LON|KGX')).toBeNull();
  });

  it('labels a group by its name alone', () => {
    expect(codeStationLabel('group:LON', 'Any of the London Terminals (18 stations)')).toBe(
      'Any of the London Terminals (18 stations)',
    );
    expect(codeStationLabel('group:LON', undefined)).toBe('Any of a group of stations');
  });
});
