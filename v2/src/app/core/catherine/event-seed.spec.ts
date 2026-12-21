import { describe, it, expect } from 'vitest';
import { EventRecordSchema } from './catherine.schema';
import { SEED_ITEMS, buildSeedRecord, nextOccurrenceISO, slugId, type SeedItem } from './event-seed';

const GUILD = '1297388110279213178';

function item(kind: SeedItem['kind'], key: string): SeedItem {
  const found = SEED_ITEMS.find(i => i.kind === kind && i.key === key);
  if (!found) throw new Error(`no seed item ${kind}:${key}`);
  return found;
}

describe('nextOccurrenceISO', () => {
  it('returns today when today already matches the weekday', () => {
    // 2026-12-19 is a Saturday (weekday Mon=0 → Sat=5)
    expect(nextOccurrenceISO([5], '2026-12-19')).toBe('2026-12-19');
  });
  it('advances to the next matching weekday otherwise', () => {
    // From Sunday 2026-12-20, next Saturday is 2026-12-26
    expect(nextOccurrenceISO([5], '2026-12-20')).toBe('2026-12-26');
  });
  it('picks the soonest when several days are allowed', () => {
    // Wed=2, Sun=6; from Mon 2026-12-21 the soonest is Wed 2026-12-23
    expect(nextOccurrenceISO([2, 6], '2026-12-21')).toBe('2026-12-23');
  });
});

describe('SEED_ITEMS', () => {
  it('marks every KvK as setup and every series/nweek as instant', () => {
    for (const i of SEED_ITEMS) {
      if (i.kind === 'kvk') expect(i.readiness).toBe('setup');
      else expect(i.readiness).toBe('instant');
    }
  });
  it('includes the known weeklies and n-week windows', () => {
    const names = SEED_ITEMS.map(i => i.key);
    expect(names).toContain('City Clash');
    expect(names).toContain('Starfall Vein');
    expect(names).toContain("Marauder's Hunt");
    expect(names).toContain('TME'); // kvk by short code
  });
});

describe('buildSeedRecord — series', () => {
  it('fixed series (Starfall Vein) carries fixed times + duration + series_auto, no anchor', () => {
    const res = buildSeedRecord(item('series', 'Starfall Vein'), GUILD, '2026-12-21')!;
    expect(res.rotationAnchor).toBeUndefined();
    const s = res.event.schedule as { type: string; series: string; date: string; times?: string[] };
    expect(s.type).toBe('series');
    expect(s.times).toEqual(['02:00', '05:00', '12:00', '20:00']);
    expect(res.event.duration).toBe(35);
    expect(res.event.series_auto).toBe(true);
    // Wed = 2026-12-23
    expect(s.date).toBe('2026-12-23');
    expect(() => EventRecordSchema.parse(res.event)).not.toThrow();
  });

  it('rotating series (City Clash) defaults to 19:00 this week + emits a rotation anchor', () => {
    const res = buildSeedRecord(item('series', 'City Clash'), GUILD, '2026-12-21')!;
    const s = res.event.schedule as { times?: string[]; date: string };
    expect(s.times).toEqual(['19:00']);
    expect(res.event.series_auto).toBeUndefined(); // only fixed series auto-fill
    // Sat = 2026-12-26
    expect(s.date).toBe('2026-12-26');
    expect(res.rotationAnchor).toEqual({ name: 'City Clash', date: '2026-12-26', idx: 3 });
    expect(() => EventRecordSchema.parse(res.event)).not.toThrow();
  });

  it('glued series (Imperial Showdown) gets a time but NO anchor (borrows City Clash)', () => {
    const res = buildSeedRecord(item('series', 'Imperial Showdown'), GUILD, '2026-12-21')!;
    const s = res.event.schedule as { times?: string[] };
    expect(s.times).toEqual(['19:00']);
    expect(res.rotationAnchor).toBeUndefined();
    expect(() => EventRecordSchema.parse(res.event)).not.toThrow();
  });

  it('World Campaign carries its 240-min duration', () => {
    const res = buildSeedRecord(item('series', 'World Campaign'), GUILD, '2026-12-21')!;
    expect(res.event.duration).toBe(240);
    expect(() => EventRecordSchema.parse(res.event)).not.toThrow();
  });
});

describe('buildSeedRecord — n-week', () => {
  it("Marauder's Hunt builds an everynweek record with interval + calendarOnly", () => {
    const res = buildSeedRecord(item('nweek', "Marauder's Hunt"), GUILD, '2026-12-21')!;
    const s = res.event.schedule as {
      type: string;
      anchor: string;
      interval_weeks: number;
      days: number[];
      calendarOnly?: boolean;
    };
    expect(s.type).toBe('everynweek');
    expect(s.interval_weeks).toBe(2);
    expect(s.days).toEqual([1]); // day 1 in the Mon=0 encoding = Tuesday
    expect(s.calendarOnly).toBe(true);
    // 2026-12-21 is a Monday; the next Tuesday (day 1) is 2026-12-22
    expect(s.anchor).toBe('2026-12-22');
    expect(() => EventRecordSchema.parse(res.event)).not.toThrow();
  });
});

describe('buildSeedRecord — kvk', () => {
  it('returns null for KvK items (they route to the editor)', () => {
    expect(buildSeedRecord(item('kvk', 'TME'), GUILD, '2026-12-21')).toBeNull();
  });
});

describe('slugId', () => {
  it('slugifies names stably', () => {
    expect(slugId('City Clash')).toBe('city-clash');
    expect(slugId("Marauder's Hunt")).toBe('marauder-s-hunt');
  });
});
