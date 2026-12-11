import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ACCESS } from '@core/access/access.service';
import { GovernorStore } from '@core/governor/governor.store';
import { meritPowerPct, type Governor, type GovernorUpsertRow } from '@core/governor/governor.schema';
import { parseCsv, pick, parseServerLabel } from '@shared/utils/csv';
import { parseStat } from '@shared/utils/stat-input';
import { fuzzyDuplicatePairs, pairKey, type DuplicatePair } from '@shared/utils/fuzzy-name';
import { formatRoster } from '@shared/utils/numeric';
import { ImportInfoComponent, type ImportColumn } from '@shared/components/import-info/import-info.component';

type SortKey = 'name' | 'server' | 'alliance' | 'power' | 'merit' | 'mp';

/**
 * Governor Database (strategist+ view, server_admin+ manage) — a searchable,
 * sortable, filterable master list of every player we have data on. Fed by CSV
 * import + a "sync from KvK" that flattens all event-doc rosters + our roster.
 * server_admin+ can edit/delete rows, merge a rename pair (keep newer), and
 * review a fuzzy "possible duplicates" surface.
 */
@Component({
  selector: 'app-admin-governors',
  imports: [RouterLink, ImportInfoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="gv-back" routerLink="/admin">← Admin</a> · Governors</div>
      <h1 class="kvk-title">GOVERNOR DATABASE</h1>
      <div class="kvk-subtitle">Every player we have data on — searchable across all KvKs</div>
    </header>

    <main class="gv">
      @if (loading()) {
        <p class="gv-muted">Loading…</p>
      } @else if (error()) {
        <p class="gv-err">{{ error() }}</p>
      } @else {
        @if (msg()) { <p class="gv-msg" [class.err]="msgErr()">{{ msg() }}</p> }

        @if (canManage()) {
          <div class="gv-actions">
            <label class="gv-import">
              📄 Import CSV
              <input type="file" accept=".csv,text/csv" (change)="onCsvPicked($event)" hidden />
            </label>
            <app-import-info title="Governors" templateName="governors-template" [columns]="importColumns" />
            @if (mergeMode()) {
              <button type="button" class="gv-btn sm on" (click)="exitMergeMode()">✕ Cancel merge</button>
            } @else {
              <button type="button" class="gv-btn sm" (click)="startMergeMode()">Merge rows</button>
            }
            <span class="gv-hint">
              @if (mergeMode()) {
                Pick two rows that are the same player — the newer one is kept, the other removed.
              } @else {
                CSV import is additive (upsert on server # + name). KvK rosters, our accounts &amp; migration
                recruits sync in automatically{{ syncing() ? ' — syncing…' : '' }}.
              }
            </span>
          </div>

          @if (dupPairs().length > 0) {
            <details class="gv-dups">
              <summary>⚠ Possible duplicates ({{ dupPairs().length }})</summary>
              <p class="gv-hint">Likely the same player (rename or glyph variant). Merge keeps the first (newer) row.</p>
              @for (p of dupPairs(); track pairKeyOf(p)) {
                <div class="gv-dup-row">
                  <span class="gv-dup-pair">
                    <strong>{{ p.a.name }}</strong> ↔ <strong>{{ p.b.name }}</strong>
                    <span class="gv-muted">· #{{ p.a.serverNumber }} · {{ p.reason }}</span>
                  </span>
                  <span class="gv-dup-actions">
                    <button type="button" class="gv-btn sm" (click)="mergePair(p.a.id, p.b.id)" [disabled]="busy()">Keep “{{ p.a.name }}”</button>
                    <button type="button" class="gv-btn sm" (click)="mergePair(p.b.id, p.a.id)" [disabled]="busy()">Keep “{{ p.b.name }}”</button>
                    <button type="button" class="gv-btn sm ghost" (click)="dismissPair(p)">Dismiss</button>
                  </span>
                </div>
              }
            </details>
          }
        }

        <div class="gv-toolbar">
          <input class="gv-search" type="search" [value]="query()" (input)="query.set(val($event))" placeholder="Search name, alliance, server…" />
          <select class="gv-filter" [value]="serverFilter()" (change)="serverFilter.set(val($event))">
            <option value="">All servers</option>
            @for (s of servers(); track s) { <option [value]="s">#{{ s }}</option> }
          </select>
          <span class="gv-count">{{ rows().length }} player{{ rows().length === 1 ? '' : 's' }}</span>
        </div>

        @if (rows().length === 0) {
          <p class="gv-muted">No governors match. {{ canManage() ? 'Import a CSV or sync from KvK to populate.' : '' }}</p>
        } @else {
          <table class="gv-tbl">
            <thead>
              <tr>
                <th (click)="sortBy('name')" class="gv-sortable">Name{{ sortArrow('name') }}</th>
                <th (click)="sortBy('alliance')" class="gv-sortable">Alliance{{ sortArrow('alliance') }}</th>
                <th (click)="sortBy('server')" class="gv-sortable">Server{{ sortArrow('server') }}</th>
                <th (click)="sortBy('power')" class="gv-sortable gv-num">Power{{ sortArrow('power') }}</th>
                <th (click)="sortBy('merit')" class="gv-sortable gv-num">Merit{{ sortArrow('merit') }}</th>
                <th (click)="sortBy('mp')" class="gv-sortable gv-num">M:P{{ sortArrow('mp') }}</th>
                @if (canManage()) { <th></th> }
              </tr>
            </thead>
            <tbody>
              @for (g of paged(); track g.id) {
                <tr [class.gv-sel]="selected().has(g.id)">
                  @if (editingId() === g.id) {
                    <td><input class="gv-in" [value]="eName()" (input)="eName.set(val($event))" /></td>
                    <td><input class="gv-in" [value]="eAlliance()" (input)="eAlliance.set(val($event))" /></td>
                    <td><input class="gv-in gv-in-sm" type="text" [value]="eServer()" (input)="eServer.set(val($event))" placeholder="Era #8" /></td>
                    <td class="gv-num"><input class="gv-in gv-in-sm" type="text" [value]="ePower()" (input)="ePower.set(val($event))" placeholder="1.2B · 442" /></td>
                    <td class="gv-num"><input class="gv-in gv-in-sm" type="text" [value]="eMerit()" (input)="eMerit.set(val($event))" placeholder="442 · 1,000" /></td>
                    <td class="gv-num">{{ mpPreview(ePower(), eMerit()) }}</td>
                    <td class="gv-row-actions">
                      <button type="button" class="gv-btn sm" (click)="saveEdit(g)" [disabled]="busy()">Save</button>
                      <button type="button" class="gv-btn sm ghost" (click)="cancelEdit()">Cancel</button>
                    </td>
                  } @else {
                    <td>
                      @if (canManage() && mergeMode()) {
                        <input type="checkbox" class="gv-check" [checked]="selected().has(g.id)" (change)="toggleSel(g.id)" />
                        {{ g.name }}
                      } @else {
                        <a class="gv-namelink" [routerLink]="['/admin/governors', g.id]">{{ g.name }}</a>
                      }
                    </td>
                    <td class="gv-val">{{ g.alliance || '—' }}</td>
                    <td class="gv-val">#{{ g.server_number }}</td>
                    <td class="gv-num">{{ stat(g.power) }}</td>
                    <td class="gv-num">{{ stat(g.merit) }}</td>
                    <td class="gv-num" [attr.data-mp]="mpBand(g)">{{ mpText(g) }}</td>
                    @if (canManage()) {
                      <td class="gv-row-actions">
                        @if (!mergeMode()) {
                          <button type="button" class="gv-btn sm ghost" (click)="startEdit(g)">Edit</button>
                          <button type="button" class="gv-btn sm danger" (click)="remove(g)" [disabled]="busy()">Delete</button>
                        }
                      </td>
                    }
                  }
                </tr>
              }
            </tbody>
          </table>

          @if (canManage() && mergeMode()) {
            <div class="gv-mergebar">
              <span>{{ selected().size }} of 2 rows selected{{ selected().size === 2 ? '' : ' — pick ' + (2 - selected().size) + ' more' }}.</span>
              <button type="button" class="gv-btn sm" (click)="mergeSelected()" [disabled]="busy() || selected().size !== 2">Merge (keep newer)</button>
              <button type="button" class="gv-btn sm ghost" (click)="exitMergeMode()">Cancel</button>
            </div>
          }

          <div class="gv-pager">
            <span class="gv-pager-count">
              @if (pageSize() > 0) {
                {{ page() * pageSize() + 1 }}–{{ page() * pageSize() + paged().length }} of {{ rows().length }}
              } @else { {{ rows().length }} of {{ rows().length }} }
            </span>
            @if (pageSize() > 0 && pageCount() > 1) {
              <button type="button" class="gv-btn sm ghost" (click)="prevPage()" [disabled]="page() === 0">‹ Prev</button>
              <span class="gv-pager-pos">Page {{ page() + 1 }} / {{ pageCount() }}</span>
              <button type="button" class="gv-btn sm ghost" (click)="nextPage()" [disabled]="page() >= pageCount() - 1">Next ›</button>
            }
            <label class="gv-pager-size">
              Show
              <select class="gv-select" [value]="pageSize()" (change)="pageSize.set(+val($event))">
                <option [value]="25">25</option>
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
      .gv { max-width: var(--w-content); margin: 0 auto; padding: 16px 20px 48px; }
      .gv-back { color: var(--text-muted); text-decoration: none; }
      .gv-muted { color: var(--text-muted); }
      .gv-err { color: var(--accent-red); }
      .gv-msg { color: #22c55e; }
      .gv-msg.err { color: var(--accent-red); }
      .gv-hint { color: var(--text-muted); font-size: var(--fs-micro); }
      .gv-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
      .gv-import {
        cursor: pointer; border: 1px solid var(--border); border-radius: 6px;
        background: var(--bg-card2); color: var(--text-primary); padding: 6px 12px; font-size: var(--fs-label);
      }
      .gv-dups {
        border: 1px solid var(--kvk-accent); border-radius: 10px; padding: 8px 12px; margin-bottom: 12px;
        background: color-mix(in srgb, var(--kvk-accent) 6%, transparent);
      }
      .gv-dups summary { cursor: pointer; color: var(--kvk-accent); font-weight: 700; }
      .gv-dup-row {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 6px 0; border-bottom: 1px solid var(--border); font-size: var(--fs-label);
      }
      .gv-dup-row:last-child { border-bottom: none; }
      .gv-dup-actions { display: flex; gap: 6px; white-space: nowrap; }
      .gv-toolbar { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
      .gv-search { flex: 1; min-width: 180px; background: var(--bg-input, rgba(0,0,0,0.2)); border: 1px solid var(--border); border-radius: 8px; color: var(--text-primary); font: inherit; padding: 8px 12px; }
      .gv-filter { background: var(--bg-input, rgba(0,0,0,0.2)); border: 1px solid var(--border); border-radius: 8px; color: var(--text-primary); font: inherit; padding: 8px 10px; }
      .gv-filter, .gv-select {
        appearance: none; -webkit-appearance: none;
        background-color: var(--bg-card2);
        background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'><path d='M1 1l4 4 4-4' fill='none' stroke='%23888' stroke-width='1.5'/></svg>");
        background-repeat: no-repeat;
        background-position: right 8px center;
        padding-right: 24px;
      }
      .gv-select {
        border: 1px solid var(--border); border-radius: 6px; color: var(--text-primary); font: inherit; padding: 4px 8px;
      }
      .gv-filter option, .gv-select option { background: var(--bg-card2); color: var(--text-primary); }
      .gv-count { color: var(--text-muted); font-size: var(--fs-label); white-space: nowrap; }
      .gv-tbl { width: 100%; border-collapse: collapse; font-size: var(--fs-body); }
      .gv-tbl th { text-align: left; font-size: var(--fs-micro); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); padding: 6px 10px; border-bottom: 1px solid var(--border); }
      .gv-tbl td { padding: 7px 10px; border-bottom: 1px solid var(--border); }
      .gv-sortable { cursor: pointer; user-select: none; }
      .gv-num { text-align: right; font-variant-numeric: tabular-nums; }
      .gv-val { color: var(--text-secondary); }
      .gv-sel { background: color-mix(in srgb, var(--kvk-accent) 10%, transparent); }
      .gv-check { margin-right: 6px; }
      .gv-namelink { color: var(--text-primary); text-decoration: none; border-bottom: 1px dotted var(--border); }
      .gv-namelink:hover { color: var(--kvk-accent); border-bottom-color: var(--kvk-accent); }
      .gv-num[data-mp='hi'] { color: #22c55e; }
      .gv-num[data-mp='mid'] { color: #f5b942; }
      .gv-num[data-mp='lo'] { color: var(--accent-red); }
      .gv-in { width: 100%; background: var(--bg-input, rgba(0,0,0,0.2)); border: 1px solid var(--border); border-radius: 6px; color: var(--text-primary); font: inherit; padding: 4px 6px; }
      .gv-in-sm { width: 90px; }
      .gv-row-actions { white-space: nowrap; text-align: right; }
      .gv-btn { cursor: pointer; border-radius: 6px; border: 1px solid var(--border); background: var(--bg-card2); color: var(--text-primary); font: inherit; padding: 5px 11px; }
      .gv-btn.on { border-color: var(--kvk-accent); color: var(--kvk-accent); }
      .gv-btn.sm { padding: 3px 9px; font-size: var(--fs-label); margin-left: 6px; }
      .gv-btn.ghost { background: transparent; color: var(--text-muted); }
      .gv-btn.danger { color: var(--accent-red); border-color: var(--accent-red-dim); }
      .gv-btn:disabled { opacity: 0.5; cursor: default; }
      .gv-mergebar { display: flex; align-items: center; gap: 8px; margin-top: 10px; font-size: var(--fs-label); color: var(--text-secondary); }
      .gv-pager { display: flex; align-items: center; gap: 12px; margin-top: 14px; font-size: var(--fs-label); color: var(--text-muted); }
      .gv-pager-size { margin-left: auto; }
    `,
  ],
})
export class AdminGovernorsPage {
  private readonly store = inject(GovernorStore);
  private readonly access = inject(ACCESS);

  /** Preview the M:P a typed power/merit pair will store (smart-parsed). */
  protected mpPreview(power: string, merit: string): string {
    return this.mp(parseStat(power, 'power'), parseStat(merit, 'merit'));
  }
  protected readonly canManage = computed(() => this.access.can('manage-governors'));

  /** CSV import spec — drives the ℹ popover + the downloadable template. */
  protected readonly importColumns: ImportColumn[] = [
    { key: 'name', required: true, aliases: ['player', 'ign', 'in_game_name', 'governor'], example: 'Collin6666' },
    { key: 'server', required: true, aliases: ['server_number', 'server #', 'kingdom'], example: 'Era #38', help: 'Era #, E#, or just the number (e.g. "Era #38", "E38", "038")' },
    { key: 'alliance', aliases: ['tag', 'ally'], example: 'eRa' },
    { key: 'power', aliases: ['pwr'], example: '1.2B', help: 'B/M/K, or bare: 1 digit = billions, 2–3 = millions (e.g. 442 = 442M)' },
    { key: 'merit', aliases: ['merits', 'kill points', 'kp'], example: '442', help: 'B/M/K, or bare = millions; "1,000"/"1000" = literal thousands' },
  ];

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly syncing = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly msgErr = signal(false);

  private readonly all = signal<Governor[]>([]);
  protected readonly query = signal('');
  protected readonly serverFilter = signal('');
  protected readonly sortKey = signal<SortKey>('power');
  protected readonly sortDir = signal<'asc' | 'desc'>('desc');

  protected readonly servers = computed(() =>
    [...new Set(this.all().map(g => g.server_number))].sort((a, b) => a - b),
  );

  protected readonly rows = computed(() => {
    const q = this.query().trim().toLocaleLowerCase();
    const srv = this.serverFilter();
    let list = this.all();
    if (srv) list = list.filter(g => String(g.server_number) === srv);
    if (q) {
      list = list.filter(
        g =>
          g.name.toLocaleLowerCase().includes(q) ||
          (g.alliance ?? '').toLocaleLowerCase().includes(q) ||
          String(g.server_number).includes(q),
      );
    }
    const key = this.sortKey();
    const dir = this.sortDir() === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => dir * this.cmp(a, b, key));
  });

  // merge mode: checkboxes only appear once the user opts into merging two rows
  protected readonly mergeMode = signal(false);
  // selection (for merge) + dismissed duplicate pairs
  protected readonly selected = signal<Set<string>>(new Set());
  private readonly dismissed = signal<Set<string>>(new Set());
  protected readonly dupPairs = computed<DuplicatePair[]>(() => {
    if (!this.canManage()) return [];
    const dis = this.dismissed();
    return fuzzyDuplicatePairs(
      this.all().map(g => ({ id: g.id, name: g.name, serverNumber: g.server_number })),
    ).filter(p => !dis.has(pairKey(p)));
  });

  // inline edit
  protected readonly editingId = signal<string | null>(null);
  protected readonly eName = signal('');
  protected readonly eAlliance = signal('');
  protected readonly eServer = signal('');
  protected readonly ePower = signal('');
  protected readonly eMerit = signal('');

  // ── pagination (25/50/100/All) ──
  readonly pageSize = signal<number>(50);
  readonly page = signal(0);
  private readonly pageGuard = effect(() => {
    this.pageSize();
    this.query();
    this.serverFilter();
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
  prevPage(): void { this.page.set(Math.max(0, this.page() - 1)); }
  nextPage(): void { this.page.set(Math.min(this.pageCount() - 1, this.page() + 1)); }

  constructor() {
    void this.init();
  }

  /** Load the list, then (server_admin+) fold in the latest KvK + roster data in
   * the background so the DB stays current without a manual button. */
  private async init(): Promise<void> {
    await this.load();
    if (this.canManage()) void this.autoSync();
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected stat(n: number | null | undefined): string {
    return n == null ? '—' : formatRoster(n);
  }
  protected mp(power: number | null, merit: number | null): string {
    const pct = meritPowerPct(power, merit);
    return pct ? pct.toFixed(0) + '%' : '—';
  }
  protected mpText(g: Governor): string {
    return this.mp(g.power ?? null, g.merit ?? null);
  }
  protected mpBand(g: Governor): string {
    const pct = meritPowerPct(g.power, g.merit);
    if (!pct) return '';
    return pct >= 100 ? 'hi' : pct >= 50 ? 'mid' : 'lo';
  }
  protected pairKeyOf(p: DuplicatePair): string {
    return pairKey(p);
  }

  private cmp(a: Governor, b: Governor, key: SortKey): number {
    switch (key) {
      case 'name': return a.name.localeCompare(b.name);
      case 'alliance': return (a.alliance ?? '').localeCompare(b.alliance ?? '');
      case 'server': return a.server_number - b.server_number;
      case 'power': return (a.power ?? 0) - (b.power ?? 0);
      case 'merit': return (a.merit ?? 0) - (b.merit ?? 0);
      case 'mp': return meritPowerPct(a.power, a.merit) - meritPowerPct(b.power, b.merit);
    }
  }
  protected sortBy(key: SortKey): void {
    if (this.sortKey() === key) this.sortDir.set(this.sortDir() === 'asc' ? 'desc' : 'asc');
    else { this.sortKey.set(key); this.sortDir.set(key === 'name' || key === 'alliance' ? 'asc' : 'desc'); }
  }
  protected sortArrow(key: SortKey): string {
    if (this.sortKey() !== key) return '';
    return this.sortDir() === 'asc' ? ' ▲' : ' ▼';
  }

  // ── merge mode + selection ──
  /** Enter merge mode: reveals row checkboxes to pick two rows to merge. */
  protected startMergeMode(): void {
    this.mergeMode.set(true);
    this.selected.set(new Set());
  }
  /** Leave merge mode (also clears any selection). */
  protected exitMergeMode(): void {
    this.mergeMode.set(false);
    this.selected.set(new Set());
  }
  protected toggleSel(id: string): void {
    const next = new Set(this.selected());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.selected.set(next);
  }

  // ── mutations ──
  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.all.set(await this.store.list());
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load governors.');
    } finally {
      this.loading.set(false);
    }
  }

  protected async onCsvPicked(e: Event): Promise<void> {
    const file = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = ''; // allow re-picking the same file
    if (!file) return;
    this.runBusy(async () => {
      const raw = await parseCsv(file);
      const rows: GovernorUpsertRow[] = raw
        .map(r => {
          const name = pick(r, ['name', 'player', 'ign', 'in_game_name', 'governor']);
          const server = parseServerLabel(pick(r, ['server', 'server_number', 'server #', 'kingdom']));
          if (!name || server == null) return null;
          return {
            name,
            server_number: server,
            alliance: pick(r, ['alliance', 'tag', 'ally']) || null,
            power: parseStat(pick(r, ['power', 'pwr']), 'power'),
            merit: parseStat(pick(r, ['merit', 'merits', 'kill points', 'kp']), 'merit'),
            as_of: null,
            source: 'csv',
          } as GovernorUpsertRow;
        })
        .filter((r): r is GovernorUpsertRow => r !== null);
      if (!rows.length) {
        this.flash('No valid rows found (need at least a name + server column).', true);
        return;
      }
      const res = await this.store.bulkUpsert(rows);
      if (!res.success) { this.flash(`Import failed: ${res.error}`, true); return; }
      await this.load();
      this.flash(`Imported ${rows.length} row(s).`);
    });
  }

  /** Background auto-sync (server_admin+): flatten KvK rosters + our accounts and
   * upsert them. Non-blocking + quiet — failures surface softly, successes just
   * refresh the list. The RPC dedups the batch (newest snapshot wins). */
  private async autoSync(): Promise<void> {
    this.syncing.set(true);
    try {
      const rows = await this.store.buildKvkSyncRows();
      if (!rows.length) return;
      const res = await this.store.bulkUpsert(rows);
      if (!res.success) {
        this.flash(`Auto-sync skipped: ${res.error}`, true);
        return;
      }
      await this.load();
    } catch (e) {
      this.flash(e instanceof Error ? `Auto-sync skipped: ${e.message}` : 'Auto-sync skipped.', true);
    } finally {
      this.syncing.set(false);
    }
  }

  protected startEdit(g: Governor): void {
    this.editingId.set(g.id);
    this.eName.set(g.name);
    this.eAlliance.set(g.alliance ?? '');
    this.eServer.set(String(g.server_number));
    this.ePower.set(g.power != null ? String(g.power) : '');
    this.eMerit.set(g.merit != null ? String(g.merit) : '');
  }
  protected cancelEdit(): void {
    this.editingId.set(null);
  }
  protected async saveEdit(g: Governor): Promise<void> {
    const server = parseServerLabel(this.eServer());
    if (!this.eName().trim() || server == null) { this.flash('Name and a valid server (e.g. "Era #8" or "8") are required.', true); return; }
    this.runBusy(async () => {
      await this.store.update(g.id, {
        name: this.eName().trim(),
        alliance: this.eAlliance().trim() || null,
        server_number: server,
        power: parseStat(this.ePower(), 'power'),
        merit: parseStat(this.eMerit(), 'merit'),
      });
      this.editingId.set(null);
      await this.load();
      this.flash('Saved.');
    });
  }

  protected async remove(g: Governor): Promise<void> {
    if (typeof window !== 'undefined' && !window.confirm(`Delete "${g.name}" (#${g.server_number})?`)) return;
    this.runBusy(async () => {
      await this.store.remove(g.id);
      await this.load();
      this.flash('Deleted.');
    });
  }

  protected async mergeSelected(): Promise<void> {
    const ids = [...this.selected()];
    if (ids.length !== 2) return;
    // "newest data wins": keep the row with the more recent as_of (tiebreak: more power).
    const byId = new Map(this.all().map(g => [g.id, g] as const));
    const [x, y] = ids.map(id => byId.get(id)!);
    if (!x || !y) return;
    const keepX = (x.as_of ?? '') > (y.as_of ?? '') || ((x.as_of ?? '') === (y.as_of ?? '') && (x.power ?? 0) >= (y.power ?? 0));
    await this.doMerge(keepX ? x.id : y.id, keepX ? y.id : x.id);
  }
  protected async mergePair(keep: string, drop: string): Promise<void> {
    await this.doMerge(keep, drop);
  }
  private async doMerge(keep: string, drop: string): Promise<void> {
    if (typeof window !== 'undefined' && !window.confirm('Merge these two rows? The kept row stays; the other is deleted.')) return;
    this.runBusy(async () => {
      const res = await this.store.merge(keep, drop);
      if (!res.success) { this.flash(`Merge failed: ${res.error}`, true); return; }
      this.exitMergeMode();
      await this.load();
      this.flash('Merged.');
    });
  }

  protected dismissPair(p: DuplicatePair): void {
    const next = new Set(this.dismissed());
    next.add(pairKey(p));
    this.dismissed.set(next);
  }

  private async runBusy(fn: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.msg.set(null);
    this.msgErr.set(false);
    try {
      await fn();
    } catch (e) {
      this.flash(e instanceof Error ? e.message : 'Something went wrong.', true);
    } finally {
      this.busy.set(false);
    }
  }
  private flash(text: string, isErr = false): void {
    this.msg.set(text);
    this.msgErr.set(isErr);
  }
}
