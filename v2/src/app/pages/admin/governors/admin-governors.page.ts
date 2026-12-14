import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ACCESS } from '@core/access/access.service';
import { GovernorStore } from '@core/governor/governor.store';
import { meritPowerPct, type Governor, type GovernorUpsertRow } from '@core/governor/governor.schema';
import { parseCsv, pick, parseServerLabel } from '@shared/utils/csv';
import { parseStat } from '@shared/utils/stat-input';
import { paginate } from '@shared/utils/paginate';
import { fuzzyDuplicatePairs, pairKey, type DuplicatePair } from '@shared/utils/fuzzy-name';
import { formatRoster } from '@shared/utils/numeric';
import { ImportInfoComponent, type ImportColumn } from '@shared/components/import-info/import-info.component';
import { PagerComponent } from '@shared/components/pager/pager.component';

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
  imports: [RouterLink, ImportInfoComponent, PagerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="gv-back" routerLink="/admin">← Admin</a> · Governors</div>
      <h1 class="kvk-title">GOVERNOR DATABASE</h1>
      <div class="kvk-subtitle">Every player we have data on — searchable across all KvKs</div>
    </header>

    <main class="gv">
      @if (loading()) {
        <p class="ui-muted">Loading…</p>
      } @else if (error()) {
        <p class="gv-err">{{ error() }}</p>
      } @else {
        @if (msg()) { <p class="ui-msg" [class.ui-msg--err]="msgErr()">{{ msg() }}</p> }

        @if (canManage()) {
          <div class="ui-toolbar">
            <label class="ui-btn ui-btn--sm">
              📄 Import CSV
              <input type="file" accept=".csv,text/csv" (change)="onCsvPicked($event)" hidden />
            </label>
            <app-import-info title="Governors" templateName="governors-template" [columns]="importColumns" />
            @if (mergeMode()) {
              <button type="button" class="ui-btn ui-btn--sm ui-btn--on" (click)="exitMergeMode()">✕ Cancel merge</button>
            } @else {
              <button type="button" class="ui-btn ui-btn--sm" (click)="startMergeMode()">Merge rows</button>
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
                    <span class="ui-muted">· #{{ p.a.serverNumber }} · {{ p.reason }}</span>
                  </span>
                  <span class="gv-dup-actions">
                    <button type="button" class="ui-btn ui-btn--sm" (click)="mergePair(p.a.id, p.b.id)" [disabled]="busy()">Keep “{{ p.a.name }}”</button>
                    <button type="button" class="ui-btn ui-btn--sm" (click)="mergePair(p.b.id, p.a.id)" [disabled]="busy()">Keep “{{ p.b.name }}”</button>
                    <button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" (click)="dismissPair(p)">Dismiss</button>
                  </span>
                </div>
              }
            </details>
          }
        }

        <div class="ui-toolbar">
          <input class="ui-search gv-grow" type="search" [value]="query()" (input)="query.set(val($event))" placeholder="Search name, alliance, server…" />
          <select class="ui-select" [value]="serverFilter()" (change)="serverFilter.set(val($event))">
            <option value="">All servers</option>
            @for (s of servers(); track s) { <option [value]="s">#{{ s }}</option> }
          </select>
          <span class="ui-muted">{{ rows().length }} player{{ rows().length === 1 ? '' : 's' }}</span>
        </div>

        @if (rows().length === 0) {
          <p class="ui-muted">No governors match. {{ canManage() ? 'Import a CSV or sync from KvK to populate.' : '' }}</p>
        } @else {
          <table class="ui-table">
            <thead>
              <tr>
                <th (click)="sortBy('name')" class="ui-th-sort">Name{{ sortArrow('name') }}</th>
                <th (click)="sortBy('alliance')" class="ui-th-sort">Alliance{{ sortArrow('alliance') }}</th>
                <th (click)="sortBy('server')" class="ui-th-sort">Server{{ sortArrow('server') }}</th>
                <th (click)="sortBy('power')" class="ui-th-sort ui-num">Power{{ sortArrow('power') }}</th>
                <th (click)="sortBy('merit')" class="ui-th-sort ui-num">Merit{{ sortArrow('merit') }}</th>
                <th (click)="sortBy('mp')" class="ui-th-sort ui-num">M:P{{ sortArrow('mp') }}</th>
                @if (canManage()) { <th></th> }
              </tr>
            </thead>
            <tbody>
              @for (g of pager.paged(); track g.id) {
                <tr [class.gv-sel]="selected().has(g.id)">
                  @if (editingId() === g.id) {
                    <td><input class="ui-input gv-wide" [value]="eName()" (input)="eName.set(val($event))" /></td>
                    <td><input class="ui-input gv-wide" [value]="eAlliance()" (input)="eAlliance.set(val($event))" /></td>
                    <td><input class="ui-input ui-input--sm" type="text" [value]="eServer()" (input)="eServer.set(val($event))" placeholder="Era #8" /></td>
                    <td class="ui-num"><input class="ui-input ui-input--sm" type="text" [value]="ePower()" (input)="ePower.set(val($event))" placeholder="1.2B · 442" /></td>
                    <td class="ui-num"><input class="ui-input ui-input--sm" type="text" [value]="eMerit()" (input)="eMerit.set(val($event))" placeholder="442 · 1,000" /></td>
                    <td class="ui-num">{{ mpPreview(ePower(), eMerit()) }}</td>
                    <td class="gv-row-actions">
                      <button type="button" class="ui-btn ui-btn--sm" (click)="saveEdit(g)" [disabled]="busy()">Save</button>
                      <button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" (click)="cancelEdit()">Cancel</button>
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
                    <td class="ui-num">{{ stat(g.power) }}</td>
                    <td class="ui-num">{{ stat(g.merit) }}</td>
                    <td class="ui-num" [attr.data-mp]="mpBand(g)">{{ mpText(g) }}</td>
                    @if (canManage()) {
                      <td class="gv-row-actions">
                        @if (!mergeMode()) {
                          <button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" (click)="startEdit(g)">Edit</button>
                          <button type="button" class="ui-btn ui-btn--sm ui-btn--danger" (click)="remove(g)" [disabled]="busy()">Delete</button>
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
              <button type="button" class="ui-btn ui-btn--sm" (click)="mergeSelected()" [disabled]="busy() || selected().size !== 2">Merge (keep newer)</button>
              <button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" (click)="exitMergeMode()">Cancel</button>
            </div>
          }

          <app-pager
            [(page)]="pager.page"
            [(pageSize)]="pager.pageSize"
            [pageCount]="pager.pageCount()"
            [total]="rows().length"
            [shown]="pager.paged().length"
            [sizes]="[25, 50, 100, 0]"
          />
        }
      }
    </main>
  `,
  styles: [
    `
      :host { display: block; }
      .gv { max-width: var(--w-content); margin: 0 auto; padding: 16px 20px 48px; }
      .gv-back { color: var(--text-muted); text-decoration: none; }
      .gv-err { color: var(--accent-red); }
      .gv-hint { color: var(--text-muted); font-size: var(--fs-micro); }
      .gv-grow { flex: 1; min-width: 180px; }
      .gv-wide { width: 100%; }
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
      .gv-val { color: var(--text-secondary); }
      .gv-sel { background: color-mix(in srgb, var(--kvk-accent) 10%, transparent); }
      .gv-check { margin-right: 6px; }
      .gv-namelink { color: var(--text-primary); text-decoration: none; border-bottom: 1px dotted var(--border); }
      .gv-namelink:hover { color: var(--kvk-accent); border-bottom-color: var(--kvk-accent); }
      .ui-num[data-mp='hi'] { color: #22c55e; }
      .ui-num[data-mp='mid'] { color: #f5b942; }
      .ui-num[data-mp='lo'] { color: var(--accent-red); }
      .gv-row-actions { white-space: nowrap; text-align: right; }
      .gv-mergebar { display: flex; align-items: center; gap: 8px; margin-top: 10px; font-size: var(--fs-label); color: var(--text-secondary); }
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

  // ── pagination (shared helper; default 50, options 25/50/100/All) ──
  protected readonly pager = paginate(this.rows, 50);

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
