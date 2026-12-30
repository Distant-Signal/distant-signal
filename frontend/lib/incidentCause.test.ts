import { describe, expect, it } from 'vitest';
import { CAUSE_OPTIONS, CAUSES_SHOWN, causeLabel, parseCauses, withoutCauseNote } from './incidentCause';

it.skipIf(CAUSES_SHOWN)('names no cause and drops ?cause= while causes are hidden', () => {
  expect(causeLabel('points_failure')).toBeNull();
  expect(parseCauses('fire,none')).toEqual([]);
});

describe.skipIf(!CAUSES_SHOWN)('incident causes', () => {
  it('says nothing for no cause, an older api or a cause it does not know', () => {
    expect(causeLabel('points_failure')).toBe('Points failure');
    for (const cause of [null, undefined, 'none', 'other', 'toString']) expect(causeLabel(cause)).toBeNull();
  });

  it('names both kinds where one stored cause covers two', () => {
    expect(causeLabel('track_fault')).toBe('Track fault or inspection');
    expect(causeLabel('signal_failure')).toBe('Signal or communications fault');
    expect(causeLabel('staff_shortage')).toBe('Staff shortage or illness');
  });

  it('offers every cause once, and no known cause last', () => {
    const labels = CAUSE_OPTIONS.map((option) => option.label);
    expect(new Set(labels).size).toBe(21);
    expect(labels.at(-1)).toBe('No known cause');
  });

  it('reads causes from a URL, dropping what is not one', () => {
    expect(parseCauses(undefined)).toEqual([]);
    expect(parseCauses('fire,gremlins,none,fire,')).toEqual(['fire', 'none']);
  });

  it('counts what a cause filter leaves out, unless that is asked for', () => {
    expect(withoutCauseNote(['fire'], 12)).toBe('12 others have no known cause.');
    expect(withoutCauseNote(['fire'], 1)).toBe('1 other has no known cause.');
    expect(withoutCauseNote(['fire'], 0)).toBe('');
    expect(withoutCauseNote(['fire'], null)).toBe('');
    expect(withoutCauseNote(['fire', 'none'], 12)).toBe('');
    expect(withoutCauseNote([], 12)).toBe('');
  });
});
