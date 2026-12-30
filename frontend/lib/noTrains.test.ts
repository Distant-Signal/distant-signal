import { describe, expect, it } from 'vitest';
import {
  allGoodText,
  lineSeverityGroup,
  noneHasTrains,
  noTrainsBesideBadge,
  noTrainsText,
  noTrainsToday,
  showsNoTrains,
} from './noTrains';
import type { LineStatus, LineStatusReport, NoTrains } from './types';

const NOW = new Date('2026-12-30T12:00:00Z');
const TODAY = '2026-12-30';

function report(severity: number, noTrains?: NoTrains): LineStatusReport {
  const status: LineStatus = {
    statusSeverity: severity,
    statusSeverityDescription: 'x',
    reason: 'x',
    dataQuality: 'knowledgebase',
    validityPeriods: [],
    sampleAvailability: { state: 'no-coverage' },
    fullCoverageAvailability: { state: 'not-enabled' },
  };
  return {
    $type: 'DistantSignal.LineStatusReport',
    attribution: [],
    id: 'weekly',
    name: 'Weekly',
    modeName: 'national-rail',
    operators: ['NT'],
    computedAt: '2026-12-30T11:59:00Z',
    lineStatuses: [status],
    ...(noTrains && { noTrains }),
  };
}

/** Dated the day the test runs, which is the day `showsNoTrains` asks for. */
function todayNoTrains(): NoTrains {
  return { date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()), buses: false };
}

describe('noTrainsToday', () => {
  it('is the report’s own, only on the day it is about', () => {
    const none = { date: TODAY, buses: false };
    expect(noTrainsToday(report(10, none), NOW)).toEqual(none);
    expect(noTrainsToday(report(10, none), new Date('2026-12-31T00:01:00Z'))).toBeUndefined();
    expect(noTrainsToday(report(10), NOW)).toBeUndefined();
  });

  it('goes by London’s day in summer', () => {
    const none = { date: '2026-07-02', buses: false };
    expect(noTrainsToday(report(10, none), new Date('2026-07-01T23:30:00Z'))).toEqual(none);
  });
});

describe('showsNoTrains', () => {
  it('replaces a good status and never a disruption', () => {
    const none = todayNoTrains();
    expect(showsNoTrains(report(10, none))).toBe(true);
    expect(lineSeverityGroup(report(10, none))).toBe('informational');
    expect(showsNoTrains(report(9, none))).toBe(false);
    expect(lineSeverityGroup(report(9, none))).toBe('mild');
    expect(showsNoTrains(report(10))).toBe(false);
    expect(lineSeverityGroup(report(10))).toBe('good');
  });
});

describe('noTrainsText', () => {
  it.each<[Partial<NoTrains>, string]>([
    [{}, 'No trains today.'],
    [{ nextDate: '2026-12-31' }, 'No trains today. The next trains are tomorrow.'],
    [{ nextDate: '2027-01-02' }, 'No trains today. The next trains are on Sat 2 Jan.'],
    [{ buses: true }, 'No trains today. There are buses today along at least part of the line.'],
  ])('%j reads "%s"', (none, text) => {
    expect(noTrainsText({ date: TODAY, buses: false, ...none })).toBe(text);
  });

  it('names another day', () => {
    expect(noTrainsText({ date: '2026-11-08', buses: false }, { today: false })).toBe('No trains on 8 Nov 2026.');
  });

  it('knows tomorrow across the change of clocks', () => {
    expect(noTrainsText({ date: '2026-10-24', nextDate: '2026-10-25', buses: false })).toMatch(/tomorrow/);
  });
});

describe('allGoodText', () => {
  it('doesn’t claim a service for a line without trains', () => {
    const none = report(10, todayNoTrains());
    expect(allGoodText([report(10)])).toBe('Every line is running a Good Service.');
    expect(allGoodText([report(10), none])).toBe('Every line with trains today is running a Good Service.');
    expect(allGoodText([none, none])).toBe('No line has trains today.');
  });

  it('doesn’t claim a service for a line that is closed', () => {
    const closed = report(22);
    for (const other of [report(10), report(10, todayNoTrains())]) {
      expect(allGoodText([closed, other])).toBe('No line has a problem right now.');
    }
  });
});

describe('noneHasTrains', () => {
  it('needs every line, and at least one', () => {
    const none = report(10, todayNoTrains());
    expect(noneHasTrains([none, report(9, todayNoTrains())])).toBe(true);
    expect(noneHasTrains([none, report(10)])).toBe(false);
    expect(noneHasTrains([])).toBe(false);
  });
});

describe('noTrainsBesideBadge', () => {
  it('doesn’t repeat what the badge says', () => {
    const none = { ...todayNoTrains(), nextDate: '2099-01-03' };
    expect(noTrainsBesideBadge(report(10, none))).toBe('The next trains are on Sat 3 Jan.');
    expect(noTrainsBesideBadge(report(9, none))).toBe('No trains today. The next trains are on Sat 3 Jan.');
    expect(noTrainsBesideBadge(report(10, todayNoTrains()))).toBeUndefined();
    expect(noTrainsBesideBadge(report(10))).toBeUndefined();
  });
});
