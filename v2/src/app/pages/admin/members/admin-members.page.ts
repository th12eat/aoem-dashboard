import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SupabaseService } from '@core/services/supabase.service';
import type { Role } from '@core/access/access.model';

interface MemberRow {
  userId: string;
  role: Role;
  note: string | null;
  displayName: string | null;
  username: string | null;
}

/**
 * Members (super_admin) — a read-only roster of everyone with a dashboard_access
 * grant, enriched with their user_profiles name where readable. Role editing and
 * per-member profiles come next; this first cut surfaces WHO has access at WHAT
 * tier so the owner can audit it. Reads are RLS-gated: SQL 19 lets a super_admin
 * read every dashboard_access row (the "developer reads all" policy now includes
 * super_admin).
 */
@Component({
  selector: 'app-admin-members',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="am-back" routerLink="/admin">← Admin</a> · Members</div>
      <h1 class="kvk-title">MEMBERS</h1>
      <div class="kvk-subtitle">Who has dashboard access, and at what tier</div>
    </header>

    <main class="am">
      @if (loading()) {
        <p class="am-muted">Loading members…</p>
      } @else if (error()) {
        <p class="am-err">{{ error() }}</p>
      } @else if (rows().length === 0) {
        <p class="am-muted">No access grants yet.</p>
      } @else {
        <table class="am-tbl">
          <thead>
            <tr>
              <th>Member</th>
              <th>Username</th>
              <th>Role</th>
            </tr>
          </thead>
          <tbody>
            @for (m of rows(); track m.userId) {
              <tr>
                <td>{{ m.displayName ?? '—' }}</td>
                <td class="am-user">{{ m.username ?? m.userId.slice(0, 8) }}</td>
                <td><span class="am-role" [attr.data-r]="m.role">{{ m.role }}</span></td>
              </tr>
            }
          </tbody>
        </table>
        <p class="am-note">
          Role editing &amp; member profiles are coming. Grants are set in <code>dashboard_access</code>;
          tiers: member · strategist · developer · super_admin.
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
      .am-user {
        color: var(--text-secondary);
        font-variant-numeric: tabular-nums;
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
      .am-role[data-r='developer'] {
        color: #5b8def;
        border-color: var(--accent-blue-dim);
      }
      .am-note {
        margin-top: 16px;
        font-size: var(--fs-sub);
        color: var(--text-muted);
      }
    `,
  ],
})
export class AdminMembersPage {
  private readonly supabase = inject(SupabaseService);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  private readonly grants = signal<MemberRow[]>([]);
  protected readonly rows = computed(() =>
    [...this.grants()].sort((a, b) => RANK[b.role] - RANK[a.role] || (a.displayName ?? '').localeCompare(b.displayName ?? '')),
  );

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      const { data: access, error: accErr } = await this.supabase
        .from('dashboard_access')
        .select('user_id, role, note');
      if (accErr) throw new Error(accErr.message);

      const grants = (access ?? []) as { user_id: string; role: string; note: string | null }[];

      // Best-effort name enrichment: user_profiles RLS may limit which rows are
      // readable, so a missing profile just shows the uid prefix — never fatal.
      const ids = grants.map(g => g.user_id);
      const names = new Map<string, { display_name: string | null; username: string | null }>();
      if (ids.length) {
        const { data: profiles } = await this.supabase
          .from('user_profiles')
          .select('id, display_name, username')
          .in('id', ids);
        for (const p of (profiles ?? []) as { id: string; display_name: string | null; username: string | null }[]) {
          names.set(p.id, { display_name: p.display_name, username: p.username });
        }
      }

      this.grants.set(
        grants.map(g => ({
          userId: g.user_id,
          role: (g.role as Role) ?? 'member',
          note: g.note,
          displayName: names.get(g.user_id)?.display_name ?? null,
          username: names.get(g.user_id)?.username ?? null,
        })),
      );
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load members.');
    } finally {
      this.loading.set(false);
    }
  }
}

/** Sort order: highest tier first. */
const RANK: Record<Role, number> = { super_admin: 3, developer: 2, strategist: 1, member: 0 };
