import { describe, it, expect } from 'vitest';
import { EventRecordSchema, type EventRecord } from '@core/catherine/catherine.schema';
import { toEventDraft, fromEventDraft, blankEventDraft } from './event-editor.component';

/**
 * The editor's value is only trustworthy if a record loaded → draft → assembled
 * → validated comes back out identical to what the bot wrote. These lock the
 * schedule-union handling and the KvK-override pass-through.
 */
describe('event editor draft ⇄ record round-trip', () => {
  const guild = '123456789012345678';

  function roundTrip(ev: EventRecord): EventRecord {
    const parsed = EventRecordSchema.parse(ev);
    const draft = toEventDraft(parsed);
    const back = fromEventDraft(draft, guild, parsed);
    return EventRecordSchema.parse(back);
  }

  it('round-trips a simple weekly event with days + times', () => {
    const ev: EventRecord = {
      id: 'e1',
      guild_id: guild,
      name: 'War Night',
      scope: 'server',
      schedule: { type: 'weekly', days: [0, 2, 4], times: ['19:00', '21:00'] },
      duration: 30,
    };
    expect(roundTrip(ev)).toEqual(ev);
  });

  it('round-trips each of the 8 schedule types', () => {
    const schedules: EventRecord['schedule'][] = [
      { type: 'once', datetime: '2026-01-05T19:00', rangeEnd: '2026-01-07' },
      { type: 'kvk', short: 'DD', start: '2026-01-05T00:00' },
      { type: 'series', series: 'wc', date: '2026-01-05', times: ['19:00'] },
      { type: 'daily', times: ['08:00'] },
      { type: 'weekly', days: [1, 3], times: ['19:00'] },
      { type: 'everyother', anchor: '2026-01-05', times: ['19:00'] },
      { type: 'everyotherweek', anchor: '2026-01-05', days: [0], times: ['19:00'] },
      {
        type: 'everynweek',
        anchor: '2026-01-05',
        interval_weeks: 3,
        days: [5, 6],
        times: ['19:00'],
        calendarOnly: true,
      },
    ];
    for (const schedule of schedules) {
      const ev: EventRecord = { id: 'x', guild_id: guild, name: 'n', scope: 'server', schedule };
      expect(roundTrip(ev).schedule).toEqual(schedule);
    }
  });

  it('preserves the full set of KvK overrides', () => {
    const ev: EventRecord = {
      id: 'kvk1',
      guild_id: guild,
      name: 'Invasion',
      scope: 'WC1',
      schedule: { type: 'kvk', short: 'DD', start: '2026-01-05T00:00' },
      inv_time: '19:00',
      inv_side: 'attack',
      inv_alliances: ['WC1', 'REU'],
      scion_flip: true,
      inv_atk: 'WC1',
      inv_def: 'REU',
      ws_time: '19:00',
      ws2_d2: '19:00',
      ws2_d3: '20:00',
      ws2_d4: '21:00',
      sd_time: '19:00',
      sd_host: 'WC1',
      sd_corner: 'N',
      zeus_times: { d2: '19:00', d3: '20:00' },
      erosion: { time: '19:00', cadence: 2, start_day: 1, end_day: 5 },
      tmg_roster: ['a', 'b', 'c'],
      tmg_caps: { WC1: { daily: 3, overall: 10 } },
    };
    expect(roundTrip(ev)).toEqual(ev);
  });

  it('folds guild_id in and keeps unmanaged passthrough keys', () => {
    const ev = EventRecordSchema.parse({
      id: 'p1',
      guild_id: guild,
      name: 'n',
      scope: 'server',
      schedule: { type: 'daily' },
      future_override: { foo: 'bar' }, // unknown key the bot may add later
    });
    const back = fromEventDraft(toEventDraft(ev), guild, ev);
    expect((back as Record<string, unknown>)['future_override']).toEqual({ foo: 'bar' });
    expect(back.guild_id).toBe(guild);
  });

  it('builds a valid new-event record from a blank draft + minimal input', () => {
    const d = blankEventDraft();
    d.id = 'new1';
    d.name = 'Fresh';
    d.scope = 'server';
    d.type = 'daily';
    d.times = '08:00, 20:00';
    const back = fromEventDraft(d, guild, null);
    const parsed = EventRecordSchema.parse(back);
    expect(parsed.schedule).toEqual({ type: 'daily', times: ['08:00', '20:00'] });
    expect(parsed.id).toBe('new1');
  });
});
