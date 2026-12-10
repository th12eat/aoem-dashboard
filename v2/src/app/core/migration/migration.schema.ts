import { z } from 'zod';

/**
 * Migration Recruitment schemas (supabase/29-migration-governors.sql).
 * A `migration` carries its own editable power-tier config; `migration_recruits`
 * are the rows. Tier floor = the previous tier's ceiling; Mythic ceiling = null (∞).
 */

export const RECRUIT_STATUSES = ['declined', 'doubtful', 'hopeful', 'confirmed', 'invited', 'migrated'] as const;
export type RecruitStatus = (typeof RECRUIT_STATUSES)[number];

/**
 * Status → stoplight swatch: a coloured dot for the pipeline states, and a
 * coloured ✓ for the two "action taken" states (yellow check = invite sent,
 * green check = successfully migrated). Ordered worst→best for the picker.
 */
export const STATUS_META: Record<RecruitStatus, { color: string; label: string; shape: 'dot' | 'check' }> = {
  declined: { color: '#ef4444', label: 'Declined', shape: 'dot' },
  doubtful: { color: '#f08a2d', label: 'Doubtful', shape: 'dot' },
  hopeful: { color: '#f5d02f', label: 'Hopeful', shape: 'dot' },
  confirmed: { color: '#22c55e', label: 'Confirmed', shape: 'dot' },
  invited: { color: '#f5d02f', label: 'Invite sent', shape: 'check' },
  migrated: { color: '#22c55e', label: 'Migrated', shape: 'check' },
};

export const TierSchema = z.object({
  key: z.string(),
  label: z.string(),
  color: z.string(),
  ceiling: z.number().nullable(), // null = ∞ (top tier)
  slots: z.number().int().nonnegative(),
});
export type Tier = z.infer<typeof TierSchema>;

export const MigrationSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  status: z.enum(['live', 'complete']),
  tier_config: z.array(TierSchema),
  created_at: z.string(),
  completed_at: z.string().nullable().optional(),
});
export type Migration = z.infer<typeof MigrationSchema>;

export const RecruitSchema = z.object({
  id: z.string().uuid(),
  migration_id: z.string().uuid(),
  name: z.string(),
  alliance: z.string().nullable().optional(),
  server_number: z.number().int().nullable().optional(),
  power: z.number().nullable().optional(),
  merit: z.number().nullable().optional(),
  projected_alliance: z.string().nullable().optional(),
  group_name: z.string().nullable().optional(),
  group_color: z.string().nullable().optional(),
  status: z.enum(RECRUIT_STATUSES),
  note: z.string().nullable().optional(),
  sort: z.number().int(),
});
export type Recruit = z.infer<typeof RecruitSchema>;

/** A row staged for bulk import. */
export interface RecruitImportRow {
  name: string;
  alliance?: string | null;
  server_number?: number | null;
  power?: number | null;
  merit?: number | null;
  projected_alliance?: string | null;
  group_name?: string | null;
  group_color?: string | null;
  status?: RecruitStatus;
  note?: string | null;
}

/**
 * Which tier a given power falls in. Tiers are ordered ascending by ceiling
 * (nulls/∞ last); a power belongs to the first tier whose ceiling it does not
 * exceed, else the top (∞) tier. Returns the tier key, or null if no tiers.
 */
export function tierForPower(power: number | null | undefined, tiers: readonly Tier[]): string | null {
  if (power == null || tiers.length === 0) return null;
  const ordered = orderedTiers(tiers);
  for (const t of ordered) {
    if (t.ceiling == null) return t.key; // ∞ tier catches everything remaining
    if (power <= t.ceiling) return t.key;
  }
  return ordered[ordered.length - 1]?.key ?? null;
}

/** Tiers sorted ascending by ceiling, ∞ (null) last. */
export function orderedTiers(tiers: readonly Tier[]): Tier[] {
  return [...tiers].sort((a, b) => {
    if (a.ceiling == null) return 1;
    if (b.ceiling == null) return -1;
    return a.ceiling - b.ceiling;
  });
}
