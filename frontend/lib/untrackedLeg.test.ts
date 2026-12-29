import { describe, expect, it } from 'vitest';
import { platformChangeStation, untrackedLegPlaceNames, untrackedLegPlaces } from './untrackedLeg';

const walk = (originName: string, destinationName: string) => ({
  kind: 'untracked' as const,
  transitMode: 'walk' as const,
  originName,
  destinationName,
  originCrs: null,
  destinationCrs: null,
});
const train = (originCrs: string, destinationCrs: string) => ({
  kind: 'train' as const,
  originName: null,
  destinationName: null,
  originCrs,
  destinationCrs,
});
const ride = (transitMode: 'tube' | 'dlr' | 'tram', originStopId: string | null = null) => ({
  kind: 'untracked' as const,
  transitMode,
  originName: 'x',
  destinationName: 'y',
  originStopId,
  destinationStopId: null,
});

describe('a walk between two platforms of one station', () => {
  it('is a change of platforms, without the codes', () => {
    const name = 'London St Pancras International';
    expect(untrackedLegPlaces(walk(`${name} (SPL)`, `${name} (STP)`))).toBe(`Change platforms at ${name}`);
  });

  it('is a walk to or from the platforms at an end of the journey', () => {
    const name = 'London St Pancras International';
    const platforms = walk(`${name} (SPL)`, `${name} (STP)`);
    const other = train('STP', 'LEI');
    expect(untrackedLegPlaces(platforms, { next: other })).toBe(`Walk to the platforms at ${name}`);
    expect(untrackedLegPlaces(platforms, { previous: other, next: other })).toBe(`Change platforms at ${name}`);
    expect(untrackedLegPlaces(platforms, { previous: other })).toBe(`Walk from the platforms at ${name}`);
  });

  it('is only a walk or a transfer', () => {
    const leg = walk('Bank (AAA)', 'Bank (BBB)');
    expect(platformChangeStation(leg)).toBe('Bank');
    expect(platformChangeStation({ ...leg, transitMode: 'transfer' })).toBe('Bank');
    expect(platformChangeStation({ ...leg, transitMode: 'tube' })).toBeNull();
    expect(platformChangeStation({ ...leg, transitMode: null })).toBeNull();
  });

  it.each([
    ['Bank (DLR)', 'Bank (DLR)'],
    ['Euston (EUS)', 'Kings Cross (KGX)'],
  ])('is not one from %s to %s', (from, to) => {
    expect(untrackedLegPlaces(walk(from, to))).toBe(`${from} to ${to}`);
  });
});

/** DS-239: a saved leg whose names read alike says what each end is when
 * shown, from what the journey knows; nothing is stored. */
describe('untrackedLegPlaceNames', () => {
  it('a walk off a train onto the Tube', () => {
    expect(
      untrackedLegPlaces(walk('Vauxhall', 'Vauxhall'), {
        previous: train('MKC', 'VXH'),
        next: ride('tube', '940GZZLUVXL'),
      }),
    ).toBe('Vauxhall (National Rail) to Vauxhall (Tube)');
  });

  it('a walk off the DLR onto a train, from the ride mode alone', () => {
    expect(
      untrackedLegPlaces(walk('Stratford', 'Stratford'), { previous: ride('dlr'), next: train('SRA', 'LST') }),
    ).toBe('Stratford (DLR) to Stratford (National Rail)');
  });

  it('a walk off a train onto a tram', () => {
    expect(
      untrackedLegPlaces(walk('London Wimbledon', 'Wimbledon'), { previous: train('WAT', 'WIM'), next: ride('tram') }),
    ).toBe('London Wimbledon (National Rail) to Wimbledon (tram)');
  });

  it('tags the one end the journey tells', () => {
    expect(untrackedLegPlaces(walk('Vauxhall', 'Vauxhall'), { previous: train('MKC', 'VXH') })).toBe(
      'Vauxhall (National Rail) to Vauxhall',
    );
  });

  it('is as saved with nothing to tell, with names that differ, or with tags already', () => {
    expect(untrackedLegPlaces(walk('Vauxhall', 'Vauxhall'))).toBe('Vauxhall to Vauxhall');
    expect(untrackedLegPlaces(walk('London Euston', 'London Kings Cross'), { previous: train('MKC', 'EUS') })).toBe(
      'London Euston to London Kings Cross',
    );
    expect(
      untrackedLegPlaceNames(walk('Vauxhall (National Rail)', 'Vauxhall (Tube)'), { previous: train('MKC', 'VXH') }),
    ).toEqual({ originName: 'Vauxhall (National Rail)', destinationName: 'Vauxhall (Tube)' });
  });

  it('one end only reads as before', () => {
    expect(untrackedLegPlaces({ originName: 'Vauxhall', destinationName: null })).toBe('From Vauxhall');
  });
});
