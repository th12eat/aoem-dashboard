import { describe, it, expect } from 'vitest';
import { EventRecordSchema } from './catherine.schema';
import { SEED_ITEMS, buildSeedRecord, seedFormDefaults, nextOccurrenceISO, slugId, type SeedItem } from './event-seed';

const GUILD = '1297388110279213178';

function item(kind: SeedItem['kind'], key: string): SeedItem {
  const found = SEED_ITEMS.find(i => i.kind === kind && i.key === key);
  if (!found) throw new Error(`no seed item ${kind}:${key}`);
  return found;
}

describe('nextOccurrenceISO', () => {
  it('returns today when today already matches the weekday', () => {
    expect(nextOccurrenceISO([5], '2026-12-19')).toBe('2026-12-19'); // Sat
  });
  it('advances to the next matching weekday otherwise', () => {
    expect(nextOccurrenceISO([5], '2026-12-20')).toBe('2026-12-26'); // next Sat
  });
  it('picks the soonest when several days are allowed', () => {
    expect(nextOccurrenceISO([2, 6], '2026-12-21')).toBe('2026-12-23'); // Wed
  });
});

describe('SEED_ITEMS timing classification', () => {
  it('classifies known events correctly', () => {
    expect(item('series', 'City Clash').timing).toBe('rotating');
    expect(item('series', 'Starfall Vein').timing).toBe('fixed');
    expect(item('series', 'Imperial Showdown').timing).toBe('glued');
    expect(item('series', 'Imperial Showdown').glue).toBe('City Clash');
    expect(item('nweek', "Marauder's Hunt").timing).toBe('calendar');
    expect(item('kvk', 'TME').timing).toBe('kvk');
  });
});

describe('seedFormDefaults — pre-fills the minimum form from the catalog', () => {
  it('fixed series pre-fills the catalog times and next date', () => {
    const f = seedFormDefaults(item('series', 'Starfall Vein'), '2026-12-21');
    expect(f.date).toBe('2026-12-23'); // next Wed
    expect(f.times).toBe('02:00, 05:00, 12:00, 20:00');
    expect(f.showTimes).toBe(true);
  });
  it('rotating series leaves the time BLANK for the user to supply, with a hint', () => {
    const f = seedFormDefaults(item('series', 'City Clash'), '2026-12-21');
    expect(f.date).toBe('2026-12-26'); // next Sat
    expect(f.times).toBe('');
    expect(f.timesHint).toMatch(/rotat/i);
  });
  it('glued series leaves time blank, hints that it follows the glue target', () => {
    const f = seedFormDefaults(item('series', 'Imperial Showdown'), '2026-12-21');
    expect(f.times).toBe('');
    expect(f.timesHint).toMatch(/City Clash/);
  });
  it('calendar-only n-week hides the time field', () => {
    const f = seedFormDefaults(item('nweek', "Marauder's Hunt"), '2026-12-21');
    expect(f.showTimes).toBe(false);
  });
});

describe('buildSeedRecord — builds from the user input, never a guessed time', () => {
  it('rotating series (City Clash) uses the entered date + time, anchors rotation on the pool slot', () => {
    const res = buildSeedRecord(item('series', 'City Clash'), GUILD, {
      date: '2026-12-26',
      times: '19:00',
      scope: 'server',
    })!;
    const s = res.event.schedule as { type: string; series: string; date: string; times?: string[] };
    expect(s.type).toBe('series');
    expect(s.date).toBe('2026-12-26');
    expect(s.times).toEqual(['19:00']);
    expect(res.rotationAnchor).toEqual({ name: 'City Clash', date: '2026-12-26', idx: 3 }); // 19:00 = idx 3
    expect(() => EventRecordSchema.parse(res.event)).not.toThrow();
  });

  it('rotating series with an OFF-pool time gets no rotation anchor (treated as a one-off time)', () => {
    const res = buildSeedRecord(item('series', 'City Clash'), GUILD, {
      date: '2026-12-26',
      times: '15:30',
      scope: 'server',
    })!;
    expect(res.rotationAnchor).toBeUndefined();
    expect((res.event.schedule as { times?: string[] }).times).toEqual(['15:30']);
  });

  it('glued series (Imperial Showdown) uses the entered time, NO own anchor', () => {
    const res = buildSeedRecord(item('series', 'Imperial Showdown'), GUILD, {
      date: '2026-12-27',
      times: '19:00',
      scope: 'server',
    })!;
    expect((res.event.schedule as { times?: string[] }).times).toEqual(['19:00']);
    expect((res.event.schedule as { date: string }).date).toBe('2026-12-27');
    expect(res.rotationAnchor).toBeUndefined();
    expect(() => EventRecordSchema.parse(res.event)).not.toThrow();
  });

  it('fixed series (Starfall Vein) carries the (edited) times + duration', () => {
    const res = buildSeedRecord(item('series', 'Starfall Vein'), GUILD, {
      date: '2026-12-23',
      times: '02:00, 05:00, 12:00, 20:00',
      scope: 'server',
    })!;
    expect((res.event.schedule as { times?: string[] }).times).toEqual(['02:00', '05:00', '12:00', '20:00']);
    expect(res.event.duration).toBe(35);
    expect(res.rotationAnchor).toBeUndefined();
    expect(() => EventRecordSchema.parse(res.event)).not.toThrow();
  });

  it('respects the chosen scope', () => {
    const res = buildSeedRecord(item('series', 'City Clash'), GUILD, {
      date: '2026-12-26',
      times: '19:00',
      scope: 'WC1',
    })!;
    expect(res.event.scope).toBe('WC1');
  });

  it("n-week (Marauder's Hunt) builds everynweek with interval + calendarOnly, no time", () => {
    const res = buildSeedRecord(item('nweek', "Marauder's Hunt"), GUILD, {
      date: '2026-12-22',
      times: '',
      scope: 'server',
    })!;
    const s = res.event.schedule as {
      type: string;
      anchor: string;
      interval_weeks: number;
      days: number[];
      calendarOnly?: boolean;
      times?: string[];
    };
    expect(s.type).toBe('everynweek');
    expect(s.interval_weeks).toBe(2);
    expect(s.days).toEqual([1]);
    expect(s.calendarOnly).toBe(true);
    expect(s.anchor).toBe('2026-12-22');
    expect(s.times).toBeUndefined();
    expect(() => EventRecordSchema.parse(res.event)).not.toThrow();
  });

  it('returns null for KvK items (they route to the editor)', () => {
    expect(buildSeedRecord(item('kvk', 'TME'), GUILD, { date: '2026-12-21', times: '', scope: 'server' })).toBeNull();
  });
});

describe('slugId', () => {
  it('slugifies names stably', () => {
    expect(slugId('City Clash')).toBe('city-clash');
    expect(slugId("Marauder's Hunt")).toBe('marauder-s-hunt');
  });
});
