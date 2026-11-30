/**
 * Behemoth Bloodline Blessings — the node tree + unlock order, ported verbatim
 * from v1.0's behemoth_conquest.html. Each blessing row has a Tier I and
 * (sometimes) Tier II node; nodes unlock in BLESS_STEPS order. A side's owned
 * node list (BlessingsData) lights each cell:
 *   • owned  → that side's colour (blue us / red them)
 *   • open   → gold pulse (next available: all prior steps fully owned)
 *   • locked → greyed
 * Tier-0 nodes (step 0) are always-on base blessings.
 */

/** A blessing row: name, buff effect, and its tier-I / tier-II node cells. */
export interface BlessingRow {
  name: string;
  buff: string;
  /** Tier I node: id + display value, or a plain always-on value (step 0),
   * or null when the row has no tier-I node. */
  t1: { node: string; step: number; value: string } | { value: string; base: true } | null;
  /** Tier II node (many rows have none). */
  t2: { node: string; step: number; value: string } | null;
}

/** The blessing table rows, verbatim from v1.0 (value strings + node ids). */
export const BLESSING_ROWS: BlessingRow[] = [
  { name: 'Undying Force', buff: 'Revive at 0 HP', t1: { value: '3 stk', base: true }, t2: null },
  { name: 'Wild Healing', buff: 'Hospital cap & heal speed', t1: { value: '+700K / 50%', base: true }, t2: null },
  { name: 'Wild Damage Increase', buff: 'Damage dealt', t1: { node: 'dmg1', step: 1, value: '+2.5%' }, t2: { node: 'dmg2', step: 10, value: '+5%' } },
  { name: 'Wild Attack', buff: 'Attack', t1: { node: 'atk1', step: 2, value: '+5%' }, t2: { node: 'atk2', step: 7, value: '+10%' } },
  { name: 'Wild Defense', buff: 'Defense', t1: { node: 'def1', step: 2, value: '+5%' }, t2: { node: 'def2', step: 7, value: '+10%' } },
  { name: 'Wild Health', buff: 'Health', t1: { node: 'hp1', step: 3, value: '+2.5%' }, t2: { node: 'hp2', step: 8, value: '+5%' } },
  { name: 'Rally Attack', buff: 'Rally attack', t1: { node: 'ratk', step: 4, value: '+5%' }, t2: null },
  { name: 'Rally Defense', buff: 'Rally defense', t1: { node: 'rdef', step: 4, value: '+5%' }, t2: null },
  { name: 'Wild Rally', buff: 'Dmg reduction vs rallied', t1: { node: 'wrally', step: 5, value: '+5%' }, t2: null },
  { name: 'Iron Hoof', buff: 'Behemoth durability dmg', t1: { node: 'hoof1', step: 6, value: '+625' }, t2: { node: 'hoof2', step: 9, value: '+1,250' } },
  { name: 'Mobile Fortress', buff: 'Behemoth health', t1: { node: 'fort1', step: 6, value: '+250K' }, t2: { node: 'fort2', step: 9, value: '+500K' } },
  { name: "Behemoth's Blessing", buff: 'Voluntary: 4,000 pts + 20 contrib / runestone', t1: { value: '∞', base: true }, t2: null },
];

/** Node groups in unlock order (a step unlocks only when all prior steps are
 * fully owned). Verbatim from v1.0's BLESS_STEPS. */
export const BLESS_STEPS: string[][] = [
  ['dmg1'],
  ['atk1', 'def1'],
  ['hp1'],
  ['ratk', 'rdef'],
  ['wrally'],
  ['hoof1', 'fort1'],
  ['atk2', 'def2'],
  ['hp2'],
  ['hoof2', 'fort2'],
  ['dmg2'],
];

/** All assignable node ids (tier-I + tier-II, excludes the base step-0 rows). */
export const BLESS_NODES: string[] = BLESS_STEPS.flat();

/** Behemoth base combat stats (Juvenile). HP = per-revive max; siege =
 * durability damage per second; Undying stacks are always 3. */
export const BEHE_BASE = { hp: 3_500_000, siege: 8_750, stacks: 3 };

/** Owned-node → stat bonuses (cumulative). Mobile Fortress raises HP, Iron Hoof
 * raises siege; verbatim from v1.0's BLESS_STAT_BONUS. */
export const BLESS_STAT_BONUS: Record<string, { hp?: number; siege?: number }> = {
  fort1: { hp: 250_000 },
  fort2: { hp: 500_000 },
  hoof1: { siege: 625 },
  hoof2: { siege: 1_250 },
};

/** Derive a side's Behemoth HP + siege from its owned blessing nodes. */
export function beheStats(owned: readonly string[]): { hp: number; siege: number; stacks: number } {
  let hp = BEHE_BASE.hp;
  let siege = BEHE_BASE.siege;
  for (const n of owned) {
    const b = BLESS_STAT_BONUS[n];
    if (b) {
      hp += b.hp ?? 0;
      siege += b.siege ?? 0;
    }
  }
  return { hp, siege, stacks: BEHE_BASE.stacks };
}

/** The set of nodes that are OPEN (next available) given an owned list: every
 * node in a step whose prior steps are all fully owned and which isn't owned. */
export function blessOpenNodes(owned: readonly string[]): Set<string> {
  const have = new Set(owned);
  const open = new Set<string>();
  let prereqMet = true;
  for (const step of BLESS_STEPS) {
    if (prereqMet) for (const n of step) if (!have.has(n)) open.add(n);
    prereqMet = prereqMet && step.every(n => have.has(n));
  }
  return open;
}
