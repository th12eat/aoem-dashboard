import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';
import { EventRecordSchema, GuildConfigSchema, type EventRecord, type GuildConfig } from './catherine.schema';

/** A guild-config row as the dashboard holds it (guild_id + the parsed doc). */
export interface GuildConfigRow {
  guildId: string;
  config: GuildConfig;
}

/** An event row (guild_id + id + the parsed EventRecord doc). */
export interface EventRow {
  guildId: string;
  id: string;
  event: EventRecord;
}

/**
 * Reads/writes the shared `catherine_guild_config` and `catherine_events` tables
 * that the Discord bot consumes — the dashboard liaison's data path. Writes mirror
 * the bot's SupabaseDataSource contract EXACTLY so a round-trip through the editor
 * produces rows the bot reads back unchanged:
 *   • events:  upsert {guild_id, id, doc:{...event, guild_id}} on conflict (guild_id,id)
 *   • config:  upsert {guild_id, doc} on conflict (guild_id)  (full-doc replace)
 *   • delete:  by (guild_id, id)
 * All writes validate through the mirrored zod schemas first, so a malformed doc
 * is rejected client-side before it ever reaches a table the bot trusts. RLS gates
 * these tables to super_admin server-side; client gating is UX only.
 *
 * NOTE on config writes: the bot's patchGuildConfig does a read-merge-write
 * (deepMerge). The editor instead loads the FULL current doc, lets the user edit
 * the whole thing, and upserts the complete doc — equivalent for a single editor,
 * and avoids a merge that can't delete keys. The bot picks up the new doc on its
 * next tick (it reads fresh each time).
 */
@Injectable({ providedIn: 'root' })
export class CatherineStore {
  private readonly supabase = inject(SupabaseService);

  // ── reads ──
  async listGuildConfigs(): Promise<GuildConfigRow[]> {
    const { data, error } = await this.supabase.from('catherine_guild_config').select('guild_id, doc');
    if (error) throw new Error(error.message);
    return ((data ?? []) as { guild_id: string; doc: unknown }[]).map(r => ({
      guildId: r.guild_id,
      config: GuildConfigSchema.parse(r.doc ?? {}),
    }));
  }

  async listEvents(): Promise<EventRow[]> {
    const { data, error } = await this.supabase.from('catherine_events').select('guild_id, id, doc');
    if (error) throw new Error(error.message);
    return ((data ?? []) as { guild_id: string; id: string; doc: unknown }[]).map(r => ({
      guildId: r.guild_id,
      id: r.id,
      event: EventRecordSchema.parse(r.doc ?? {}),
    }));
  }

  // ── writes ──
  /** Full-doc upsert of a guild's config. Validates, then replaces the whole row. */
  async saveGuildConfig(guildId: string, config: GuildConfig): Promise<void> {
    const doc = GuildConfigSchema.parse(config);
    const { error } = await this.supabase
      .from('catherine_guild_config')
      .upsert({ guild_id: guildId, doc }, { onConflict: 'guild_id' });
    if (error) throw new Error(error.message);
  }

  /**
   * Upsert an event. Matches SupabaseDataSource.upsertEvent: the stored doc is the
   * event WITH guild_id folded in, keyed on (guild_id, id).
   */
  async saveEvent(guildId: string, event: EventRecord): Promise<void> {
    const parsed = EventRecordSchema.parse({ ...event, guild_id: guildId });
    const { error } = await this.supabase
      .from('catherine_events')
      .upsert({ guild_id: guildId, id: parsed.id, doc: parsed }, { onConflict: 'guild_id,id' });
    if (error) throw new Error(error.message);
  }

  async deleteEvent(guildId: string, id: string): Promise<void> {
    const { error } = await this.supabase.from('catherine_events').delete().eq('guild_id', guildId).eq('id', id);
    if (error) throw new Error(error.message);
  }

  /**
   * Read a guild's current config doc (empty object if the row doesn't exist yet).
   * Used by seeding to merge rotation anchors without clobbering existing config.
   */
  async getGuildConfig(guildId: string): Promise<GuildConfig> {
    const { data, error } = await this.supabase
      .from('catherine_guild_config')
      .select('doc')
      .eq('guild_id', guildId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return GuildConfigSchema.parse((data as { doc?: unknown } | null)?.doc ?? {});
  }

  /**
   * Merge rotation anchors into a guild's config (additive — preserves every other
   * key and any existing anchors for other series). Seeding a rotating series needs
   * this so the bot's rollover knows which pool slot to rotate from each week.
   */
  async mergeRotationAnchors(guildId: string, anchors: Record<string, { date: string; idx: number }>): Promise<void> {
    if (Object.keys(anchors).length === 0) return;
    const config = await this.getGuildConfig(guildId);
    const merged: GuildConfig = {
      ...config,
      rotation: { anchors: { ...(config.rotation?.anchors ?? {}), ...anchors } },
    };
    await this.saveGuildConfig(guildId, merged);
  }

  /**
   * Set the guild's TMG cycle anchor (config.tmg.anchor). TMG — The Mightiest
   * Governor — is an every-other-week event the bot AUTO-SPAWNS from this anchor
   * (ensureTmgCycle), so "seeding TMG" is just setting the anchor date, not
   * creating a calendar row. Additive: preserves every other config key.
   */
  async setTmgAnchor(guildId: string, anchorDate: string): Promise<void> {
    const config = await this.getGuildConfig(guildId);
    await this.saveGuildConfig(guildId, { ...config, tmg: { anchor: anchorDate } });
  }

  /** Current TMG anchor for a guild (empty string if none set). */
  async getTmgAnchor(guildId: string): Promise<string> {
    const config = await this.getGuildConfig(guildId);
    return config.tmg?.anchor ?? '';
  }
}
