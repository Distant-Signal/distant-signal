import { describe, expect, it } from 'vitest';
import { countChanges, countLegChanges, directOrChanges } from './changeCount';

describe('countChanges', () => {
  it.each([
    [['train'], 0, true, true],
    [['train', 'walk'], 0, true, false],
    [['train', 'transfer'], 0, false, false],
    [['walk'], 0, false, false],
    [['train', 'tube'], 1, false, false],
    [['train', 'walk', 'train'], 1, false, false],
    [['train', 'tube', 'train'], 2, false, false],
    [['walk', 'dlr', 'bus', 'ferry', 'walk'], 2, false, false],
    [[], 0, false, false],
  ])('%j', (modes, changes, single, direct) => {
    expect(countChanges(modes)).toEqual({ changes, single, direct });
  });
});

describe('countLegChanges', () => {
  it('reads the mode of an untracked leg', () => {
    const train = { kind: 'train' };
    const words = (...legs: { kind: string; transitMode?: string | null }[]) => directOrChanges(countLegChanges(legs));
    expect(words(train)).toBe('direct');
    expect(words(train, { kind: 'untracked', transitMode: 'tube' })).toBe('1 change');
    expect(words(train, { kind: 'untracked', transitMode: 'walk' }, train)).toBe('1 change');
    expect(words(train, { kind: 'untracked', transitMode: 'tube' }, train)).toBe('2 changes');
    expect(words(train, { kind: 'untracked', transitMode: 'walk' })).toBe('0 changes');
    expect(words(train, { kind: 'untracked', transitMode: null })).toBe('0 changes');
  });
});
