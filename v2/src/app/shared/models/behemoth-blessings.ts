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

/** A node in the unlock tree: its id, parent blessing name, tier, display value. */
export interface BlessTreeNode {
  id: string;
  name: string;
  tier: 'I' | 'II';
  value: string;
}

/** The unlock tree as ordered STEPS (each a row of 1–2 nodes), resolved from
 * BLESS_STEPS + BLESSING_ROWS. Each step unlocks only when ALL nodes of every
 * prior step are owned (an AND gate), so rendering it as a vertical bracket —
 * step → junction → next step — both groups related tiers and makes the
 * prereq chain legible. Base (always-on) rows have no node and are excluded. */
export function blessStepTree(): BlessTreeNode[][] {
  const byNode = new Map<string, BlessTreeNode>();
  for (const r of BLESSING_ROWS) {
    if (r.t1 && 'node' in r.t1) byNode.set(r.t1.node, { id: r.t1.node, name: r.name, tier: 'I', value: r.t1.value });
    if (r.t2 && 'node' in r.t2) byNode.set(r.t2.node, { id: r.t2.node, name: r.name, tier: 'II', value: r.t2.value });
  }
  return BLESS_STEPS.map(step => step.map(id => byNode.get(id)).filter((n): n is BlessTreeNode => !!n));
}

/** The step index that contains a node (−1 if unknown). */
function blessStepIndex(node: string): number {
  return BLESS_STEPS.findIndex(s => s.includes(node));
}

/** Toggle a node on/off with PREREQ ENFORCEMENT, returning the new owned list
 * (canonical order). Enabling a node auto-fills every prior step (you can't
 * have it without its prerequisites — so e.g. Mobile Fortress II pulls in
 * everything before it). Disabling a node also drops every LATER step, since
 * removing it breaks their prereq — but keeps a same-step sibling (a step can
 * be partially owned). */
export function blessSetNode(owned: readonly string[], node: string, on: boolean): string[] {
  const si = blessStepIndex(node);
  if (si < 0) return [...owned];
  const set = new Set(owned);
  if (on) {
    for (let i = 0; i < si; i++) for (const n of BLESS_STEPS[i]) set.add(n);
    set.add(node);
  } else {
    set.delete(node);
    for (let i = si + 1; i < BLESS_STEPS.length; i++) for (const n of BLESS_STEPS[i]) set.delete(n);
  }
  return BLESS_NODES.filter(id => set.has(id)); // stable canonical order
}

/** Behemoth base combat stats (Juvenile). HP = per-revive max; siege =
 * durability damage per second; Undying stacks are always 3. */
export const BEHE_BASE = { hp: 3_500_000, siege: 8_750, stacks: 3 };

/** A Behemoth's growth stage is driven by its side's Bloodline Purity total,
 * NOT entered by hand: Juvenile → Adolescent at 210,000, Adolescent → Adult at
 * the next cap. The Adult threshold (300,000) is a PLACEHOLDER until the real
 * in-game number is confirmed. */
export const BEHE_STAGE_THRESHOLDS = { adolescent: 210_000, adult: 300_000 } as const;

/** Resolve the growth-stage title from a Bloodline Purity total. */
export function beheStageForPurity(purity: number): 'Juvenile' | 'Adolescent' | 'Adult' {
  if (!Number.isFinite(purity)) return 'Juvenile';
  if (purity >= BEHE_STAGE_THRESHOLDS.adult) return 'Adult';
  if (purity >= BEHE_STAGE_THRESHOLDS.adolescent) return 'Adolescent';
  return 'Juvenile';
}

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

/** Invasion score-projector point rates (mirror the "How points are scored"
 * table). Verbatim from v1.0's CALC_RATES. */
export const CALC_RATES = {
  /** owner: per 1K durability dmg its Behemoth deals to citadels */
  citadelPer1k: 300_000,
  /** attacker: per 100 dmg to the enemy Behemoth */
  behePer100: 80_000,
  /** attacker: per Undying stack depleted */
  stack: 1_000_000_000,
  /** attacker: full defeat */
  kill: 5_000_000_000,
  /** owner: per 1K of remaining HP at invasion end */
  hpPer1k: 2_000_000,
} as const;

/** The point components one Behemoth generates in an invasion, given its state.
 *   hpPct 0..100 — remaining health across its whole life pool
 *   timeMin — minutes alive · maxHP — per-life HP · siege — durability/sec ·
 *   stacks — total Undying stacks.
 * The pool spans (stacks+1) lives; each segment boundary = one stack burned.
 * `enemyEarns` = points the OPPONENT scores off this Behemoth (chip + stacks +
 * kill); `ownerEarns` = points this Behemoth scores for its OWN side (citadel
 * damage over time + remaining-HP bonus). Verbatim from v1.0's calcBehemoth. */
export interface BehemothCalc {
  chip: number;
  stackPts: number;
  killPts: number;
  enemyEarns: number;
  citPts: number;
  remPts: number;
  ownerEarns: number;
  burned: number;
  slain: boolean;
  remainHP: number;
}

export function calcBehemoth(hpPct: number, timeMin: number, maxHP: number, siege: number, stacks: number): BehemothCalc {
  const lives = stacks + 1; // segments on the bar
  const pool = maxHP * lives; // total effective HP
  const remainHP = pool * (hpPct / 100);
  const dmgTaken = pool - remainHP;
  const slain = hpPct <= 0;
  // stacks burned = full segments crossed (each segment = 100/lives percent)
  const segPct = 100 / lives;
  const burned = Math.min(stacks, Math.floor((100 - hpPct + 1e-9) / segPct));
  // OFFENSE the ENEMY earns off this Behemoth:
  const chip = (dmgTaken / 100) * CALC_RATES.behePer100;
  const stackPts = burned * CALC_RATES.stack;
  const killPts = slain ? CALC_RATES.kill : 0;
  const enemyEarns = chip + stackPts + killPts;
  // OWNER earns: citadel damage over time + remaining-HP score (0 if slain)
  const citDmg = siege * timeMin * 60;
  const citPts = (citDmg / 1000) * CALC_RATES.citadelPer1k;
  const remPts = slain ? 0 : (remainHP / 1000) * CALC_RATES.hpPer1k;
  const ownerEarns = citPts + remPts;
  return { chip, stackPts, killPts, enemyEarns, citPts, remPts, ownerEarns, burned, slain, remainHP };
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
