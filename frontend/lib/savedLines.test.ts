import { describe, expect, it } from 'vitest';
import { isUnavailableLine, lineForUrl, lineFromParam, savedLineKey, savedLines } from './savedLines';
import type { LineSummary, SharedGroupCustomLine } from './types';

const OWN: LineSummary = {
  id: 'custom-mums-house-to-work-k3x9q2ab',
  name: "Mum's house to work",
  category: 'custom',
  operators: ['SW'],
  source: 'custom',
};
const CATALOGUE: LineSummary = {
  id: 'south-western',
  name: 'South Western Main Line',
  category: 'main',
  operators: ['SW'],
  source: 'catalogue',
};
const SHARED: SharedGroupCustomLine = {
  groupId: 'g1',
  groupName: 'Family',
  lineId: 'custom-school-run-aaaa1111',
  lineName: 'School run',
  grantedBy: null,
  grantedByMemberId: 'm1',
  grantedByIsMe: false,
  grantedByName: 'Alex',
  grantedByTag: null,
};

describe('savedLines', () => {
  it("has the visitor's own custom lines, and those shared with them, each once", () => {
    const { own, shared } = savedLines([CATALOGUE, OWN], [SHARED, { ...SHARED, groupId: 'g2', groupName: 'Work' }]);
    expect(own?.map((line) => [line.name, line.isOwn, line.sharedBy])).toEqual([["Mum's house to work", true, null]]);
    expect(shared?.map((line) => [line.name, line.isOwn, line.sharedBy])).toEqual([['School run', false, 'Alex']]);
  });

  it('names the groups when the member who shared it has no name', () => {
    expect(savedLines([], [{ ...SHARED, grantedByName: null }]).shared?.[0]?.sharedBy).toBe('Family');
  });

  it("tells a list that couldn't be loaded from an empty one, and from being logged out", () => {
    expect(savedLines(null, [])).toEqual({ own: null, shared: [], loggedIn: true });
    expect(savedLines([OWN], undefined)).toMatchObject({ own: [{ id: OWN.id }], shared: null, loggedIn: null });
    expect(savedLines(null, null)).toEqual({ own: [], shared: [], loggedIn: false });
  });
});

describe('a custom line in a link', () => {
  const saved = savedLines([OWN], []).own ?? [];

  it('has nothing of its name or id, and only its own people can read it', () => {
    const key = savedLineKey(OWN.id);
    expect(key).toMatch(/^saved-[0-9a-f]{16}$/);
    expect(lineFromParam(key, saved)).toBe(OWN.id);
    expect(isUnavailableLine(lineFromParam(key, saved), saved)).toBe(false);
    expect(isUnavailableLine(lineFromParam(key, []), [])).toBe(true);
  });

  it('is unavailable alike by a private id, a made-up one and a made-up key', () => {
    for (const param of [SHARED.lineId, 'custom-nobody', savedLineKey('custom-nobody')]) {
      expect(isUnavailableLine(lineFromParam(param, saved), saved)).toBe(true);
    }
  });

  it('is written as its key even when the visitor no longer has the line', () => {
    expect(lineForUrl(OWN.id)).toBe(savedLineKey(OWN.id));
    expect(lineForUrl(savedLineKey(OWN.id))).toBe(savedLineKey(OWN.id));
    expect(lineForUrl('south-western')).toBe('south-western');
  });

  it('leaves catalogue lines and no line alone', () => {
    expect(lineFromParam('south-western', saved)).toBe('south-western');
    expect(isUnavailableLine('south-western', saved)).toBe(false);
    expect(isUnavailableLine(null, saved)).toBe(false);
  });
});
