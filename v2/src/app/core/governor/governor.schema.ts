import { z } from 'zod';

/**
 * Governor Database schema — a flat, KvK-agnostic master player row
 * (supabase/29-migration-governors.sql, table `governors`). One row per
 * (server_number, lower(name)); power/merit are whole points.
 */
export const GovernorSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  server_number: z.number().int(),
  alliance: z.string().nullable().optional(),
  power: z.number().nullable().optional(),
  merit: z.number().nullable().optional(),
  as_of: z.string().nullable().optional(),
  source: z.string().nullable().optional(),
});
export type Governor = z.infer<typeof GovernorSchema>;

/** A row staged for bulk upsert (CSV import or KvK sync). */
export interface GovernorUpsertRow {
  name: string;
  server_number: number;
  alliance?: string | null;
  power?: number | null;
  merit?: number | null;
  as_of?: string | null;
  source?: string | null;
}

/** One appearance of a player in a past KvK roster (for the detail view). */
export interface GovernorAppearance {
  eventSlug: string;
  eventTitle: string;
  date: string | null;
  rank: number | null;
  alliance: string | null;
  power: number | null;
  merit: number | null;
}

/** Merit:Power ratio as a percentage (0 when power missing/zero). */
export function meritPowerPct(power: number | null | undefined, merit: number | null | undefined): number {
  if (!power || !merit) return 0;
  return (merit / power) * 100;
}

/** Parse a server number out of a roster label like "Era 38" / "#008" / "38". */
export function parseServerNumber(label: string | null | undefined): number | null {
  if (!label) return null;
  const m = /(\d{1,4})/.exec(String(label));
  return m ? Number(m[1]) : null;
}
