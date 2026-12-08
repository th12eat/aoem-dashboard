import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SupabaseService } from '@core/services/supabase.service';
import { ACCESS } from '@core/access/access.service';
import { MemberProfileStore } from '@core/member/member-profile.store';
import { RANKS } from '@core/member/member-profile.schema';
import type { Role } from '@core/access/access.model';

/** One roster row = a member's OWNED account, with its in-game rank + the member's
 * effective (derived) dashboard role. */
interface RosterRow {
  accountId: string;
  memberUserId: string;
  displayName: string | null;
  username: string | null;
  inGameName: string | null;
  allianceTag: string | null;
  rank: string | null;
  role: Role;
}

/**
 * Members (admin+) — the roster + rank editor. Each row is a member's owned
 * account; an admin sets its in-game RANK, and the member's dashboard role is
 * derived server-side (R3→strategist, R4/R5→admin; via the recompute trigger).
 * The promotion hierarchy + count limits (1 R5 / 8 R4 per alliance) live in the
 * assign_account_rank RPC — the dropdown disables R4/R5 for non-server_admins and
 * surfaces the RPC's structured errors. Reads are RLS-gated (admin+ reads all).
 */
@Component({
  selector: 'app-admin-members',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="am-back" routerLink="/admin">← Admin</a> · Members</div>
      <h1 class="kvk-title">MEMBERS</h1>
      <div class="kvk-subtitle">Roster &amp; ranks — set a rank; the dashboard role follows</div>
    </header>

    <main class="am">
      @if (loading()) {
        <p class="am-muted">Loading members…</p>
      } @else if (error()) {
        <p class="am-err">{{ error() }}</p>
      } @else if (rows().length === 0) {
        <p class="am-muted">No member accounts yet.</p>
      } @else {
        @if (msg()) { <p class="am-msg" [class.err]="msgErr()">{{ msg() }}</p> }
        <table class="am-tbl">
          <thead>
            <tr>
              <th>Member</th>
              <th>In-game name</th>
              <th>Alliance</th>
              <th>Rank</th>
              <th>Role</th>
            </tr>
          </thead>
          <tbody>
            @for (m of rows(); track m.accountId) {
              <tr>
                <td><a class="am-link" [routerLink]="['/profile', m.memberUserId]">{{ m.displayName ?? '—' }}</a><span class="am-user"> · {{ m.username ?? m.memberUserId.slice(0, 8) }}</span></td>
                <td>{{ m.inGameName ?? '—' }}</td>
                <td class="am-tag">{{ m.allianceTag ?? '—' }}</td>
                <td>
                  <select class="am-rank" [value]="m.rank ?? ''" (change)="changeRank(m, $any($event.target).value)" [disabled]="busyId() === m.accountId">
                    <option value="">—</option>
                    @for (r of ranks; track r) {
                      <option [value]="r" [disabled]="isRankDisabled(r)">{{ r }}</option>
                    }
                  </select>
                </td>
                <td><span class="am-role" [attr.data-r]="m.role">{{ m.role }}</span></td>
              </tr>
            }
          </tbody>
        </table>
        <p class="am-note">
          Rank drives the role: R1–R2 = member, R3 = strategist, R4/R5 = admin. Only a server admin can set
          R4/R5. Limits: one R5 and up to eight R4 per alliance. server_admin / super_admin are granted
          separately (not from rank).
        </p>
      }
    </main>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .am {
        max-width: var(--w-content);
        margin: 0 auto;
        padding: 16px 20px 48px;
      }
      .am-back {
        color: var(--text-muted);
        text-decoration: none;
      }
      .am-muted {
        color: var(--text-muted);
      }
      .am-err {
        color: var(--accent-red);
      }
      .am-msg {
        color: #22c55e;
      }
      .am-msg.err {
        color: var(--accent-red);
      }
      .am-tbl {
        width: 100%;
        border-collapse: collapse;
        font-size: var(--fs-body);
      }
      .am-tbl th {
        text-align: left;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
        padding: 6px 10px;
        border-bottom: 1px solid var(--border);
      }
      .am-tbl td {
        padding: 8px 10px;
        border-bottom: 1px solid var(--border);
      }
      .am-link {
        color: var(--text-primary);
        text-decoration: none;
        border-bottom: 1px dotted var(--text-muted);
      }
      .am-link:hover {
        color: var(--kvk-accent);
      }
      .am-user {
        color: var(--text-muted);
        font-variant-numeric: tabular-nums;
      }
      .am-tag {
        color: var(--text-secondary);
      }
      .am-rank {
        background: var(--bg-input, rgba(0, 0, 0, 0.2));
        border: 1px solid var(--border);
        border-radius: 6px;
        color: var(--text-primary);
        font: inherit;
        padding: 4px 8px;
      }
      .am-rank:disabled {
        opacity: 0.6;
      }
      .am-role {
        font-size: var(--fs-label);
        border: 1px solid var(--border);
        border-radius: 999px;
        padding: 2px 9px;
        text-transform: capitalize;
      }
      .am-role[data-r='super_admin'] {
        color: #f5b942;
        border-color: rgba(245, 185, 66, 0.5);
      }
      .am-role[data-r='server_admin'] {
        color: #f08a5d;
        border-color: rgba(240, 138, 93, 0.5);
      }
      .am-role[data-r='admin'] {
        color: #5b8def;
        border-color: var(--accent-blue-dim);
      }
      .am-note {
        margin-top: 16px;
        font-size: var(--fs-sub);
        color: var(--text-muted);
        line-height: 1.5;
      }
    `,
  ],
})
export class AdminMembersPage {
  private readonly supabase = inject(SupabaseService);
  private readonly store = inject(MemberProfileStore);
  private readonly access = inject(ACCESS);

  protected readonly ranks = RANKS;
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly busyId = signal<string | null>(null);
  protected readonly msg = signal<string | null>(null);
  protected readonly msgErr = signal(false);

  /** Only a server_admin+ may set R4/R5; the RPC enforces this too. */
  private readonly canSetTopRanks = computed(
    () => this.access.role() === 'server_admin' || this.access.role() === 'super_admin',
  );

  private readonly roster = signal<RosterRow[]>([]);
  protected readonly rows = computed(() =>
    [...this.roster()].sort(
      (a, b) => RANK_ORDER[b.role] - RANK_ORDER[a.role] || (a.displayName ?? '').localeCompare(b.displayName ?? ''),
    ),
  );

  constructor() {
    void this.load();
  }

  protected isRankDisabled(rank: string): boolean {
    return (rank === 'R4' || rank === 'R5') && !this.canSetTopRanks();
  }

  protected async changeRank(row: RosterRow, rank: string): Promise<void> {
    const next = rank || null;
    if (next === (row.rank ?? null)) return;
    this.busyId.set(row.accountId);
    this.msg.set(null);
    this.msgErr.set(false);
    try {
      const r = await this.store.assignRank(row.accountId, next);
      if (!r.success) {
        this.msgErr.set(true);
        this.msg.set(RANK_ERRORS[r.error ?? ''] ?? `Rank change failed: ${r.error}`);
        await this.load(); // reset the dropdown to the true value
      } else {
        this.msg.set('Rank updated.');
        await this.load(); // role recompute reflected in the badge
      }
    } catch (e) {
      this.msgErr.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Rank change failed.');
      await this.load();
    } finally {
      this.busyId.set(null);
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      // owned links → accounts (the roster is per owned account)
      const { data: links, error: linkErr } = await this.supabase
        .from('member_account')
        .select(
          'member_user_id, account:dashboard_accounts(id, in_game_name, alliance_id, rank)',
        )
        .eq('role', 'owner');
      if (linkErr) throw new Error(linkErr.message);

      const [accessMap, allianceMap, nameMap] = await Promise.all([
        this.loadRoles(),
        this.loadAllianceTags(),
        this.loadNames((links ?? []).map(l => (l as { member_user_id: string }).member_user_id)),
      ]);

      const rows: RosterRow[] = ((links ?? []) as {
        member_user_id: string;
        account: { id: string; in_game_name: string | null; alliance_id: string | null; rank: string | null } | { id: string; in_game_name: string | null; alliance_id: string | null; rank: string | null }[];
      }[])
        .map(l => {
          const a = Array.isArray(l.account) ? l.account[0] : l.account;
          if (!a) return null;
          return {
            accountId: a.id,
            memberUserId: l.member_user_id,
            displayName: nameMap.get(l.member_user_id)?.display_name ?? null,
            username: nameMap.get(l.member_user_id)?.username ?? null,
            inGameName: a.in_game_name,
            allianceTag: a.alliance_id ? (allianceMap.get(a.alliance_id) ?? a.alliance_id) : null,
            rank: a.rank,
            role: accessMap.get(l.member_user_id) ?? 'member',
          } satisfies RosterRow;
        })
        .filter((r): r is RosterRow => r !== null);

      this.roster.set(rows);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load members.');
    } finally {
      this.loading.set(false);
    }
  }

  private async loadRoles(): Promise<Map<string, Role>> {
    const { data } = await this.supabase.from('dashboard_access').select('user_id, role');
    const m = new Map<string, Role>();
    for (const r of (data ?? []) as { user_id: string; role: string }[]) m.set(r.user_id, (r.role as Role) ?? 'member');
    return m;
  }

  private async loadAllianceTags(): Promise<Map<string, string>> {
    const { data } = await this.supabase.from('dashboard_alliances').select('id, tag');
    const m = new Map<string, string>();
    for (const r of (data ?? []) as { id: string; tag: string }[]) m.set(r.id, r.tag);
    return m;
  }

  private async loadNames(ids: string[]): Promise<Map<string, { display_name: string | null; username: string | null }>> {
    const m = new Map<string, { display_name: string | null; username: string | null }>();
    const unique = [...new Set(ids)];
    if (!unique.length) return m;
    const { data } = await this.supabase.from('user_profiles').select('id, display_name, username').in('id', unique);
    for (const p of (data ?? []) as { id: string; display_name: string | null; username: string | null }[]) {
      m.set(p.id, { display_name: p.display_name, username: p.username });
    }
    return m;
  }
}

/** Sort order: highest tier first. */
const RANK_ORDER: Record<Role, number> = { super_admin: 4, server_admin: 3, admin: 2, strategist: 1, member: 0 };

/** Friendly messages for the assign_account_rank RPC's structured error codes. */
const RANK_ERRORS: Record<string, string> = {
  forbidden: "You don't have permission to assign ranks.",
  forbidden_r4: 'Only a server admin can assign R4.',
  forbidden_r5: 'Only a server admin can assign R5.',
  r5_exists: 'This alliance already has an R5. Demote the current R5 first.',
  r4_full: 'This alliance already has the maximum of 8 R4s.',
  invalid: 'Invalid rank.',
  not_found: 'That account no longer exists.',
};
