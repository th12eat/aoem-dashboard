import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';
import { DashboardAuthService } from '@core/services/dashboard-auth.service';
import {
  AccountSchema,
  AccountStatsSchema,
  AllianceSchema,
  MemberProfileSchema,
  NameChangeSchema,
  ProfileDetailsSchema,
  type Account,
  type AccountStats,
  type Alliance,
  type IntervalHistoryRow,
  type MemberProfile,
  type NameHistoryRow,
  type ProfileDetails,
} from './member-profile.schema';

/** A lightweight member for the transfer/copilot pickers. */
export interface MemberLite {
  userId: string;
  name: string;
}

/** A copilot link on an account (for the owner's manage list). */
export interface CopilotLink {
  memberUserId: string;
  name: string;
}

/** An account_transfers row, enriched for the profile inbox / admin queue. */
export interface TransferRequest {
  id: number;
  kind: 'copilot' | 'gift' | 'swap';
  accountId: string;
  accountName: string | null;
  /** The counterparty's account (swap only); null for copilot/gift. */
  counterAccountId: string | null;
  counterAccountName: string | null;
  initiator: string;
  initiatorName: string | null;
  counterparty: string;
  counterpartyName: string | null;
  status: string;
  createdAt: string;
}

/** An account the signed-in member doesn't own, for the swap-target picker. */
export interface AccountWithOwner {
  id: string;
  inGameName: string | null;
  serverNumber: number | null;
  ownerUserId: string;
  ownerName: string | null;
}

/** An orphaned (owner-less) account, for the profile "unclaimed" browse list. */
export interface OrphanAccount {
  id: string;
  inGameName: string | null;
  serverNumber: number | null;
  allianceOther: string | null;
}

/** An orphan-claim row, enriched for the member's own list / approvals queue. */
export interface OrphanClaim {
  id: number;
  claimant: string;
  claimantName: string | null;
  accountId: string;
  accountName: string | null;
  note: string | null;
  status: string;
  createdAt: string;
}

/** A pending account-creation request, enriched for the approvals page. */
export interface AccountRequest {
  id: number;
  requester: string;
  requesterName: string | null;
  inGameName: string;
  governorId: string;
  power: number;
  merit: number;
  serverNumber: number;
  screenshotPath: string | null;
  createdAt: string;
}

/** A pending server/alliance request, enriched for the approvals page. */
export interface PendingRequest {
  id: number;
  kind: 'server' | 'alliance';
  accountId: string;
  memberUserId: string | null;
  memberName: string | null;
  inGameName: string | null;
  value: string | null;
  note: string | null;
  createdAt: string;
}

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
      .select(
        'user_id, avatar_key, primary_lang, secondary_lang, primary_lang_other, secondary_lang_other, country_origin, country_current, timezone, gender',
      )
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
        'role, account:dashboard_accounts(id, in_game_name, server_number, alliance_id, alliance_other, rank, status, governor_id, power, merit, tc_level)',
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
      .select('id, server_number, tag, name, sort, is_active, color')
      .eq('is_active', true)
      .order('sort', { ascending: true });
    if (error) throw new Error(error.message);
    return ((data ?? []) as unknown[]).map(r => AllianceSchema.parse(r));
  }

  /** Set an alliance's display color (super_admin via the table's write RLS). */
  async setAllianceColor(allianceId: string, color: string | null): Promise<void> {
    const { error } = await this.supabase.from('dashboard_alliances').update({ color }).eq('id', allianceId);
    if (error) throw new Error(error.message);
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

  /** The OPEN pending server request for an account, if any. */
  async pendingServer(accountId: string): Promise<IntervalHistoryRow | null> {
    const rows = await this.listServerHistory(accountId);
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
        primary_lang_other: parsed.primary_lang_other ?? null,
        secondary_lang_other: parsed.secondary_lang_other ?? null,
        country_origin: parsed.country_origin ?? null,
        country_current: parsed.country_current ?? null,
        timezone: parsed.timezone ?? null,
        gender: parsed.gender,
      })
      .eq('user_id', this.uid());
    if (error) throw new Error(error.message);
  }

  /** Set the member's profile-picture key (preset:aN or url:...). */
  async setAvatar(key: string): Promise<void> {
    const { error } = await this.supabase.from('member_profiles').update({ avatar_key: key }).eq('user_id', this.uid());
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

  /** Request an alliance change on an owned account. Auto-applies if no admin
   * exists yet; otherwise files a pending request. Cross-guarded against an
   * existing open request (returns {error:'req_pending'}). */
  async requestAlliance(
    accountId: string,
    value: string | null,
    note?: string,
  ): Promise<{ success: boolean; error?: string; pending?: boolean }> {
    const { data, error } = await this.supabase.client.rpc('request_account_alliance', {
      p_account_id: accountId,
      p_value: value,
      p_note: note?.trim() || null,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error'] ? { success: false, error: String(d['error']) } : { success: true, pending: !!d['pending'] };
  }

  /** Request a server change on an owned account. Auto-applies if no server_admin
   * exists yet; otherwise files a pending request. Cross-guarded. */
  async requestServer(
    accountId: string,
    serverNumber: number,
  ): Promise<{ success: boolean; error?: string; pending?: boolean }> {
    const { data, error } = await this.supabase.client.rpc('request_account_server', {
      p_account_id: accountId,
      p_number: serverNumber,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error'] ? { success: false, error: String(d['error']) } : { success: true, pending: !!d['pending'] };
  }

  /** Admin-only server override (RPC enforces super_admin + history closing). */
  async setServer(accountId: string, serverNumber: number): Promise<void> {
    const { data, error } = await this.supabase.client.rpc('set_member_server', {
      p_account_id: accountId,
      p_number: serverNumber,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    if (d['error']) throw new Error(`Server change rejected: ${String(d['error'])}`);
  }

  /** Current total bytes in the account-proofs bucket (for the upload cap). */
  async accountProofsBytes(): Promise<number> {
    const { data, error } = await this.supabase.client.rpc('account_proofs_bytes');
    if (error) throw new Error(error.message);
    return typeof data === 'number' ? data : 0;
  }

  /**
   * File an additional-account creation request (reviewed by server_admin+). If no
   * server_admin exists yet it auto-creates. Returns the structured RPC result:
   * `{pending:true, requestId}` (queued) or `{pending:false, accountId}` (made).
   */
  async requestAccountCreation(fields: {
    inGameName: string;
    governorId: string;
    power: number;
    merit: number;
    serverNumber?: number;
    screenshotPath: string | null;
  }): Promise<{ success: boolean; error?: string; pending?: boolean; accountId?: string; requestId?: number }> {
    const { data, error } = await this.supabase.client.rpc('request_account_creation', {
      p_in_game_name: fields.inGameName.trim(),
      p_governor_id: fields.governorId.trim(),
      p_power: fields.power,
      p_merit: fields.merit,
      p_screenshot_path: fields.screenshotPath,
      p_server: fields.serverNumber ?? 8,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    if (d['error']) return { success: false, error: String(d['error']) };
    return {
      success: true,
      pending: !!d['pending'],
      accountId: d['account_id'] as string | undefined,
      requestId: d['request_id'] as number | undefined,
    };
  }

  /** Approve/deny an account-creation request (server_admin+). Returns the
   * screenshot path so the caller can delete the transient file afterward. */
  async resolveAccountRequest(
    requestId: number,
    approve: boolean,
  ): Promise<{ success: boolean; error?: string; screenshotPath?: string | null }> {
    const { data, error } = await this.supabase.client.rpc('resolve_account_request', {
      p_request_id: requestId,
      p_approve: approve,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    if (d['error']) return { success: false, error: String(d['error']) };
    return { success: true, screenshotPath: (d['screenshot_path'] as string | null) ?? null };
  }

  /** Pending account-creation requests, enriched with the requester's name. */
  async listAccountRequests(): Promise<AccountRequest[]> {
    const { data, error } = await this.supabase
      .from('account_requests')
      .select('id, requester, in_game_name, governor_id, power, merit, server_number, screenshot_path, created_at')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as {
      id: number;
      requester: string;
      in_game_name: string;
      governor_id: string;
      power: number;
      merit: number;
      server_number: number;
      screenshot_path: string | null;
      created_at: string;
    }[];
    const names = await this.namesFor([...new Set(rows.map(r => r.requester))]);
    return rows.map(r => ({
      id: r.id,
      requester: r.requester,
      requesterName: names.get(r.requester) ?? null,
      inGameName: r.in_game_name,
      governorId: r.governor_id,
      power: r.power,
      merit: r.merit,
      serverNumber: r.server_number,
      screenshotPath: r.screenshot_path,
      createdAt: r.created_at,
    }));
  }

  /** Save the self-editable account stat fields (direct UPDATE; guard allows it). */
  async updateAccountStats(accountId: string, patch: AccountStats): Promise<void> {
    const parsed = AccountStatsSchema.parse(patch);
    const { error } = await this.supabase
      .from('dashboard_accounts')
      .update({
        governor_id: parsed.governor_id ?? null,
        power: parsed.power ?? null,
        merit: parsed.merit ?? null,
        tc_level: parsed.tc_level ?? null,
      })
      .eq('id', accountId);
    if (error) throw new Error(error.message);
  }

  /** Orphan an owned account off the member's profile (preserves all history). */
  async orphanAccount(accountId: string): Promise<void> {
    const { data, error } = await this.supabase.client.rpc('orphan_account', { p_account_id: accountId });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    if (d['error']) throw new Error(String(d['error']));
  }

  /** PERMANENTLY delete an account (super_admin-only via RLS). Destroys history. */
  async deleteAccount(accountId: string): Promise<void> {
    const { error } = await this.supabase.from('dashboard_accounts').delete().eq('id', accountId);
    if (error) throw new Error(error.message);
  }

  /** Approve/deny a pending server or alliance request (admin+/server_admin+). */
  async resolveRequest(historyId: number, kind: 'server' | 'alliance', approve: boolean): Promise<{ success: boolean; error?: string }> {
    const { data, error } = await this.supabase.client.rpc('resolve_request', {
      p_history_id: historyId,
      p_kind: kind,
      p_approve: approve,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error'] ? { success: false, error: String(d['error']) } : { success: true };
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

  /** Set a member's dashboard ROLE directly (rank/role are fully decoupled). RPC
   * enforces authority: super_admin sets any tier, server_admin up to admin. */
  async setMemberRole(targetUid: string, role: string): Promise<{ success: boolean; error?: string }> {
    const { data, error } = await this.supabase.client.rpc('set_member_role', {
      p_target_uid: targetUid,
      p_role: role,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error'] ? { success: false, error: String(d['error']) } : { success: true };
  }

  /** Admin override: set an account's alliance directly (members-list roster
   * management — closes the open confirmed interval, no pending request). */
  async setAccountAlliance(accountId: string, alliance: string | null, other?: string): Promise<{ success: boolean; error?: string }> {
    const { data, error } = await this.supabase.client.rpc('set_account_alliance', {
      p_account_id: accountId,
      p_alliance: alliance,
      p_other: other?.trim() || null,
    });
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error'] ? { success: false, error: String(d['error']) } : { success: true };
  }

  /** All OPEN pending server + alliance requests, enriched with account + member
   * name, for the approvals page (admin+ RLS lets them read others' history). */
  async listPendingRequests(): Promise<PendingRequest[]> {
    const [servers, alliances] = await Promise.all([
      this.supabase
        .from('member_server_history')
        .select('id, account_id, value, note, created_at')
        .eq('status', 'pending')
        .is('ended_at', null),
      this.supabase
        .from('member_alliance_history')
        .select('id, account_id, value, note, created_at')
        .eq('status', 'pending')
        .is('ended_at', null),
    ]);
    if (servers.error) throw new Error(servers.error.message);
    if (alliances.error) throw new Error(alliances.error.message);

    const raw = [
      ...((servers.data ?? []) as RawReq[]).map(r => ({ ...r, kind: 'server' as const })),
      ...((alliances.data ?? []) as RawReq[]).map(r => ({ ...r, kind: 'alliance' as const })),
    ];
    const accountIds = [...new Set(raw.map(r => r.account_id))];
    const { ownerByAccount, ignByAccount } = await this.ownersFor(accountIds);
    const nameByUser = await this.namesFor([...new Set([...ownerByAccount.values()].filter(Boolean) as string[])]);

    return raw
      .map(r => {
        const owner = ownerByAccount.get(r.account_id) ?? null;
        return {
          id: r.id,
          kind: r.kind,
          accountId: r.account_id,
          memberUserId: owner,
          memberName: owner ? (nameByUser.get(owner) ?? null) : null,
          inGameName: ignByAccount.get(r.account_id) ?? null,
          value: r.value,
          note: r.note,
          createdAt: r.created_at,
        } satisfies PendingRequest;
      })
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  private async ownersFor(
    accountIds: string[],
  ): Promise<{ ownerByAccount: Map<string, string | null>; ignByAccount: Map<string, string | null> }> {
    const ownerByAccount = new Map<string, string | null>();
    const ignByAccount = new Map<string, string | null>();
    if (!accountIds.length) return { ownerByAccount, ignByAccount };
    const [links, accts] = await Promise.all([
      this.supabase.from('member_account').select('member_user_id, account_id').eq('role', 'owner').in('account_id', accountIds),
      this.supabase.from('dashboard_accounts').select('id, in_game_name').in('id', accountIds),
    ]);
    for (const l of (links.data ?? []) as { member_user_id: string; account_id: string }[]) {
      ownerByAccount.set(l.account_id, l.member_user_id);
    }
    for (const a of (accts.data ?? []) as { id: string; in_game_name: string | null }[]) {
      ignByAccount.set(a.id, a.in_game_name);
    }
    return { ownerByAccount, ignByAccount };
  }

  private async namesFor(userIds: string[]): Promise<Map<string, string>> {
    const m = new Map<string, string>();
    if (!userIds.length) return m;
    const { data } = await this.supabase.from('user_profiles').select('id, display_name, username').in('id', userIds);
    for (const p of (data ?? []) as { id: string; display_name: string | null; username: string | null }[]) {
      m.set(p.id, p.display_name ?? p.username ?? p.id.slice(0, 8));
    }
    return m;
  }

  // ── transfers / copilot (1e) ──
  /** Accounts the member CO-DRIVES (role=pilot), for a read view on the profile. */
  async loadPilotedAccounts(userId?: string): Promise<Account[]> {
    const id = userId ?? this.uid();
    const { data, error } = await this.supabase
      .from('member_account')
      .select('role, account:dashboard_accounts(id, in_game_name, server_number, alliance_id, alliance_other, rank, status, governor_id, power, merit, tc_level)')
      .eq('member_user_id', id)
      .eq('role', 'pilot');
    if (error) throw new Error(error.message);
    return ((data ?? []) as { account: unknown }[])
      .map(r => (Array.isArray(r.account) ? r.account[0] : r.account))
      .filter(Boolean)
      .map(a => AccountSchema.parse(a));
  }

  /** The copilots linked to an account (owner-facing manage list). */
  async listAccountCopilots(accountId: string): Promise<CopilotLink[]> {
    const { data, error } = await this.supabase
      .from('member_account')
      .select('member_user_id')
      .eq('account_id', accountId)
      .eq('role', 'pilot');
    if (error) throw new Error(error.message);
    const ids = (data ?? []).map(r => (r as { member_user_id: string }).member_user_id);
    const names = await this.namesFor(ids);
    return ids.map(uid => ({ memberUserId: uid, name: names.get(uid) ?? uid.slice(0, 8) }));
  }

  /** Lightweight member list for the copilot/transfer pickers (name → IGN fallback). */
  async listMembers(): Promise<MemberLite[]> {
    const { data, error } = await this.supabase.from('user_profiles').select('id, display_name, username');
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as { id: string; display_name: string | null; username: string | null }[];
    // best-effort IGN fallback for members with no display name
    const igns = await this.primaryIgns(rows.map(r => r.id));
    return rows
      .map(r => ({ userId: r.id, name: r.display_name?.trim() || igns.get(r.id) || r.username || r.id.slice(0, 8) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private async primaryIgns(userIds: string[]): Promise<Map<string, string>> {
    const m = new Map<string, string>();
    if (!userIds.length) return m;
    const { data } = await this.supabase
      .from('member_account')
      .select('member_user_id, account:dashboard_accounts(in_game_name)')
      .eq('role', 'owner')
      .in('member_user_id', userIds);
    for (const r of (data ?? []) as { member_user_id: string; account: { in_game_name: string | null } | { in_game_name: string | null }[] }[]) {
      if (m.has(r.member_user_id)) continue;
      const a = Array.isArray(r.account) ? r.account[0] : r.account;
      if (a?.in_game_name) m.set(r.member_user_id, a.in_game_name);
    }
    return m;
  }

  async inviteCopilot(accountId: string, memberId: string): Promise<{ success: boolean; error?: string }> {
    return this.rpcResult('invite_copilot', { p_account_id: accountId, p_member: memberId });
  }
  async removeCopilot(accountId: string, memberId: string): Promise<{ success: boolean; error?: string }> {
    return this.rpcResult('remove_copilot', { p_account_id: accountId, p_member: memberId });
  }
  async requestTransfer(accountId: string, memberId: string): Promise<{ success: boolean; error?: string }> {
    return this.rpcResult('request_transfer', { p_account_id: accountId, p_member: memberId });
  }
  async respondTransfer(requestId: number, accept: boolean): Promise<{ success: boolean; error?: string }> {
    return this.rpcResult('respond_transfer', { p_request_id: requestId, p_accept: accept });
  }
  async cancelTransfer(requestId: number): Promise<{ success: boolean; error?: string }> {
    return this.rpcResult('cancel_transfer', { p_request_id: requestId });
  }
  async resolveTransfer(requestId: number, approve: boolean): Promise<{ success: boolean; error?: string }> {
    return this.rpcResult('resolve_transfer', { p_request_id: requestId, p_approve: approve });
  }
  async assignOrphan(accountId: string, memberId: string): Promise<{ success: boolean; error?: string }> {
    return this.rpcResult('assign_orphan', { p_account_id: accountId, p_member: memberId });
  }

  // ── swap + orphan-claim (1g) ──
  /** Offer to trade MY account for someone else's (owner looked up server-side). */
  async requestSwap(myAccountId: string, theirAccountId: string): Promise<{ success: boolean; error?: string }> {
    return this.rpcResult('request_swap', { p_my_account: myAccountId, p_their_account: theirAccountId });
  }

  /** Accounts owned by OTHER members — the swap-target picker list (active only). */
  async listAccountsWithOwner(): Promise<AccountWithOwner[]> {
    const me = this.uid();
    const { data, error } = await this.supabase
      .from('member_account')
      .select('member_user_id, account:dashboard_accounts(id, in_game_name, server_number, status)')
      .eq('role', 'owner');
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as {
      member_user_id: string;
      account: { id: string; in_game_name: string | null; server_number: number | null; status: string } | { id: string; in_game_name: string | null; server_number: number | null; status: string }[];
    }[];
    const flat = rows
      .map(r => ({ ownerUserId: r.member_user_id, account: Array.isArray(r.account) ? r.account[0] : r.account }))
      .filter(r => r.account && r.ownerUserId !== me && r.account.status === 'active');
    const names = await this.namesFor([...new Set(flat.map(r => r.ownerUserId))]);
    return flat
      .map(r => ({
        id: r.account.id,
        inGameName: r.account.in_game_name,
        serverNumber: r.account.server_number,
        ownerUserId: r.ownerUserId,
        ownerName: names.get(r.ownerUserId) ?? null,
      }))
      .sort((a, b) => (a.inGameName ?? '').localeCompare(b.inGameName ?? ''));
  }

  /** Orphaned (owner-less) accounts a member can claim (RLS allows signed-in read). */
  async listOrphanAccounts(): Promise<OrphanAccount[]> {
    const { data, error } = await this.supabase
      .from('dashboard_accounts')
      .select('id, in_game_name, server_number, alliance_other')
      .eq('status', 'orphaned')
      .order('in_game_name', { ascending: true });
    if (error) throw new Error(error.message);
    return ((data ?? []) as { id: string; in_game_name: string | null; server_number: number | null; alliance_other: string | null }[]).map(a => ({
      id: a.id,
      inGameName: a.in_game_name,
      serverNumber: a.server_number,
      allianceOther: a.alliance_other,
    }));
  }

  /** File a claim on an orphaned account (optional note; server_admin+ resolves). */
  async requestOrphanClaim(accountId: string, note?: string): Promise<{ success: boolean; error?: string }> {
    return this.rpcResult('request_orphan_claim', { p_account_id: accountId, p_note: note?.trim() || null });
  }

  /** Approve/deny an orphan claim (server_admin+). */
  async resolveOrphanClaim(claimId: number, approve: boolean): Promise<{ success: boolean; error?: string }> {
    return this.rpcResult('resolve_orphan_claim', { p_claim_id: claimId, p_approve: approve });
  }

  /** The signed-in member's OWN pending orphan claims (to show status). */
  async listMyOrphanClaims(): Promise<OrphanClaim[]> {
    const { data, error } = await this.supabase
      .from('orphan_claims')
      .select('id, claimant, account_id, note, status, created_at')
      .eq('claimant', this.uid())
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    return this.enrichClaims(data, error);
  }

  /** All PENDING orphan claims, enriched, for the approvals queue (server_admin+). */
  async listOrphanClaims(): Promise<OrphanClaim[]> {
    const { data, error } = await this.supabase
      .from('orphan_claims')
      .select('id, claimant, account_id, note, status, created_at')
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    return this.enrichClaims(data, error);
  }

  private async enrichClaims(data: unknown, error: { message: string } | null): Promise<OrphanClaim[]> {
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as {
      id: number; claimant: string; account_id: string; note: string | null; status: string; created_at: string;
    }[];
    const names = await this.namesFor([...new Set(rows.map(r => r.claimant))]);
    const igns = await this.ignsForAccounts([...new Set(rows.map(r => r.account_id))]);
    return rows.map(r => ({
      id: r.id,
      claimant: r.claimant,
      claimantName: names.get(r.claimant) ?? null,
      accountId: r.account_id,
      accountName: igns.get(r.account_id) ?? null,
      note: r.note,
      status: r.status,
      createdAt: r.created_at,
    }));
  }

  /** Transfers awaiting the SIGNED-IN member's acceptance (profile inbox). */
  async listIncomingTransfers(): Promise<TransferRequest[]> {
    const { data, error } = await this.supabase
      .from('account_transfers')
      .select('id, kind, account_id, counter_account_id, initiator, counterparty, status, created_at')
      .eq('counterparty', this.uid())
      .eq('status', 'pending_counterparty')
      .order('created_at', { ascending: true });
    return this.enrichTransfers(data, error);
  }
  /** The signed-in member's OPEN outgoing transfers/invites (to show + cancel). */
  async listOutgoingTransfers(): Promise<TransferRequest[]> {
    const { data, error } = await this.supabase
      .from('account_transfers')
      .select('id, kind, account_id, counter_account_id, initiator, counterparty, status, created_at')
      .eq('initiator', this.uid())
      .in('status', ['pending_counterparty', 'pending_admin'])
      .order('created_at', { ascending: true });
    return this.enrichTransfers(data, error);
  }

  /** Gifts + swaps awaiting the ADMIN gate (approvals queue). */
  async listPendingTransfers(): Promise<TransferRequest[]> {
    const { data, error } = await this.supabase
      .from('account_transfers')
      .select('id, kind, account_id, counter_account_id, initiator, counterparty, status, created_at')
      .eq('status', 'pending_admin')
      .order('created_at', { ascending: true });
    return this.enrichTransfers(data, error);
  }

  private async enrichTransfers(data: unknown, error: { message: string } | null): Promise<TransferRequest[]> {
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as {
      id: number; kind: 'copilot' | 'gift' | 'swap'; account_id: string; counter_account_id: string | null;
      initiator: string; counterparty: string; status: string; created_at: string;
    }[];
    const names = await this.namesFor([...new Set(rows.flatMap(r => [r.initiator, r.counterparty]))]);
    const igns = await this.ignsForAccounts([
      ...new Set(rows.flatMap(r => [r.account_id, r.counter_account_id]).filter(Boolean) as string[]),
    ]);
    return rows.map(r => ({
      id: r.id,
      kind: r.kind,
      accountId: r.account_id,
      accountName: igns.get(r.account_id) ?? null,
      counterAccountId: r.counter_account_id,
      counterAccountName: r.counter_account_id ? (igns.get(r.counter_account_id) ?? null) : null,
      initiator: r.initiator,
      initiatorName: names.get(r.initiator) ?? null,
      counterparty: r.counterparty,
      counterpartyName: names.get(r.counterparty) ?? null,
      status: r.status,
      createdAt: r.created_at,
    }));
  }

  private async ignsForAccounts(accountIds: string[]): Promise<Map<string, string>> {
    const m = new Map<string, string>();
    if (!accountIds.length) return m;
    const { data } = await this.supabase.from('dashboard_accounts').select('id, in_game_name').in('id', accountIds);
    for (const a of (data ?? []) as { id: string; in_game_name: string | null }[]) {
      if (a.in_game_name) m.set(a.id, a.in_game_name);
    }
    return m;
  }

  /** Generic RPC → {success|error} wrapper (shared by the transfer actions). */
  private async rpcResult(fn: string, args: Record<string, unknown>): Promise<{ success: boolean; error?: string }> {
    const { data, error } = await this.supabase.client.rpc(fn, args);
    if (error) throw new Error(error.message);
    const d = (data ?? {}) as Record<string, unknown>;
    return d['error'] ? { success: false, error: String(d['error']) } : { success: true };
  }
}

/** Shape of a raw pending-history row before enrichment. */
interface RawReq {
  id: number;
  account_id: string;
  value: string | null;
  note: string | null;
  created_at: string;
}
