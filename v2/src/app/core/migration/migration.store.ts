import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';
import {
  MigrationSchema,
  RecruitSchema,
  type Migration,
  type Recruit,
  type RecruitImportRow,
  type RecruitStatus,
  type Tier,
} from './migration.schema';

/**
 * Migration Recruitment store. Reads `migrations` + `migration_recruits` (RLS:
 * server_admin+ for live, admin+ for completed/archived) and writes via a mix of
 * RPCs (create/complete/import — server_admin+) and direct row writes under RLS
 * (recruit add/edit/group/status/delete, tier_config edit).
 */
@Injectable({ providedIn: 'root' })
export class MigrationStore {
  private readonly supabase = inject(SupabaseService);

  /** All migrations visible to the caller (live first, then newest completed). */
  async list(): Promise<Migration[]> {
    const { data, error } = await this.supabase
      .from('migrations')
      .select('id, name, status, tier_config, created_at, completed_at')
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return ((data ?? []) as unknown[]).map(r => MigrationSchema.parse(r));
  }

  async get(id: string): Promise<Migration | null> {
    const { data, error } = await this.supabase
      .from('migrations')
      .select('id, name, status, tier_config, created_at, completed_at')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? MigrationSchema.parse(data) : null;
  }

  async listRecruits(migrationId: string): Promise<Recruit[]> {
    const { data, error } = await this.supabase
      .from('migration_recruits')
      .select('id, migration_id, name, alliance, server_number, power, merit, projected_alliance, group_name, group_color, status, note, sort')
      .eq('migration_id', migrationId)
      .order('sort', { ascending: true })
      .order('name', { ascending: true });
    if (error) throw new Error(error.message);
    return ((data ?? []) as unknown[]).map(r => RecruitSchema.parse(r));
  }

  async create(name: string): Promise<{ success: boolean; error?: string; id?: string }> {
    const { data, error } = await this.supabase.client.rpc('migration_create', { p_name: name.trim() });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    if (d['error']) return { success: false, error: String(d['error']) };
    return { success: true, id: d['id'] as string };
  }

  async complete(id: string): Promise<{ success: boolean; error?: string }> {
    const { data, error } = await this.supabase.client.rpc('migration_complete', { p_id: id });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error'] ? { success: false, error: String(d['error']) } : { success: true };
  }

  /** Save the editable tier config (direct update under server_admin+ RLS). */
  async saveTierConfig(id: string, tiers: Tier[]): Promise<void> {
    const { error } = await this.supabase.from('migrations').update({ tier_config: tiers }).eq('id', id);
    if (error) throw new Error(error.message);
  }

  async addRecruit(migrationId: string, row: RecruitImportRow): Promise<void> {
    const { error } = await this.supabase.from('migration_recruits').insert({
      migration_id: migrationId,
      name: row.name.trim(),
      alliance: row.alliance ?? null,
      server_number: row.server_number ?? null,
      power: row.power ?? null,
      merit: row.merit ?? null,
      projected_alliance: row.projected_alliance ?? null,
      group_name: row.group_name ?? null,
      group_color: row.group_color ?? null,
      status: row.status ?? 'hopeful',
      note: row.note ?? null,
    });
    if (error) throw new Error(error.message);
  }

  async updateRecruit(id: string, patch: Partial<Omit<Recruit, 'id' | 'migration_id'>>): Promise<void> {
    const { error } = await this.supabase.from('migration_recruits').update(patch).eq('id', id);
    if (error) throw new Error(error.message);
  }

  async removeRecruits(ids: string[]): Promise<void> {
    if (!ids.length) return;
    const { error } = await this.supabase.from('migration_recruits').delete().in('id', ids);
    if (error) throw new Error(error.message);
  }

  /** Bulk-set a field on many recruits (group assign / status change). */
  async bulkUpdate(ids: string[], patch: Partial<Pick<Recruit, 'group_name' | 'group_color' | 'status'>>): Promise<void> {
    if (!ids.length) return;
    const { error } = await this.supabase.from('migration_recruits').update(patch).in('id', ids);
    if (error) throw new Error(error.message);
  }

  async import(
    migrationId: string,
    rows: RecruitImportRow[],
  ): Promise<{ success: boolean; error?: string; inserted?: number; updated?: number }> {
    if (!rows.length) return { success: true, inserted: 0, updated: 0 };
    const { data, error } = await this.supabase.client.rpc('migration_recruits_import', {
      p_migration_id: migrationId,
      p_rows: rows,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    if (d['error']) return { success: false, error: String(d['error']) };
    return { success: true, inserted: Number(d['inserted'] ?? 0), updated: Number(d['updated'] ?? 0) };
  }
}

export type { RecruitStatus };
