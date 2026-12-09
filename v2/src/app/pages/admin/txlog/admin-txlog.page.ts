import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ACCESS } from '@core/access/access.service';
import { TxLogStore, type TxLogEntry } from '@core/admin/tx-log.store';

/**
 * Activity log (admin+) — the audit trail of admin mutations captured by the DB
 * triggers (events, event_data, accounts, roles, alliances). Each row shows who
 * did what to which table and when, with an expandable before/after diff.
 * server_admin+ can revert a change (restores the "before" snapshot); the revert
 * is itself logged. This is the safety net behind giving admins historical-edit
 * and roster powers.
 */
@Component({
  selector: 'app-admin-txlog',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="tl-back" routerLink="/admin">← Admin</a> · Activity log</div>
      <h1 class="kvk-title">ACTIVITY LOG</h1>
      <div class="kvk-subtitle">Every admin change — attributable and reversible</div>
    </header>

    <main class="tl">
      @if (loading()) {
        <p class="tl-muted">Loading…</p>
      } @else if (error()) {
        <p class="tl-err">{{ error() }}</p>
      } @else if (entries().length === 0) {
        <p class="tl-muted">No admin activity recorded yet.</p>
      } @else {
        @if (actionMsg()) {
          <p class="tl-msg" [class.err]="actionErr()">{{ actionMsg() }}</p>
        }
        <table class="tl-tbl">
          <thead>
            <tr><th>When</th><th>Who</th><th>Action</th><th>Table</th><th></th><th></th></tr>
          </thead>
          <tbody>
            @for (e of entries(); track e.id) {
              <tr [class.tl-revert]="e.action === 'REVERT'">
                <td class="tl-when">{{ fmtWhen(e.createdAt) }}</td>
                <td>{{ e.actorName ?? '—' }}</td>
                <td><span class="tl-act" [attr.data-a]="e.action">{{ e.action }}</span></td>
                <td class="tl-tbln">{{ e.tableName }}</td>
                <td>
                  <button type="button" class="tl-link" (click)="toggle(e.id)">
                    {{ expanded() === e.id ? 'hide' : 'diff' }}
                  </button>
                </td>
                <td class="tl-actions">
                  @if (canRevert() && e.action !== 'REVERT' && isRevertible(e.tableName)) {
                    <button type="button" class="tl-revert-btn" (click)="revert(e)" [disabled]="busyId() === e.id">
                      {{ busyId() === e.id ? '…' : 'Revert' }}
                    </button>
                  } @else if (canRevert() && e.action !== 'REVERT' && !isRevertible(e.tableName)) {
                    <span class="tl-tag" [title]="domainHint(e.tableName)">undo via its own screen</span>
                  }
                  @if (e.revertedOf) { <span class="tl-tag">↩ of #{{ e.revertedOf }}</span> }
                </td>
              </tr>
              @if (expanded() === e.id) {
                <tr class="tl-diffrow">
                  <td colspan="6">
                    <div class="tl-diff">
                      <div>
                        <span class="tl-diff-h">before</span>
                        <pre>{{ fmtJson(e.before) }}</pre>
                      </div>
                      <div>
                        <span class="tl-diff-h">after</span>
                        <pre>{{ fmtJson(e.after) }}</pre>
                      </div>
                    </div>
                  </td>
                </tr>
              }
            }
          </tbody>
        </table>
      }
    </main>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .tl {
        max-width: var(--w-content);
        margin: 0 auto;
        padding: 16px 20px 48px;
      }
      .tl-back {
        color: var(--text-muted);
        text-decoration: none;
      }
      .tl-muted {
        color: var(--text-muted);
      }
      .tl-err {
        color: var(--accent-red);
      }
      .tl-msg {
        color: #22c55e;
      }
      .tl-msg.err {
        color: var(--accent-red);
      }
      .tl-tbl {
        width: 100%;
        border-collapse: collapse;
        font-size: var(--fs-body);
      }
      .tl-tbl th {
        text-align: left;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
        padding: 6px 10px;
        border-bottom: 1px solid var(--border);
      }
      .tl-tbl td {
        padding: 8px 10px;
        border-bottom: 1px solid var(--border);
      }
      .tl-when {
        font-variant-numeric: tabular-nums;
        color: var(--text-secondary);
        white-space: nowrap;
      }
      .tl-tbln {
        font-family: var(--font-mono, monospace);
        color: var(--text-secondary);
      }
      .tl-act {
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        border: 1px solid var(--border);
        border-radius: 999px;
        padding: 1px 8px;
      }
      .tl-act[data-a='DELETE'] {
        color: var(--accent-red);
        border-color: var(--accent-red-dim);
      }
      .tl-act[data-a='INSERT'] {
        color: #22c55e;
        border-color: rgba(34, 197, 94, 0.5);
      }
      .tl-act[data-a='REVERT'] {
        color: var(--kvk-accent);
        border-color: var(--kvk-accent);
      }
      .tl-revert {
        background: color-mix(in srgb, var(--kvk-accent) 6%, transparent);
      }
      .tl-link,
      .tl-revert-btn {
        cursor: pointer;
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 6px;
        color: var(--text-primary);
        font: inherit;
        padding: 3px 9px;
      }
      .tl-revert-btn {
        color: var(--accent-red);
        border-color: var(--accent-red-dim);
      }
      .tl-revert-btn:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .tl-actions {
        white-space: nowrap;
      }
      .tl-tag {
        margin-left: 6px;
        font-size: var(--fs-micro);
        color: var(--text-muted);
      }
      .tl-diffrow td {
        background: var(--bg-card);
      }
      .tl-diff {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 12px;
      }
      .tl-diff-h {
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
      }
      .tl-diff pre {
        margin: 4px 0 0;
        padding: 8px;
        background: var(--bg-input, rgba(0, 0, 0, 0.2));
        border: 1px solid var(--border);
        border-radius: 6px;
        overflow: auto;
        max-height: 260px;
        font-size: var(--fs-label);
        white-space: pre-wrap;
        word-break: break-word;
      }
    `,
  ],
})
export class AdminTxLogPage {
  private readonly store = inject(TxLogStore);
  private readonly access = inject(ACCESS);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly entries = signal<TxLogEntry[]>([]);
  protected readonly expanded = signal<number | null>(null);
  protected readonly busyId = signal<number | null>(null);
  protected readonly actionMsg = signal<string | null>(null);
  protected readonly actionErr = signal(false);

  protected readonly canRevert = computed(() => this.access.can('revert-tx'));

  /** Tables revert_tx can restore (matches the RPC's allow-list). Request/
   * relationship tables are undone via their own cancel/approve screens, not a
   * generic row-revert — so we don't offer a dead-end Revert for them. */
  protected isRevertible(table: string): boolean {
    return REVERTIBLE_TABLES.has(table);
  }
  protected domainHint(table: string): string {
    return DOMAIN_HINTS[table] ?? 'This change is undone from the screen that made it, not here.';
  }

  constructor() {
    void this.load();
  }

  protected toggle(id: number): void {
    this.expanded.set(this.expanded() === id ? null : id);
  }
  protected fmtWhen(iso: string): string {
    return iso ? iso.replace('T', ' ').slice(0, 16) : '';
  }
  protected fmtJson(v: unknown): string {
    return v == null ? '—' : JSON.stringify(v, null, 2);
  }

  protected async revert(e: TxLogEntry): Promise<void> {
    if (typeof window !== 'undefined' && !window.confirm(`Revert this ${e.action} on ${e.tableName}?`)) return;
    this.busyId.set(e.id);
    this.actionMsg.set(null);
    this.actionErr.set(false);
    try {
      const r = await this.store.revertTx(e.id);
      if (!r.success) {
        this.actionErr.set(true);
        this.actionMsg.set(`Revert failed: ${r.error}`);
      } else {
        this.actionMsg.set('Reverted. The change was restored and the revert logged.');
        await this.load();
      }
    } catch (err) {
      this.actionErr.set(true);
      this.actionMsg.set(err instanceof Error ? err.message : 'Revert failed.');
    } finally {
      this.busyId.set(null);
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.entries.set(await this.store.listEntries());
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load the activity log.');
    } finally {
      this.loading.set(false);
    }
  }
}

/** Tables the revert_tx RPC can restore (must mirror the SQL allow-list). */
const REVERTIBLE_TABLES = new Set([
  'events',
  'event_data',
  'dashboard_accounts',
  'member_account',
  'dashboard_alliances',
  'dashboard_access',
]);

/** Where to undo changes on non-revertible (request/relationship) tables. */
const DOMAIN_HINTS: Record<string, string> = {
  account_transfers: 'Undo a transfer/copilot/swap from the owner’s profile (Rescind) or the Approvals queue.',
  account_requests: 'Deny the request from the Approvals queue.',
  orphan_claims: 'Deny the claim from the Approvals queue.',
  member_server_history: 'Resolve the request from the Approvals queue.',
  member_alliance_history: 'Resolve the request from the Approvals queue.',
};
