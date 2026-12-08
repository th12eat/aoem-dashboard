import { describe, it, expect } from 'vitest';
import { groupByRank, type OwnerLookup } from './alliance-hierarchy';
import type { Account } from '@core/member/member-profile.schema';

function acct(id: string, rank: string | null, name = id): Account {
  return { id, in_game_name: name, server_number: 8, rank: rank as Account['rank'], status: 'active' };
}

const noOwners: OwnerLookup = { ownerUid: () => null, ownerName: () => null };

describe('groupByRank', () => {
  it('buckets ranks and rolls R1/R2/null into otherCount', () => {
    const h = groupByRank(
      [acct('a', 'R5'), acct('b', 'R4'), acct('c', 'R3'), acct('d', 'R2'), acct('e', 'R1'), acct('f', null)],
      noOwners,
    );
    expect(h.r5?.accountId).toBe('a');
    expect(h.r4.map(n => n.accountId)).toEqual(['b']);
    expect(h.r3.map(n => n.accountId)).toEqual(['c']);
    expect(h.otherCount).toBe(3); // R2 + R1 + null
  });

  it('sorts R4/R3 by IGN (case-insensitive) then id, stably', () => {
    const h = groupByRank(
      [acct('2', 'R4', 'zara'), acct('1', 'R4', 'Alice'), acct('3', 'R4', 'alice')],
      noOwners,
    );
    // 'Alice' and 'alice' tie on name → id tiebreak (1 before 3); zara last
    expect(h.r4.map(n => n.inGameName)).toEqual(['Alice', 'alice', 'zara']);
  });

  it('returns null r5 and empty rows for an empty alliance', () => {
    const h = groupByRank([], noOwners);
    expect(h.r5).toBeNull();
    expect(h.r4).toEqual([]);
    expect(h.r3).toEqual([]);
    expect(h.otherCount).toBe(0);
  });

  it('demotes a stray second R5 into the R4 row (never hides it)', () => {
    const h = groupByRank([acct('a', 'R5', 'bob'), acct('b', 'R5', 'ann')], noOwners);
    expect(h.r5?.inGameName).toBe('ann'); // stably-first by name
    expect(h.r4).toHaveLength(1);
    expect(h.r4[0].inGameName).toBe('bob');
    expect(h.r4[0].rank).toBe('R4');
  });

  it('attaches owner uid + name via the lookup', () => {
    const owners: OwnerLookup = {
      ownerUid: id => (id === 'a' ? 'u1' : null),
      ownerName: id => (id === 'a' ? 'Tommy' : null),
    };
    const h = groupByRank([acct('a', 'R5')], owners);
    expect(h.r5?.ownerUid).toBe('u1');
    expect(h.r5?.ownerName).toBe('Tommy');
  });

  it('falls back to (unnamed) when an account has no in-game name', () => {
    const h = groupByRank([{ id: 'x', server_number: 8, rank: 'R3', status: 'active' } as Account], noOwners);
    expect(h.r3[0].inGameName).toBe('(unnamed)');
  });
});
