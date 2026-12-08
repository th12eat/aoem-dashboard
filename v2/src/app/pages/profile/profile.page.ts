import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { DashboardAuthService } from '@core/services/dashboard-auth.service';
import { ACCESS } from '@core/access/access.service';
import { MemberProfileStore } from '@core/member/member-profile.store';
import {
  GENDERS,
  LANGUAGE_OPTIONS,
  TIMEZONE_OPTIONS,
  allianceSelectionToStored,
  allianceStoredToSelection,
  ALLIANCE_OTHER,
  ALLIANCE_NONE_VALUE,
  type Account,
  type Alliance,
  type Gender,
  type IntervalHistoryRow,
  type MemberProfile,
  type NameHistoryRow,
} from '@core/member/member-profile.schema';
import { fmtServer } from '@shared/utils/corners';

/**
 * Profile page — identity + roles + the feature-rich member profile (Phase 1 of
 * the overhaul). Shows/edits: in-game name (with a lifetime nickname history +
 * 1hr edit lock), server (admin-gated), alliance (as a pending request), and the
 * plain details (languages, countries, timezone, gender). Server/alliance history
 * render as simple timelines. Discord link stays an optional convenience.
 *
 * Writes route through MemberProfileStore: name/server via SECURITY DEFINER RPCs
 * (the real authority), alliance via a self-insert pending row, details via a
 * plain update. Client gating (manage-members for the server editor) is UX only.
 */
@Component({
  selector: 'app-profile',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="auth">
      <header class="kvk-header" data-kvk="generic">
        <div class="kvk-tag">Account</div>
        <h1 class="kvk-title">PROFILE</h1>
        <div class="kvk-subtitle">Your identity, roles, and member details</div>
      </header>

      @if (auth.isAuthenticated()) {
        <!-- Identity (unchanged) -->
        <div class="auth-card">
          <dl class="pf-dl">
            <dt>Display name</dt><dd>{{ auth.displayName() ?? '—' }}</dd>
            <dt>Username</dt><dd>{{ auth.userProfile()?.username ?? '—' }}</dd>
            <dt>Activity Tracker role</dt><dd>{{ auth.userProfile()?.role ?? '—' }}</dd>
            <dt>Dashboard role</dt><dd><strong>{{ dashboardRole() }}</strong></dd>
          </dl>
        </div>

        @if (loadErr()) {
          <div class="auth-card"><p class="auth-err">{{ loadErr() }}</p></div>
        }

        <!-- In-game name -->
        <div class="auth-card">
          <h3 class="pf-h3">In-game name</h3>
          <p class="auth-note">
            Your current name in the game. Changing it updates everywhere live; your old names are
            kept in history so past records stay accurate. You can fix a typo within an hour before it's locked in.
          </p>
          <label class="auth-field">
            <span>Current name</span>
            <input [value]="nameInput()" (input)="nameInput.set(val($event))" placeholder="e.g. TommyTorpedo" maxlength="32" />
          </label>
          <div class="auth-actions">
            <button type="button" class="auth-btn primary" (click)="saveName()" [disabled]="nameBusy()">
              {{ nameBusy() ? 'Saving…' : 'Save name' }}
            </button>
          </div>
          @if (nameMsg()) { <p [class]="nameErr() ? 'auth-err' : 'auth-ok'">{{ nameMsg() }}</p> }
        </div>

        <!-- Name history -->
        <div class="auth-card">
          <h3 class="pf-h3">Name history</h3>
          @if (nameHistory().length === 0) {
            <p class="auth-note">No name changes recorded yet.</p>
          } @else {
            <ul class="pf-timeline">
              @for (n of nameHistory(); track n.id) {
                <li>
                  <span class="pf-tl-main">{{ n.name }}</span>
                  <span class="pf-badge" [class.pf-badge-live]="isEditable(n)">
                    {{ isEditable(n) ? 'editable' : 'locked' }}
                  </span>
                  <span class="pf-tl-date">{{ fmtDate(n.created_at) }}</span>
                </li>
              }
            </ul>
            <p class="auth-note">Up to 25 names are kept; older ones drop off. An admin can remove a mistaken name.</p>
          }
        </div>

        <!-- Server -->
        <div class="auth-card">
          <h3 class="pf-h3">Server</h3>
          <p class="auth-server">{{ serverLabel() }}</p>
          @if (canManageServer()) {
            <div class="pf-row">
              <label class="auth-field">
                <span>Server number</span>
                <input type="number" [value]="serverNumberInput()" (input)="serverNumberInput.set(val($event))" min="1" />
              </label>
            </div>
            <div class="auth-actions">
              <button type="button" class="auth-btn" (click)="saveServer()" [disabled]="serverBusy()">
                {{ serverBusy() ? 'Saving…' : 'Update server' }}
              </button>
            </div>
            @if (serverMsg()) { <p [class]="serverErr() ? 'auth-err' : 'auth-ok'">{{ serverMsg() }}</p> }
          } @else {
            <p class="auth-note">Your server is set by alliance admins.</p>
          }
          @if (serverHistory().length > 0) {
            <ul class="pf-timeline">
              @for (h of serverHistory(); track h.id) {
                <li>
                  <span class="pf-tl-main">{{ h.value }}</span>
                  <span class="pf-tl-date">{{ intervalLabel(h) }}</span>
                </li>
              }
            </ul>
          }
        </div>

        <!-- Alliance -->
        <div class="auth-card">
          <h3 class="pf-h3">Alliance</h3>
          <p class="auth-note">Current: <strong>{{ currentAllianceLabel() }}</strong></p>
          @if (pending(); as p) {
            <p class="auth-note pf-pending">⏳ Awaiting approval: <strong>{{ allianceLabel(p.value) }}</strong></p>
          }
          <label class="auth-field">
            <span>Request alliance change</span>
            <select [value]="allianceSelect()" (change)="allianceSelect.set(val($event))">
              <option [value]="noneValue">None</option>
              @for (a of alliances(); track a.id) {
                <option [value]="a.id">{{ a.tag }} · {{ a.name }}</option>
              }
              <option [value]="otherValue">Other…</option>
            </select>
          </label>
          @if (allianceSelect() === otherValue) {
            <label class="auth-field">
              <span>Which alliance?</span>
              <input [value]="allianceOtherInput()" (input)="allianceOtherInput.set(val($event))" placeholder="Alliance name" />
            </label>
          }
          <div class="auth-actions">
            <button type="button" class="auth-btn primary" (click)="requestAlliance()" [disabled]="allianceBusy()">
              {{ allianceBusy() ? 'Submitting…' : 'Request change' }}
            </button>
          </div>
          @if (allianceMsg()) { <p [class]="allianceErr() ? 'auth-err' : 'auth-ok'">{{ allianceMsg() }}</p> }
          @if (allianceHistory().length > 0) {
            <ul class="pf-timeline">
              @for (h of allianceHistory(); track h.id) {
                <li>
                  <span class="pf-tl-main">{{ allianceLabel(h.value) }}</span>
                  <span class="pf-badge" [class.pf-badge-pending]="h.status === 'pending'">{{ h.status }}</span>
                  <span class="pf-tl-date">{{ intervalLabel(h) }}</span>
                </li>
              }
            </ul>
          }
        </div>

        <!-- Details -->
        <div class="auth-card">
          <h3 class="pf-h3">Details</h3>
          <label class="auth-field">
            <span>Primary language</span>
            <select [value]="primaryLang()" (change)="primaryLang.set(val($event))">
              <option value="">—</option>
              @for (l of languages; track l.value) { <option [value]="l.value">{{ l.emoji }} {{ l.label }}</option> }
            </select>
          </label>
          <label class="auth-field">
            <span>Secondary language</span>
            <select [value]="secondaryLang()" (change)="secondaryLang.set(val($event))">
              <option value="">—</option>
              @for (l of languages; track l.value) { <option [value]="l.value">{{ l.emoji }} {{ l.label }}</option> }
            </select>
          </label>
          <label class="auth-field">
            <span>Country of origin</span>
            <input [value]="countryOrigin()" (input)="countryOrigin.set(val($event))" placeholder="e.g. United States" />
          </label>
          <label class="auth-field">
            <span>Current country</span>
            <input [value]="countryCurrent()" (input)="countryCurrent.set(val($event))" placeholder="e.g. Mexico" />
          </label>
          <label class="auth-field">
            <span>Timezone</span>
            <select [value]="timezone()" (change)="timezone.set(val($event))">
              <option value="">—</option>
              @for (t of timezones; track t.value) { <option [value]="t.value">{{ t.label }}</option> }
            </select>
          </label>
          <label class="auth-field">
            <span>Gender</span>
            <select [value]="gender()" (change)="setGender(val($event))">
              @for (g of genders; track g) { <option [value]="g">{{ genderLabel(g) }}</option> }
            </select>
          </label>
          <div class="auth-actions">
            <button type="button" class="auth-btn primary" (click)="saveDetails()" [disabled]="detailsBusy()">
              {{ detailsBusy() ? 'Saving…' : 'Save details' }}
            </button>
          </div>
          @if (detailsMsg()) { <p [class]="detailsErr() ? 'auth-err' : 'auth-ok'">{{ detailsMsg() }}</p> }
        </div>

        <!-- Discord (unchanged) -->
        <div class="auth-card">
          <h3 class="pf-h3">Discord</h3>
          @if (discordName(); as name) {
            <p class="auth-note">Linked as <strong>{{ name }}</strong>.</p>
            <button type="button" class="auth-btn ghost" (click)="unlink()" [disabled]="busy()">
              {{ busy() ? 'Working…' : 'Unlink Discord' }}
            </button>
          } @else {
            <p class="auth-note">Link your Discord account for coordination features. This is optional and never used to sign in.</p>
            <button type="button" class="auth-btn" (click)="link()" [disabled]="busy()">
              {{ busy() ? 'Redirecting…' : '🎮 Link Discord' }}
            </button>
          }
          @if (msg()) { <p class="auth-err">{{ msg() }}</p> }
        </div>

        <a class="auth-back" routerLink="/dashboards">← Back to dashboards</a>
      } @else {
        <div class="auth-card">
          <p class="auth-note">You're not signed in.</p>
          <a class="auth-btn primary" routerLink="/login">Sign in</a>
        </div>
      }
    </main>
  `,
  styles: [
    `
      :host {
        max-width: 640px;
      }
      .auth {
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .pf-dl {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 6px 14px;
        margin: 0;
      }
      .pf-dl dt {
        color: var(--text-muted);
        text-transform: uppercase;
        font-size: var(--fs-micro);
        letter-spacing: 0.04em;
      }
      .pf-dl dd {
        margin: 0;
      }
      .pf-h3 {
        margin: 0 0 4px;
        color: var(--kvk-accent);
      }
      .pf-row {
        display: flex;
        gap: 12px;
      }
      .pf-row .auth-field {
        flex: 1;
      }
      .pf-timeline {
        list-style: none;
        margin: 4px 0 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .pf-timeline li {
        display: flex;
        align-items: center;
        gap: 10px;
        font-size: var(--fs-label);
        border-left: 2px solid var(--border);
        padding: 2px 0 2px 10px;
      }
      .pf-tl-main {
        font-weight: 600;
      }
      .pf-tl-date {
        margin-left: auto;
        color: var(--text-muted);
        font-size: var(--fs-micro);
        font-variant-numeric: tabular-nums;
      }
      .pf-badge {
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        border: 1px solid var(--border);
        border-radius: 999px;
        padding: 1px 8px;
        color: var(--text-muted);
      }
      .pf-badge-live {
        border-color: rgba(34, 197, 94, 0.5);
        color: #22c55e;
      }
      .pf-badge-pending {
        border-color: var(--kvk-accent);
        color: var(--kvk-accent);
      }
      .pf-pending {
        color: var(--kvk-accent);
      }
    `,
  ],
  styleUrls: ['../login/auth.shared.scss'],
})
export class ProfilePage {
  protected readonly auth = inject(DashboardAuthService);
  private readonly access = inject(ACCESS);
  private readonly store = inject(MemberProfileStore);

  // static option data for the template
  protected readonly languages = LANGUAGE_OPTIONS;
  protected readonly timezones = TIMEZONE_OPTIONS;
  protected readonly genders = GENDERS;
  protected readonly noneValue = ALLIANCE_NONE_VALUE;
  protected readonly otherValue = ALLIANCE_OTHER;

  protected readonly dashboardRole = computed(() => this.access.role());
  // Server assignment is super_admin-only (the set_member_server RPC enforces it).
  protected readonly canManageServer = computed(() => this.access.role() === 'super_admin');

  // loaded data
  private readonly profile = signal<MemberProfile | null>(null);
  /** Owned accounts; 1a binds the game cards to the primary one. Kept as an
   * array so a multi-account selector is a later drop-in. */
  private readonly accounts = signal<Account[]>([]);
  private readonly account = computed<Account | null>(() => this.accounts()[0] ?? null);
  protected readonly alliances = signal<Alliance[]>([]);
  protected readonly nameHistory = signal<NameHistoryRow[]>([]);
  protected readonly serverHistory = signal<IntervalHistoryRow[]>([]);
  protected readonly allianceHistory = signal<IntervalHistoryRow[]>([]);
  protected readonly pending = signal<IntervalHistoryRow | null>(null);
  protected readonly loadErr = signal<string | null>(null);

  // in-game name card
  protected readonly nameInput = signal('');
  protected readonly nameBusy = signal(false);
  protected readonly nameMsg = signal<string | null>(null);
  protected readonly nameErr = signal(false);

  // server card
  protected readonly serverNumberInput = signal('8');
  protected readonly serverBusy = signal(false);
  protected readonly serverMsg = signal<string | null>(null);
  protected readonly serverErr = signal(false);
  protected readonly serverLabel = computed(() => {
    const a = this.account();
    return a ? fmtServer(a.server_number, 'full') : '—';
  });

  // alliance card
  protected readonly allianceSelect = signal<string>(ALLIANCE_NONE_VALUE);
  protected readonly allianceOtherInput = signal('');
  protected readonly allianceBusy = signal(false);
  protected readonly allianceMsg = signal<string | null>(null);
  protected readonly allianceErr = signal(false);
  protected readonly currentAllianceLabel = computed(() => this.allianceLabel(this.account()?.alliance_id ?? null));

  // details card
  protected readonly primaryLang = signal('');
  protected readonly secondaryLang = signal('');
  protected readonly countryOrigin = signal('');
  protected readonly countryCurrent = signal('');
  protected readonly timezone = signal('');
  protected readonly gender = signal<Gender>('n_a');
  protected readonly detailsBusy = signal(false);
  protected readonly detailsMsg = signal<string | null>(null);
  protected readonly detailsErr = signal(false);

  // discord card (unchanged)
  protected readonly discordName = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly msg = signal<string | null>(null);

  constructor() {
    void this.init();
    void this.refreshDiscord();
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected setGender(v: string): void {
    this.gender.set(v as Gender);
  }

  private async init(): Promise<void> {
    try {
      await this.store.ensureProfile(); // idempotent first-visit seed (member + owned account)
      const [profile, accounts, alliances] = await Promise.all([
        this.store.loadProfile(),
        this.store.loadOwnedAccounts(),
        this.store.listAlliances(),
      ]);
      this.alliances.set(alliances);
      if (profile) this.applyProfile(profile);
      this.applyAccounts(accounts);
      await this.refreshHistories();
    } catch (e) {
      this.loadErr.set(e instanceof Error ? e.message : 'Failed to load your profile.');
    }
  }

  /** Apply the Member (human) profile to the details-card signals. */
  private applyProfile(p: MemberProfile): void {
    this.profile.set(p);
    this.primaryLang.set(p.primary_lang ?? '');
    this.secondaryLang.set(p.secondary_lang ?? '');
    this.countryOrigin.set(p.country_origin ?? '');
    this.countryCurrent.set(p.country_current ?? '');
    this.timezone.set(p.timezone ?? '');
    this.gender.set(p.gender);
  }

  /** Apply the owned account(s) to the game-card signals (binds the primary). */
  private applyAccounts(accounts: Account[]): void {
    this.accounts.set(accounts);
    const a = accounts[0] ?? null;
    this.nameInput.set(a?.in_game_name ?? '');
    this.serverNumberInput.set(String(a?.server_number ?? 8));
    this.allianceSelect.set(allianceStoredToSelection(a?.alliance_id));
    this.allianceOtherInput.set(a?.alliance_other ?? '');
  }

  private async refreshAccounts(): Promise<void> {
    this.applyAccounts(await this.store.loadOwnedAccounts());
  }

  private async refreshHistories(): Promise<void> {
    const id = this.account()?.id;
    if (!id) return;
    const [names, servers, alliances, pending] = await Promise.all([
      this.store.listNameHistory(id),
      this.store.listServerHistory(id),
      this.store.listAllianceHistory(id),
      this.store.pendingAlliance(id),
    ]);
    this.nameHistory.set(names);
    this.serverHistory.set(servers);
    this.allianceHistory.set(alliances);
    this.pending.set(pending);
  }

  // ── labels / helpers (pure; used in template via bound signals or track fns) ──
  protected allianceLabel(value: string | null | undefined): string {
    if (value == null) return 'None';
    if (value === ALLIANCE_OTHER) return this.account()?.alliance_other || 'Other';
    const a = this.alliances().find(x => x.id === value);
    return a ? `${a.tag} · ${a.name}` : value;
  }
  protected genderLabel(g: Gender): string {
    return g === 'n_a' ? 'Prefer not to say' : g.charAt(0).toUpperCase() + g.slice(1);
  }
  protected isEditable(n: NameHistoryRow): boolean {
    return new Date(n.locked_until).getTime() > Date.now();
  }
  protected fmtDate(iso: string): string {
    return iso ? iso.slice(0, 10) : '';
  }
  protected intervalLabel(h: IntervalHistoryRow): string {
    const from = this.fmtDate(h.effective_from);
    const to = h.ended_at ? this.fmtDate(h.ended_at) : 'current';
    return `${from} → ${to}`;
  }

  // ── actions ──
  protected async saveName(): Promise<void> {
    const id = this.account()?.id;
    if (!id) return;
    this.nameBusy.set(true);
    this.nameMsg.set(null);
    this.nameErr.set(false);
    try {
      const r = await this.store.changeName(id, this.nameInput());
      if (!r.success) {
        this.nameErr.set(true);
        this.nameMsg.set(
          r.error === 'rate_limited'
            ? 'Too many name changes today (max 5). Try again tomorrow.'
            : 'That name is invalid (1–32 characters).',
        );
      } else {
        this.nameMsg.set(`Saved${r.remainingToday != null ? ` · ${r.remainingToday} changes left today` : ''}.`);
        await this.refreshAccounts();
        await this.refreshHistories();
      }
    } catch (e) {
      this.nameErr.set(true);
      this.nameMsg.set(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      this.nameBusy.set(false);
    }
  }

  protected async saveServer(): Promise<void> {
    const id = this.account()?.id;
    if (!id) return;
    this.serverBusy.set(true);
    this.serverMsg.set(null);
    this.serverErr.set(false);
    try {
      await this.store.setServer(id, Number(this.serverNumberInput()));
      this.serverMsg.set('Server updated.');
      await this.refreshAccounts();
      await this.refreshHistories();
    } catch (e) {
      this.serverErr.set(true);
      this.serverMsg.set(e instanceof Error ? e.message : 'Update failed.');
    } finally {
      this.serverBusy.set(false);
    }
  }

  protected async requestAlliance(): Promise<void> {
    const id = this.account()?.id;
    if (!id) return;
    this.allianceBusy.set(true);
    this.allianceMsg.set(null);
    this.allianceErr.set(false);
    try {
      const stored = allianceSelectionToStored(this.allianceSelect());
      const note = stored === ALLIANCE_OTHER ? this.allianceOtherInput().trim() : undefined;
      if (stored === ALLIANCE_OTHER && !note) {
        this.allianceErr.set(true);
        this.allianceMsg.set('Enter the alliance name for "Other".');
        return;
      }
      await this.store.requestAlliance(id, stored, note);
      this.allianceMsg.set('Request submitted — awaiting admin approval.');
      await this.refreshHistories();
    } catch (e) {
      this.allianceErr.set(true);
      this.allianceMsg.set(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      this.allianceBusy.set(false);
    }
  }

  protected async saveDetails(): Promise<void> {
    this.detailsBusy.set(true);
    this.detailsMsg.set(null);
    this.detailsErr.set(false);
    try {
      await this.store.saveDetails({
        primary_lang: emptyToNull(this.primaryLang()) as never,
        secondary_lang: emptyToNull(this.secondaryLang()) as never,
        country_origin: emptyToNull(this.countryOrigin()),
        country_current: emptyToNull(this.countryCurrent()),
        timezone: emptyToNull(this.timezone()),
        gender: this.gender(),
      });
      this.detailsMsg.set('Details saved.');
      const p = await this.store.loadProfile();
      if (p) this.applyProfile(p);
    } catch (e) {
      this.detailsErr.set(true);
      this.detailsMsg.set(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      this.detailsBusy.set(false);
    }
  }

  // ── discord (unchanged) ──
  private async refreshDiscord(): Promise<void> {
    const d = await this.auth.getDiscordIdentity();
    this.discordName.set(d?.name ?? null);
  }
  protected async link(): Promise<void> {
    this.busy.set(true);
    this.msg.set(null);
    const { error } = await this.auth.linkDiscord(`${window.location.origin}/profile`);
    if (error) {
      this.msg.set(error);
      this.busy.set(false);
    }
  }
  protected async unlink(): Promise<void> {
    this.busy.set(true);
    this.msg.set(null);
    const { error } = await this.auth.unlinkDiscord();
    this.busy.set(false);
    if (error) this.msg.set(error);
    else await this.refreshDiscord();
  }
}

/** Blank string → null, for optional text fields. */
function emptyToNull(v: string): string | null {
  const t = v.trim();
  return t === '' ? null : t;
}
