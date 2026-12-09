import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SupabaseService } from '@core/services/supabase.service';
import { ACCESS } from '@core/access/access.service';
import { MemberProfileStore, type AdminAccountRow, type MemberLite } from '@core/member/member-profile.store';
import {
  RANKS,
  ALLIANCE_NONE_VALUE,
  ALLIANCE_OTHER,
  allianceSelectionToStored,
  allianceStoredToSelection,
  type Alliance,
} from '@core/member/member-profile.schema';
import { MemberPickerComponent } from '@shared/components/member-picker/member-picker.component';
import { AccountPickerComponent } from '@shared/components/account-picker/account-picker.component';
import type { Role } from '@core/access/access.model';

/** An orphaned account (no owner) — server_admin+ can reassign it. */
interface OrphanRow {
  accountId: string;
  inGameName: string | null;
  serverNumber: number;
  allianceTag: string | null;
}

/** One owned account under a member. */
interface AccountRow {
  accountId: string;
  inGameName: string | null;
  allianceId: string | null;
  allianceTag: string | null;
  allianceColor: string | null;
  rank: string | null;
}

/** A member = one login, their dashboard role, and their owned account(s). */
interface MemberRow {
  memberUserId: string;
  displayName: string | null;
  role: Role;
  accounts: AccountRow[];
}

/**
 * Members (admin+) — the roster + rank editor, grouped ONE ROW PER MEMBER
 * (expandable to their owned accounts). Rank is per-account and set behind an
 * explicit per-account Edit toggle (no stray open dropdowns → no accidental
 * edits); the member's dashboard role derives server-side from rank (via the
 * recompute trigger). The promotion hierarchy + count limits live in the
 * assign_account_rank RPC. Searchable across name / IGN / alliance / rank / role.
 * The login username is intentionally NOT shown.
 */
@Component({
  selector: 'app-admin-members',
  imports: [RouterLink, MemberPickerComponent, AccountPickerComponent],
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
      } @else {
        <!-- Account actions (server_admin+): direct copilot/transfer, no handshake -->
        @if (isServerAdmin()) {
          <div class="am-actionbar">
            <span class="am-actionbar-lbl">Account actions</span>
            <button type="button" class="am-btn" [class.on]="adminAction() === 'copilot'" (click)="openAdminAction('copilot')">+ Co-pilot</button>
            <button type="button" class="am-btn" [class.on]="adminAction() === 'transfer'" (click)="openAdminAction('transfer')">⇄ Transfer</button>
            <span class="am-spacer"></span>
            <button type="button" class="am-btn ghost" [class.on]="orphanLookup()" (click)="toggleOrphanLookup()">
              {{ orphanLookup() ? 'Close orphan lookup' : 'Orphan lookup' }}
            </button>
          </div>

          @if (adminAction(); as act) {
            <div class="am-actionpanel">
              <h3 class="am-orphan-h">{{ act === 'copilot' ? 'Add a co-pilot' : 'Transfer ownership' }} — no handshake</h3>
              <p class="am-note">
                This is a direct admin override: no acceptance or approval is required.
                {{ act === 'copilot'
                  ? 'The chosen member becomes a co-pilot (view access) of the chosen account.'
                  : 'Ownership of the chosen account moves to the chosen member; any current owner is detached. The source may be an orphaned account.' }}
              </p>
              <div class="am-actionpanel-row">
                <div class="am-actionpanel-field">
                  <span class="am-floor-lbl">{{ act === 'copilot' ? 'Member (co-pilot)' : 'Recipient (new owner)' }}</span>
                  @if (actionMember(); as m) {
                    <span class="am-chosen">{{ m.name }} <button type="button" class="am-x" (click)="actionMember.set(null)">×</button></span>
                  } @else {
                    <app-member-picker placeholder="Choose a member…" (picked)="actionMember.set($event)" />
                  }
                </div>
                <div class="am-actionpanel-field">
                  <span class="am-floor-lbl">Account{{ act === 'transfer' ? ' (incl. orphans)' : '' }}</span>
                  @if (actionAccount(); as a) {
                    <span class="am-chosen">{{ a.inGameName || '(unnamed)' }}{{ a.orphaned ? ' · orphan' : ' · ' + (a.ownerName ?? 'unknown') }} <button type="button" class="am-x" (click)="actionAccount.set(null)">×</button></span>
                  } @else {
                    <app-account-picker placeholder="Choose an account…" (picked)="actionAccount.set($event)" />
                  }
                </div>
              </div>
              <div class="am-actionpanel-foot">
                <button type="button" class="am-btn" (click)="submitAdminAction()" [disabled]="!actionMember() || !actionAccount() || busyId() === 'admin'">
                  {{ busyId() === 'admin' ? '…' : (act === 'copilot' ? 'Add co-pilot' : 'Transfer ownership') }}
                </button>
                <button type="button" class="am-btn ghost" (click)="closeAdminAction()">Cancel</button>
              </div>
            </div>
          }

          @if (orphanLookup()) {
            <div class="am-actionpanel">
              <h3 class="am-orphan-h">Orphan lookup</h3>
              <p class="am-note">Search accounts with no current owner. Use the Transfer action above to reassign one.</p>
              <app-account-picker placeholder="Search orphaned accounts…" [orphansOnly]="true" (picked)="pickOrphanToAssign($event)" />
            </div>
          }
        }

        <div class="am-toolbar">
          <input
            class="am-search"
            type="search"
            [value]="query()"
            (input)="query.set(val($event))"
            placeholder="Search name, in-game name, alliance, rank, role…"
          />
          <span class="am-count">{{ rows().length }} member{{ rows().length === 1 ? '' : 's' }}</span>
        </div>
        @if (msg()) { <p class="am-msg" [class.err]="msgErr()">{{ msg() }}</p> }

        @if (rows().length === 0) {
          <p class="am-muted">No members match.</p>
        } @else {
          <ul class="am-list">
            @for (m of paged(); track m.memberUserId) {
              <li class="am-member">
                <button type="button" class="am-row" (click)="toggle(m.memberUserId)">
                  <span class="am-chev" [class.open]="isOpen(m.memberUserId)">▸</span>
                  <span class="am-name">{{ displayNameOf(m) }}</span>
                  <span class="am-sum">{{ primarySummary(m) }}</span>
                  <span class="am-spacer"></span>
                  <span class="am-role" [attr.data-r]="m.role">{{ m.role }}</span>
                  <span class="am-acct-count">{{ m.accounts.length }} acct{{ m.accounts.length === 1 ? '' : 's' }}</span>
                </button>

                @if (isOpen(m.memberUserId)) {
                  <div class="am-accts">
                    <a class="am-profile-link" [routerLink]="['/profile', m.memberUserId]">View full profile →</a>

                    @if (roleOptions().length > 0) {
                      <div class="am-floor">
                        <span class="am-floor-lbl">Dashboard role</span>
                        <select class="am-rank" [value]="m.role" (change)="setRole(m, $any($event.target).value)" [disabled]="busyId() === 'r' + m.memberUserId">
                          @for (opt of roleOptions(); track opt) {
                            <option [value]="opt">{{ opt }}</option>
                          }
                        </select>
                        <span class="am-floor-lbl">— independent of in-game rank</span>
                      </div>
                    }
                    @for (a of m.accounts; track a.accountId) {
                      <div class="am-acct">
                        <span class="am-acct-ign">{{ a.inGameName || '(unnamed)' }}</span>
                        @if (editingId() === a.accountId) {
                          <select class="am-rank" [value]="a.rank ?? ''" (change)="pendingRank.set($any($event.target).value)" title="In-game rank">
                            <option value="">— rank</option>
                            @for (r of ranks; track r) {
                              <option [value]="r" [disabled]="isRankDisabled(r)">{{ r }}</option>
                            }
                          </select>
                          <select class="am-rank" [value]="pendingAlliance()" (change)="pendingAlliance.set($any($event.target).value)" title="Alliance">
                            <option [value]="noneValue">No alliance</option>
                            @for (al of alliances(); track al.id) {
                              <option [value]="al.id">{{ al.tag }}</option>
                            }
                            <option [value]="otherValue">Other</option>
                          </select>
                          <button type="button" class="am-btn" (click)="saveAccount(a)" [disabled]="busyId() === a.accountId">
                            {{ busyId() === a.accountId ? '…' : 'Save' }}
                          </button>
                          <button type="button" class="am-btn ghost" (click)="cancelEdit()">Cancel</button>
                        } @else {
                          @if (a.allianceTag) {
                            <span class="am-acct-tag" [style.color]="a.allianceColor || null" [style.border-color]="a.allianceColor || null">{{ a.allianceTag }}</span>
                          } @else {
                            <span class="am-acct-tag">—</span>
                          }
                          <span class="am-acct-rank" [attr.data-rank]="a.rank" [class.none]="!a.rank">{{ a.rank ?? 'no rank' }}</span>
                          <button type="button" class="am-btn ghost" (click)="startEdit(a)">Edit rank / alliance</button>
                        }
                      </div>
                    }
                  </div>
                }
              </li>
            }
          </ul>

          <div class="am-pager">
            <span class="am-pager-count">
              @if (pageSize() > 0) {
                {{ page() * pageSize() + 1 }}–{{ page() * pageSize() + paged().length }} of {{ rows().length }}
              } @else {
                {{ rows().length }} of {{ rows().length }}
              }
            </span>
            @if (pageSize() > 0 && pageCount() > 1) {
              <button type="button" class="am-btn ghost" (click)="prevPage()" [disabled]="page() === 0">‹ Prev</button>
              <span class="am-pager-pos">Page {{ page() + 1 }} / {{ pageCount() }}</span>
              <button type="button" class="am-btn ghost" (click)="nextPage()" [disabled]="page() >= pageCount() - 1">Next ›</button>
            }
            <label class="am-pager-size">
              Show
              <select class="am-rank" [value]="pageSize()" (change)="pageSize.set(+$any($event.target).value)">
                <option [value]="10">10</option>
                <option [value]="50">50</option>
                <option [value]="100">100</option>
                <option [value]="0">All</option>
              </select>
            </label>
          </div>
        }

        <p class="am-note">
          Rank (in-game) and dashboard role are independent — set each separately. Only a server admin can set
          R4/R5; limits are one R5 and up to eight R4 per alliance. Setting a role is a direct grant
          (super_admin any tier; server_admin up to admin).
        </p>

        <!-- Alliance colors — super_admin sets each alliance's tag color -->
        @if (isSuperAdmin() && alliances().length > 0) {
          <h3 class="am-orphan-h">Alliance colors</h3>
          <ul class="am-list">
            @for (al of alliances(); track al.id) {
              <li class="am-member">
                <div class="am-orphan">
                  <span class="am-acct-tag" [style.color]="al.color || null" [style.border-color]="al.color || null">{{ al.tag }}</span>
                  <span class="am-name">{{ al.name }}</span>
                  <span class="am-spacer"></span>
                  <input type="color" class="am-color" [value]="al.color || '#888888'" (change)="setAllianceColor(al.id, $any($event.target).value)" />
                </div>
              </li>
            }
          </ul>
        }

        <!-- Orphaned accounts — server_admin+ can reattach one to a member -->
        @if (isServerAdmin() && orphans().length > 0) {
          <h3 class="am-orphan-h">Orphaned accounts</h3>
          <p class="am-note">Accounts detached from every member. Assign one to a member to reactivate it (history is preserved).</p>
          <ul class="am-list">
            @for (o of orphans(); track o.accountId) {
              <li class="am-member">
                <div class="am-orphan">
                  <span class="am-name">{{ o.inGameName || '(unnamed)' }}</span>
                  <span class="am-user">#{{ o.serverNumber }}{{ o.allianceTag ? ' · ' + o.allianceTag : '' }}</span>
                  <span class="am-spacer"></span>
                  <div class="am-orphan-pick">
                    <app-member-picker placeholder="Assign to member…" (picked)="assignOrphan(o.accountId, $event.userId)" />
                  </div>
                </div>
              </li>
            }
          </ul>
        }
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
      .am-toolbar {
        display: flex;
        align-items: center;
        gap: 12px;
        margin-bottom: 12px;
      }
      .am-search {
        flex: 1;
        background: var(--bg-input, rgba(0, 0, 0, 0.2));
        border: 1px solid var(--border);
        border-radius: 8px;
        color: var(--text-primary);
        font: inherit;
        padding: 8px 12px;
      }
      .am-count {
        color: var(--text-muted);
        font-size: var(--fs-label);
        white-space: nowrap;
      }
      .am-list {
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .am-member {
        border: 1px solid var(--border);
        border-radius: 10px;
        overflow: hidden;
        background: var(--bg-card);
      }
      .am-row {
        width: 100%;
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 12px;
        background: none;
        border: 0;
        color: var(--text-primary);
        font: inherit;
        cursor: pointer;
        text-align: left;
      }
      .am-row:hover {
        background: var(--bg-card2);
      }
      .am-chev {
        color: var(--text-muted);
        transition: transform 0.12s;
      }
      .am-chev.open {
        transform: rotate(90deg);
      }
      .am-name {
        font-weight: 700;
      }
      .am-sum {
        color: var(--text-secondary);
        font-size: var(--fs-label);
      }
      .am-spacer {
        flex: 1;
      }
      .am-acct-count {
        color: var(--text-muted);
        font-size: var(--fs-micro);
      }
      .am-accts {
        border-top: 1px solid var(--border);
        padding: 8px 12px 12px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .am-profile-link {
        color: var(--text-muted);
        font-size: var(--fs-micro);
        text-decoration: none;
        align-self: flex-start;
      }
      .am-floor {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 4px 0 8px;
        border-bottom: 1px solid var(--border);
        margin-bottom: 4px;
      }
      .am-floor-lbl {
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--text-muted);
      }
      .am-profile-link:hover {
        color: var(--kvk-accent);
      }
      .am-acct {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 4px 0;
      }
      .am-acct-ign {
        font-weight: 600;
        min-width: 140px;
      }
      .am-acct-tag {
        font-weight: 700;
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 1px 8px;
        color: var(--text-secondary);
      }
      .am-acct-rank {
        font-size: var(--fs-label);
        font-weight: 700;
        border: 1px solid var(--border);
        border-radius: 999px;
        padding: 1px 9px;
        font-variant-numeric: tabular-nums;
        color: var(--text-secondary);
      }
      .am-acct-rank[data-rank='R5'] {
        color: #f5b942;
        border-color: rgba(245, 185, 66, 0.6);
      }
      .am-acct-rank[data-rank='R4'] {
        color: #f08a5d;
        border-color: rgba(240, 138, 93, 0.6);
      }
      .am-acct-rank[data-rank='R3'] {
        color: #5b8def;
        border-color: var(--accent-blue-dim);
      }
      .am-acct-rank.none {
        color: var(--text-muted);
      }
      .am-rank {
        background: var(--bg-input, rgba(0, 0, 0, 0.2));
        border: 1px solid var(--border);
        border-radius: 6px;
        color: var(--text-primary);
        font: inherit;
        padding: 4px 8px;
      }
      .am-btn {
        cursor: pointer;
        border-radius: 6px;
        border: 1px solid var(--border);
        background: var(--bg-card2);
        color: var(--text-primary);
        font: inherit;
        padding: 4px 10px;
      }
      .am-btn.ghost {
        background: transparent;
        color: var(--text-muted);
      }
      .am-btn:disabled {
        opacity: 0.5;
        cursor: default;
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
      .am-orphan-h {
        margin: 24px 0 4px;
        color: var(--kvk-accent);
      }
      .am-actionbar {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 10px;
        flex-wrap: wrap;
      }
      .am-actionbar-lbl {
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
      }
      .am-btn.on {
        border-color: var(--kvk-accent);
        color: var(--kvk-accent);
      }
      .am-actionpanel {
        border: 1px solid var(--border);
        border-radius: 10px;
        background: var(--bg-card);
        padding: 12px 14px;
        margin-bottom: 12px;
      }
      .am-actionpanel-row {
        display: flex;
        gap: 12px;
        flex-wrap: wrap;
      }
      .am-actionpanel-field {
        flex: 1;
        min-width: 200px;
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .am-actionpanel-foot {
        display: flex;
        gap: 8px;
        margin-top: 12px;
      }
      .am-chosen {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 6px 10px;
        background: var(--bg-input, rgba(0, 0, 0, 0.2));
      }
      .am-x {
        background: none;
        border: 0;
        color: var(--text-muted);
        cursor: pointer;
        font-size: 16px;
        line-height: 1;
      }
      .am-orphan {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 12px;
      }
      .am-orphan-pick {
        min-width: 220px;
      }
      .am-pager {
        display: flex;
        align-items: center;
        gap: 12px;
        margin-top: 14px;
        font-size: var(--fs-label);
        color: var(--text-muted);
      }
      .am-pager-size {
        margin-left: auto;
      }
      .am-color {
        width: 40px;
        height: 28px;
        border: 1px solid var(--border);
        border-radius: 6px;
        background: none;
        cursor: pointer;
        padding: 0;
      }
    `,
  ],
})
export class AdminMembersPage {
  private readonly supabase = inject(SupabaseService);
  private readonly store = inject(MemberProfileStore);
  private readonly access = inject(ACCESS);

  protected readonly ranks = RANKS;
  protected readonly noneValue = ALLIANCE_NONE_VALUE;
  protected readonly otherValue = ALLIANCE_OTHER;
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly busyId = signal<string | null>(null);
  protected readonly msg = signal<string | null>(null);
  protected readonly msgErr = signal(false);
  protected readonly query = signal('');
  protected readonly alliances = signal<Alliance[]>([]);

  /** Which member rows are expanded, and which account is in edit mode. */
  private readonly openIds = signal<Set<string>>(new Set());
  protected readonly editingId = signal<string | null>(null);
  protected readonly pendingRank = signal<string>('');
  protected readonly pendingAlliance = signal<string>(ALLIANCE_NONE_VALUE);

  /** Only a server_admin+ may set R4/R5; the RPC enforces this too. */
  private readonly canSetTopRanks = computed(
    () => this.access.role() === 'server_admin' || this.access.role() === 'super_admin',
  );

  /** Roles the current viewer may grant (rank/role are decoupled — this sets
   * the role directly). super_admin → any; server_admin → up to admin; else none. */
  protected readonly roleOptions = computed<string[]>(() => {
    const r = this.access.role();
    if (r === 'super_admin') return ['member', 'strategist', 'admin', 'server_admin', 'super_admin'];
    if (r === 'server_admin') return ['member', 'strategist', 'admin'];
    return [];
  });

  protected readonly isSuperAdmin = computed(() => this.access.role() === 'super_admin');
  protected readonly isServerAdmin = computed(
    () => this.access.role() === 'server_admin' || this.access.role() === 'super_admin',
  );
  protected readonly orphans = signal<OrphanRow[]>([]);

  // ── admin direct actions (no-handshake copilot/transfer) ──
  protected readonly adminAction = signal<'copilot' | 'transfer' | null>(null);
  protected readonly actionMember = signal<MemberLite | null>(null);
  protected readonly actionAccount = signal<AdminAccountRow | null>(null);
  protected readonly orphanLookup = signal(false);

  private readonly members = signal<MemberRow[]>([]);
  protected readonly rows = computed(() => {
    const q = this.query().trim().toLocaleLowerCase();
    const filtered = q ? this.members().filter(m => this.matches(m, q)) : this.members();
    return [...filtered].sort(
      (a, b) =>
        RANK_ORDER[b.role] - RANK_ORDER[a.role] ||
        this.displayNameOf(a).localeCompare(this.displayNameOf(b)),
    );
  });

  // ── pagination (admin-events pager pattern): 10 / 50 / 100 / All, default 10 ──
  readonly pageSize = signal<number>(10);
  readonly page = signal(0);
  private readonly pageGuard = effect(() => {
    this.pageSize();
    this.query();
    this.page.set(0);
  });
  readonly pageCount = computed(() => {
    const size = this.pageSize();
    return size <= 0 ? 1 : Math.max(1, Math.ceil(this.rows().length / size));
  });
  readonly paged = computed(() => {
    const rows = this.rows();
    const size = this.pageSize();
    if (size <= 0) return rows;
    const start = this.page() * size;
    return rows.slice(start, start + size);
  });
  prevPage(): void {
    this.page.set(Math.max(0, this.page() - 1));
  }
  nextPage(): void {
    this.page.set(Math.min(this.pageCount() - 1, this.page() + 1));
  }

  constructor() {
    void this.load();
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  // ── display helpers ──
  /** Never show the login username: display_name → primary IGN → placeholder. */
  protected displayNameOf(m: MemberRow): string {
    return m.displayName?.trim() || m.accounts[0]?.inGameName?.trim() || 'Unnamed member';
  }
  /** Collapsed-row summary of the primary account. */
  protected primarySummary(m: MemberRow): string {
    const a = m.accounts[0];
    if (!a) return 'no accounts';
    const bits = [a.inGameName || '(unnamed)'];
    if (a.allianceTag) bits.push(a.allianceTag);
    if (a.rank) bits.push(a.rank);
    return bits.join(' · ');
  }

  // ── expand / edit ──
  protected isOpen(id: string): boolean {
    return this.openIds().has(id);
  }
  protected toggle(id: string): void {
    const next = new Set(this.openIds());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.openIds.set(next);
    this.cancelEdit();
  }
  protected startEdit(a: AccountRow): void {
    this.editingId.set(a.accountId);
    this.pendingRank.set(a.rank ?? '');
    this.pendingAlliance.set(allianceStoredToSelection(a.allianceId));
    this.msg.set(null);
  }
  protected cancelEdit(): void {
    this.editingId.set(null);
  }
  protected isRankDisabled(rank: string): boolean {
    return (rank === 'R4' || rank === 'R5') && !this.canSetTopRanks();
  }

  private matches(m: MemberRow, q: string): boolean {
    if (this.displayNameOf(m).toLocaleLowerCase().includes(q)) return true;
    if (m.role.toLocaleLowerCase().includes(q)) return true;
    return m.accounts.some(
      a =>
        (a.inGameName ?? '').toLocaleLowerCase().includes(q) ||
        (a.allianceTag ?? '').toLocaleLowerCase().includes(q) ||
        (a.rank ?? '').toLocaleLowerCase().includes(q),
    );
  }

  /** Set a member's dashboard role directly (decoupled from rank). */
  protected async setRole(m: MemberRow, role: string): Promise<void> {
    if (role === m.role) return;
    this.busyId.set('r' + m.memberUserId);
    this.msg.set(null);
    this.msgErr.set(false);
    try {
      const r = await this.store.setMemberRole(m.memberUserId, role);
      if (!r.success) {
        this.msgErr.set(true);
        this.msg.set(ROLE_ERRORS[r.error ?? ''] ?? `Role change failed: ${r.error}`);
      } else {
        this.msg.set(`Role set to ${role}.`);
      }
      await this.load();
    } catch (e) {
      this.msgErr.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Role change failed.');
      await this.load();
    } finally {
      this.busyId.set(null);
    }
  }

  /** Save an account's rank AND alliance (independent fields). */
  protected async saveAccount(a: AccountRow): Promise<void> {
    const nextRank = this.pendingRank() || null;
    const nextAlliance = allianceSelectionToStored(this.pendingAlliance());
    const rankChanged = nextRank !== (a.rank ?? null);
    const allianceChanged = nextAlliance !== (a.allianceId ?? null);
    if (!rankChanged && !allianceChanged) {
      this.cancelEdit();
      return;
    }
    this.busyId.set(a.accountId);
    this.msg.set(null);
    this.msgErr.set(false);
    try {
      if (rankChanged) {
        const r = await this.store.assignRank(a.accountId, nextRank);
        if (!r.success) {
          this.msgErr.set(true);
          this.msg.set(RANK_ERRORS[r.error ?? ''] ?? `Rank change failed: ${r.error}`);
          await this.load();
          return;
        }
      }
      if (allianceChanged) {
        const r = await this.store.setAccountAlliance(a.accountId, nextAlliance);
        if (!r.success) {
          this.msgErr.set(true);
          this.msg.set(`Alliance change failed: ${r.error}`);
          await this.load();
          return;
        }
      }
      this.msg.set('Account updated.');
      this.cancelEdit();
      await this.load();
    } catch (e) {
      this.msgErr.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Update failed.');
      await this.load();
    } finally {
      this.busyId.set(null);
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const { data: links, error: linkErr } = await this.supabase
        .from('member_account')
        .select('member_user_id, account:dashboard_accounts(id, in_game_name, alliance_id, rank, created_at)')
        .eq('role', 'owner');
      if (linkErr) throw new Error(linkErr.message);

      const [accessMap, allianceMap, nameMap, allianceList] = await Promise.all([
        this.loadRoles(),
        this.loadAllianceTags(),
        this.loadNames((links ?? []).map(l => (l as { member_user_id: string }).member_user_id)),
        this.store.listAlliances(),
      ]);
      this.alliances.set(allianceList);
      const colorMap = new Map(allianceList.map(al => [al.id, al.color ?? null] as const));

      // group accounts under their member
      const byMember = new Map<string, MemberRow>();
      for (const l of (links ?? []) as {
        member_user_id: string;
        account:
          | { id: string; in_game_name: string | null; alliance_id: string | null; rank: string | null; created_at: string }
          | { id: string; in_game_name: string | null; alliance_id: string | null; rank: string | null; created_at: string }[];
      }[]) {
        const a = Array.isArray(l.account) ? l.account[0] : l.account;
        if (!a) continue;
        let row = byMember.get(l.member_user_id);
        if (!row) {
          row = {
            memberUserId: l.member_user_id,
            displayName: nameMap.get(l.member_user_id)?.display_name ?? null,
            role: (accessMap.get(l.member_user_id) as Role) ?? 'member',
            accounts: [],
          };
          byMember.set(l.member_user_id, row);
        }
        row.accounts.push({
          accountId: a.id,
          inGameName: a.in_game_name,
          allianceId: a.alliance_id,
          allianceTag: a.alliance_id ? (allianceMap.get(a.alliance_id) ?? a.alliance_id) : null,
          allianceColor: a.alliance_id ? (colorMap.get(a.alliance_id) ?? null) : null,
          rank: a.rank,
        });
        // keep the earliest-created account as the "primary" (index 0)
        row.accounts.sort((x, y) => accountCreatedAt(links, x.accountId) - accountCreatedAt(links, y.accountId));
      }

      this.members.set([...byMember.values()]);

      // orphaned accounts (server_admin+ reattach surface)
      if (this.isServerAdmin()) {
        const allianceMapForOrphans = allianceMap;
        const { data: orph } = await this.supabase
          .from('dashboard_accounts')
          .select('id, in_game_name, server_number, alliance_id')
          .eq('status', 'orphaned');
        this.orphans.set(
          ((orph ?? []) as { id: string; in_game_name: string | null; server_number: number; alliance_id: string | null }[]).map(
            a => ({
              accountId: a.id,
              inGameName: a.in_game_name,
              serverNumber: a.server_number,
              allianceTag: a.alliance_id ? (allianceMapForOrphans.get(a.alliance_id) ?? a.alliance_id) : null,
            }),
          ),
        );
      } else {
        this.orphans.set([]);
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load members.');
    } finally {
      this.loading.set(false);
    }
  }

  protected async setAllianceColor(allianceId: string, color: string): Promise<void> {
    try {
      await this.store.setAllianceColor(allianceId, color);
      await this.load();
    } catch (e) {
      this.msgErr.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Color update failed.');
    }
  }

  // ── admin direct actions ──
  protected openAdminAction(kind: 'copilot' | 'transfer'): void {
    this.adminAction.set(this.adminAction() === kind ? null : kind);
    this.actionMember.set(null);
    this.actionAccount.set(null);
    this.orphanLookup.set(false);
    this.msg.set(null);
  }
  protected closeAdminAction(): void {
    this.adminAction.set(null);
    this.actionMember.set(null);
    this.actionAccount.set(null);
  }
  protected toggleOrphanLookup(): void {
    this.orphanLookup.update(v => !v);
    this.adminAction.set(null);
  }
  /** From the orphan lookup → prime a Transfer with that orphan preselected. */
  protected pickOrphanToAssign(a: AdminAccountRow): void {
    this.orphanLookup.set(false);
    this.adminAction.set('transfer');
    this.actionMember.set(null);
    this.actionAccount.set(a);
  }

  protected async submitAdminAction(): Promise<void> {
    const act = this.adminAction();
    const member = this.actionMember();
    const account = this.actionAccount();
    if (!act || !member || !account) return;
    const verb = act === 'copilot' ? 'add as a co-pilot of' : 'transfer ownership of';
    if (typeof window !== 'undefined' &&
        !window.confirm(
          `Directly ${verb} "${account.inGameName ?? 'this account'}" ${act === 'copilot' ? 'to' : 'to'} ${member.name}?\n\n` +
          `This is an ADMIN OVERRIDE — no acceptance or approval is required` +
          (act === 'transfer' ? ', and any current owner will be detached.' : '.'),
        )) {
      return;
    }
    this.busyId.set('admin');
    this.msg.set(null);
    this.msgErr.set(false);
    try {
      const r = act === 'copilot'
        ? await this.store.adminAddCopilot(account.id, member.userId)
        : await this.store.adminSetAccountOwner(account.id, member.userId);
      if (!r.success) {
        this.msgErr.set(true);
        this.msg.set(ADMIN_ACTION_ERRORS[r.error ?? ''] ?? `Action failed: ${r.error}`);
      } else {
        this.msg.set(act === 'copilot' ? 'Co-pilot added.' : 'Ownership transferred.');
        this.closeAdminAction();
      }
      await this.load();
    } catch (e) {
      this.msgErr.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Action failed.');
      await this.load();
    } finally {
      this.busyId.set(null);
    }
  }

  /** Reassign an orphan to a member (server_admin+ direct override). */
  protected async assignOrphan(accountId: string, memberId: string): Promise<void> {
    this.busyId.set('o' + accountId);
    this.msg.set(null);
    this.msgErr.set(false);
    try {
      const r = await this.store.adminSetAccountOwner(accountId, memberId);
      if (!r.success) {
        this.msgErr.set(true);
        this.msg.set(ADMIN_ACTION_ERRORS[r.error ?? ''] ?? `Assign failed: ${r.error}`);
      } else {
        this.msg.set('Account reassigned.');
      }
      await this.load();
    } catch (e) {
      this.msgErr.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Assign failed.');
      await this.load();
    } finally {
      this.busyId.set(null);
    }
  }

  private async loadRoles(): Promise<Map<string, string>> {
    const { data } = await this.supabase.from('dashboard_access').select('user_id, role');
    const m = new Map<string, string>();
    for (const r of (data ?? []) as { user_id: string; role: string }[]) m.set(r.user_id, r.role ?? 'member');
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

/** created_at of an account from the raw links (for stable primary ordering). */
function accountCreatedAt(links: unknown, accountId: string): number {
  for (const l of (links ?? []) as { account: { id: string; created_at: string } | { id: string; created_at: string }[] }[]) {
    const a = Array.isArray(l.account) ? l.account[0] : l.account;
    if (a?.id === accountId) return new Date(a.created_at).getTime();
  }
  return 0;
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

/** Friendly messages for the admin direct copilot/transfer RPCs. */
const ADMIN_ACTION_ERRORS: Record<string, string> = {
  forbidden: 'Only a server admin can do that.',
  invalid: 'Pick a valid member.',
  not_found: 'That account no longer exists.',
  is_owner: 'That member already owns this account.',
};

/** Friendly messages for the set_member_role RPC's error codes. */
const ROLE_ERRORS: Record<string, string> = {
  forbidden: "You don't have permission to set roles.",
  forbidden_tier: "You can't grant a tier at or above your own.",
  self_lockout: "You can't drop your own super_admin.",
  invalid: 'Invalid role.',
};
