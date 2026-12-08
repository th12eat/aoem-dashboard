import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ACCESS } from '@core/access/access.service';
import { MemberProfileStore, type PendingRequest } from '@core/member/member-profile.store';

/**
 * Approvals (admin+) — the queue of pending server + alliance change requests.
 * Alliance requests are approved by admin+; server requests by server_admin+
 * (gated in-page + enforced in the resolve_request RPC). Approving closes the
 * account's current confirmed interval and applies the new value.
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
      } @else if (requests().length === 0) {
        <p class="ap-muted">No pending requests. 🎉</p>
      } @else {
        @if (actionMsg()) { <p class="ap-msg" [class.err]="actionErr()">{{ actionMsg() }}</p> }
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
    `,
  ],
})
export class AdminApprovalsPage {
  private readonly store = inject(MemberProfileStore);
  private readonly access = inject(ACCESS);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly requests = signal<PendingRequest[]>([]);
  protected readonly busyId = signal<string | null>(null);
  protected readonly actionMsg = signal<string | null>(null);
  protected readonly actionErr = signal(false);

  private readonly isServerAdmin = computed(
    () => this.access.role() === 'server_admin' || this.access.role() === 'super_admin',
  );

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

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.requests.set(await this.store.listPendingRequests());
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load requests.');
    } finally {
      this.loading.set(false);
    }
  }
}
