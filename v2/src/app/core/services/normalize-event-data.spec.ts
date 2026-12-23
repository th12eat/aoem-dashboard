import { describe, it, expect } from 'vitest';
import { normalizeEventData } from './normalize-event-data';

// Representative slice of the real data/live/stormlands.json (schemaVersion 2),
// trimmed to exercise every normalization branch.
const RAW = {
  schemaVersion: 2,
  eventConfig: {
    eventStart: '2026-11-02',
    eventEnd: '2026-11-15',
    recoveryEnd: '2026-11-17',
    servers: ['Era 8', 'Era #039'],
    ourServer: 'Era 8',
    ourAlliances: ['eRa', 'REU'],
    corners: { 'Era 8': 'East/purple' },
    kingdoms: [
      { server: 'Era 8', display: 'Era #008', corner: 'East', color: '#9a6dd4', rgb: '154,109,212', us: true },
      { server: 'Era #039', display: 'Era #039', corner: 'North', color: '#5b8bc4', rgb: '91,139,196' },
    ],
    zeusTime: '11:00 UTC',
    notes: '4-kingdom Stormlands.',
    eventOver: false,
  },
  kingdomPoints: { era8: '50,200,000,000', lastUpdated: '2026-11-04 — Day 3' },
  kingdomScoreboard: [
    { server: 'Era #039', points: 76600000000 },
    { server: 'Era 8', points: 50200000000 },
  ],
  alliancePoints: [
    { tag: 'eRa', points: '21,613,610,877' },
    { tag: 'AuR', points: '—' },
  ],
  diplomacy: [{ id: 3, server: 'Era #039', alliance: 'TBD', relation: 'hostile', fronts: 'all', notes: 'Target.' }],
  research: {
    ours: {
      server: 'Era 8',
      sdRank: null,
      alliances: [{ tag: 'eRa', name: 'WorldClass', power: '26,189,743,346', merits: '3,043,208,404' }],
      players: [{ rank: 1, name: 'Collin6666', alliance: 'eRa', power: '487,855,154', merits: '168,086,566' }],
    },
    opponents: [
      {
        server: 'Era #039',
        sdRank: null,
        priority: 'TBD',
        note: 'North corner (blue).',
        alliances: [],
        players: [],
      },
    ],
  },
  serverTiers: { labels: ['100M+', '200M+'], byServer: { 'Era 8': [264, 28] } },
  serverDepth: { ranks: [1, 10], byServer: { 'Era 8': { power: [487, 254], merits: [376, 163] } } },
  mapState: {},
  mapRoutes: { actual: [], planned: [] },
};

describe('normalizeEventData', () => {
  const data = normalizeEventData(RAW);

  it('carries schema + meta', () => {
    expect(data.schemaVersion).toBe(2);
    expect(data.meta.ourServer).toBe('Era 8');
    expect(data.meta.eventOver).toBe(false);
    expect(data.meta.servers).toEqual(['Era 8', 'Era #039']);
  });

  it('coerces scoreboard points to NumericValue and flags our server', () => {
    const ours = data.kingdomScoreboard.find(r => r.server === 'Era 8')!;
    expect(ours.points.value).toBe(50200000000);
    expect(ours.isOurs).toBe(true);
    const other = data.kingdomScoreboard.find(r => r.server === 'Era #039')!;
    expect(other.isOurs).toBe(false);
  });

  it('joins kingdom identity + colour onto scoreboard rows (data-driven)', () => {
    const ours = data.kingdomScoreboard.find(r => r.server === 'Era 8')!;
    expect(ours.display).toBe('Era #008');
    expect(ours.color).toBe('#9a6dd4');
    expect(ours.rgb).toBe('154,109,212');
    expect(data.meta.zeusTime).toBe('11:00 UTC');
    expect(data.meta.kingdoms.find(k => k.us)?.server).toBe('Era 8');
  });

  it('enriches diplomacy rows with colour + fronts + ally flag', () => {
    const d = data.diplomacy[0];
    expect(d.color).toBe('#5b8bc4'); // joined from Era #039 kingdom
    expect(d.fronts).toBe('all');
    expect(d.ally).toBe(false);
    expect(d.relation).toBe('hostile');
  });

  it('falls back to a neutral colour when a server has no kingdoms entry', () => {
    const noKingdoms = normalizeEventData({
      ...RAW,
      eventConfig: { ...RAW.eventConfig, kingdoms: [] },
    });
    expect(noKingdoms.kingdomScoreboard[0].color).toBe('#8a90a5');
  });

  it('parses alliance points to a value + compact display, keeping the em-dash', () => {
    const era = data.alliancePoints.find(a => a.tag === 'eRa')!;
    expect(era.points.value).toBe(21613610877);
    expect(era.points.display).toBe('21.6B'); // flat input renders compact now
    const aur = data.alliancePoints.find(a => a.tag === 'AuR')!;
    expect(Number.isNaN(aur.points.value)).toBe(true);
    expect(aur.points.display).toBe('—');
  });

  it('normalizes research rosters (power/merits → NumericValue)', () => {
    expect(data.research.ours.players[0].power.value).toBe(487855154);
    expect(data.research.ours.alliances[0].name).toBe('WorldClass');
    expect(data.research.opponents[0].note).toBe('North corner (blue).');
  });

  it('carries the tier and depth matrices', () => {
    expect(data.serverTiers.labels).toEqual(['100M+', '200M+']);
    expect(data.serverTiers.byServer['Era 8']).toEqual([264, 28]);
    expect(data.serverDepth.byServer['Era 8'].power).toEqual([487, 254]);
  });

  it('defaults missing collections instead of throwing', () => {
    const empty = normalizeEventData({});
    expect(empty.kingdomScoreboard).toEqual([]);
    expect(empty.research.opponents).toEqual([]);
    expect(empty.serverTiers.labels).toEqual([]);
    expect(empty.meta.ourServer).toBe('');
  });

  it('is total on garbage input', () => {
    expect(() => normalizeEventData(null)).not.toThrow();
    expect(() => normalizeEventData('nonsense')).not.toThrow();
    expect(normalizeEventData(42).schemaVersion).toBe(0);
  });

  it('leaves invasionEnd undefined when no atkDef time is set', () => {
    expect(data.meta.invasionEnd).toBeUndefined();
  });

  it('derives invasionEnd as the latest phase window end (range or +90m)', () => {
    const withAtk = normalizeEventData({
      ...RAW,
      atkDef: {
        attack: { coord: '512,640', date: '2026-11-06', time: '19:00–20:30 UTC' }, // ends 20:30
        defense: { coord: '600,600', date: '2026-11-06', time: '13:00 UTC' }, // start only → +90m = 14:30
      },
    });
    // latest end = attack's 20:30 UTC on 2026-11-06
    expect(withAtk.meta.invasionEnd).toBe('2026-11-06T20:30:00.000Z');
  });
});

describe('normalizeEventData — Chaos Rift sessions', () => {
  it('normalizes chaosRift sessions + totals; clamps bad result to ""', () => {
    const d = normalizeEventData({
      schemaVersion: 2,
      eventConfig: { eventStart: '2026-12-02', servers: [] },
      chaosRift: {
        kingdomPointsTotal: 1250000,
        alliancePointsTotal: 480000,
        sessions: [
          {
            day: 1,
            sessionIndex: 1,
            servers: '#8 vs #77 vs #24',
            result: 'win',
            kingdomPoints: 90000,
            alliancePoints: 30000,
          },
          {
            day: 2,
            sessionIndex: 3,
            servers: '#8 vs #12',
            result: 'bogus',
            kingdomPoints: 50000,
            alliancePoints: 20000,
          },
        ],
      },
    });
    expect(d.chaosRift?.kingdomPointsTotal).toBe(1250000);
    expect(d.chaosRift?.alliancePointsTotal).toBe(480000);
    expect(d.chaosRift?.sessions).toHaveLength(2);
    expect(d.chaosRift?.sessions[0].result).toBe('win');
    expect(d.chaosRift?.sessions[0].servers).toBe('#8 vs #77 vs #24');
    expect(d.chaosRift?.sessions[1].result).toBe(''); // 'bogus' clamped
  });

  it('leaves chaosRift undefined when there is nothing to track', () => {
    const d = normalizeEventData({ schemaVersion: 2, eventConfig: { eventStart: '2026-12-02', servers: [] } });
    expect(d.chaosRift).toBeUndefined();
  });
});
