import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';
import { DashboardAuthService } from '@core/services/dashboard-auth.service';
import {
  AllianceSchema,
  MemberProfileSchema,
  NameChangeSchema,
  ProfileDetailsSchema,
  type Alliance,
  type IntervalHistoryRow,
  type MemberProfile,
  type NameHistoryRow,
  type ProfileDetails,
} from './member-profile.schema';

/** Result of a name-change RPC call. */
export interface NameChangeResult {
  success: boolean;
  error?: 'invalid' | 'rate_limited' | string;
  name?: string;
  lockedUntil?: string;
  remainingToday?: number;
}

/**
 * Reads/writes the dashboard member-profile tables (supabase/20-member-profiles.sql).
 * Mirrors the CatherineStore pattern: reads parse through zod; writes validate
 * then call Supabase; integrity-critical mutations (name change, server change,
 * first-visit init) go through SECURITY DEFINER RPCs that are the real authority
 * — the client validation here is UX. RLS gates every path server-side.
 */
@Injectable({ providedIn: 'root' })
export class MemberProfileStore {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(DashboardAuthService);

  private uid(): string {
    const id = this.auth.getUserId();
    if (!id) throw new Error('Not signed in.');
    return id;
  }

  // ── reads ──
  /** The current user's profile (or another user's, admin views). Null if none. */
  async loadProfile(userId?: string): Promise<MemberProfile | null> {
    const id = userId ?? this.uid();
    const { data, error } = await this.supabase
      .from('member_profiles')
      .select(
        'user_id, in_game_name, server_prefix, server_number, alliance_id, alliance_other, primary_lang, secondary_lang, country_origin, country_current, timezone, gender',
      )
      .eq('user_id', id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? MemberProfileSchema.parse(data) : null;
  }

  /** The active alliances for the alliance picker, sorted. */
  async listAlliances(): Promise<Alliance[]> {
    const { data, error } = await this.supabase
      .from('dashboard_alliances')
      .select('id, server_number, tag, name, sort, is_active')
      .eq('is_active', true)
      .order('sort', { ascending: true });
    if (error) throw new Error(error.message);
    return ((data ?? []) as unknown[]).map(r => AllianceSchema.parse(r));
  }

  async listNameHistory(userId?: string): Promise<NameHistoryRow[]> {
    const id = userId ?? this.uid();
    const { data, error } = await this.supabase
      .from('member_name_history')
      .select('id, name, locked_until, created_at')
      .eq('user_id', id)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as NameHistoryRow[];
  }

  async listServerHistory(userId?: string): Promise<IntervalHistoryRow[]> {
    return this.listIntervalHistory('member_server_history', userId);
  }

  async listAllianceHistory(userId?: string): Promise<IntervalHistoryRow[]> {
    return this.listIntervalHistory('member_alliance_history', userId);
  }

  private async listIntervalHistory(table: string, userId?: string): Promise<IntervalHistoryRow[]> {
    const id = userId ?? this.uid();
    const { data, error } = await this.supabase
      .from(table)
      .select('id, value, status, effective_from, ended_at, note')
      .eq('user_id', id)
      .order('effective_from', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as IntervalHistoryRow[];
  }

  /** True if the user has an OPEN (unresolved) pending alliance request. */
  async pendingAlliance(userId?: string): Promise<IntervalHistoryRow | null> {
    const rows = await this.listAllianceHistory(userId);
    return rows.find(r => r.status === 'pending' && r.ended_at == null) ?? null;
  }

  // ── writes ──
  /** First-visit seed (idempotent): profile row + opening confirmed server row. */
  async ensureProfile(): Promise<void> {
    const { error } = await this.supabase.client.rpc('init_member_profile');
    if (error) throw new Error(error.message);
  }

  /** Persist the plain, self-editable fields (never name/server/alliance). */
  async saveDetails(patch: ProfileDetails): Promise<void> {
    const parsed = ProfileDetailsSchema.parse(patch);
    const { error } = await this.supabase
      .from('member_profiles')
      .update({
        primary_lang: parsed.primary_lang ?? null,
        secondary_lang: parsed.secondary_lang ?? null,
        country_origin: parsed.country_origin ?? null,
        country_current: parsed.country_current ?? null,
        timezone: parsed.timezone ?? null,
        gender: parsed.gender,
      })
      .eq('user_id', this.uid());
    if (error) throw new Error(error.message);
  }

  /** Authoritative name change (1hr lock / rate limit / 25-cap live in the RPC). */
  async changeName(name: string): Promise<NameChangeResult> {
    const pre = NameChangeSchema.safeParse({ name });
    if (!pre.success) return { success: false, error: 'invalid' };
    const { data, error } = await this.supabase.client.rpc('change_member_name', { p_name: pre.data.name });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    if (d['error']) return { success: false, error: String(d['error']) };
    return {
      success: true,
      name: d['name'] as string,
      lockedUntil: d['locked_until'] as string,
      remainingToday: d['remaining_today'] as number,
    };
  }

  /** File a PENDING alliance request (self-insert; no approval UI in phase 1). */
  async requestAlliance(value: string | null, note?: string): Promise<void> {
    const { error } = await this.supabase.from('member_alliance_history').insert({
      user_id: this.uid(),
      value,
      status: 'pending',
      note: note?.trim() || null,
    });
    if (error) throw new Error(error.message);
  }

  /** Admin-only server change (RPC enforces super_admin + history closing). */
  async setServer(userId: string, prefix: string, serverNumber: number): Promise<void> {
    const { data, error } = await this.supabase.client.rpc('set_member_server', {
      p_user_id: userId,
      p_prefix: prefix,
      p_number: serverNumber,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    if (d['error']) throw new Error(`Server change rejected: ${String(d['error'])}`);
  }
}
