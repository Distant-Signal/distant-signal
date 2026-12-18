import { describe, expect, it } from 'vitest';
import { consistentDueAt, legArrivalLabel } from './legArrival';

const base = { delayBasis: 'public' as const };

describe('consistentDueAt', () => {
  it('keeps the due time when the shown minutes match the delay exactly', () => {
    expect(
      consistentDueAt({ ...base, delayMinutes: -3, arrivedAt: '2026-08-28T12:53:00Z' }, '2026-08-28T12:56:00Z'),
    ).toBe('2026-08-28T12:56:00Z');
    expect(
      consistentDueAt({ ...base, delayMinutes: 0, arrivedAt: '2026-08-28T12:56:20Z' }, '2026-08-28T12:56:00Z'),
    ).toBe('2026-08-28T12:56:00Z');
  });

  it('leaves it out when the delay is a minute off the shown times either way', () => {
    const arrivedAt = '2026-08-28T12:53:00Z';
    const dueAt = '2026-08-28T12:56:00Z';
    expect(consistentDueAt({ ...base, delayMinutes: -2, arrivedAt }, dueAt)).toBeNull();
    expect(consistentDueAt({ ...base, delayMinutes: -4, arrivedAt }, dueAt)).toBeNull();
  });

  it('judges the displayed minutes, which drop the seconds', () => {
    // 12:53:59 shows 13:53, due shows 13:56: 3 min early, not 2.
    expect(
      consistentDueAt({ ...base, delayMinutes: -2, arrivedAt: '2026-08-28T12:53:59Z' }, '2026-08-28T12:56:00Z'),
    ).toBeNull();
    expect(
      consistentDueAt({ ...base, delayMinutes: -3, arrivedAt: '2026-08-28T12:53:59Z' }, '2026-08-28T12:56:00Z'),
    ).toBe('2026-08-28T12:56:00Z');
  });

  it('works across midnight', () => {
    expect(
      consistentDueAt({ ...base, delayMinutes: 5, arrivedAt: '2026-08-29T00:03:00Z' }, '2026-08-28T23:58:00Z'),
    ).toBe('2026-08-28T23:58:00Z');
    expect(
      consistentDueAt({ ...base, delayMinutes: 4, arrivedAt: '2026-08-29T00:03:00Z' }, '2026-08-28T23:58:00Z'),
    ).toBeNull();
  });

  it('leaves it out without a public basis, a delay, an arrival or a due time', () => {
    const arrivedAt = '2026-08-28T12:53:00Z';
    const dueAt = '2026-08-28T12:56:00Z';
    expect(consistentDueAt({ delayMinutes: -3, arrivedAt, delayBasis: 'working' }, dueAt)).toBeNull();
    expect(consistentDueAt({ delayMinutes: -3, arrivedAt }, dueAt)).toBeNull();
    expect(consistentDueAt({ ...base, delayMinutes: null, arrivedAt }, dueAt)).toBeNull();
    expect(consistentDueAt({ ...base, delayMinutes: -3, arrivedAt: null }, dueAt)).toBeNull();
    expect(consistentDueAt({ ...base, delayMinutes: -3, arrivedAt }, null)).toBeNull();
  });
});

describe('legArrivalLabel', () => {
  it('names the stop and the due time only with a reported arrival', () => {
    expect(
      legArrivalLabel({
        delayMinutes: -3,
        arrivedAt: '2026-08-28T12:53:00Z',
        dueAt: '2026-08-28T12:56:00Z',
        placeName: 'Milton Keynes Central',
      }),
    ).toBe('Arrived 13:53, due 13:56, 3 min early at Milton Keynes Central');
    expect(legArrivalLabel({ delayMinutes: -3, arrivedAt: null, placeName: 'Milton Keynes Central' })).toBe(
      'Arrived 3 min early',
    );
  });
});
