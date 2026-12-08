import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';
import { DashboardAuthService } from '@core/services/dashboard-auth.service';
import {
  AccountSchema,
  AllianceSchema,
  MemberProfileSchema,
  NameChangeSchema,
  ProfileDetailsSchema,
  type Account,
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
 * Reads/writes the dashboard member + account tables (supabase/20-member-profiles.sql).
 * Mirrors the CatherineStore pattern: reads parse through zod; writes validate
 * then call Supabase; integrity-critical mutations (name change, server change,
 * first-visit init) go through SECURITY DEFINER RPCs that are the real authority
 * — the client validation here is UX. RLS gates every path server-side.
 *
 * MODEL: a Member (login) owns one-or-more Accounts via the member_account link.
 * Game data (in-game name + histories, server, alliance, rank) lives on the
 * ACCOUNT; human data (langs/country/tz/gender) lives on member_profiles. All
 * history methods are account-keyed.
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
  /** The signed-in member's human profile (or another user's, admin views). */
  async loadProfile(userId?: string): Promise<MemberProfile | null> {
    const id = userId ?? this.uid();
    const { data, error } = await this.supabase
      .from('member_profiles')
      .select('user_id, primary_lang, secondary_lang, country_origin, country_current, timezone, gender')
      .eq('user_id', id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? MemberProfileSchema.parse(data) : null;
  }

  /** The accounts a member OWNS, via the member_account link (role=owner). */
  async loadOwnedAccounts(userId?: string): Promise<Account[]> {
    const id = userId ?? this.uid();
    const { data, error } = await this.supabase
      .from('member_account')
      .select(
        'role, account:dashboard_accounts(id, in_game_name, server_number, alliance_id, alliance_other, rank, status)',
      )
      .eq('member_user_id', id)
      .eq('role', 'owner');
    if (error) throw new Error(error.message);
    // Supabase returns the embedded row under `account`; it may be an object or
    // (typing-wise) an array — normalize then parse.
    return ((data ?? []) as { account: unknown }[])
      .map(r => (Array.isArray(r.account) ? r.account[0] : r.account))
      .filter(Boolean)
      .map(a => AccountSchema.parse(a));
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

  async listNameHistory(accountId: string): Promise<NameHistoryRow[]> {
    const { data, error } = await this.supabase
      .from('member_name_history')
      .select('id, name, locked_until, created_at')
      .eq('account_id', accountId)
      .order('created_at', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as NameHistoryRow[];
  }

  async listServerHistory(accountId: string): Promise<IntervalHistoryRow[]> {
    return this.listIntervalHistory('member_server_history', accountId);
  }

  async listAllianceHistory(accountId: string): Promise<IntervalHistoryRow[]> {
    return this.listIntervalHistory('member_alliance_history', accountId);
  }

  private async listIntervalHistory(table: string, accountId: string): Promise<IntervalHistoryRow[]> {
    const { data, error } = await this.supabase
      .from(table)
      .select('id, value, status, effective_from, ended_at, note')
      .eq('account_id', accountId)
      .order('effective_from', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as IntervalHistoryRow[];
  }

  /** The OPEN (unresolved) pending alliance request for an account, if any. */
  async pendingAlliance(accountId: string): Promise<IntervalHistoryRow | null> {
    const rows = await this.listAllianceHistory(accountId);
    return rows.find(r => r.status === 'pending' && r.ended_at == null) ?? null;
  }

  // ── writes ──
  /** First-visit seed (idempotent): member row + one owned account + opening
   * confirmed server row. Returns the primary owned account id. */
  async ensureProfile(): Promise<string | null> {
    const { data, error } = await this.supabase.client.rpc('init_member_profile');
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return (d['account_id'] as string) ?? null;
  }

  /** Persist the plain, self-editable human fields. */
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

  /** Authoritative name change for an owned account (rules live in the RPC). */
  async changeName(accountId: string, name: string): Promise<NameChangeResult> {
    const pre = NameChangeSchema.safeParse({ name });
    if (!pre.success) return { success: false, error: 'invalid' };
    const { data, error } = await this.supabase.client.rpc('change_member_name', {
      p_account_id: accountId,
      p_name: pre.data.name,
    });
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

  /** File a PENDING alliance request on an owned account (no approval UI yet). */
  async requestAlliance(accountId: string, value: string | null, note?: string): Promise<void> {
    const { error } = await this.supabase.from('member_alliance_history').insert({
      account_id: accountId,
      value,
      status: 'pending',
      note: note?.trim() || null,
    });
    if (error) throw new Error(error.message);
  }

  /** Admin-only server change (RPC enforces super_admin + history closing). */
  async setServer(accountId: string, serverNumber: number): Promise<void> {
    const { data, error } = await this.supabase.client.rpc('set_member_server', {
      p_account_id: accountId,
      p_number: serverNumber,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    if (d['error']) throw new Error(`Server change rejected: ${String(d['error'])}`);
  }

  /**
   * Set an account's in-game rank (R1–R5, or null to clear). The RPC enforces the
   * promotion hierarchy (admin+ for R1–R3, server_admin+ for R4/R5) and the count
   * constraints (1 R5 / 8 R4 per alliance); a role recompute runs server-side.
   * Returns the RPC's structured result so the caller can surface the error code.
   */
  async assignRank(accountId: string, rank: string | null): Promise<{ success: boolean; error?: string }> {
    const { data, error } = await this.supabase.client.rpc('assign_account_rank', {
      p_account_id: accountId,
      p_rank: rank,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error'] ? { success: false, error: String(d['error']) } : { success: true };
  }

  /** Grant/clear a member's rank-independent role floor (entrustment / server_admin
   * / super_admin). RPC enforces who may set which tier. */
  async setEntrustedFloor(targetUid: string, floor: string | null): Promise<{ success: boolean; error?: string; effectiveRole?: string }> {
    const { data, error } = await this.supabase.client.rpc('set_entrusted_floor', {
      p_target_uid: targetUid,
      p_floor: floor,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error']
      ? { success: false, error: String(d['error']) }
      : { success: true, effectiveRole: d['effective_role'] as string };
  }
}
