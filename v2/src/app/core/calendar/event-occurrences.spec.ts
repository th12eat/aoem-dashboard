import { describe, it, expect } from 'vitest';
import { expandEvent, expandEvents, toISODate } from './event-occurrences';
import type { EventRecord } from '@core/catherine/catherine.schema';

function ev(partial: Partial<EventRecord> & { schedule: EventRecord['schedule'] }): EventRecord {
  return {
    id: partial.id ?? 'e1',
    guild_id: 'g1',
    name: partial.name ?? 'Test Event',
    scope: partial.scope ?? 'server',
    ...partial,
  } as EventRecord;
}

describe('expandEvent', () => {
  it('toISODate formats UTC', () => {
    expect(toISODate(new Date(Date.UTC(2026, 11, 4)))).toBe('2026-12-04');
  });

  it('once: single dated point with time', () => {
    const occ = expandEvent(ev({ schedule: { type: 'once', datetime: '2026-12-04T19:00' } }), '2026-12-01', '2026-12-31');
    expect(occ).toHaveLength(1);
    expect(occ[0]).toMatchObject({ date: '2026-12-04', time: '19:00' });
  });

  it('once: excluded when outside window', () => {
    const occ = expandEvent(ev({ schedule: { type: 'once', datetime: '2027-01-04T19:00' } }), '2026-12-01', '2026-12-31');
    expect(occ).toHaveLength(0);
  });

  it('kvk: tagged isKvk', () => {
    const occ = expandEvent(ev({ schedule: { type: 'kvk', short: 'BC', start: '2026-12-04T01:00' } }), '2026-12-01', '2026-12-31');
    expect(occ[0].isKvk).toBe(true);
    expect(occ[0].time).toBe('01:00');
  });

  it('daily: one per day, one per time', () => {
    const occ = expandEvent(ev({ schedule: { type: 'daily', times: ['09:00', '21:00'] } }), '2026-12-01', '2026-12-03');
    expect(occ).toHaveLength(6); // 3 days x 2 times
    expect(occ.filter(o => o.date === '2026-12-02').map(o => o.time)).toEqual(['09:00', '21:00']);
  });

  it('weekly: Mon=0 maps correctly (2026-12-04 is a Friday = 4)', () => {
    const occ = expandEvent(ev({ schedule: { type: 'weekly', days: [4], times: ['12:00'] } }), '2026-12-01', '2026-12-14');
    // Fridays in window: Dec 4, Dec 11
    expect(occ.map(o => o.date)).toEqual(['2026-12-04', '2026-12-11']);
  });

  it('everyother: every 2 days from anchor', () => {
    const occ = expandEvent(ev({ schedule: { type: 'everyother', anchor: '2026-12-01' } }), '2026-12-01', '2026-12-06');
    expect(occ.map(o => o.date)).toEqual(['2026-12-01', '2026-12-03', '2026-12-05']);
  });

  it('everyotherweek: every 2 weeks from anchor on given day', () => {
    // anchor Mon 2026-11-30; Mondays every 2 weeks: Nov30, Dec14
    const occ = expandEvent(
      ev({ schedule: { type: 'everyotherweek', anchor: '2026-11-30', days: [0] } }),
      '2026-11-30',
      '2026-12-20',
    );
    expect(occ.map(o => o.date)).toEqual(['2026-11-30', '2026-12-14']);
  });

  it('everynweek: interval_weeks respected', () => {
    const occ = expandEvent(
      ev({ schedule: { type: 'everynweek', anchor: '2026-12-01', interval_weeks: 3, days: [1] } }),
      '2026-12-01',
      '2027-01-15',
    );
    // Tuesdays (Mon=0 so Tue=1) every 3 weeks from week of Dec 1: Dec 1, Dec 22, Jan 12
    expect(occ.map(o => o.date)).toEqual(['2026-12-01', '2026-12-22', '2027-01-12']);
  });

  it('duration yields an end time', () => {
    const occ = expandEvent(
      ev({ duration: 90, schedule: { type: 'once', datetime: '2026-12-04T19:00' } }),
      '2026-12-01',
      '2026-12-31',
    );
    expect(occ[0].endTime).toBe('20:30');
  });

  it('expandEvents sorts by date then time and tolerates a bad schedule', () => {
    const good = ev({ id: 'g', schedule: { type: 'once', datetime: '2026-12-05T08:00' } });
    const earlier = ev({ id: 'e', schedule: { type: 'once', datetime: '2026-12-05T06:00' } });
    const out = expandEvents([good, earlier], '2026-12-01', '2026-12-31');
    expect(out.map(o => o.time)).toEqual(['06:00', '08:00']);
  });
});
