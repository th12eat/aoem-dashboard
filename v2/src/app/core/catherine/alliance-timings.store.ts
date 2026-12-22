import { Injectable, inject } from '@angular/core';
import { z } from 'zod';
import { SupabaseService } from '@core/services/supabase.service';
import { HHMM } from './catherine.schema';
import type { NuanceKind, KickoffTiming, WtBossTiming } from './event-catalog';

/** The `doc` payload shapes per nuance kind (persisted in catherine_alliance_timings.doc). */
export const KickoffDocSchema = z.object({ dayOffset: z.number().int().min(0), time: HHMM });
export const WtBossDocSchema = z.object({
  bosses: z.array(z.object({ label: z.string().optional(), dayOffset: z.number().int().min(0), time: HHMM })).max(5),
});

/** One alliance-timing row as the dashboard holds it. */
export interface AllianceTimingRow {
  guildId: string;
  eventKey: string;
  allianceKey: string;
  kind: NuanceKind;
  doc: KickoffTiming | { bosses: WtBossTiming[] };
}

/**
 * Reads/writes `catherine_alliance_timings` — the per-alliance nuance timings the
 * bot consumes (one row per guild+event-type+alliance). RLS gates writes to the
 * alliance's own R4/R5 admin (or server_admin+); this store just does the I/O.
 * A missing row means the alliance uses the catalog default (resolved by callers
 * via nuanceDefault()). Writes are keyed upserts on (guild_id, event_key,
 * alliance_key) so set-and-forget persists across occurrences.
 */
@Injectable({ providedIn: 'root' })
export class AllianceTimingsStore {
  private readonly supabase = inject(SupabaseService);

  /** All timing rows for a guild (optionally one event_key). */
  async list(guildId: string, eventKey?: string): Promise<AllianceTimingRow[]> {
    let q = this.supabase
      .from('catherine_alliance_timings')
      .select('guild_id, event_key, alliance_key, kind, doc')
      .eq('guild_id', guildId);
    if (eventKey) q = q.eq('event_key', eventKey);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return ((data ?? []) as Record<string, unknown>[]).map(r => ({
      guildId: String(r['guild_id']),
      eventKey: String(r['event_key']),
      allianceKey: String(r['alliance_key']),
      kind: r['kind'] as NuanceKind,
      doc: r['doc'] as AllianceTimingRow['doc'],
    }));
  }

  /** Upsert one alliance's timing for an event type (RLS enforces who may write). */
  async save(row: AllianceTimingRow): Promise<void> {
    // Validate the doc shape for the kind before it reaches the bot's table.
    if (row.kind === 'wt_bosses') WtBossDocSchema.parse(row.doc);
    else KickoffDocSchema.parse(row.doc);
    const { error } = await this.supabase.from('catherine_alliance_timings').upsert(
      {
        guild_id: row.guildId,
        event_key: row.eventKey,
        alliance_key: row.allianceKey,
        kind: row.kind,
        doc: row.doc,
      },
      { onConflict: 'guild_id,event_key,alliance_key' },
    );
    if (error) throw new Error(error.message);
  }

  /** Remove an alliance's override (reverts it to the catalog default). */
  async remove(guildId: string, eventKey: string, allianceKey: string): Promise<void> {
    const { error } = await this.supabase
      .from('catherine_alliance_timings')
      .delete()
      .eq('guild_id', guildId)
      .eq('event_key', eventKey)
      .eq('alliance_key', allianceKey);
    if (error) throw new Error(error.message);
  }
}
