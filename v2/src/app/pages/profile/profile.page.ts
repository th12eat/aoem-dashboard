import { ChangeDetectionStrategy, Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DashboardAuthService } from '@core/services/dashboard-auth.service';
import { ACCESS } from '@core/access/access.service';
import { MemberProfileStore, type CopilotLink, type TransferRequest } from '@core/member/member-profile.store';
import { AccountProofService } from '@core/services/account-proof.service';
import {
  RelationshipDialogComponent,
  type RelationshipSubmit,
} from '@shared/components/relationship-dialog/relationship-dialog.component';
import {
  GENDERS,
  LANGUAGE_OPTIONS,
  TIMEZONE_OPTIONS,
  AVATAR_PRESETS,
  avatarSrc,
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
import { formatRoster } from '@shared/utils/numeric';

/**
 * Profile page. Mostly STATIC display with a per-section Edit toggle (the account
 * block + Preferences flip to a form, Save/Cancel, back to static). A TAB per
 * owned account carries its in-game name (+ history), server, alliance, stats and
 * rank. Copilot/Transfer are two subtle PILLS (on your own profile AND anyone
 * else's) that open one small dialog: direction ("I want to…" / "I want you to…")
 * + an account. `/profile/:userId` shows another member — a LIMITED card for plain
 * members, the full read-only view for admins; `/profile` is the self editor.
 */
@Component({
  selector: 'app-profile',
  imports: [RouterLink, RelationshipDialogComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="auth">
      <header class="kvk-header" data-kvk="generic">
        <div class="kvk-tag">Account</div>
        <h1 class="kvk-title">PROFILE</h1>
        <div class="kvk-subtitle">{{ readOnly() ? 'Viewing a member profile' : 'Your identity, accounts, and details' }}</div>
      </header>

      @if (auth.isAuthenticated()) {
        @if (loadErr()) {
          <div class="auth-card"><p class="auth-err">{{ loadErr() }}</p></div>
        }

        <!-- Incoming requests awaiting YOUR confirmation (copilot / transfer) -->
        @if (!readOnly() && incoming().length > 0) {
          <div class="auth-card pf-inbox">
            <h3 class="pf-h3">Incoming requests</h3>
            @for (t of incoming(); track t.id) {
              <div class="pf-inbox-row">
                <span [innerHTML]="incomingLabel(t)"></span>
                <span class="pf-inbox-actions">
                  <button type="button" class="auth-btn primary pf-sm" (click)="respond(t.id, true)" [disabled]="actBusy()">Accept</button>
                  <button type="button" class="auth-btn ghost pf-sm" (click)="respond(t.id, false)" [disabled]="actBusy()">Decline</button>
                </span>
              </div>
            }
            @if (inboxMsg()) { <p [class]="inboxErr() ? 'auth-err' : 'auth-ok'">{{ inboxMsg() }}</p> }
          </div>
        }

        <!-- Identity + avatar + the relationship pills -->
        <div class="auth-card">
          <div class="pf-id">
            <img class="pf-avatar" [src]="avatarSrc(profile()?.avatar_key)" alt="avatar" />
            <dl class="pf-dl">
              <dt>Display name</dt><dd>{{ displayName() ?? '—' }}</dd>
              @if (!readOnly()) { <dt>Dashboard role</dt><dd><strong>{{ memberRole() }}</strong></dd> }
            </dl>
            @if (!readOnly()) {
              <button type="button" class="auth-btn ghost pf-sm pf-id-edit" (click)="toggleAvatarEdit()">
                {{ editingAvatar() ? 'Done' : 'Edit avatar' }}
              </button>
            }
          </div>
          @if (!readOnly() && editingAvatar()) {
            <div class="pf-avatar-grid">
              @for (p of avatarPresets; track p) {
                <button type="button" class="pf-avatar-opt" [class.sel]="isAvatar(p)" (click)="chooseAvatar(p)">
                  <img [src]="presetSrc(p)" [alt]="p" />
                </button>
              }
            </div>
          }

          <!-- Subtle Copilot / Transfer pills (both own + others' profiles) -->
          <div class="pf-pills">
            <button type="button" class="pf-pill" (click)="openRel('copilot')">🤝 Co-pilot</button>
            <button type="button" class="pf-pill" (click)="openRel('gift')">🔁 Transfer</button>
          </div>
          @if (relKind(); as k) {
            <app-relationship-dialog
              [kind]="k"
              [fixedOther]="relOther()"
              [busy]="actBusy()"
              (submitted)="onRelSubmit($event)"
              (cancelled)="relKind.set(null)"
            />
          }
          @if (relMsg()) { <p [class]="relErr() ? 'auth-err' : 'auth-ok'">{{ relMsg() }}</p> }
        </div>

        @if (limitedView()) {
          <!-- Plain member viewing another member: a compact read-only card -->
          <div class="auth-card">
            <h3 class="pf-h3">Accounts</h3>
            @if (accounts().length === 0) {
              <p class="auth-note">No accounts.</p>
            } @else {
              <ul class="pf-timeline">
                @for (a of accounts(); track a.id) {
                  <li>
                    <span class="pf-tl-main">{{ a.in_game_name || '(unnamed)' }}</span>
                    <span class="pf-tl-date">
                      {{ tagFor(a) }}{{ a.rank ? ' · ' + a.rank : '' }} · #{{ pad(a.server_number) }}
                    </span>
                  </li>
                }
              </ul>
            }
          </div>
        } @else {
          <!-- Accounts: one bounded panel, tabs as its header, sections within. -->
          <section class="pf-accounts">
            <div class="pf-tabs" role="tablist">
              @for (a of accounts(); track a.id) {
                <button type="button" class="pf-tab" role="tab" [attr.aria-selected]="a.id === selectedId()" [class.active]="a.id === selectedId()" (click)="selectAccount(a.id)">
                  <span class="pf-tab-tag">{{ tagFor(a) }}</span> {{ a.in_game_name || '(unnamed)' }}
                  <span class="pf-tab-srv">#{{ pad(a.server_number) }}</span>
                </button>
              }
              @if (!readOnly()) {
                <button type="button" class="pf-tab pf-tab-add" (click)="toggleAddForm()">
                  {{ addFormOpen() ? '× Cancel' : '+ Add account' }}
                </button>
              }
            </div>

            @if (addFormOpen()) {
              <div class="pf-panel pf-addform">
                <h3 class="pf-h3">Request a new account</h3>
                <p class="auth-note">
                  A server admin reviews new accounts. Provide your in-game name, governor ID, current power
                  &amp; merit, and a screenshot showing your governor ID in-game. Alliance &amp; the rest can be
                  set after it's approved.
                </p>
                <label class="auth-field"><span>In-game name</span><input [value]="naName()" (input)="naName.set(val($event))" maxlength="32" /></label>
                <label class="auth-field"><span>Governor ID</span><input [value]="naGov()" (input)="naGov.set(val($event))" placeholder="in-game id" /></label>
                <div class="pf-row">
                  <label class="auth-field"><span>Power</span><input type="number" [value]="naPower()" (input)="naPower.set(val($event))" min="0" /></label>
                  <label class="auth-field"><span>Merit</span><input type="number" [value]="naMerit()" (input)="naMerit.set(val($event))" min="0" /></label>
                </div>
                <label class="auth-field">
                  <span>Screenshot (governor ID in-game)</span>
                  <input type="file" accept="image/*" (change)="onProofPicked($event)" />
                </label>
                @if (naFileName()) { <p class="auth-note">Selected: {{ naFileName() }}</p> }
                <div class="auth-actions">
                  <button type="button" class="auth-btn primary" (click)="submitAccountRequest()" [disabled]="addBusy()">
                    {{ addBusy() ? 'Submitting…' : 'Submit for review' }}
                  </button>
                </div>
                @if (addMsg()) { <p [class]="addErr() ? 'auth-err' : 'auth-ok'">{{ addMsg() }}</p> }
              </div>
            }

            @if (selected(); as acct) {
              <div class="pf-panel">
                <!-- STATIC display of the account, with one Edit toggle (self only) -->
                @if (!editingAccount()) {
                  <section class="pf-sec">
                    <div class="pf-sec-head">
                      <h3 class="pf-h3">Account</h3>
                      @if (!readOnly()) {
                        <button type="button" class="auth-btn ghost pf-sm" (click)="startAccountEdit()">Edit</button>
                      }
                    </div>
                    <dl class="pf-dl pf-dl-wide">
                      <dt>In-game name</dt><dd>{{ acct.in_game_name || '—' }}</dd>
                      <dt>Server</dt>
                      <dd>
                        {{ serverLabel() }}
                        @if (pendingServer(); as ps) { <span class="pf-pending">· ⏳ {{ ps.value }}</span> }
                      </dd>
                      <dt>Alliance</dt>
                      <dd>
                        {{ currentAllianceLabel() }}
                        @if (pendingAlliance(); as p) { <span class="pf-pending">· ⏳ {{ allianceLabel(p.value) }}</span> }
                      </dd>
                      <dt>Rank</dt><dd><span class="pf-rank">{{ acct.rank ?? '—' }}</span> <span class="auth-note">(set by alliance admins)</span></dd>
                      <dt>Governor ID</dt><dd>{{ acct.governor_id ?? '—' }}</dd>
                      <dt>Power</dt><dd>{{ stat(acct.power) }}</dd>
                      <dt>Merit</dt><dd>{{ stat(acct.merit) }}</dd>
                      <dt>TC level</dt><dd>{{ acct.tc_level ?? '—' }}</dd>
                    </dl>

                    <details class="pf-hist">
                      <summary>History</summary>
                      <h4 class="pf-sub">Name history</h4>
                      @if (nameHistory().length === 0) {
                        <p class="auth-note">No name changes recorded yet.</p>
                      } @else {
                        <ul class="pf-timeline">
                          @for (n of nameHistory(); track n.id) {
                            <li><span class="pf-tl-main">{{ n.name }}</span><span class="pf-tl-date">{{ fmtDate(n.created_at) }}</span></li>
                          }
                        </ul>
                      }
                      <h4 class="pf-sub">Server history</h4>
                      @if (serverHistory().length === 0) { <p class="auth-note">—</p> } @else {
                        <ul class="pf-timeline">
                          @for (h of serverHistory(); track h.id) {
                            <li>
                              <span class="pf-tl-main">{{ h.value }}</span>
                              <span class="pf-badge" [class.pf-badge-pending]="h.status === 'pending'">{{ h.status }}</span>
                              <span class="pf-tl-date">{{ intervalLabel(h) }}</span>
                            </li>
                          }
                        </ul>
                      }
                      <h4 class="pf-sub">Alliance history</h4>
                      @if (allianceHistory().length === 0) { <p class="auth-note">—</p> } @else {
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
                    </details>
                  </section>
                } @else {
                  <!-- EDIT the whole account block, one Save -->
                  <section class="pf-sec">
                    <div class="pf-sec-head">
                      <h3 class="pf-h3">Edit account</h3>
                    </div>
                    @if (lockRemainingMin() !== null) {
                      <p class="auth-note pf-countdown">⏳ Name editable for ~{{ lockRemainingMin() }} more min — further changes now overwrite your latest entry.</p>
                    }
                    <label class="auth-field"><span>In-game name</span><input [value]="nameInput()" (input)="nameInput.set(val($event))" placeholder="e.g. TommyTorpedo" maxlength="32" /></label>
                    <label class="auth-field"><span>Server number (change needs approval)</span><input type="number" [value]="serverNumberInput()" (input)="serverNumberInput.set(val($event))" min="1" /></label>
                    <label class="auth-field">
                      <span>Alliance (change needs approval)</span>
                      <select [value]="allianceSelect()" (change)="allianceSelect.set(val($event))">
                        <option [value]="noneValue">None</option>
                        @for (a of alliances(); track a.id) { <option [value]="a.id">{{ a.tag }} · {{ a.name }}</option> }
                        <option [value]="otherValue">Other…</option>
                      </select>
                    </label>
                    @if (allianceSelect() === otherValue) {
                      <label class="auth-field"><span>Which alliance?</span><input [value]="allianceOtherInput()" (input)="allianceOtherInput.set(val($event))" placeholder="Alliance name" /></label>
                    }
                    <label class="auth-field"><span>Governor ID</span><input [value]="governorId()" (input)="governorId.set(val($event))" placeholder="in-game id" /></label>
                    <div class="pf-row">
                      <label class="auth-field"><span>Power</span><input type="number" [value]="power()" (input)="power.set(val($event))" min="0" /></label>
                      <label class="auth-field"><span>Merit</span><input type="number" [value]="merit()" (input)="merit.set(val($event))" min="0" /></label>
                      <label class="auth-field"><span>TC level (1–40)</span><input type="number" [value]="tcLevel()" (input)="tcLevel.set(val($event))" min="1" max="40" /></label>
                    </div>
                    <div class="auth-actions pf-wrap">
                      <button type="button" class="auth-btn primary" (click)="saveAccount()" [disabled]="acctBusy()">
                        {{ acctBusy() ? 'Saving…' : 'Save' }}
                      </button>
                      <button type="button" class="auth-btn ghost" (click)="cancelAccountEdit()" [disabled]="acctBusy()">Cancel</button>
                    </div>
                  </section>
                }
                @if (acctMsg()) { <p [class]="acctErr() ? 'auth-err' : 'auth-ok'" class="pf-pad">{{ acctMsg() }}</p> }

                <!-- Copilots on this account + leave/delete (self only) -->
                @if (!readOnly()) {
                  <section class="pf-sec">
                    <h3 class="pf-h3">Co-pilots</h3>
                    @if (copilots().length === 0) {
                      <p class="auth-note">No co-pilots. Use the <strong>Co-pilot</strong> pill above to invite one.</p>
                    } @else {
                      <ul class="pf-timeline">
                        @for (c of copilots(); track c.memberUserId) {
                          <li>
                            <span class="pf-tl-main">{{ c.name }}</span>
                            <button type="button" class="auth-btn ghost pf-sm" (click)="removeCopilot(acct, c.memberUserId)" [disabled]="actBusy()">Remove</button>
                          </li>
                        }
                      </ul>
                    }

                    <hr class="pf-hr" />
                    <p class="auth-note">
                      Leaving the game? <strong>Orphan</strong> this account to remove it from your profile while
                      keeping all its history intact — strongly preferred over deleting.
                    </p>
                    <div class="auth-actions pf-wrap">
                      <button type="button" class="auth-btn" (click)="orphan(acct)" [disabled]="actBusy()">Remove from my profile (orphan)</button>
                      @if (canDelete()) {
                        <button type="button" class="auth-btn danger" (click)="deleteAccount(acct)" [disabled]="actBusy()">Delete permanently</button>
                      }
                    </div>
                    @if (actMsg()) { <p [class]="actErr() ? 'auth-err' : 'auth-ok'">{{ actMsg() }}</p> }
                  </section>
                }
              </div>
            }
          </section>
        }

        <!-- Requests you've sent (self) — rescindable -->
        @if (!readOnly() && outgoingTransfers().length > 0) {
          <div class="auth-card">
            <h3 class="pf-h3">Requests you've sent</h3>
            <ul class="pf-timeline">
              @for (t of outgoingTransfers(); track t.id) {
                <li>
                  <span class="pf-tl-main pf-pending" [innerHTML]="outgoingLabel(t)"></span>
                  <span class="pf-tl-date">{{ t.status === 'pending_counterparty' ? 'awaiting them' : 'awaiting admin' }}</span>
                  <button type="button" class="auth-btn ghost pf-sm" (click)="cancelTransfer(t.id)" [disabled]="actBusy()">Rescind</button>
                </li>
              }
            </ul>
          </div>
        }

        <!-- Accounts this member co-drives (pilot) — read-only summary -->
        @if (!readOnly() && piloted().length > 0) {
          <div class="auth-card">
            <h3 class="pf-h3">Co-piloting</h3>
            <p class="auth-note">Accounts you co-drive (owned by someone else).</p>
            <ul class="pf-timeline">
              @for (a of piloted(); track a.id) {
                <li>
                  <span class="pf-tl-main">{{ a.in_game_name || '(unnamed)' }}</span>
                  <span class="pf-tl-date">#{{ pad(a.server_number) }}{{ a.alliance_id ? ' · ' + allianceLabel(a.alliance_id) : '' }}</span>
                </li>
              }
            </ul>
          </div>
        }

        <!-- Preferences (member-level, self only) — static + Edit toggle -->
        @if (!readOnly()) {
          <div class="auth-card">
            <div class="pf-sec-head">
              <h3 class="pf-h3">Preferences</h3>
              @if (!editingPrefs()) {
                <button type="button" class="auth-btn ghost pf-sm" (click)="startPrefsEdit()">Edit</button>
              }
            </div>
            @if (!editingPrefs()) {
              <dl class="pf-dl pf-dl-wide">
                <dt>Primary language</dt><dd>{{ langLabel(profile()?.primary_lang, profile()?.primary_lang_other) }}</dd>
                <dt>Secondary language</dt><dd>{{ langLabel(profile()?.secondary_lang, profile()?.secondary_lang_other) }}</dd>
                <dt>Country of origin</dt><dd>{{ profile()?.country_origin || '—' }}</dd>
                <dt>Current country</dt><dd>{{ profile()?.country_current || '—' }}</dd>
                <dt>Timezone</dt><dd>{{ tzLabel(profile()?.timezone) }}</dd>
                <dt>Gender</dt><dd>{{ genderLabel(profile()?.gender ?? 'n_a') }}</dd>
              </dl>
            } @else {
              <label class="auth-field">
                <span>Primary preferred language</span>
                <select [value]="primaryLang()" (change)="primaryLang.set(val($event))">
                  <option value="">—</option>
                  @for (l of languages; track l.value) { <option [value]="l.value">{{ l.emoji }} {{ l.label }}</option> }
                  <option value="other">Other…</option>
                </select>
              </label>
              @if (primaryLang() === 'other') {
                <label class="auth-field"><span>Primary language (other)</span><input [value]="primaryLangOther()" (input)="primaryLangOther.set(val($event))" placeholder="language" /></label>
              }
              <label class="auth-field">
                <span>Secondary preferred language</span>
                <select [value]="secondaryLang()" (change)="secondaryLang.set(val($event))">
                  <option value="">—</option>
                  @for (l of languages; track l.value) { <option [value]="l.value">{{ l.emoji }} {{ l.label }}</option> }
                  <option value="other">Other…</option>
                </select>
              </label>
              @if (secondaryLang() === 'other') {
                <label class="auth-field"><span>Secondary language (other)</span><input [value]="secondaryLangOther()" (input)="secondaryLangOther.set(val($event))" placeholder="language" /></label>
              }
              <label class="auth-field"><span>Country of origin</span><input [value]="countryOrigin()" (input)="countryOrigin.set(val($event))" placeholder="e.g. United States" /></label>
              <label class="auth-field"><span>Current country</span><input [value]="countryCurrent()" (input)="countryCurrent.set(val($event))" placeholder="e.g. Mexico" /></label>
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
              <div class="auth-actions pf-wrap">
                <button type="button" class="auth-btn primary" (click)="saveDetails()" [disabled]="detailsBusy()">
                  {{ detailsBusy() ? 'Saving…' : 'Save Preferences' }}
                </button>
                <button type="button" class="auth-btn ghost" (click)="cancelPrefsEdit()" [disabled]="detailsBusy()">Cancel</button>
              </div>
            }
            @if (detailsMsg()) { <p [class]="detailsErr() ? 'auth-err' : 'auth-ok'">{{ detailsMsg() }}</p> }
          </div>

          <!-- Discord (self only) -->
          <div class="auth-card">
            <h3 class="pf-h3">Discord</h3>
            @if (discordName(); as name) {
              <p class="auth-note">Linked as <strong>{{ name }}</strong>.</p>
              <button type="button" class="auth-btn ghost" (click)="unlink()" [disabled]="busy()">
                {{ busy() ? 'Working…' : 'Unlink Discord' }}
              </button>
            } @else {
              <p class="auth-note">Link your Discord account for coordination features. Optional, never used to sign in.</p>
              <button type="button" class="auth-btn" (click)="link()" [disabled]="busy()">
                {{ busy() ? 'Redirecting…' : '🎮 Link Discord' }}
              </button>
            }
            @if (msg()) { <p class="auth-err">{{ msg() }}</p> }
          </div>
        }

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
      .pf-id {
        display: flex;
        gap: 14px;
        align-items: center;
      }
      .pf-id-edit {
        margin-left: auto;
      }
      .pf-avatar {
        width: 64px;
        height: 64px;
        border-radius: 14px;
        border: 1px solid var(--border);
        flex: none;
      }
      .pf-avatar-grid {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 12px;
      }
      .pf-avatar-opt {
        padding: 2px;
        border: 2px solid transparent;
        border-radius: 12px;
        background: none;
        cursor: pointer;
      }
      .pf-avatar-opt.sel {
        border-color: var(--kvk-accent);
      }
      .pf-avatar-opt img {
        width: 44px;
        height: 44px;
        border-radius: 10px;
        display: block;
      }
      .pf-dl {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 6px 14px;
        margin: 0;
      }
      .pf-dl-wide {
        grid-template-columns: 140px 1fr;
      }
      .pf-dl dt {
        color: var(--text-muted);
        text-transform: uppercase;
        font-size: var(--fs-micro);
        letter-spacing: 0.04em;
        align-self: center;
      }
      .pf-dl dd {
        margin: 0;
      }
      .pf-h3 {
        margin: 0 0 4px;
        color: var(--kvk-accent);
      }
      .pf-sec-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .pf-sub {
        margin: 14px 0 4px;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
      }
      .pf-pills {
        display: flex;
        gap: 8px;
        margin-top: 12px;
      }
      .pf-pill {
        cursor: pointer;
        border: 1px solid var(--border);
        border-radius: 999px;
        background: var(--bg-card2);
        color: var(--text-secondary);
        font: inherit;
        font-size: var(--fs-label);
        padding: 4px 12px;
      }
      .pf-pill:hover {
        border-color: var(--kvk-accent);
        color: var(--kvk-accent);
      }
      .pf-accounts {
        display: flex;
        flex-direction: column;
      }
      .pf-tabs {
        display: flex;
        flex-wrap: wrap;
        gap: 4px;
        padding: 0 2px;
        position: relative;
        z-index: 1;
      }
      .pf-tab {
        padding: 8px 14px;
        border: 1px solid var(--border);
        border-bottom: none;
        border-radius: 10px 10px 0 0;
        background: var(--bg-card2);
        color: var(--text-muted);
        cursor: pointer;
        font: inherit;
        margin-bottom: -1px;
      }
      .pf-tab.active {
        background: var(--bg-card);
        border-color: var(--border);
        color: var(--text-primary);
        border-top: 2px solid var(--kvk-accent);
      }
      .pf-tab-tag {
        color: var(--text-secondary);
        font-weight: 700;
      }
      .pf-tab.active .pf-tab-tag {
        color: var(--kvk-accent);
      }
      .pf-tab-srv {
        color: var(--text-muted);
        font-size: var(--fs-micro);
      }
      .pf-tab-add {
        border-style: dashed;
        color: var(--text-muted);
      }
      .pf-panel {
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 0 12px 12px 12px;
        padding: 4px 18px;
      }
      .pf-sec {
        padding: 16px 0;
        border-bottom: 1px solid var(--border);
      }
      .pf-sec:last-child {
        border-bottom: none;
      }
      .pf-pad {
        padding: 0 0 12px;
      }
      .pf-hist {
        margin-top: 12px;
      }
      .pf-hist summary {
        cursor: pointer;
        color: var(--text-muted);
        font-size: var(--fs-label);
      }
      .pf-row {
        display: flex;
        gap: 12px;
        flex-wrap: wrap;
      }
      .pf-row .auth-field {
        flex: 1;
        min-width: 120px;
      }
      .pf-rank {
        font-weight: 700;
      }
      .pf-wrap {
        flex-wrap: wrap;
      }
      .pf-hr {
        border: 0;
        border-top: 1px solid var(--border);
        margin: 14px 0;
      }
      .auth-btn.danger {
        border-color: var(--accent-red-dim);
        color: var(--accent-red);
      }
      .pf-sm {
        padding: 3px 10px;
        font-size: var(--fs-label);
      }
      .pf-inbox {
        border-left: 3px solid var(--kvk-accent);
      }
      .pf-inbox-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 6px 0;
        border-bottom: 1px solid var(--border);
        font-size: var(--fs-label);
      }
      .pf-inbox-row:last-of-type {
        border-bottom: none;
      }
      .pf-inbox-actions {
        display: flex;
        gap: 6px;
        white-space: nowrap;
      }
      .pf-countdown {
        color: var(--kvk-accent);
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
export class ProfilePage implements OnDestroy {
  protected readonly auth = inject(DashboardAuthService);
  private readonly access = inject(ACCESS);
  private readonly store = inject(MemberProfileStore);
  private readonly proofs = inject(AccountProofService);
  private readonly route = inject(ActivatedRoute);

  // static option data
  protected readonly languages = LANGUAGE_OPTIONS;
  protected readonly timezones = TIMEZONE_OPTIONS;
  protected readonly genders = GENDERS;
  protected readonly avatarPresets = AVATAR_PRESETS;
  protected readonly noneValue = ALLIANCE_NONE_VALUE;
  protected readonly otherValue = ALLIANCE_OTHER;
  protected readonly avatarSrc = avatarSrc;

  /** The user whose profile we're viewing (route param), or null = self. */
  private readonly viewUserId = this.route.snapshot.paramMap.get('userId');
  protected readonly readOnly = computed(() => !!this.viewUserId && this.viewUserId !== this.auth.getUserId());
  /** Admins see the full read-only view; plain members get the limited card. */
  private readonly canManage = computed(() => this.access.can('manage-members'));
  protected readonly limitedView = computed(() => this.readOnly() && !this.canManage());
  protected readonly canDelete = computed(() => this.access.role() === 'super_admin');
  protected readonly memberRole = signal<string>('—');
  protected readonly displayName = signal<string | null>(null);

  // loaded data
  protected readonly profile = signal<MemberProfile | null>(null);
  protected readonly accounts = signal<Account[]>([]);
  protected readonly selectedId = signal<string | null>(null);
  protected readonly selected = computed<Account | null>(
    () => this.accounts().find(a => a.id === this.selectedId()) ?? this.accounts()[0] ?? null,
  );
  protected readonly alliances = signal<Alliance[]>([]);
  protected readonly nameHistory = signal<NameHistoryRow[]>([]);
  protected readonly serverHistory = signal<IntervalHistoryRow[]>([]);
  protected readonly allianceHistory = signal<IntervalHistoryRow[]>([]);
  protected readonly pendingAlliance = signal<IntervalHistoryRow | null>(null);
  protected readonly pendingServer = signal<IntervalHistoryRow | null>(null);
  protected readonly loadErr = signal<string | null>(null);

  // live clock for the name-lock countdown (ticks every 30s)
  private readonly nowMs = signal(0);
  private readonly ticker = setInterval(() => this.nowMs.set(this.clock()), 30_000);
  protected readonly lockRemainingMin = computed<number | null>(() => {
    const newest = this.nameHistory()[0];
    if (!newest) return null;
    const ms = new Date(newest.locked_until).getTime() - this.nowMs();
    return ms > 0 ? Math.ceil(ms / 60000) : null;
  });

  // account edit (one toggle covers name/server/alliance/stats)
  protected readonly editingAccount = signal(false);
  protected readonly acctBusy = signal(false);
  protected readonly acctMsg = signal<string | null>(null);
  protected readonly acctErr = signal(false);
  protected readonly nameInput = signal('');
  protected readonly serverNumberInput = signal('8');
  protected readonly allianceSelect = signal<string>(ALLIANCE_NONE_VALUE);
  protected readonly allianceOtherInput = signal('');
  protected readonly governorId = signal('');
  protected readonly power = signal('');
  protected readonly merit = signal('');
  protected readonly tcLevel = signal('');
  protected readonly serverLabel = computed(() => {
    const a = this.selected();
    return a ? fmtServer(a.server_number, 'full') : '—';
  });
  protected readonly currentAllianceLabel = computed(() => this.allianceLabel(this.selected()?.alliance_id ?? null));

  // avatar edit
  protected readonly editingAvatar = signal(false);

  // generic account actions (orphan/delete/copilot-remove)
  protected readonly actBusy = signal(false);
  protected readonly actMsg = signal<string | null>(null);
  protected readonly actErr = signal(false);

  // transfers / copilot
  protected readonly incoming = signal<TransferRequest[]>([]);
  protected readonly inboxMsg = signal<string | null>(null);
  protected readonly inboxErr = signal(false);
  protected readonly copilots = signal<CopilotLink[]>([]);
  protected readonly piloted = signal<Account[]>([]);
  protected readonly outgoingTransfers = signal<TransferRequest[]>([]);

  // relationship dialog (pills)
  protected readonly relKind = signal<'copilot' | 'gift' | null>(null);
  protected readonly relMsg = signal<string | null>(null);
  protected readonly relErr = signal(false);
  /** Fixed counterparty when viewing someone else's profile; null on your own. */
  protected readonly relOther = computed<{ userId: string; name: string } | null>(() => {
    if (!this.readOnly() || !this.viewUserId) return null;
    return { userId: this.viewUserId, name: this.displayName() ?? 'this member' };
  });

  // add-account request form
  protected readonly addFormOpen = signal(false);
  protected readonly naName = signal('');
  protected readonly naGov = signal('');
  protected readonly naPower = signal('');
  protected readonly naMerit = signal('');
  protected readonly naFileName = signal('');
  private naFile: File | null = null;
  protected readonly addBusy = signal(false);
  protected readonly addMsg = signal<string | null>(null);
  protected readonly addErr = signal(false);

  // preferences edit
  protected readonly editingPrefs = signal(false);
  protected readonly primaryLang = signal('');
  protected readonly secondaryLang = signal('');
  protected readonly primaryLangOther = signal('');
  protected readonly secondaryLangOther = signal('');
  protected readonly countryOrigin = signal('');
  protected readonly countryCurrent = signal('');
  protected readonly timezone = signal('');
  protected readonly gender = signal<Gender>('n_a');
  protected readonly detailsBusy = signal(false);
  protected readonly detailsMsg = signal<string | null>(null);
  protected readonly detailsErr = signal(false);

  // discord
  protected readonly discordName = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly msg = signal<string | null>(null);

  constructor() {
    this.nowMs.set(this.clock());
    void this.init();
    if (!this.readOnly()) void this.refreshDiscord();
  }

  ngOnDestroy(): void {
    clearInterval(this.ticker);
  }

  /** Date.now() is unavailable in workflow scripts but fine in the browser app. */
  private clock(): number {
    return Date.now();
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected setGender(v: string): void {
    this.gender.set(v as Gender);
  }
  protected pad(n: number): string {
    return String(n).padStart(3, '0');
  }
  protected stat(n: number | null | undefined): string {
    return n == null ? '—' : formatRoster(n);
  }
  protected tagFor(a: Account): string {
    if (!a.alliance_id) return '[—]';
    if (a.alliance_id === ALLIANCE_OTHER) return '[?]';
    const al = this.alliances().find(x => x.id === a.alliance_id);
    return `[${al?.tag ?? a.alliance_id}]`;
  }
  protected isAvatar(preset: string): boolean {
    return (this.profile()?.avatar_key ?? 'preset:a1') === `preset:${preset}`;
  }
  protected presetSrc(preset: string): string {
    return avatarSrc(`preset:${preset}`);
  }

  private async init(): Promise<void> {
    try {
      const uid = this.viewUserId ?? undefined;
      if (!this.readOnly()) await this.store.ensureProfile();
      const [profile, accounts, alliances] = await Promise.all([
        this.store.loadProfile(uid),
        this.store.loadOwnedAccounts(uid),
        this.store.listAlliances(),
      ]);
      this.alliances.set(alliances);
      this.profile.set(profile);
      this.applyDetails(profile);
      this.accounts.set(accounts);
      this.selectedId.set(accounts[0]?.id ?? null);
      this.bindSelectedAccount();
      this.displayName.set(this.readOnly() ? (accounts[0]?.in_game_name ?? null) : (this.auth.displayName() ?? null));
      this.memberRole.set(this.readOnly() ? '—' : this.access.role());
      await this.refreshHistories();
      if (!this.readOnly()) {
        this.piloted.set(await this.store.loadPilotedAccounts());
        this.incoming.set(await this.store.listIncomingTransfers());
        this.outgoingTransfers.set(await this.store.listOutgoingTransfers());
        await this.refreshCopilots();
      }
    } catch (e) {
      this.loadErr.set(e instanceof Error ? e.message : 'Failed to load the profile.');
    }
  }

  protected selectAccount(id: string): void {
    this.selectedId.set(id);
    this.editingAccount.set(false);
    this.acctMsg.set(null);
    this.bindSelectedAccount();
    void this.refreshHistories();
    void this.refreshCopilots();
  }

  private async refreshCopilots(): Promise<void> {
    const id = this.selected()?.id;
    this.copilots.set(id && !this.readOnly() ? await this.store.listAccountCopilots(id) : []);
  }

  private bindSelectedAccount(): void {
    const a = this.selected();
    this.nameInput.set(a?.in_game_name ?? '');
    this.serverNumberInput.set(String(a?.server_number ?? 8));
    this.allianceSelect.set(allianceStoredToSelection(a?.alliance_id));
    this.allianceOtherInput.set(a?.alliance_other ?? '');
    this.governorId.set(a?.governor_id ?? '');
    this.power.set(a?.power != null ? String(a.power) : '');
    this.merit.set(a?.merit != null ? String(a.merit) : '');
    this.tcLevel.set(a?.tc_level != null ? String(a.tc_level) : '');
  }

  private applyDetails(p: MemberProfile | null): void {
    this.primaryLang.set(p?.primary_lang ?? (p?.primary_lang_other ? 'other' : ''));
    this.secondaryLang.set(p?.secondary_lang ?? (p?.secondary_lang_other ? 'other' : ''));
    this.primaryLangOther.set(p?.primary_lang_other ?? '');
    this.secondaryLangOther.set(p?.secondary_lang_other ?? '');
    this.countryOrigin.set(p?.country_origin ?? '');
    this.countryCurrent.set(p?.country_current ?? '');
    this.timezone.set(p?.timezone ?? '');
    this.gender.set(p?.gender ?? 'n_a');
  }

  private async refreshAccounts(selectId?: string): Promise<void> {
    const accounts = await this.store.loadOwnedAccounts();
    this.accounts.set(accounts);
    if (selectId) this.selectedId.set(selectId);
    else if (!accounts.some(a => a.id === this.selectedId())) this.selectedId.set(accounts[0]?.id ?? null);
    this.bindSelectedAccount();
  }

  private async refreshHistories(): Promise<void> {
    const id = this.selected()?.id;
    if (!id) {
      this.nameHistory.set([]);
      this.serverHistory.set([]);
      this.allianceHistory.set([]);
      this.pendingAlliance.set(null);
      this.pendingServer.set(null);
      return;
    }
    const [names, servers, alliances, pa, ps] = await Promise.all([
      this.store.listNameHistory(id),
      this.store.listServerHistory(id),
      this.store.listAllianceHistory(id),
      this.store.pendingAlliance(id),
      this.store.pendingServer(id),
    ]);
    this.nameHistory.set(names);
    this.serverHistory.set(servers);
    this.allianceHistory.set(alliances);
    this.pendingAlliance.set(pa);
    this.pendingServer.set(ps);
  }

  // ── labels / helpers ──
  protected allianceLabel(value: string | null | undefined): string {
    if (value == null) return 'None';
    if (value === ALLIANCE_OTHER) return this.selected()?.alliance_other || 'Other';
    const a = this.alliances().find(x => x.id === value);
    return a ? `${a.tag} · ${a.name}` : value;
  }
  protected langLabel(code: string | null | undefined, other: string | null | undefined): string {
    if (!code) return other?.trim() || '—';
    return this.languages.find(l => l.value === code)?.label ?? code;
  }
  protected tzLabel(code: string | null | undefined): string {
    if (!code) return '—';
    return this.timezones.find(t => t.value === code)?.label ?? code;
  }
  protected genderLabel(g: Gender): string {
    return g === 'n_a' ? '—' : g.charAt(0).toUpperCase() + g.slice(1);
  }
  protected fmtDate(iso: string): string {
    return iso ? iso.slice(0, 10) : '';
  }
  protected intervalLabel(h: IntervalHistoryRow): string {
    return `${this.fmtDate(h.effective_from)} → ${h.ended_at ? this.fmtDate(h.ended_at) : 'current'}`;
  }

  /** Describe an incoming request (I'm the counterparty) using the beneficiary. */
  protected incomingLabel(t: TransferRequest): string {
    const who = `<strong>${t.initiatorName ?? 'A member'}</strong>`;
    const acct = `<strong>${t.accountName ?? 'an account'}</strong>`;
    const iGain = t.beneficiary === t.counterparty; // counterparty = me
    if (t.kind === 'copilot') {
      return iGain
        ? `${who} invites you to co-pilot ${acct}`
        : `${who} asks to co-pilot your ${acct}`;
    }
    return iGain ? `${who} wants to give you ${acct}` : `${who} asks to take your ${acct}`;
  }

  /** Describe an outgoing request (I'm the initiator) using the beneficiary. */
  protected outgoingLabel(t: TransferRequest): string {
    const them = `<strong>${t.counterpartyName ?? 'a member'}</strong>`;
    const acct = `<strong>${t.accountName ?? 'an account'}</strong>`;
    const iGain = t.beneficiary === t.initiator; // initiator = me
    if (t.kind === 'copilot') {
      return iGain ? `You co-pilot ${them}'s ${acct}` : `${them} co-pilots your ${acct}`;
    }
    return iGain ? `${them} gives you ${acct}` : `You give ${acct} to ${them}`;
  }

  // ── avatar ──
  protected toggleAvatarEdit(): void {
    this.editingAvatar.update(v => !v);
  }
  protected async chooseAvatar(preset: string): Promise<void> {
    try {
      await this.store.setAvatar(`preset:${preset}`);
      const p = this.profile();
      if (p) this.profile.set({ ...p, avatar_key: `preset:${preset}` });
    } catch {
      /* non-fatal */
    }
  }

  // ── account edit ──
  protected startAccountEdit(): void {
    this.bindSelectedAccount();
    this.acctMsg.set(null);
    this.acctErr.set(false);
    this.editingAccount.set(true);
  }
  protected cancelAccountEdit(): void {
    this.editingAccount.set(false);
    this.bindSelectedAccount();
  }

  /** Save every changed account field through its respective RPC; aggregate the
   * outcome (name/stats are direct; server/alliance may go to pending approval). */
  protected async saveAccount(): Promise<void> {
    const a = this.selected();
    if (!a) return;
    this.acctBusy.set(true);
    this.acctMsg.set(null);
    this.acctErr.set(false);
    const oks: string[] = [];
    const errs: string[] = [];
    try {
      // name
      if (this.nameInput().trim() !== (a.in_game_name ?? '')) {
        const r = await this.store.changeName(a.id, this.nameInput());
        if (!r.success) {
          errs.push(r.error === 'rate_limited' ? 'name: too many changes today' : 'name: invalid (1–32 chars)');
        } else {
          oks.push('name updated');
        }
      }
      // server
      const srv = Number(this.serverNumberInput());
      if (Number.isFinite(srv) && srv > 0 && srv !== a.server_number) {
        const r = await this.store.requestServer(a.id, srv);
        if (!r.success) errs.push(`server: ${SERVER_ERRORS[r.error ?? ''] ?? r.error}`);
        else oks.push(r.pending ? 'server change pending approval' : 'server updated');
      }
      // alliance
      const stored = allianceSelectionToStored(this.allianceSelect());
      const other = stored === ALLIANCE_OTHER ? this.allianceOtherInput().trim() : undefined;
      const allianceChanged =
        stored !== (a.alliance_id ?? null) || (stored === ALLIANCE_OTHER && other !== (a.alliance_other ?? ''));
      if (allianceChanged) {
        if (stored === ALLIANCE_OTHER && !other) {
          errs.push('alliance: enter the name for "Other"');
        } else {
          const r = await this.store.requestAlliance(a.id, stored, other);
          if (!r.success) errs.push(`alliance: ${SERVER_ERRORS[r.error ?? ''] ?? r.error}`);
          else oks.push(r.pending ? 'alliance change pending approval' : 'alliance updated');
        }
      }
      // stats
      if (this.statsDirty(a)) {
        await this.store.updateAccountStats(a.id, {
          governor_id: this.governorId().trim() || null,
          power: numOrNull(this.power()),
          merit: numOrNull(this.merit()),
          tc_level: numOrNull(this.tcLevel()),
        });
        oks.push('details saved');
      }

      await this.refreshAccounts();
      await this.refreshHistories();
      if (errs.length) {
        this.acctErr.set(true);
        this.acctMsg.set(errs.join(' · '));
      } else {
        this.acctMsg.set(oks.length ? `Saved: ${oks.join(' · ')}.` : 'No changes.');
        this.editingAccount.set(false);
      }
    } catch (e) {
      this.acctErr.set(true);
      this.acctMsg.set(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      this.acctBusy.set(false);
    }
  }

  private statsDirty(a: Account): boolean {
    return (
      (this.governorId().trim() || null) !== (a.governor_id ?? null) ||
      numOrNull(this.power()) !== (a.power ?? null) ||
      numOrNull(this.merit()) !== (a.merit ?? null) ||
      numOrNull(this.tcLevel()) !== (a.tc_level ?? null)
    );
  }

  // ── add-account request ──
  protected toggleAddForm(): void {
    this.addFormOpen.update(v => !v);
    this.addMsg.set(null);
    this.addErr.set(false);
  }
  protected onProofPicked(e: Event): void {
    this.naFile = (e.target as HTMLInputElement).files?.[0] ?? null;
    this.naFileName.set(this.naFile?.name ?? '');
  }
  protected async submitAccountRequest(): Promise<void> {
    this.addMsg.set(null);
    this.addErr.set(false);
    const power = numOrNull(this.naPower());
    const merit = numOrNull(this.naMerit());
    if (!this.naName().trim() || !this.naGov().trim() || power === null || merit === null || !this.naFile) {
      this.addErr.set(true);
      this.addMsg.set('Name, governor ID, power, merit, and a screenshot are all required.');
      return;
    }
    this.addBusy.set(true);
    try {
      const proof = await this.proofs.upload(this.naFile);
      const r = await this.store.requestAccountCreation({
        inGameName: this.naName(),
        governorId: this.naGov(),
        power,
        merit,
        screenshotPath: proof.path,
      });
      if (!r.success) {
        this.addErr.set(true);
        this.addMsg.set(ACCT_REQ_ERRORS[r.error ?? ''] ?? `Request failed: ${r.error}`);
        await this.proofs.remove(proof.path);
        return;
      }
      if (r.pending) {
        this.addMsg.set('Submitted for review. A server admin will approve it.');
        this.resetAddForm();
      } else {
        this.resetAddForm();
        this.addFormOpen.set(false);
        await this.refreshAccounts(r.accountId);
        await this.refreshHistories();
      }
    } catch (e) {
      this.addErr.set(true);
      this.addMsg.set(e instanceof Error ? e.message : 'Could not submit the request.');
    } finally {
      this.addBusy.set(false);
    }
  }
  private resetAddForm(): void {
    this.naName.set('');
    this.naGov.set('');
    this.naPower.set('');
    this.naMerit.set('');
    this.naFileName.set('');
    this.naFile = null;
  }

  // ── orphan / delete / copilot-remove ──
  protected async orphan(acct: Account): Promise<void> {
    if (typeof window !== 'undefined' &&
        !window.confirm(`Remove "${acct.in_game_name ?? 'this account'}" from your profile? Its history is preserved; an admin can reassign it later.`)) {
      return;
    }
    this.actBusy.set(true);
    this.actMsg.set(null);
    this.actErr.set(false);
    try {
      await this.store.orphanAccount(acct.id);
      await this.refreshAccounts();
      await this.refreshHistories();
      this.actMsg.set('Account removed from your profile.');
    } catch (e) {
      this.actErr.set(true);
      this.actMsg.set(e instanceof Error ? e.message : 'Failed.');
    } finally {
      this.actBusy.set(false);
    }
  }

  protected async deleteAccount(acct: Account): Promise<void> {
    if (typeof window === 'undefined') return;
    const typed = window.prompt(
      `PERMANENT DELETE destroys this account AND its history — this cannot be undone.\nPrefer "orphan" to preserve history.\n\nType DELETE to confirm:`,
    );
    if (typed !== 'DELETE') return;
    this.actBusy.set(true);
    this.actMsg.set(null);
    this.actErr.set(false);
    try {
      await this.store.deleteAccount(acct.id);
      await this.refreshAccounts();
      await this.refreshHistories();
      this.actMsg.set('Account deleted.');
    } catch (e) {
      this.actErr.set(true);
      this.actMsg.set(e instanceof Error ? e.message : 'Delete failed.');
    } finally {
      this.actBusy.set(false);
    }
  }

  protected removeCopilot(acct: Account, memberId: string): void {
    void this.runAction(() => this.store.removeCopilot(acct.id, memberId), 'Co-pilot removed.');
  }
  protected cancelTransfer(id: number): void {
    void this.runAction(() => this.store.cancelTransfer(id), 'Request rescinded.');
  }

  private async runAction(fn: () => Promise<{ success: boolean; error?: string }>, okMsg: string): Promise<void> {
    this.actBusy.set(true);
    this.actMsg.set(null);
    this.actErr.set(false);
    try {
      const r = await fn();
      if (!r.success) {
        this.actErr.set(true);
        this.actMsg.set(TRANSFER_ERRORS[r.error ?? ''] ?? `Failed: ${r.error}`);
      } else {
        this.actMsg.set(okMsg);
        await this.refreshAccounts();
        await this.refreshCopilots();
        this.piloted.set(await this.store.loadPilotedAccounts());
        this.outgoingTransfers.set(await this.store.listOutgoingTransfers());
      }
    } catch (e) {
      this.actErr.set(true);
      this.actMsg.set(e instanceof Error ? e.message : 'Failed.');
    } finally {
      this.actBusy.set(false);
    }
  }

  // ── relationship pills ──
  protected openRel(kind: 'copilot' | 'gift'): void {
    this.relMsg.set(null);
    this.relErr.set(false);
    this.relKind.set(kind);
  }
  protected async onRelSubmit(e: RelationshipSubmit): Promise<void> {
    this.actBusy.set(true);
    this.relMsg.set(null);
    this.relErr.set(false);
    try {
      const r = await this.store.requestRelationship(e.accountId, e.kind, e.otherUserId, e.callerIsBeneficiary);
      if (!r.success) {
        this.relErr.set(true);
        this.relMsg.set(TRANSFER_ERRORS[r.error ?? ''] ?? `Failed: ${r.error}`);
      } else {
        this.relMsg.set('Request sent — awaiting their response.');
        this.relKind.set(null);
        this.outgoingTransfers.set(await this.store.listOutgoingTransfers());
        await this.refreshCopilots();
      }
    } catch (err) {
      this.relErr.set(true);
      this.relMsg.set(err instanceof Error ? err.message : 'Failed.');
    } finally {
      this.actBusy.set(false);
    }
  }

  /** Accept/decline an incoming request from the profile inbox. */
  protected async respond(id: number, accept: boolean): Promise<void> {
    this.actBusy.set(true);
    this.inboxMsg.set(null);
    this.inboxErr.set(false);
    try {
      const r = await this.store.respondTransfer(id, accept);
      if (!r.success) {
        this.inboxErr.set(true);
        this.inboxMsg.set(TRANSFER_ERRORS[r.error ?? ''] ?? `Failed: ${r.error}`);
      } else {
        this.inboxMsg.set(accept ? 'Accepted.' : 'Declined.');
        this.incoming.set(await this.store.listIncomingTransfers());
        await this.refreshAccounts();
        this.piloted.set(await this.store.loadPilotedAccounts());
      }
    } catch (e) {
      this.inboxErr.set(true);
      this.inboxMsg.set(e instanceof Error ? e.message : 'Failed.');
    } finally {
      this.actBusy.set(false);
    }
  }

  // ── preferences ──
  protected startPrefsEdit(): void {
    this.applyDetails(this.profile());
    this.detailsMsg.set(null);
    this.detailsErr.set(false);
    this.editingPrefs.set(true);
  }
  protected cancelPrefsEdit(): void {
    this.applyDetails(this.profile());
    this.editingPrefs.set(false);
  }
  protected async saveDetails(): Promise<void> {
    this.detailsBusy.set(true);
    this.detailsMsg.set(null);
    this.detailsErr.set(false);
    try {
      const isPrimaryOther = this.primaryLang() === 'other';
      const isSecondaryOther = this.secondaryLang() === 'other';
      await this.store.saveDetails({
        primary_lang: isPrimaryOther ? null : (emptyToNull(this.primaryLang()) as never),
        secondary_lang: isSecondaryOther ? null : (emptyToNull(this.secondaryLang()) as never),
        primary_lang_other: isPrimaryOther ? emptyToNull(this.primaryLangOther()) : null,
        secondary_lang_other: isSecondaryOther ? emptyToNull(this.secondaryLangOther()) : null,
        country_origin: emptyToNull(this.countryOrigin()),
        country_current: emptyToNull(this.countryCurrent()),
        timezone: emptyToNull(this.timezone()),
        gender: this.gender(),
      });
      this.detailsMsg.set('Preferences saved.');
      const p = await this.store.loadProfile();
      this.profile.set(p);
      this.applyDetails(p);
      this.editingPrefs.set(false);
    } catch (e) {
      this.detailsErr.set(true);
      this.detailsMsg.set(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      this.detailsBusy.set(false);
    }
  }

  // ── discord ──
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
/** Blank → null; else the parsed integer. */
function numOrNull(v: string): number | null {
  const t = v.trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/** Friendly messages for the request RPCs' structured error codes. */
const SERVER_ERRORS: Record<string, string> = {
  req_pending: 'a pending request already exists',
  invalid: 'invalid value',
};

/** Friendly messages for the account-creation request RPC. */
const ACCT_REQ_ERRORS: Record<string, string> = {
  invalid: 'Name, governor ID, power, and merit are all required.',
};

/** Friendly messages for the relationship/transfer RPCs. */
const TRANSFER_ERRORS: Record<string, string> = {
  forbidden: "You don't have permission for that.",
  invalid: 'Pick a different member.',
  not_owner: 'The current owner must be the other party for that direction.',
  already_linked: 'That member is already on this account.',
  transfer_pending: 'This account already has a pending request.',
  not_found: 'That request no longer exists.',
  not_pending: 'That request was already resolved.',
};
