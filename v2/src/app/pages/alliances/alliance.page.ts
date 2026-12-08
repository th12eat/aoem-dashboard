import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { SupabaseService } from '@core/services/supabase.service';
import { ACCESS } from '@core/access/access.service';
import { PageTitleService } from '@core/services/page-title.service';
import { AccountSchema, type Account } from '@core/member/member-profile.schema';
import { groupByRank, R4_SLOTS, type AllianceHierarchy, type HierarchyNode, type OwnerLookup } from './alliance-hierarchy';

/**
 * Per-alliance page — the leadership hierarchy (R5 → up to 8 R4 → R3). Read-only;
 * a general-nav destination any signed-in member can view. Each filled node shows
 * the account's in-game name + owning member; for admin+ viewers the node links to
 * that member's profile (the /profile/:userId route is admin+-gated, so members
 * see static nodes). R1/R2/unranked roll into a "+N more members" tail. Standalone
 * and growable — alliance info/features land here later.
 */
@Component({
  selector: 'app-alliance',
  imports: [RouterLink, NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="al-back" routerLink="/alliances">← Alliances</a></div>
      <h1 class="kvk-title">{{ allianceName() || 'ALLIANCE' }}</h1>
      <div class="kvk-subtitle">{{ allianceTag() }} · leadership hierarchy</div>
    </header>

    <main class="al">
      @if (loading()) {
        <p class="al-muted">Loading…</p>
      } @else if (error()) {
        <p class="al-err">{{ error() }}</p>
      } @else if (!found()) {
        <p class="al-muted">That alliance doesn't exist.</p>
      } @else {
        <!-- R5 -->
        <div class="al-row al-row-r5">
          @if (h().r5; as n) {
            <ng-container [ngTemplateOutlet]="node" [ngTemplateOutletContext]="{ $implicit: n }" />
          } @else {
            <div class="al-node al-ph"><span class="al-ph-rank">R5</span><span class="al-ph-txt">unassigned</span></div>
          }
        </div>
        <div class="al-connector"></div>

        <!-- R4 (padded to 8 with placeholders) -->
        <div class="al-rank-label">R4 · {{ h().r4.length }}/{{ r4Slots }}</div>
        <div class="al-row al-row-wrap">
          @for (n of h().r4; track n.accountId) {
            <ng-container [ngTemplateOutlet]="node" [ngTemplateOutletContext]="{ $implicit: n }" />
          }
          @for (p of r4Placeholders(); track p) {
            <div class="al-node al-ph"><span class="al-ph-rank">R4</span><span class="al-ph-txt">open</span></div>
          }
        </div>

        <!-- R3 (unlimited) -->
        <div class="al-rank-label">R3 · {{ h().r3.length }}</div>
        <div class="al-row al-row-wrap">
          @if (h().r3.length === 0) {
            <div class="al-node al-ph"><span class="al-ph-rank">R3</span><span class="al-ph-txt">none yet</span></div>
          }
          @for (n of h().r3; track n.accountId) {
            <ng-container [ngTemplateOutlet]="node" [ngTemplateOutletContext]="{ $implicit: n }" />
          }
        </div>

        @if (h().otherCount > 0) {
          <p class="al-more">+{{ h().otherCount }} more member{{ h().otherCount === 1 ? '' : 's' }} (R1–R2)</p>
        }
      }
    </main>

    <!-- node template: a link for admin+ (when an owner exists), else static -->
    <ng-template #node let-n>
      @if (canLink() && n.ownerUid) {
        <a class="al-node al-link" [routerLink]="['/profile', n.ownerUid]">
          <span class="al-node-rank" [attr.data-r]="n.rank">{{ n.rank }}</span>
          <span class="al-node-ign">{{ n.inGameName }}</span>
          <span class="al-node-owner">{{ n.ownerName ?? '—' }}</span>
        </a>
      } @else {
        <div class="al-node">
          <span class="al-node-rank" [attr.data-r]="n.rank">{{ n.rank }}</span>
          <span class="al-node-ign">{{ n.inGameName }}</span>
          <span class="al-node-owner">{{ n.ownerName ?? (n.ownerUid ? '—' : 'no login') }}</span>
        </div>
      }
    </ng-template>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .al {
        max-width: var(--w-content);
        margin: 0 auto;
        padding: 8px 20px 48px;
      }
      .al-back {
        color: var(--text-muted);
        text-decoration: none;
      }
      .al-muted {
        color: var(--text-muted);
      }
      .al-err {
        color: var(--accent-red);
      }
      .al-row {
        display: flex;
        justify-content: center;
        gap: 12px;
      }
      .al-row-wrap {
        flex-wrap: wrap;
      }
      .al-connector {
        width: 2px;
        height: 20px;
        background: var(--border);
        margin: 6px auto;
      }
      .al-rank-label {
        text-align: center;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.08em;
        color: var(--text-muted);
        margin: 16px 0 8px;
      }
      .al-node {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 2px;
        min-width: 120px;
        padding: 10px 12px;
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 10px;
        text-decoration: none;
      }
      .al-link {
        cursor: pointer;
        transition:
          transform 0.1s,
          border-color 0.1s;
      }
      .al-link:hover {
        transform: translateY(-2px);
        border-color: var(--kvk-accent);
      }
      .al-node-rank {
        font-size: var(--fs-micro);
        font-weight: 700;
        letter-spacing: 0.05em;
        border: 1px solid var(--border);
        border-radius: 999px;
        padding: 0 7px;
        color: var(--text-muted);
      }
      .al-node-rank[data-r='R5'] {
        color: #f5b942;
        border-color: rgba(245, 185, 66, 0.5);
      }
      .al-node-rank[data-r='R4'] {
        color: #f08a5d;
        border-color: rgba(240, 138, 93, 0.5);
      }
      .al-node-rank[data-r='R3'] {
        color: #5b8def;
        border-color: var(--accent-blue-dim);
      }
      .al-node-ign {
        font-weight: 700;
        color: var(--text-primary);
      }
      .al-node-owner {
        font-size: var(--fs-micro);
        color: var(--text-muted);
      }
      .al-ph {
        border-style: dashed;
        opacity: 0.6;
      }
      .al-ph-rank {
        font-size: var(--fs-micro);
        font-weight: 700;
        color: var(--text-muted);
      }
      .al-ph-txt {
        font-size: var(--fs-micro);
        color: var(--text-muted);
      }
      .al-more {
        text-align: center;
        margin-top: 20px;
        color: var(--text-secondary);
        font-size: var(--fs-label);
      }
    `,
  ],
})
export class AlliancePage {
  private readonly supabase = inject(SupabaseService);
  private readonly access = inject(ACCESS);
  private readonly route = inject(ActivatedRoute);
  private readonly pageTitle = inject(PageTitleService);

  protected readonly r4Slots = R4_SLOTS;
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly found = signal(true);
  protected readonly allianceName = signal<string>('');
  protected readonly allianceTag = signal<string>('');
  protected readonly h = signal<AllianceHierarchy>({ r5: null, r4: [], r3: [], otherCount: 0 });

  /** Nodes link to a profile only for admin+ (the /profile/:userId route is gated). */
  protected readonly canLink = computed(() => this.access.can('manage-members'));
  /** Empty R4 slots to render as placeholders, up to the cap. */
  protected readonly r4Placeholders = computed(() => {
    const n = Math.max(0, R4_SLOTS - this.h().r4.length);
    return Array.from({ length: n }, (_, i) => i);
  });

  constructor() {
    this.pageTitle.setTheme('generic');
    void this.load();
  }

  private async load(): Promise<void> {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.found.set(false);
      this.loading.set(false);
      return;
    }
    try {
      // alliance row
      const { data: al, error: alErr } = await this.supabase
        .from('dashboard_alliances')
        .select('id, tag, name')
        .eq('id', id)
        .maybeSingle();
      if (alErr) throw new Error(alErr.message);
      if (!al) {
        this.found.set(false);
        return;
      }
      const alliance = al as { id: string; tag: string; name: string };
      this.allianceName.set(alliance.name);
      this.allianceTag.set(alliance.tag);
      this.pageTitle.set(alliance.name);

      // accounts in this alliance (exclude orphaned — detached from the org)
      const { data: accRows, error: accErr } = await this.supabase
        .from('dashboard_accounts')
        .select('id, in_game_name, server_number, alliance_id, rank, status')
        .eq('alliance_id', id)
        .neq('status', 'orphaned');
      if (accErr) throw new Error(accErr.message);
      const accounts = ((accRows ?? []) as unknown[]).map(r => AccountSchema.parse(r)) as Account[];

      const owners = await this.resolveOwners(accounts.map(a => a.id));
      this.h.set(groupByRank(accounts, owners));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load the alliance.');
    } finally {
      this.loading.set(false);
    }
  }

  /** Map each account → its owner uid + display name (best-effort; mirrors
   * admin-members' loadNames). Accounts with no owner link (pilots/opponents)
   * resolve to null. */
  private async resolveOwners(accountIds: string[]): Promise<OwnerLookup> {
    const uidByAccount = new Map<string, string>();
    const nameByUid = new Map<string, string>();
    if (accountIds.length) {
      const { data: links } = await this.supabase
        .from('member_account')
        .select('member_user_id, account_id')
        .eq('role', 'owner')
        .in('account_id', accountIds);
      for (const l of (links ?? []) as { member_user_id: string; account_id: string }[]) {
        uidByAccount.set(l.account_id, l.member_user_id);
      }
      const uids = [...new Set(uidByAccount.values())];
      if (uids.length) {
        const { data: profiles } = await this.supabase
          .from('user_profiles')
          .select('id, display_name, username')
          .in('id', uids);
        for (const p of (profiles ?? []) as { id: string; display_name: string | null; username: string | null }[]) {
          nameByUid.set(p.id, p.display_name ?? p.username ?? p.id.slice(0, 8));
        }
      }
    }
    return {
      ownerUid: (accountId: string) => uidByAccount.get(accountId) ?? null,
      ownerName: (accountId: string) => {
        const uid = uidByAccount.get(accountId);
        return uid ? (nameByUid.get(uid) ?? null) : null;
      },
    };
  }
}

/** Re-export so the template's ngTemplateOutlet typing stays happy if referenced. */
export type { HierarchyNode };
