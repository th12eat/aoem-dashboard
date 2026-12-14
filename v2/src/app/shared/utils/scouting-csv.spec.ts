import { describe, expect, it } from 'vitest';
import { mergeScoutingCsv, type ScoutServer } from './scouting-csv';

const SERVERS: ScoutServer[] = [
  { num: 8, key: 'ours', tags: ['RW', 'RG'] },
  { num: 38, key: 'n38', tags: ['eRa', 'TKO'] },
];

function research(doc: Record<string, unknown>) {
  return doc['research'] as { ours: Record<string, unknown>; opponents: Record<string, unknown>[] };
}

describe('mergeScoutingCsv', () => {
  it('imports player + alliance rows, routing by type + server', () => {
    const csv = [
      'type,server,name,alliance,power,merits',
      'alliance,Era #8,Rage Warriors,RW,2.1B,900M',
      'player,Era #8,Tommy,RW,450M,500M',
      'player,Era #38,Collin,eRa,337M,68M',
    ].join('\n');
    const r = mergeScoutingCsv({}, csv, SERVERS);
    expect(r.warnings).toEqual([]);
    const res = research(r.doc);
    expect(res.ours['alliances']).toContainEqual({ tag: 'RW', name: 'Rage Warriors', power: '2.1B', merits: '900M' });
    expect(res.ours['players']).toContainEqual({ name: 'Tommy', alliance: 'RW', power: '450M', merits: '500M' });
    const opp = res.opponents.find(o => String(o['server']).includes('38'))!;
    expect(opp['players']).toContainEqual({ name: 'Collin', alliance: 'eRa', power: '337M', merits: '68M' });
  });

  it('blanks + warns a player whose alliance is not a known tag', () => {
    const csv = ['type,server,name,alliance,power,merits', 'player,Era #38,Collin,RGW,337M,68M'].join('\n');
    const r = mergeScoutingCsv({}, csv, SERVERS);
    const opp = research(r.doc).opponents[0];
    expect((opp['players'] as Record<string, string>[])[0]).toMatchObject({ name: 'Collin', alliance: '', power: '337M' });
    expect(r.warnings.some(w => w.includes('RGW') && w.includes('left blank'))).toBe(true);
  });

  it('keeps existing values when a CSV cell is blank (COALESCE), matching players by name', () => {
    const doc = {
      research: { ours: { players: [{ name: 'Tommy', alliance: 'RW', power: '450M', merits: '500M' }] }, opponents: [] },
    };
    // update merits only; blank power should preserve the existing 450M
    const csv = ['type,server,name,alliance,power,merits', 'player,Era #8,Tommy,,,600M'].join('\n');
    const r = mergeScoutingCsv(doc, csv, SERVERS);
    expect((research(r.doc).ours['players'] as Record<string, string>[])[0]).toMatchObject({
      name: 'Tommy',
      alliance: 'RW', // untouched (no valid tag supplied)
      power: '450M', // preserved
      merits: '600M', // updated
    });
  });

  it('warns + skips an unknown server', () => {
    const csv = ['type,server,name,alliance,power,merits', 'player,Era #99,Ghost,RW,1B,1B'].join('\n');
    const r = mergeScoutingCsv({}, csv, SERVERS);
    expect(r.playersTouched).toBe(0);
    expect(r.warnings.some(w => w.includes('99') && w.includes('Event Setup'))).toBe(true);
  });

  it('drops + warns players beyond the top-15 cap', () => {
    const players = Array.from({ length: 15 }, (_, i) => ({ name: `P${i}`, alliance: 'RW', power: '1M', merits: '1M' }));
    const doc = { research: { ours: { players }, opponents: [] } };
    const csv = ['type,server,name,alliance,power,merits', 'player,Era #8,Overflow,RW,9M,9M'].join('\n');
    const r = mergeScoutingCsv(doc, csv, SERVERS);
    expect((research(r.doc).ours['players'] as unknown[]).length).toBe(15);
    expect(r.warnings.some(w => w.includes('Overflow') && w.includes('cap'))).toBe(true);
  });

  it('does not touch rows absent from the CSV', () => {
    const doc = { research: { ours: { players: [{ name: 'Keep', alliance: 'RW', power: '5M', merits: '5M' }] }, opponents: [] } };
    const csv = ['type,server,name,alliance,power,merits', 'player,Era #8,New,RG,2M,2M'].join('\n');
    const r = mergeScoutingCsv(doc, csv, SERVERS);
    const players = research(r.doc).ours['players'] as Record<string, string>[];
    expect(players.find(p => p['name'] === 'Keep')).toMatchObject({ power: '5M' });
    expect(players.find(p => p['name'] === 'New')).toMatchObject({ alliance: 'RG' });
  });
});
