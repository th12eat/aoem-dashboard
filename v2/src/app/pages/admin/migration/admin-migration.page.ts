import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ACCESS } from '@core/access/access.service';
import { MigrationStore } from '@core/migration/migration.store';
import { type Migration } from '@core/migration/migration.schema';
import { paginate } from '@shared/utils/paginate';
import { PagerComponent } from '@shared/components/pager/pager.component';

/**
 * Migration Recruitment landing — a live migration banner (server_admin+ create
 * when none is live / open it) pinned above a searchable, paginated list of
 * archived (completed) migrations. admin+ can open completed ones read-only;
 * server_admin+ see + edit the live one. Opening a row routes to the detail page.
 */
@Component({
  selector: 'app-admin-migration',
  imports: [RouterLink, PagerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="mg-back" routerLink="/admin">← Admin</a> · Migration</div>
      <h1 class="kvk-title">MIGRATION RECRUITMENT</h1>
      <div class="kvk-subtitle">Plan incoming players against our power-tier slots</div>
    </header>

    <main class="mg">
      @if (loading()) {
        <p class="ui-muted">Loading…</p>
      } @else if (error()) {
        <p class="mg-err">{{ error() }}</p>
      } @else {
        @if (msg()) { <p class="ui-msg" [class.ui-msg--err]="msgErr()">{{ msg() }}</p> }

        <!-- Live migration -->
        <section class="mg-live">
          @if (live(); as lv) {
            <div class="mg-card mg-card-live">
              <div class="mg-card-main">
                <span class="ui-badge mg-badge-live">● LIVE</span>
                <strong class="mg-name">{{ lv.name }}</strong>
                <span class="ui-muted">started {{ fmtDate(lv.created_at) }}</span>
              </div>
              <a class="ui-btn ui-btn--primary" [routerLink]="['/admin/migration', lv.id]">Open</a>
            </div>
          } @else if (canManage()) {
            <div class="mg-card mg-create">
              <input class="ui-input mg-grow" [value]="newName()" (input)="newName.set(val($event))" placeholder="New migration name (e.g. Winter 2027)" />
              <button type="button" class="ui-btn ui-btn--primary" (click)="create()" [disabled]="busy() || !newName().trim()">
                {{ busy() ? 'Creating…' : '+ Start migration' }}
              </button>
            </div>
          } @else {
            <p class="ui-muted">No live migration right now.</p>
          }
        </section>

        <!-- Archived (completed) migrations -->
        <h3 class="ui-h3 mg-archive-h">Archive</h3>
        <div class="ui-toolbar">
          <input class="ui-search mg-grow" type="search" [value]="query()" (input)="query.set(val($event))" placeholder="Search archived migrations…" />
          <span class="ui-muted">{{ archivedRows().length }} archived</span>
        </div>
        @if (archivedRows().length === 0) {
          <p class="ui-muted">No archived migrations.</p>
        } @else {
          <ul class="mg-list">
            @for (m of pager.paged(); track m.id) {
              <li class="mg-card">
                <div class="mg-card-main">
                  <span class="ui-badge">archived</span>
                  <strong class="mg-name">{{ m.name }}</strong>
                  <span class="ui-muted">completed {{ fmtDate(m.completed_at) }}</span>
                </div>
                <a class="ui-btn ui-btn--sm" [routerLink]="['/admin/migration', m.id]">Open</a>
              </li>
            }
          </ul>
          <app-pager
            [(page)]="pager.page"
            [(pageSize)]="pager.pageSize"
            [pageCount]="pager.pageCount()"
            [total]="archivedRows().length"
            [shown]="pager.paged().length"
          />
        }
      }
    </main>
  `,
  styles: [
    `
      :host { display: block; }
      .mg { max-width: var(--w-content); margin: 0 auto; padding: 16px 20px 48px; }
      .mg-back { color: var(--text-muted); text-decoration: none; }
      .mg-err { color: var(--accent-red); }
      .mg-archive-h { margin-top: 22px; }
      .mg-live { margin-bottom: 8px; }
      .mg-grow { flex: 1; }
      .mg-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
      .mg-card {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        border: 1px solid var(--border); border-radius: 10px; background: var(--bg-card); padding: 10px 14px;
      }
      .mg-card-live { border-color: #22c55e; background: color-mix(in srgb, #22c55e 6%, transparent); }
      .mg-create { gap: 10px; }
      .mg-card-main { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
      .mg-name { font-weight: 700; }
      .mg-badge-live { color: #22c55e; border-color: rgba(34, 197, 94, 0.5); }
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

  protected readonly pager = paginate(this.archivedRows, 10);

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
