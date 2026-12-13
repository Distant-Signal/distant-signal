import { describe, it, expect } from 'vitest';
import { expectedTimesText, predictedStartHint, shiftClock } from './legCandidateLive';

describe('predictedStartHint', () => {
  const high = { lateMinutes: 12, confidence: 'high' as const };
  const medium = { lateMinutes: 12, confidence: 'medium' as const };

  it('hedges a high confidence prediction with its minutes, never as expected or delayed', () => {
    const text = predictedStartHint(high, null);
    expect(text).toBe('Might start about 12 min late: the train working this service is running behind');
    expect(text).not.toMatch(/expected|delayed/i);
  });

  it('gives no minutes at medium confidence', () => {
    expect(predictedStartHint(medium, null)).toBe('Might start late: the train working this service is running behind');
  });

  it('says nothing for low confidence, under five minutes, or no prediction', () => {
    expect(predictedStartHint({ lateMinutes: null, confidence: 'low' }, null)).toBeUndefined();
    expect(predictedStartHint({ lateMinutes: 12, confidence: 'low' }, null)).toBeUndefined();
    expect(predictedStartHint({ lateMinutes: 4, confidence: 'high' }, null)).toBeUndefined();
    expect(predictedStartHint(null, null)).toBeUndefined();
  });

  it('says nothing for a train that already has a live delay or is cancelled', () => {
    expect(predictedStartHint(high, { delayMinutes: 3, cancelled: false, status: 'en_route' })).toBeUndefined();
    expect(predictedStartHint(high, { delayMinutes: null, cancelled: true, status: 'cancelled' })).toBeUndefined();
    expect(predictedStartHint(high, { delayMinutes: 0, cancelled: false, status: null })).toBeDefined();
  });
});

const live = (delayMinutes: number | null, extra: { cancelled?: boolean; status?: string | null } = {}) => ({
  delayMinutes,
  cancelled: extra.cancelled ?? false,
  status: extra.status ?? 'en_route',
});

describe('shiftClock', () => {
  it('moves a time by a delay, wrapping past midnight and before it', () => {
    expect(shiftClock('10:32', 12)).toEqual({ clock: '10:44', days: 0 });
    expect(shiftClock('23:50', 20)).toEqual({ clock: '00:10', days: 1 });
    expect(shiftClock('00:05', -10)).toEqual({ clock: '23:55', days: -1 });
  });

  it('refuses a time that is not HH:MM', () => {
    expect(shiftClock('soon', 5)).toBeNull();
  });
});

describe('expectedTimesText', () => {
  it('gives the expected departure and arrival of a late train', () => {
    expect(expectedTimesText(live(12), '10:32', '11:08')).toBe('Expected 10:44, arriving 11:20');
  });

  it('says "next day" for an arrival pushed past midnight, or already on a later day', () => {
    expect(expectedTimesText(live(30), '23:40', '23:50')).toBe('Expected 00:10, arriving 00:20 next day');
    expect(expectedTimesText(live(10), '23:40', '02:15', 1)).toBe('Expected 23:50, arriving 02:25 next day');
  });

  it('gives an early train its earlier times', () => {
    expect(expectedTimesText(live(-3), '10:32', undefined)).toBe('Expected 10:29');
  });

  it('adds nothing with no live state, on time, unknown or cancelled', () => {
    expect(expectedTimesText(null, '10:32', '11:08')).toBeUndefined();
    expect(expectedTimesText(undefined, '10:32', '11:08')).toBeUndefined();
    expect(expectedTimesText(live(0), '10:32', '11:08')).toBeUndefined();
    expect(expectedTimesText(live(null), '10:32', '11:08')).toBeUndefined();
    expect(expectedTimesText(live(12, { cancelled: true }), '10:32', '11:08')).toBeUndefined();
    expect(expectedTimesText(live(12, { status: 'cancelled' }), '10:32', '11:08')).toBeUndefined();
  });
});
