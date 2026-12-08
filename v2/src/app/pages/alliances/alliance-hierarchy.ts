import type { Account } from '@core/member/member-profile.schema';

/** The max number of R4 slots an alliance shows (R4 is capped at 8 in-game). */
export const R4_SLOTS = 8;

/** One node in the hierarchy = an account at a leadership rank, plus its owner. */
export interface HierarchyNode {
  accountId: string;
  inGameName: string;
  rank: 'R3' | 'R4' | 'R5';
  ownerUid: string | null;
  ownerName: string | null;
}

/** The hierarchy view-model: a single R5, the R4 row, the R3 row, and a tail
 * count of everyone else (R1/R2/unranked) who isn't drawn as a slot. */
export interface AllianceHierarchy {
  r5: HierarchyNode | null;
  r4: HierarchyNode[];
  r3: HierarchyNode[];
  otherCount: number;
}

/** Resolve an account's owner (uid + display name) for a node. */
export interface OwnerLookup {
  ownerUid(accountId: string): string | null;
  ownerName(accountId: string): string | null;
}

/** Stable comparator so rows don't reshuffle per load: by IGN (case-insensitive),
 * then by account id as the final tiebreak. */
function byStableKey(a: HierarchyNode, b: HierarchyNode): number {
  const an = a.inGameName.toLocaleLowerCase();
  const bn = b.inGameName.toLocaleLowerCase();
  if (an !== bn) return an < bn ? -1 : 1;
  return a.accountId < b.accountId ? -1 : a.accountId > b.accountId ? 1 : 0;
}

/**
 * Bucket an alliance's accounts into the leadership hierarchy. R5/R4/R3 become
 * drawn nodes (R4/R3 stably sorted); everyone else (R1, R2, or no rank) rolls
 * into `otherCount`. If somehow >1 R5 exists, the stably-first is used as the
 * single R5 and the rest fall to the R4 row — the DB constraint prevents this,
 * but the view stays well-defined regardless.
 */
export function groupByRank(accounts: readonly Account[], owners: OwnerLookup): AllianceHierarchy {
  const toNode = (a: Account, rank: 'R3' | 'R4' | 'R5'): HierarchyNode => ({
    accountId: a.id,
    inGameName: a.in_game_name ?? '(unnamed)',
    rank,
    ownerUid: owners.ownerUid(a.id),
    ownerName: owners.ownerName(a.id),
  });

  const r5s = accounts.filter(a => a.rank === 'R5').map(a => toNode(a, 'R5')).sort(byStableKey);
  const r4 = accounts.filter(a => a.rank === 'R4').map(a => toNode(a, 'R4')).sort(byStableKey);
  const r3 = accounts.filter(a => a.rank === 'R3').map(a => toNode(a, 'R3')).sort(byStableKey);
  const otherCount = accounts.filter(a => a.rank !== 'R5' && a.rank !== 'R4' && a.rank !== 'R3').length;

  // Defensive: a stray 2nd+ R5 drops into the R4 row so nothing is hidden.
  const [r5, ...extraR5] = r5s;
  return {
    r5: r5 ?? null,
    r4: [...extraR5.map(n => ({ ...n, rank: 'R4' as const })), ...r4],
    r3,
    otherCount,
  };
}
