import { ChangeDetectionStrategy, Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { DashboardAuthService } from '@core/services/dashboard-auth.service';
import { ACCESS } from '@core/access/access.service';
import {
  MemberProfileStore,
  type AccountWithOwner,
  type CopilotLink,
  type OrphanAccount,
  type OrphanClaim,
  type TransferRequest,
} from '@core/member/member-profile.store';
import { AccountProofService } from '@core/services/account-proof.service';
import { MemberPickerComponent } from '@shared/components/member-picker/member-picker.component';
import { AccountPickerComponent } from '@shared/components/account-picker/account-picker.component';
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

/**
 * Profile page — a member's human profile (avatar, languages, country, timezone,
 * gender) plus a TAB per owned account, each with its in-game name (+ nickname
 * history + 1hr edit lock), server, alliance, game stats, and rank. Account/server/
 * alliance changes route through request RPCs (pending→approval, or auto-apply when
 * no admin exists). `/profile/:userId` renders another member's profile READ-ONLY
 * (admin link from the Members page); `/profile` is the self editor.
 */
@Component({
  selector: 'app-profile',
  imports: [RouterLink, MemberPickerComponent, AccountPickerComponent],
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

        <!-- Incoming requests awaiting YOUR confirmation (copilot invites / gifts) -->
        @if (!readOnly() && incoming().length > 0) {
          <div class="auth-card pf-inbox">
            <h3 class="pf-h3">Incoming requests</h3>
            @for (t of incoming(); track t.id) {
              <div class="pf-inbox-row">
                <span>
                  @if (t.kind === 'copilot') {
                    <strong>{{ t.initiatorName }}</strong> invites you to co-pilot <strong>{{ t.accountName || 'their account' }}</strong>
                  } @else if (t.kind === 'swap') {
                    <strong>{{ t.initiatorName }}</strong> wants to swap their <strong>{{ t.accountName || 'account' }}</strong>
                    for your <strong>{{ t.counterAccountName || 'account' }}</strong>
                  } @else {
                    <strong>{{ t.initiatorName }}</strong> wants to transfer <strong>{{ t.accountName || 'an account' }}</strong> to you
                  }
                </span>
                <span class="pf-inbox-actions">
                  <button type="button" class="auth-btn primary pf-sm" (click)="respond(t.id, true)" [disabled]="actBusy()">Accept</button>
                  <button type="button" class="auth-btn ghost pf-sm" (click)="respond(t.id, false)" [disabled]="actBusy()">Decline</button>
                </span>
              </div>
            }
            @if (inboxMsg()) { <p [class]="inboxErr() ? 'auth-err' : 'auth-ok'">{{ inboxMsg() }}</p> }
          </div>
        }

        <!-- Identity + avatar (member-level) -->
        <div class="auth-card">
          <div class="pf-id">
            <img class="pf-avatar" [src]="avatarSrc(profile()?.avatar_key)" alt="avatar" />
            <dl class="pf-dl">
              <dt>Display name</dt><dd>{{ displayName() ?? '—' }}</dd>
              <dt>Dashboard role</dt><dd><strong>{{ memberRole() }}</strong></dd>
            </dl>
          </div>
          @if (!readOnly()) {
            <div class="pf-avatar-grid">
              @for (p of avatarPresets; track p) {
                <button type="button" class="pf-avatar-opt" [class.sel]="isAvatar(p)" (click)="chooseAvatar(p)">
                  <img [src]="presetSrc(p)" [alt]="p" />
                </button>
              }
            </div>
          }
        </div>

        <!-- Accounts: one bounded panel, tabs as its header, sections within —
             so it's visually clear everything inside pertains to the selected account. -->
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

          <!-- Add-account request: reviewed by a server admin (name + gov id +
               power + merit + a verification screenshot are required). -->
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
              <!-- In-game name + history -->
              <section class="pf-sec">
                <h3 class="pf-h3">In-game name</h3>
                @if (!readOnly()) {
                  @if (lockRemainingMin() !== null) {
                    <p class="auth-note pf-countdown">
                      ⏳ Editable for ~{{ lockRemainingMin() }} more min — further changes now overwrite your most recent entry.
                    </p>
                  }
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
                } @else {
                  <p class="auth-server">{{ acct.in_game_name || '—' }}</p>
                }

                <h4 class="pf-sub">Name history</h4>
                @if (nameHistory().length === 0) {
                  <p class="auth-note">No name changes recorded yet.</p>
                } @else {
                  <ul class="pf-timeline">
                    @for (n of nameHistory(); track n.id) {
                      <li>
                        <span class="pf-tl-main">{{ n.name }}</span>
                        <span class="pf-tl-date">{{ fmtDate(n.created_at) }}</span>
                      </li>
                    }
                  </ul>
                  <p class="auth-note">Up to 25 names are kept; older ones drop off. An admin can remove a mistaken name.</p>
                }
              </section>

              <!-- Server -->
              <section class="pf-sec">
                <h3 class="pf-h3">Server</h3>
                <p class="auth-note">Current: <strong>{{ serverLabel() }}</strong></p>
                @if (pendingServer(); as ps) {
                  <p class="auth-note pf-pending">⏳ Awaiting approval: <strong>{{ ps.value }}</strong></p>
                }
                @if (!readOnly()) {
                  <div class="pf-row">
                    <label class="auth-field">
                      <span>Request server number</span>
                      <input type="number" [value]="serverNumberInput()" (input)="serverNumberInput.set(val($event))" min="1" />
                    </label>
                  </div>
                  <div class="auth-actions">
                    <button type="button" class="auth-btn primary" (click)="requestServer()" [disabled]="serverBusy()">
                      {{ serverBusy() ? 'Submitting…' : 'Request server' }}
                    </button>
                  </div>
                  @if (serverMsg()) { <p [class]="serverErr() ? 'auth-err' : 'auth-ok'">{{ serverMsg() }}</p> }
                }
                <h4 class="pf-sub">Server history</h4>
                @if (serverHistory().length === 0) {
                  <p class="auth-note">—</p>
                } @else {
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
              </section>

              <!-- Alliance -->
              <section class="pf-sec">
                <h3 class="pf-h3">Alliance</h3>
                <p class="auth-note">Current: <strong>{{ currentAllianceLabel() }}</strong></p>
                @if (pendingAlliance(); as p) {
                  <p class="auth-note pf-pending">⏳ Awaiting approval: <strong>{{ allianceLabel(p.value) }}</strong></p>
                }
                @if (!readOnly()) {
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
                }
                @if (allianceHistory().length > 0) {
                  <h4 class="pf-sub">Alliance history</h4>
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
              </section>

              <!-- Account Details (stats + rank) -->
              <section class="pf-sec">
                <h3 class="pf-h3">Account Details</h3>
                <p class="auth-note">Rank: <span class="pf-rank">{{ acct.rank ?? '—' }}</span> <span class="auth-note">(set by alliance admins)</span></p>
                @if (!readOnly()) {
                  <label class="auth-field"><span>Governor ID</span><input [value]="governorId()" (input)="governorId.set(val($event))" placeholder="in-game id" /></label>
                  <div class="pf-row">
                    <label class="auth-field"><span>Power</span><input type="number" [value]="power()" (input)="power.set(val($event))" min="0" /></label>
                    <label class="auth-field"><span>Merit</span><input type="number" [value]="merit()" (input)="merit.set(val($event))" min="0" /></label>
                    <label class="auth-field"><span>TC level (1–40)</span><input type="number" [value]="tcLevel()" (input)="tcLevel.set(val($event))" min="1" max="40" /></label>
                  </div>
                  <div class="auth-actions">
                    <button type="button" class="auth-btn primary" (click)="saveStats()" [disabled]="statsBusy()">
                      {{ statsBusy() ? 'Saving…' : 'Save Details' }}
                    </button>
                  </div>
                  @if (statsMsg()) { <p [class]="statsErr() ? 'auth-err' : 'auth-ok'">{{ statsMsg() }}</p> }
                } @else {
                  <dl class="pf-dl">
                    <dt>Governor ID</dt><dd>{{ acct.governor_id ?? '—' }}</dd>
                    <dt>Power</dt><dd>{{ acct.power ?? '—' }}</dd>
                    <dt>Merit</dt><dd>{{ acct.merit ?? '—' }}</dd>
                    <dt>TC level</dt><dd>{{ acct.tc_level ?? '—' }}</dd>
                  </dl>
                }
              </section>

              <!-- Account actions -->
              @if (!readOnly()) {
                <section class="pf-sec">
                  <h3 class="pf-h3">Copilots</h3>
                  <p class="auth-note">A copilot co-drives this account (view access, no ownership). They must accept your invite.</p>
                  @if (copilots().length > 0) {
                    <ul class="pf-timeline">
                      @for (c of copilots(); track c.memberUserId) {
                        <li>
                          <span class="pf-tl-main">{{ c.name }}</span>
                          <button type="button" class="auth-btn ghost pf-sm" (click)="removeCopilot(acct, c.memberUserId)" [disabled]="actBusy()">Remove</button>
                        </li>
                      }
                    </ul>
                  }
                  @if (pendingCopilotInvites().length > 0) {
                    <ul class="pf-timeline">
                      @for (t of pendingCopilotInvites(); track t.id) {
                        <li>
                          <span class="pf-tl-main pf-pending">⏳ {{ t.counterpartyName }} (invited)</span>
                          <button type="button" class="auth-btn ghost pf-sm" (click)="cancelTransfer(t.id)" [disabled]="actBusy()">Rescind</button>
                        </li>
                      }
                    </ul>
                  }
                  <app-member-picker placeholder="Invite a copilot by name…" [exclude]="pickerExclude()" (picked)="inviteCopilot(acct, $event.userId, $event.name)" />

                  <hr class="pf-hr" />
                  <h3 class="pf-h3">Transfer ownership</h3>
                  @if (outgoingTransfer(); as t) {
                    <p class="auth-note pf-pending">
                      ⏳ Offered to <strong>{{ t.counterpartyName }}</strong> —
                      {{ t.status === 'pending_counterparty' ? 'awaiting their acceptance' : 'awaiting admin approval' }}.
                    </p>
                    <div class="auth-actions pf-wrap">
                      <button type="button" class="auth-btn" (click)="cancelTransfer(t.id)" [disabled]="actBusy()">Cancel offer</button>
                    </div>
                  } @else {
                    <p class="auth-note">Give this account to another member. They accept, then an admin approves; you're then detached.</p>
                    <app-member-picker placeholder="Transfer to member by name…" [exclude]="pickerExclude()" (picked)="requestTransfer(acct, $event.userId, $event.name)" />
                  }

                  <hr class="pf-hr" />
                  <h3 class="pf-h3">Swap with another account</h3>
                  @if (outgoingSwap(); as t) {
                    <p class="auth-note pf-pending">
                      ⏳ Offered to swap <strong>{{ t.accountName || 'this account' }}</strong> for
                      <strong>{{ t.counterAccountName || 'their account' }}</strong> ({{ t.counterpartyName }}) —
                      {{ t.status === 'pending_counterparty' ? 'awaiting their acceptance' : 'awaiting admin approval' }}.
                    </p>
                    <div class="auth-actions pf-wrap">
                      <button type="button" class="auth-btn" (click)="cancelTransfer(t.id)" [disabled]="actBusy()">Cancel offer</button>
                    </div>
                  } @else {
                    <p class="auth-note">Trade this account for another member's. They accept, then an admin approves; ownership of both swaps.</p>
                    <app-account-picker placeholder="Swap for an account by name…" [exclude]="swapExclude()" (picked)="requestSwap(acct, $event)" />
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

        <!-- Accounts this member co-drives (pilot) — read-only summary -->
        @if (piloted().length > 0) {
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

        <!-- Unclaimed (orphaned) accounts a member can claim as their own -->
        @if (!readOnly()) {
          <div class="auth-card">
            <h3 class="pf-h3">Unclaimed accounts</h3>
            <p class="auth-note">
              Orphaned accounts (no current owner). If one is yours, claim it — a server admin reviews the claim.
              Its history is preserved and carries forward on approval.
            </p>
            @if (myClaims().length > 0) {
              <h4 class="pf-sub">Your pending claims</h4>
              <ul class="pf-timeline">
                @for (c of myClaims(); track c.id) {
                  <li>
                    <span class="pf-tl-main pf-pending">⏳ {{ c.accountName || 'account' }}</span>
                    <span class="pf-tl-date">awaiting review</span>
                  </li>
                }
              </ul>
            }
            @if (orphanAccounts().length === 0) {
              <p class="auth-note">No unclaimed accounts right now.</p>
            } @else {
              <label class="auth-field">
                <span>Search unclaimed accounts</span>
                <input [value]="orphanQuery()" (input)="orphanQuery.set(val($event))" placeholder="in-game name…" />
              </label>
              <ul class="pf-timeline">
                @for (o of filteredOrphans(); track o.id) {
                  <li>
                    <span class="pf-tl-main">{{ o.inGameName || '(unnamed)' }}</span>
                    <span class="pf-tl-date">#{{ pad(o.serverNumber ?? 0) }}{{ o.allianceOther ? ' · ' + o.allianceOther : '' }}</span>
                    @if (myClaimIds().has(o.id)) {
                      <span class="pf-badge pf-badge-pending">claimed</span>
                    } @else {
                      <button type="button" class="auth-btn ghost pf-sm" (click)="claimOrphan(o)" [disabled]="actBusy()">Claim</button>
                    }
                  </li>
                }
              </ul>
              @if (filteredOrphans().length === 0) { <p class="auth-note">No matches.</p> }
            }
            @if (claimMsg()) { <p [class]="claimErr() ? 'auth-err' : 'auth-ok'">{{ claimMsg() }}</p> }
          </div>
        }

        <!-- Details (member-level) -->
        @if (!readOnly()) {
          <div class="auth-card">
            <h3 class="pf-h3">Preferences</h3>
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
            <div class="auth-actions">
              <button type="button" class="auth-btn primary" (click)="saveDetails()" [disabled]="detailsBusy()">
                {{ detailsBusy() ? 'Saving…' : 'Save Preferences' }}
              </button>
            </div>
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
      .pf-sub {
        margin: 14px 0 4px;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
      }
      /* Accounts panel: the tab strip is the header of one bounded container, and
         all per-account sections live inside its body — so it reads as a single
         "this account" surface. The active tab visually merges into the panel. */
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
      /* The bounded body that holds all the account's sections. */
      .pf-panel {
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 0 12px 12px 12px;
        padding: 4px 18px;
      }
      /* Each account section inside the panel — lighter than a card, divided. */
      .pf-sec {
        padding: 16px 0;
        border-bottom: 1px solid var(--border);
      }
      .pf-sec:last-child {
        border-bottom: none;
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

  // in-game name
  protected readonly nameInput = signal('');
  protected readonly nameBusy = signal(false);
  protected readonly nameMsg = signal<string | null>(null);
  protected readonly nameErr = signal(false);

  // server
  protected readonly serverNumberInput = signal('8');
  protected readonly serverBusy = signal(false);
  protected readonly serverMsg = signal<string | null>(null);
  protected readonly serverErr = signal(false);
  protected readonly serverLabel = computed(() => {
    const a = this.selected();
    return a ? fmtServer(a.server_number, 'full') : '—';
  });

  // alliance
  protected readonly allianceSelect = signal<string>(ALLIANCE_NONE_VALUE);
  protected readonly allianceOtherInput = signal('');
  protected readonly allianceBusy = signal(false);
  protected readonly allianceMsg = signal<string | null>(null);
  protected readonly allianceErr = signal(false);
  protected readonly currentAllianceLabel = computed(() => this.allianceLabel(this.selected()?.alliance_id ?? null));

  // game stats
  protected readonly governorId = signal('');
  protected readonly power = signal('');
  protected readonly merit = signal('');
  protected readonly tcLevel = signal('');
  protected readonly statsBusy = signal(false);
  protected readonly statsMsg = signal<string | null>(null);
  protected readonly statsErr = signal(false);

  // account actions
  protected readonly addBusy = signal(false);
  protected readonly actBusy = signal(false);
  protected readonly actMsg = signal<string | null>(null);
  protected readonly actErr = signal(false);

  // transfers / copilot (1e)
  protected readonly incoming = signal<TransferRequest[]>([]);
  protected readonly inboxMsg = signal<string | null>(null);
  protected readonly inboxErr = signal(false);
  protected readonly copilots = signal<CopilotLink[]>([]);
  protected readonly piloted = signal<Account[]>([]);
  /** The open outgoing transfer (gift) for the selected account, if any. */
  protected readonly outgoingTransfers = signal<TransferRequest[]>([]);
  protected readonly outgoingTransfer = computed<TransferRequest | null>(
    () => this.outgoingTransfers().find(t => t.accountId === this.selected()?.id && t.kind === 'gift') ?? null,
  );
  /** Open copilot invites the owner sent on the selected account (rescindable). */
  protected readonly pendingCopilotInvites = computed<TransferRequest[]>(() =>
    this.outgoingTransfers().filter(t => t.accountId === this.selected()?.id && t.kind === 'copilot'),
  );
  /** The open outgoing SWAP for the selected account, if any. */
  protected readonly outgoingSwap = computed<TransferRequest | null>(
    () => this.outgoingTransfers().find(t => t.accountId === this.selected()?.id && t.kind === 'swap') ?? null,
  );
  /** Accounts to hide from the swap picker: any I already own. */
  protected readonly swapExclude = computed<string[]>(() => this.accounts().map(a => a.id));

  // orphan-claim (1g)
  protected readonly orphanAccounts = signal<OrphanAccount[]>([]);
  protected readonly myClaims = signal<OrphanClaim[]>([]);
  protected readonly orphanQuery = signal('');
  protected readonly claimMsg = signal<string | null>(null);
  protected readonly claimErr = signal(false);
  protected readonly myClaimIds = computed(() => new Set(this.myClaims().map(c => c.accountId)));
  protected readonly filteredOrphans = computed<OrphanAccount[]>(() => {
    const q = this.orphanQuery().trim().toLocaleLowerCase();
    return this.orphanAccounts().filter(o => q === '' || (o.inGameName ?? '').toLocaleLowerCase().includes(q)).slice(0, 25);
  });
  /** Members to hide from the pickers for the selected account: self + already-linked. */
  protected readonly pickerExclude = computed<string[]>(() => {
    const me = this.auth.getUserId();
    return [
      me,
      ...this.copilots().map(c => c.memberUserId),
      ...this.pendingCopilotInvites().map(t => t.counterparty),
    ].filter((v): v is string => !!v);
  });

  // add-account request form
  protected readonly addFormOpen = signal(false);
  protected readonly naName = signal('');
  protected readonly naGov = signal('');
  protected readonly naPower = signal('');
  protected readonly naMerit = signal('');
  protected readonly naFileName = signal('');
  private naFile: File | null = null;
  protected readonly addMsg = signal<string | null>(null);
  protected readonly addErr = signal(false);

  // details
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
        await this.refreshOrphans();
      }
    } catch (e) {
      this.loadErr.set(e instanceof Error ? e.message : 'Failed to load the profile.');
    }
  }

  protected selectAccount(id: string): void {
    this.selectedId.set(id);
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
  protected genderLabel(g: Gender): string {
    return g === 'n_a' ? '—' : g.charAt(0).toUpperCase() + g.slice(1);
  }
  protected fmtDate(iso: string): string {
    return iso ? iso.slice(0, 10) : '';
  }
  protected intervalLabel(h: IntervalHistoryRow): string {
    return `${this.fmtDate(h.effective_from)} → ${h.ended_at ? this.fmtDate(h.ended_at) : 'current'}`;
  }

  // ── avatar ──
  protected async chooseAvatar(preset: string): Promise<void> {
    try {
      await this.store.setAvatar(`preset:${preset}`);
      const p = this.profile();
      if (p) this.profile.set({ ...p, avatar_key: `preset:${preset}` });
    } catch {
      /* non-fatal */
    }
  }

  // ── actions ──
  protected async saveName(): Promise<void> {
    const id = this.selected()?.id;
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

  protected async requestServer(): Promise<void> {
    const id = this.selected()?.id;
    if (!id) return;
    this.serverBusy.set(true);
    this.serverMsg.set(null);
    this.serverErr.set(false);
    try {
      const r = await this.store.requestServer(id, Number(this.serverNumberInput()));
      if (!r.success) {
        this.serverErr.set(true);
        this.serverMsg.set(SERVER_ERRORS[r.error ?? ''] ?? `Request failed: ${r.error}`);
      } else {
        this.serverMsg.set(r.pending ? 'Request submitted — awaiting approval.' : 'Server updated.');
        await this.refreshAccounts();
        await this.refreshHistories();
      }
    } catch (e) {
      this.serverErr.set(true);
      this.serverMsg.set(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      this.serverBusy.set(false);
    }
  }

  protected async requestAlliance(): Promise<void> {
    const id = this.selected()?.id;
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
      const r = await this.store.requestAlliance(id, stored, note);
      if (!r.success) {
        this.allianceErr.set(true);
        this.allianceMsg.set(SERVER_ERRORS[r.error ?? ''] ?? `Request failed: ${r.error}`);
      } else {
        this.allianceMsg.set(r.pending ? 'Request submitted — awaiting admin approval.' : 'Alliance updated.');
        await this.refreshAccounts();
        await this.refreshHistories();
      }
    } catch (e) {
      this.allianceErr.set(true);
      this.allianceMsg.set(e instanceof Error ? e.message : 'Request failed.');
    } finally {
      this.allianceBusy.set(false);
    }
  }

  protected async saveStats(): Promise<void> {
    const id = this.selected()?.id;
    if (!id) return;
    this.statsBusy.set(true);
    this.statsMsg.set(null);
    this.statsErr.set(false);
    try {
      await this.store.updateAccountStats(id, {
        governor_id: this.governorId().trim() || null,
        power: numOrNull(this.power()),
        merit: numOrNull(this.merit()),
        tc_level: numOrNull(this.tcLevel()),
      });
      this.statsMsg.set('Stats saved.');
      await this.refreshAccounts();
    } catch (e) {
      this.statsErr.set(true);
      this.statsMsg.set(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      this.statsBusy.set(false);
    }
  }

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
      // Upload the screenshot first (guards: image-only, ≤5MB, 100MB bucket cap).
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
        await this.proofs.remove(proof.path); // roll back the orphaned upload
        return;
      }
      if (r.pending) {
        this.addMsg.set('Submitted for review. A server admin will approve it.');
        this.resetAddForm();
      } else {
        // auto-created (no reviewer exists) → show the new account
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

  protected async orphan(acct: Account): Promise<void> {
    if (typeof window !== 'undefined' &&
        !window.confirm(`Remove "${acct.in_game_name ?? 'this account'}" from your profile? Its history is preserved; you can reclaim it later.`)) {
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

  // ── transfers / copilot actions ──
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

  protected inviteCopilot(acct: Account, memberId: string, memberName: string): void {
    if (typeof window !== 'undefined' &&
        !window.confirm(`Invite ${memberName} to co-pilot "${acct.in_game_name ?? 'this account'}"? They'll need to accept.`)) {
      return;
    }
    void this.runAction(() => this.store.inviteCopilot(acct.id, memberId), 'Copilot invited — awaiting their acceptance.');
  }
  protected removeCopilot(acct: Account, memberId: string): void {
    void this.runAction(() => this.store.removeCopilot(acct.id, memberId), 'Copilot removed.');
  }
  protected requestTransfer(acct: Account, memberId: string, memberName: string): void {
    if (typeof window !== 'undefined' &&
        !window.confirm(`Transfer ownership of "${acct.in_game_name ?? 'this account'}" to ${memberName}? They must accept and an admin must approve; you'll then be detached from it.`)) {
      return;
    }
    void this.runAction(() => this.store.requestTransfer(acct.id, memberId), 'Transfer offered — awaiting their acceptance.');
  }
  protected cancelTransfer(id: number): void {
    void this.runAction(() => this.store.cancelTransfer(id), 'Transfer cancelled.');
  }

  /** Offer to swap the selected account for another member's picked account. */
  protected requestSwap(acct: Account, target: AccountWithOwner): void {
    if (typeof window !== 'undefined' &&
        !window.confirm(
          `Swap "${acct.in_game_name ?? 'this account'}" for ${target.ownerName ?? 'another member'}'s ` +
          `"${target.inGameName ?? 'account'}"? They must accept and an admin must approve; then ownership of both swaps.`,
        )) {
      return;
    }
    void this.runAction(() => this.store.requestSwap(acct.id, target.id), 'Swap offered — awaiting their acceptance.');
  }

  // ── orphan-claim actions ──
  private async refreshOrphans(): Promise<void> {
    if (this.readOnly()) return;
    const [orphans, claims] = await Promise.all([this.store.listOrphanAccounts(), this.store.listMyOrphanClaims()]);
    this.orphanAccounts.set(orphans);
    this.myClaims.set(claims);
  }

  protected async claimOrphan(o: OrphanAccount): Promise<void> {
    const note =
      typeof window !== 'undefined'
        ? window.prompt(`Claim "${o.inGameName ?? 'this account'}"? Add an optional note for the reviewer:`, '')
        : '';
    if (note === null) return; // cancelled the prompt
    this.actBusy.set(true);
    this.claimMsg.set(null);
    this.claimErr.set(false);
    try {
      const r = await this.store.requestOrphanClaim(o.id, note || undefined);
      if (!r.success) {
        this.claimErr.set(true);
        this.claimMsg.set(CLAIM_ERRORS[r.error ?? ''] ?? `Claim failed: ${r.error}`);
      } else {
        this.claimMsg.set('Claim filed — a server admin will review it.');
        await this.refreshOrphans();
      }
    } catch (e) {
      this.claimErr.set(true);
      this.claimMsg.set(e instanceof Error ? e.message : 'Claim failed.');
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
      this.detailsMsg.set('Details saved.');
      const p = await this.store.loadProfile();
      this.profile.set(p);
      this.applyDetails(p);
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
  req_pending: 'You already have a pending request on this account. Resolve it first.',
  invalid: 'That value is invalid.',
};

/** Friendly messages for the account-creation request RPC. */
const ACCT_REQ_ERRORS: Record<string, string> = {
  invalid: 'Name, governor ID, power, and merit are all required.',
};

/** Friendly messages for the transfer/copilot/swap RPCs. */
const TRANSFER_ERRORS: Record<string, string> = {
  forbidden: "You don't have permission for that.",
  invalid: 'Pick a different member.',
  already_linked: 'That member is already on this account.',
  already_invited: 'That member already has a pending invite.',
  transfer_pending: 'One of these accounts already has a pending transfer.',
  not_found: 'That request no longer exists.',
  not_pending: 'That request was already resolved.',
  no_owner: 'That account has no owner to swap with.',
  same_owner: "That's one of your own accounts.",
  stale: 'Ownership changed before approval — the swap was voided.',
};

/** Friendly messages for the orphan-claim RPCs. */
const CLAIM_ERRORS: Record<string, string> = {
  not_found: 'That account no longer exists.',
  not_orphaned: 'That account is no longer unclaimed.',
  has_owner: 'That account already has an owner.',
  already_claimed: 'You already have a pending claim on that account.',
};
