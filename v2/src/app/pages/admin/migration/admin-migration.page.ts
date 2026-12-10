import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ACCESS } from '@core/access/access.service';
import { MigrationStore } from '@core/migration/migration.store';
import { type Migration } from '@core/migration/migration.schema';

/**
 * Migration Recruitment landing — a live migration banner (server_admin+ create
 * when none is live / open it) pinned above a searchable, paginated list of
 * archived (completed) migrations. admin+ can open completed ones read-only;
 * server_admin+ see + edit the live one. Opening a row routes to the detail page.
 */
@Component({
  selector: 'app-admin-migration',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="mg-back" routerLink="/admin">← Admin</a> · Migration</div>
      <h1 class="kvk-title">MIGRATION RECRUITMENT</h1>
      <div class="kvk-subtitle">Plan incoming players against our power-tier slots</div>
    </header>

    <main class="mg">
      @if (loading()) {
        <p class="mg-muted">Loading…</p>
      } @else if (error()) {
        <p class="mg-err">{{ error() }}</p>
      } @else {
        @if (msg()) { <p class="mg-msg" [class.err]="msgErr()">{{ msg() }}</p> }

        <!-- Live migration -->
        <section class="mg-live">
          @if (live(); as lv) {
            <div class="mg-card mg-card-live">
              <div class="mg-card-main">
                <span class="mg-badge live">● LIVE</span>
                <strong class="mg-name">{{ lv.name }}</strong>
                <span class="mg-muted">started {{ fmtDate(lv.created_at) }}</span>
              </div>
              <a class="mg-btn primary" [routerLink]="['/admin/migration', lv.id]">Open</a>
            </div>
          } @else if (canManage()) {
            <div class="mg-card mg-create">
              <input class="mg-in" [value]="newName()" (input)="newName.set(val($event))" placeholder="New migration name (e.g. Winter 2027)" />
              <button type="button" class="mg-btn primary" (click)="create()" [disabled]="busy() || !newName().trim()">
                {{ busy() ? 'Creating…' : '+ Start migration' }}
              </button>
            </div>
          } @else {
            <p class="mg-muted">No live migration right now.</p>
          }
        </section>

        <!-- Archived (completed) migrations -->
        <h3 class="mg-h3">Archive</h3>
        <div class="mg-toolbar">
          <input class="mg-search" type="search" [value]="query()" (input)="query.set(val($event))" placeholder="Search archived migrations…" />
          <span class="mg-count">{{ archivedRows().length }} archived</span>
        </div>
        @if (archivedRows().length === 0) {
          <p class="mg-muted">No archived migrations.</p>
        } @else {
          <ul class="mg-list">
            @for (m of paged(); track m.id) {
              <li class="mg-card">
                <div class="mg-card-main">
                  <span class="mg-badge">archived</span>
                  <strong class="mg-name">{{ m.name }}</strong>
                  <span class="mg-muted">completed {{ fmtDate(m.completed_at) }}</span>
                </div>
                <a class="mg-btn" [routerLink]="['/admin/migration', m.id]">Open</a>
              </li>
            }
          </ul>
          <div class="mg-pager">
            <span class="mg-pager-count">
              @if (pageSize() > 0) { {{ page() * pageSize() + 1 }}–{{ page() * pageSize() + paged().length }} of {{ archivedRows().length }} }
              @else { {{ archivedRows().length }} of {{ archivedRows().length }} }
            </span>
            @if (pageSize() > 0 && pageCount() > 1) {
              <button type="button" class="mg-btn sm" (click)="prevPage()" [disabled]="page() === 0">‹ Prev</button>
              <span class="mg-pager-pos">Page {{ page() + 1 }} / {{ pageCount() }}</span>
              <button type="button" class="mg-btn sm" (click)="nextPage()" [disabled]="page() >= pageCount() - 1">Next ›</button>
            }
            <label class="mg-pager-size">
              Show
              <select [value]="pageSize()" (change)="pageSize.set(+val($event))">
                <option [value]="10">10</option>
                <option [value]="50">50</option>
                <option [value]="100">100</option>
                <option [value]="0">All</option>
              </select>
            </label>
          </div>
        }
      }
    </main>
  `,
  styles: [
    `
      :host { display: block; }
      .mg { max-width: var(--w-content); margin: 0 auto; padding: 16px 20px 48px; }
      .mg-back { color: var(--text-muted); text-decoration: none; }
      .mg-muted { color: var(--text-muted); }
      .mg-err { color: var(--accent-red); }
      .mg-msg { color: #22c55e; }
      .mg-msg.err { color: var(--accent-red); }
      .mg-h3 { margin: 22px 0 8px; color: var(--kvk-accent); }
      .mg-live { margin-bottom: 8px; }
      .mg-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
      .mg-card {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        border: 1px solid var(--border); border-radius: 10px; background: var(--bg-card); padding: 10px 14px;
      }
      .mg-card-live { border-color: #22c55e; background: color-mix(in srgb, #22c55e 6%, transparent); }
      .mg-create { gap: 10px; }
      .mg-card-main { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .mg-name { font-weight: 700; }
      .mg-badge { font-size: var(--fs-micro); text-transform: uppercase; letter-spacing: 0.05em; border: 1px solid var(--border); border-radius: 999px; padding: 1px 8px; color: var(--text-muted); }
      .mg-badge.live { color: #22c55e; border-color: rgba(34,197,94,0.5); }
      .mg-in { flex: 1; background: var(--bg-input, rgba(0,0,0,0.2)); border: 1px solid var(--border); border-radius: 6px; color: var(--text-primary); font: inherit; padding: 8px 10px; }
      .mg-toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
      .mg-search { flex: 1; background: var(--bg-input, rgba(0,0,0,0.2)); border: 1px solid var(--border); border-radius: 8px; color: var(--text-primary); font: inherit; padding: 8px 12px; }
      .mg-count { color: var(--text-muted); font-size: var(--fs-label); white-space: nowrap; }
      .mg-btn { cursor: pointer; border-radius: 6px; border: 1px solid var(--border); background: var(--bg-card2); color: var(--text-primary); font: inherit; padding: 6px 14px; text-decoration: none; }
      .mg-btn.primary { border-color: var(--kvk-accent); color: var(--kvk-accent); }
      .mg-btn.sm { padding: 3px 9px; font-size: var(--fs-label); }
      .mg-btn:disabled { opacity: 0.5; cursor: default; }
      .mg-pager { display: flex; align-items: center; gap: 12px; margin-top: 14px; font-size: var(--fs-label); color: var(--text-muted); }
      .mg-pager-size { margin-left: auto; }
    `,
  ],
})
export class AdminMigrationPage {
  private readonly store = inject(MigrationStore);
  private readonly access = inject(ACCESS);

  protected readonly canManage = computed(() => this.access.can('manage-migration'));

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly msgErr = signal(false);
  protected readonly newName = signal('');

  private readonly all = signal<Migration[]>([]);
  protected readonly query = signal('');
  protected readonly live = computed(() => this.all().find(m => m.status === 'live') ?? null);
  protected readonly archivedRows = computed(() => {
    const q = this.query().trim().toLocaleLowerCase();
    const arch = this.all().filter(m => m.status === 'complete');
    return q ? arch.filter(m => m.name.toLocaleLowerCase().includes(q)) : arch;
  });

  readonly pageSize = signal<number>(10);
  readonly page = signal(0);
  private readonly pageGuard = effect(() => {
    this.pageSize();
    this.query();
    this.page.set(0);
  });
  readonly pageCount = computed(() => {
    const size = this.pageSize();
    return size <= 0 ? 1 : Math.max(1, Math.ceil(this.archivedRows().length / size));
  });
  readonly paged = computed(() => {
    const rows = this.archivedRows();
    const size = this.pageSize();
    if (size <= 0) return rows;
    const start = this.page() * size;
    return rows.slice(start, start + size);
  });
  prevPage(): void { this.page.set(Math.max(0, this.page() - 1)); }
  nextPage(): void { this.page.set(Math.min(this.pageCount() - 1, this.page() + 1)); }

  constructor() {
    void this.load();
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected fmtDate(iso: string | null | undefined): string {
    return iso ? iso.slice(0, 10) : '—';
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.all.set(await this.store.list());
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load migrations.');
    } finally {
      this.loading.set(false);
    }
  }

  protected async create(): Promise<void> {
    this.busy.set(true);
    this.msg.set(null);
    this.msgErr.set(false);
    try {
      const r = await this.store.create(this.newName());
      if (!r.success) {
        this.msgErr.set(true);
        this.msg.set(r.error === 'live_exists' ? 'A live migration already exists — complete it first.' : `Failed: ${r.error}`);
      } else {
        this.newName.set('');
        await this.load();
      }
    } catch (e) {
      this.msgErr.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Failed.');
    } finally {
      this.busy.set(false);
    }
  }
}
