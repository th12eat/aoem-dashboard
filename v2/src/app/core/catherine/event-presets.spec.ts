import { describe, it, expect } from 'vitest';
import { applyPreset, seriesTimeHint } from './event-presets';

const BLANK = {
  id: '',
  name: '',
  scope: 'server',
  duration: '',
  seriesAuto: false,
  type: 'once',
  short: '',
  start: '',
  intervalWeeks: '',
  calendarOnly: false,
  days: [false, false, false, false, false, false, false],
  times: '',
  invTime: '',
  invAtk: '',
  invDef: '',
  wsTime: '',
  sdTime: '',
  zeusTimes: [] as { key: string; value: string }[],
  erosionTime: '',
  erosionCadence: '',
  erosionStartDay: '',
  erosionEndDay: '',
};

describe('applyPreset', () => {
  it('fixed series (Starfall Vein) pre-fills days, fixed times, duration, auto', () => {
    const d = applyPreset(BLANK, { kind: 'series', key: 'Starfall Vein' });
    expect(d['name']).toBe('Starfall Vein');
    expect(d['type']).toBe('weekly');
    expect((d['days'] as boolean[])[2]).toBe(true); // Wed = index 2
    expect(d['times']).toBe('02:00, 05:00, 12:00, 20:00');
    expect(d['duration']).toBe('35');
    expect(d['seriesAuto']).toBe(true);
  });

  it('rotating series (City Clash) leaves times blank, Sat day, default duration', () => {
    const d = applyPreset(BLANK, { kind: 'series', key: 'City Clash' });
    expect((d['days'] as boolean[])[5]).toBe(true); // Sat = index 5
    expect(d['times']).toBe('');
    expect(d['duration']).toBe('60');
    expect(d['seriesAuto']).toBe(false);
  });

  it('World Campaign carries its 240-min duration and two days (Wed+Sun)', () => {
    const d = applyPreset(BLANK, { kind: 'series', key: 'World Campaign' });
    const days = d['days'] as boolean[];
    expect(days[2]).toBe(true);
    expect(days[6]).toBe(true);
    expect(d['duration']).toBe('240');
  });

  it("n-week event (Marauder's Hunt) sets everynweek, interval, Mon, duration, calendarOnly", () => {
    const d = applyPreset(BLANK, { kind: 'nweek', key: "Marauder's Hunt" });
    expect(d['type']).toBe('everynweek');
    expect(d['intervalWeeks']).toBe('2');
    expect((d['days'] as boolean[])[1]).toBe(true); // Mon = index 1? (day:1)
    expect(d['duration']).toBe('4320');
    expect(d['calendarOnly']).toBe(true);
  });

  it('KvK Stormlands fills zeus times + erosion defaults', () => {
    const d = applyPreset(BLANK, { kind: 'kvk', key: 'SL' });
    expect(d['type']).toBe('kvk');
    expect(d['short']).toBe('SL');
    expect(d['name']).toBe('Stormlands');
    expect(d['zeusTimes']).toEqual([
      { key: 'zeus1', value: '19:00' },
      { key: 'zeus2', value: '19:00' },
    ]);
    expect(d['erosionTime']).toBe('13:00');
    expect(d['erosionStartDay']).toBe('3');
    expect(d['erosionEndDay']).toBe('14');
    expect(d['erosionCadence']).toBe('2');
  });

  it('KvK TME fills invasion time; BC fills attack+defense', () => {
    const tme = applyPreset(BLANK, { kind: 'kvk', key: 'TME' });
    expect(tme['invTime']).toBe('19:00');
    const bc = applyPreset(BLANK, { kind: 'kvk', key: 'BC' });
    expect(bc['invAtk']).toBe('19:00');
    expect(bc['invDef']).toBe('19:00');
  });

  it('KvK Primordial fills workshop + showdown times', () => {
    const pc = applyPreset(BLANK, { kind: 'kvk', key: 'PC' });
    expect(pc['wsTime']).toBe('19:00');
    expect(pc['sdTime']).toBe('19:00');
  });

  it('applies the given scope and never mutates the input blank', () => {
    const d = applyPreset(BLANK, { kind: 'series', key: 'City Clash' }, 'WC1');
    expect(d['scope']).toBe('WC1');
    expect(BLANK.name).toBe(''); // untouched
    expect(BLANK.days.every(x => x === false)).toBe(true);
  });

  it('unknown pick returns the blank unchanged', () => {
    const d = applyPreset(BLANK, { kind: 'series', key: 'Nope' });
    expect(d).toBe(BLANK);
  });

  it('seriesTimeHint describes rotating vs fixed vs glued', () => {
    expect(seriesTimeHint('Starfall Vein')).toMatch(/fixed/i);
    expect(seriesTimeHint('City Clash')).toMatch(/rotat/i);
    expect(seriesTimeHint('Imperial Showdown')).toMatch(/follows City Clash/i);
  });
});
