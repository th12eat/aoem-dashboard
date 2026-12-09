import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ACCESS } from '@core/access/access.service';
import {
  MemberProfileStore,
  type AccountRequest,
  type OrphanClaim,
  type PendingRequest,
  type TransferRequest,
} from '@core/member/member-profile.store';
import { AccountProofService } from '@core/services/account-proof.service';

/**
 * Approvals (admin+) — the review queue: new-account creation requests
 * (server_admin+, with a verification screenshot) plus pending server + alliance
 * change requests. Alliance → admin+; server + account → server_admin+ (gated
 * in-page + enforced in the RPCs). Approving an account request creates the real
 * account; the screenshot is deleted on resolve either way.
 */
@Component({
  selector: 'app-admin-approvals',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="ap-back" routerLink="/admin">← Admin</a> · Approvals</div>
      <h1 class="kvk-title">APPROVALS</h1>
      <div class="kvk-subtitle">Pending server &amp; alliance change requests</div>
    </header>

    <main class="ap">
      @if (loading()) {
        <p class="ap-muted">Loading…</p>
      } @else if (error()) {
        <p class="ap-err">{{ error() }}</p>
      } @else if (requests().length === 0 && accountRequests().length === 0 && transfers().length === 0 && claims().length === 0) {
        <p class="ap-muted">No pending requests. 🎉</p>
      } @else {
        @if (actionMsg()) { <p class="ap-msg" [class.err]="actionErr()">{{ actionMsg() }}</p> }

        <!-- Ownership transfers (gifts + swaps awaiting the admin gate) -->
        @if (transfers().length > 0) {
          <h3 class="ap-h3">Ownership transfers</h3>
          <table class="ap-tbl">
            <thead>
              <tr><th>Kind</th><th>Account</th><th>From</th><th>To</th><th>When</th><th></th></tr>
            </thead>
            <tbody>
              @for (t of transfers(); track t.id) {
                <tr>
                  <td><span class="ap-kind" [attr.data-k]="t.kind">{{ t.kind }}</span></td>
                  <td>
                    @if (t.kind === 'swap') {
                      {{ t.accountName ?? '—' }} <span class="ap-swap">⇄</span> {{ t.counterAccountName ?? '—' }}
                    } @else {
                      {{ t.accountName ?? '—' }}
                    }
                  </td>
                  <td>{{ t.initiatorName ?? '—' }}</td>
                  <td>{{ t.counterpartyName ?? '—' }}</td>
                  <td class="ap-when">{{ fmt(t.createdAt) }}</td>
                  <td class="ap-actions">
                    @if (canResolveAccount()) {
                      <button type="button" class="ap-ok" (click)="resolveTransfer(t, true)" [disabled]="busyId() === 't' + t.id">Approve</button>
                      <button type="button" class="ap-no" (click)="resolveTransfer(t, false)" [disabled]="busyId() === 't' + t.id">Deny</button>
                    } @else {
                      <span class="ap-muted">server admin only</span>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }

        <!-- Orphan claims (members claiming an orphaned account) -->
        @if (claims().length > 0) {
          <h3 class="ap-h3">Orphan claims</h3>
          <table class="ap-tbl">
            <thead>
              <tr><th>Claimant</th><th>Account</th><th>Note</th><th>When</th><th></th></tr>
            </thead>
            <tbody>
              @for (c of claims(); track c.id) {
                <tr>
                  <td>{{ c.claimantName ?? '—' }}</td>
                  <td>{{ c.accountName ?? '—' }}</td>
                  <td class="ap-val">{{ c.note || '—' }}</td>
                  <td class="ap-when">{{ fmt(c.createdAt) }}</td>
                  <td class="ap-actions">
                    @if (canResolveAccount()) {
                      <button type="button" class="ap-ok" (click)="resolveClaim(c, true)" [disabled]="busyId() === 'c' + c.id">Approve</button>
                      <button type="button" class="ap-no" (click)="resolveClaim(c, false)" [disabled]="busyId() === 'c' + c.id">Deny</button>
                    } @else {
                      <span class="ap-muted">server admin only</span>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        }

        <!-- New-account creation requests -->
        @if (accountRequests().length > 0) {
          <h3 class="ap-h3">New account requests</h3>
          <table class="ap-tbl">
            <thead>
              <tr><th>Requester</th><th>In-game name</th><th>Gov ID</th><th>Power</th><th>Merit</th><th>Server</th><th></th><th></th></tr>
            </thead>
            <tbody>
              @for (r of accountRequests(); track r.id) {
                <tr>
                  <td>{{ r.requesterName ?? '—' }}</td>
                  <td>{{ r.inGameName }}</td>
                  <td class="ap-val">{{ r.governorId }}</td>
                  <td class="ap-val">{{ r.power }}</td>
                  <td class="ap-val">{{ r.merit }}</td>
                  <td class="ap-val">#{{ r.serverNumber }}</td>
                  <td>
                    @if (r.screenshotPath) {
                      <button type="button" class="ap-link" (click)="toggleShot(r.id)">
                        {{ shotOpen() === r.id ? 'Hide' : 'View' }} screenshot
                      </button>
                    } @else {
                      <span class="ap-muted">no image</span>
                    }
                  </td>
                  <td class="ap-actions">
                    @if (canResolveAccount()) {
                      <button type="button" class="ap-ok" (click)="resolveAccount(r, true)" [disabled]="busyId() === 'a' + r.id">Approve</button>
                      <button type="button" class="ap-no" (click)="resolveAccount(r, false)" [disabled]="busyId() === 'a' + r.id">Deny</button>
                    } @else {
                      <span class="ap-muted">server admin only</span>
                    }
                  </td>
                </tr>
                @if (shotOpen() === r.id && r.screenshotPath) {
                  <tr class="ap-shotrow">
                    <td colspan="8">
                      <a [href]="shotUrl(r.screenshotPath)" target="_blank" rel="noopener">
                        <img class="ap-shot" [src]="shotUrl(r.screenshotPath)" alt="verification screenshot" />
                      </a>
                      <p class="ap-muted">Click the image to open full-size in a new tab.</p>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        }

        <!-- Server + alliance change requests -->
        @if (requests().length > 0) {
        <h3 class="ap-h3">Server &amp; alliance changes</h3>
        <table class="ap-tbl">
          <thead>
            <tr><th>Member</th><th>Account</th><th>Kind</th><th>Requested</th><th>When</th><th></th></tr>
          </thead>
          <tbody>
            @for (r of requests(); track r.kind + r.id) {
              <tr>
                <td>{{ r.memberName ?? '—' }}</td>
                <td>{{ r.inGameName ?? '—' }}</td>
                <td><span class="ap-kind" [attr.data-k]="r.kind">{{ r.kind }}</span></td>
                <td class="ap-val">{{ r.value ?? 'None' }}{{ r.note ? ' · ' + r.note : '' }}</td>
                <td class="ap-when">{{ fmt(r.createdAt) }}</td>
                <td class="ap-actions">
                  @if (canResolve(r)) {
                    <button type="button" class="ap-ok" (click)="resolve(r, true)" [disabled]="busyId() === r.kind + r.id">Approve</button>
                    <button type="button" class="ap-no" (click)="resolve(r, false)" [disabled]="busyId() === r.kind + r.id">Deny</button>
                  } @else {
                    <span class="ap-muted">server admin only</span>
                  }
                </td>
              </tr>
            }
          </tbody>
        </table>
        }
      }
    </main>
  `,
  styles: [
    `
      :host { display: block; }
      .ap { max-width: var(--w-content); margin: 0 auto; padding: 16px 20px 48px; }
      .ap-back { color: var(--text-muted); text-decoration: none; }
      .ap-muted { color: var(--text-muted); }
      .ap-err { color: var(--accent-red); }
      .ap-msg { color: #22c55e; }
      .ap-msg.err { color: var(--accent-red); }
      .ap-tbl { width: 100%; border-collapse: collapse; font-size: var(--fs-body); }
      .ap-tbl th {
        text-align: left; font-size: var(--fs-micro); text-transform: uppercase;
        letter-spacing: 0.06em; color: var(--text-muted); padding: 6px 10px;
        border-bottom: 1px solid var(--border);
      }
      .ap-tbl td { padding: 8px 10px; border-bottom: 1px solid var(--border); }
      .ap-kind {
        font-size: var(--fs-micro); text-transform: uppercase; letter-spacing: 0.05em;
        border: 1px solid var(--border); border-radius: 999px; padding: 1px 8px;
      }
      .ap-kind[data-k='server'] { color: #5b8def; border-color: var(--accent-blue-dim); }
      .ap-kind[data-k='alliance'] { color: var(--kvk-accent); border-color: var(--kvk-accent); }
      .ap-kind[data-k='gift'] { color: #22c55e; border-color: rgba(34, 197, 94, 0.5); }
      .ap-kind[data-k='swap'] { color: #c084fc; border-color: rgba(192, 132, 252, 0.5); }
      .ap-swap { color: var(--text-muted); margin: 0 2px; }
      .ap-val { color: var(--text-secondary); }
      .ap-when { color: var(--text-muted); font-variant-numeric: tabular-nums; white-space: nowrap; }
      .ap-actions { white-space: nowrap; text-align: right; }
      .ap-ok, .ap-no {
        cursor: pointer; border-radius: 6px; font: inherit; padding: 4px 10px; margin-left: 6px;
        background: var(--bg-card); border: 1px solid var(--border); color: var(--text-primary);
      }
      .ap-ok { border-color: rgba(34, 197, 94, 0.5); color: #22c55e; }
      .ap-no { border-color: var(--accent-red-dim); color: var(--accent-red); }
      .ap-ok:disabled, .ap-no:disabled { opacity: 0.5; cursor: default; }
      .ap-h3 { margin: 18px 0 8px; color: var(--kvk-accent); }
      .ap-link {
        cursor: pointer; background: var(--bg-card); border: 1px solid var(--border);
        border-radius: 6px; color: var(--text-primary); font: inherit; padding: 3px 9px;
      }
      .ap-shotrow td { background: var(--bg-card); }
      .ap-shot {
        max-width: 100%; max-height: 420px; border: 1px solid var(--border);
        border-radius: 8px; display: block;
      }
    `,
  ],
})
export class AdminApprovalsPage {
  private readonly store = inject(MemberProfileStore);
  private readonly access = inject(ACCESS);
  private readonly proofs = inject(AccountProofService);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly requests = signal<PendingRequest[]>([]);
  protected readonly accountRequests = signal<AccountRequest[]>([]);
  protected readonly transfers = signal<TransferRequest[]>([]);
  protected readonly claims = signal<OrphanClaim[]>([]);
  protected readonly busyId = signal<string | null>(null);
  protected readonly shotOpen = signal<number | null>(null);
  protected readonly actionMsg = signal<string | null>(null);
  protected readonly actionErr = signal(false);

  private readonly isServerAdmin = computed(
    () => this.access.role() === 'server_admin' || this.access.role() === 'super_admin',
  );
  /** Account-creation approvals are server_admin+. */
  protected readonly canResolveAccount = computed(() => this.isServerAdmin());

  constructor() {
    void this.load();
  }

  /** Server requests need server_admin+; alliance requests any admin+ (route guard). */
  protected canResolve(r: PendingRequest): boolean {
    return r.kind === 'server' ? this.isServerAdmin() : true;
  }
  protected fmt(iso: string): string {
    return iso ? iso.replace('T', ' ').slice(0, 16) : '';
  }
  protected toggleShot(id: number): void {
    this.shotOpen.set(this.shotOpen() === id ? null : id);
  }
  protected shotUrl(path: string): string {
    return this.proofs.publicUrl(path);
  }

  protected async resolveAccount(r: AccountRequest, approve: boolean): Promise<void> {
    this.busyId.set('a' + r.id);
    this.actionMsg.set(null);
    this.actionErr.set(false);
    try {
      const res = await this.store.resolveAccountRequest(r.id, approve);
      if (!res.success) {
        this.actionErr.set(true);
        this.actionMsg.set(`Failed: ${res.error}`);
      } else {
        // transient screenshot: delete on resolve (approve OR deny)
        if (res.screenshotPath) await this.proofs.remove(res.screenshotPath);
        this.actionMsg.set(approve ? 'Account created.' : 'Request denied.');
        await this.load();
      }
    } catch (e) {
      this.actionErr.set(true);
      this.actionMsg.set(e instanceof Error ? e.message : 'Failed.');
    } finally {
      this.busyId.set(null);
    }
  }

  protected async resolve(r: PendingRequest, approve: boolean): Promise<void> {
    this.busyId.set(r.kind + r.id);
    this.actionMsg.set(null);
    this.actionErr.set(false);
    try {
      const res = await this.store.resolveRequest(r.id, r.kind, approve);
      if (!res.success) {
        this.actionErr.set(true);
        this.actionMsg.set(`Failed: ${res.error}`);
      } else {
        this.actionMsg.set(approve ? 'Approved.' : 'Denied.');
        await this.load();
      }
    } catch (e) {
      this.actionErr.set(true);
      this.actionMsg.set(e instanceof Error ? e.message : 'Failed.');
    } finally {
      this.busyId.set(null);
    }
  }

  protected async resolveTransfer(t: TransferRequest, approve: boolean): Promise<void> {
    this.busyId.set('t' + t.id);
    this.actionMsg.set(null);
    this.actionErr.set(false);
    try {
      const res = await this.store.resolveTransfer(t.id, approve);
      if (!res.success) {
        this.actionErr.set(true);
        this.actionMsg.set(res.error === 'stale' ? 'Ownership changed before approval — the request was voided.' : `Failed: ${res.error}`);
      } else {
        const noun = t.kind === 'swap' ? 'Swap' : 'Transfer';
        this.actionMsg.set(approve ? `${noun} approved.` : `${noun} denied.`);
        await this.load();
      }
    } catch (e) {
      this.actionErr.set(true);
      this.actionMsg.set(e instanceof Error ? e.message : 'Failed.');
    } finally {
      this.busyId.set(null);
    }
  }

  protected async resolveClaim(c: OrphanClaim, approve: boolean): Promise<void> {
    this.busyId.set('c' + c.id);
    this.actionMsg.set(null);
    this.actionErr.set(false);
    try {
      const res = await this.store.resolveOrphanClaim(c.id, approve);
      if (!res.success) {
        this.actionErr.set(true);
        this.actionMsg.set(res.error === 'stale' ? 'That account is no longer unclaimed.' : `Failed: ${res.error}`);
      } else {
        this.actionMsg.set(approve ? 'Claim approved — account assigned.' : 'Claim denied.');
        await this.load();
      }
    } catch (e) {
      this.actionErr.set(true);
      this.actionMsg.set(e instanceof Error ? e.message : 'Failed.');
    } finally {
      this.busyId.set(null);
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [changes, accounts, transfers, claims] = await Promise.all([
        this.store.listPendingRequests(),
        this.store.listAccountRequests(),
        this.store.listPendingTransfers(),
        this.store.listOrphanClaims(),
      ]);
      this.requests.set(changes);
      this.accountRequests.set(accounts);
      this.transfers.set(transfers);
      this.claims.set(claims);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load requests.');
    } finally {
      this.loading.set(false);
    }
  }
}
