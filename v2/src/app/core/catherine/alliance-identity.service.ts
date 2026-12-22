import { Injectable, inject, signal } from '@angular/core';
import { SupabaseService } from '@core/services/supabase.service';
import { DashboardAuthService } from '@core/services/dashboard-auth.service';
import { ACCESS } from '@core/access/access.service';

/**
 * Resolves the logged-in user's ALLIANCE-ADMIN authority for per-alliance event
 * timings. The hierarchy: a user owns in-game Accounts (member_account, role
 * 'owner'); each Account sits in a dashboard_alliance at a rank (R1–R5); the
 * alliance maps to a Catherine guild-config key (dashboard_alliances.catherine_key,
 * e.g. 'WC1'). An ALLIANCE ADMIN = owns an R4/R5 account in that alliance.
 *
 * `editableKeys()` is the set of Catherine alliance keys the user may edit:
 *   • server_admin+ (ACCESS 'delete-event') → ALL keys (resolved lazily as needed;
 *     canEdit() short-circuits true for them),
 *   • otherwise → only the keys of alliances where they hold R4/R5.
 *
 * The RLS on catherine_alliance_timings enforces the same rule server-side; this
 * service is the client-side mirror that drives the UI (what to show/enable).
 */
@Injectable({ providedIn: 'root' })
export class AllianceIdentityService {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(DashboardAuthService);
  private readonly access = inject(ACCESS);

  /** Catherine alliance keys where the user holds R4/R5 (loaded on demand). */
  private readonly adminKeysSig = signal<string[]>([]);
  readonly adminKeys = this.adminKeysSig.asReadonly();
  private loadedForUid: string | null = null;

  /** True if the user is server_admin+ (may edit ANY alliance's timing). */
  isServerAdmin(): boolean {
    return this.access.can('delete-event');
  }

  /**
   * Load (and cache per-user) the alliance keys the signed-in user admins. Safe to
   * call repeatedly; re-queries only when the user changes. No-op when signed out.
   */
  async load(force = false): Promise<string[]> {
    const uid = this.auth.currentUser()?.id ?? null;
    if (!uid) {
      this.adminKeysSig.set([]);
      this.loadedForUid = null;
      return [];
    }
    if (this.loadedForUid === uid && !force) return this.adminKeysSig();
    const { data, error } = await this.supabase
      .from('member_account')
      .select('role, account:dashboard_accounts(rank, alliance:dashboard_alliances(catherine_key))')
      .eq('member_user_id', uid)
      .eq('role', 'owner');
    if (error) throw new Error(error.message);
    const keys = new Set<string>();
    for (const row of (data ?? []) as { account: unknown }[]) {
      const acc = (Array.isArray(row.account) ? row.account[0] : row.account) as
        | { rank?: string | null; alliance?: { catherine_key?: string | null } | { catherine_key?: string | null }[] }
        | undefined;
      if (!acc || (acc.rank !== 'R4' && acc.rank !== 'R5')) continue;
      const al = Array.isArray(acc.alliance) ? acc.alliance[0] : acc.alliance;
      const key = al?.catherine_key?.trim();
      if (key) keys.add(key);
    }
    this.adminKeysSig.set([...keys]);
    this.loadedForUid = uid;
    return this.adminKeysSig();
  }

  /** May the user edit this Catherine alliance key's timing? server_admin+ → any. */
  canEdit(allianceKey: string): boolean {
    return this.isServerAdmin() || this.adminKeysSig().includes(allianceKey);
  }
}
