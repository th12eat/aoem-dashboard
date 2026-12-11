import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ACCESS } from '@core/access/access.service';
import { MigrationStore } from '@core/migration/migration.store';
import { MemberProfileStore } from '@core/member/member-profile.store';
import { type Alliance } from '@core/member/member-profile.schema';
import {
  orderedTiers,
  tierForPower,
  RECRUIT_STATUSES,
  STATUS_META,
  type Migration,
  type Recruit,
  type RecruitImportRow,
  type RecruitStatus,
  type Tier,
} from '@core/migration/migration.schema';
import { parseCsv, pick, coerceNumber, parseServerLabel } from '@shared/utils/csv';
import { parseStat } from '@shared/utils/stat-input';
import { formatRoster } from '@shared/utils/numeric';
import { ImportInfoComponent, type ImportColumn } from '@shared/components/import-info/import-info.component';

const UNGROUPED = '__ungrouped__'; // sentinel group id for rows with no group
type RecruitSortKey = 'name' | 'alliance' | 'server' | 'power' | 'merit' | 'mp' | 'tier' | 'projected' | 'group' | 'status';

/**
 * Migration detail — the working surface for one migration:
 *   • editable power-tier KEY (ceilings + slots; server_admin+)
 *   • a slots over/under table computed from the SELECTED set of groups +
 *     individually-checked rows (over-limit tiers flagged)
 *   • the recruits table (status dot, group chip, expandable note, M:P), with
 *     multi-select → bulk group / set-status / delete, and additive CSV import.
 * Rows whose power lands in an over-limit tier (for the current selection) blink.
 */
@Component({
  selector: 'app-migration-detail',
  imports: [RouterLink, ImportInfoComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="md-back" routerLink="/admin/migration">← Migration</a></div>
      <h1 class="kvk-title">{{ migration()?.name || 'MIGRATION' }}</h1>
      <div class="kvk-subtitle">
        @if (migration()?.status === 'live') { <span class="md-live">● LIVE</span> } @else { Archived }
      </div>
    </header>

    <main class="md">
      @if (loading()) {
        <p class="md-muted">Loading…</p>
      } @else if (error()) {
        <p class="md-err">{{ error() }}</p>
      } @else if (migration(); as m) {
        @if (msg()) { <p class="md-msg" [class.err]="msgErr()">{{ msg() }}</p> }

        <!-- KEY + slots over/under, side by side -->
        <div class="md-tables">
          <section class="md-panel">
            <div class="md-panel-head">
              <h3 class="md-h3">Power tiers</h3>
              @if (canManage()) {
                <button type="button" class="md-btn sm ghost" (click)="toggleTierEdit()">{{ editingTiers() ? 'Done' : 'Edit' }}</button>
              }
            </div>
            <table class="md-key">
              <thead><tr><th class="md-num">Slots</th><th>Tier</th><th>Floor</th><th class="md-num">Ceiling</th></tr></thead>
              <tbody>
                @for (t of tiers(); track t.key) {
                  <tr>
                    <td class="md-num">
                      @if (editingTiers()) {
                        <input class="md-in md-in-sm" type="number" min="0" [value]="slotDraft()[t.key] ?? ''" (input)="setSlots(t.key, val($event))" />
                      } @else { {{ t.slots }} }
                    </td>
                    <td><span class="md-chip" [style.background]="t.color">{{ t.label }}</span></td>
                    <td class="md-muted">{{ floorOf(t) }}</td>
                    <td class="md-num">
                      @if (editingTiers() && t.ceiling !== null) {
                        <input class="md-in md-in-sm" type="number" [value]="ceilDraft()[t.key] ?? ''" (input)="setCeil(t.key, val($event))" />
                      } @else { {{ t.ceiling === null ? '∞' : fmt(t.ceiling) }} }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
            @if (editingTiers()) {
              <div class="md-actions">
                <button type="button" class="md-btn sm" (click)="saveTiers()" [disabled]="busy()">Save tiers</button>
                <button type="button" class="md-btn sm ghost" (click)="cancelTierEdit()">Cancel</button>
              </div>
            }
          </section>

          <section class="md-panel">
            <h3 class="md-h3">Slots (selected set)</h3>
            <table class="md-key">
              <thead><tr><th class="md-num">Slots</th><th>Tier</th><th class="md-num">All</th><th class="md-num">Selected</th><th class="md-num">+/-</th></tr></thead>
              <tbody>
                @for (t of tiers(); track t.key) {
                  <tr [class.md-over]="overBy()[t.key] < 0">
                    <td class="md-num">{{ t.slots }}</td>
                    <td><span class="md-chip" [style.background]="t.color">{{ t.label }}</span></td>
                    <td class="md-num md-muted">{{ allBy()[t.key] }}</td>
                    <td class="md-num">{{ usedBy()[t.key] }}</td>
                    <td class="md-num" [class.md-neg]="overBy()[t.key] < 0" [class.md-pos]="overBy()[t.key] > 0">
                      {{ overBy()[t.key] > 0 ? '+' : '' }}{{ overBy()[t.key] }}{{ overBy()[t.key] < 0 ? ' ⚠' : '' }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </section>
        </div>

        <!-- Selection: which rows count toward the slots table above. Selected
             rows are tinted in the list; pick whole groups or individual rows. -->
        <section class="md-groupsel">
          <span class="md-muted">Counting toward slots: <strong>{{ selectedCount() }}</strong> selected</span>
          @for (g of groups(); track g.id) {
            <span class="md-grouppill-wrap">
              <button type="button" class="md-grouppill" [class.on]="groupFullySelected(g.id)" [style.border-color]="g.color || null" (click)="toggleGroup(g.id)">
                {{ g.label }} ({{ g.count }})
              </button>
              @if (canManage() && !isUngrouped(g.id)) {
                <button type="button" class="md-grouppill-cog" (click)="openGroupManager(g.id)" title="Manage group">⋯</button>
              }
            </span>
          }
          @if (canManage()) {
            <button type="button" class="md-btn sm ghost" (click)="selectAll()">Select all</button>
          }
          @if (selectedCount() > 0) {
            <button type="button" class="md-btn sm ghost" (click)="clearSelection()">Clear</button>
          }
        </section>

        <!-- Inline group manager (opens when a group pill's ⋯ is clicked) -->
        @if (managingGroup(); as mgId) {
          <section class="md-groupmgr">
            <div class="md-groupmgr-row">
              <span class="md-f-lbl">Group</span>
              <input class="md-in md-in-grp" [value]="gmName()" (input)="gmName.set(val($event))" />
              <input class="md-color" type="color" [value]="gmColor()" (change)="gmColor.set(val($event))" />
              <button type="button" class="md-btn sm" (click)="saveGroupMeta()" [disabled]="busy()">Rename / recolor</button>
              <button type="button" class="md-btn sm ghost" (click)="selectGroupMembers(mgId)">Select members</button>
              <button type="button" class="md-btn sm danger" (click)="disbandGroup(mgId)" [disabled]="busy()">Disband</button>
              <button type="button" class="md-btn sm ghost" (click)="closeGroupManager()">Close</button>
            </div>
            <p class="md-muted md-groupmgr-hint">
              Add people: select rows &amp; click Group. Remove one: select the row &amp; click Ungroup (or edit the row).
            </p>
          </section>
        }

        <!-- Toolbar: import + bulk actions -->
        @if (canManage()) {
          <div class="md-toolbar">
            <label class="md-import">
              📄 Import CSV
              <input type="file" accept=".csv,text/csv" (change)="onCsvPicked($event)" hidden />
            </label>
            <app-import-info title="Migration recruits" templateName="migration-recruits-template" [columns]="importColumns" />
            <button type="button" class="md-btn sm" (click)="addBlankRow()" [disabled]="busy()">+ Add row</button>
            @if (selectedCount() > 0) {
              <span class="md-sel-n">{{ selectedCount() }} selected — edit:</span>
              <input class="md-in md-in-grp" [value]="bulkGroup()" (input)="bulkGroup.set(val($event))" placeholder="group name" />
              <input class="md-color" type="color" [value]="bulkColor()" (change)="bulkColor.set(val($event))" />
              <button type="button" class="md-btn sm" (click)="applyGroup()" [disabled]="busy()">Group</button>
              <button type="button" class="md-btn sm" (click)="ungroupSelected()" [disabled]="busy()">Ungroup</button>
              <span class="md-swatches" title="Set status">
                @for (s of statuses; track s) {
                  <button type="button" class="md-swatch" [class.on]="bulkStatus() === s" (click)="bulkStatus.set(s)" [title]="statusLabel(s)">
                    @if (statusShape(s) === 'check') {
                      <span class="md-check" [style.color]="statusColor(s)">✓</span>
                    } @else {
                      <span class="md-dot" [style.background]="statusColor(s)"></span>
                    }
                  </button>
                }
              </span>
              <button type="button" class="md-btn sm" (click)="applyStatus()" [disabled]="busy()">Set status</button>
              <button type="button" class="md-btn sm danger" (click)="deleteSelected()" [disabled]="busy()">Delete</button>
            }
            @if (migration()!.status === 'live') {
              <button type="button" class="md-btn sm ghost md-complete" (click)="complete()" [disabled]="busy()">Mark complete</button>
            }
          </div>
        }

        <!-- Recruits table (per-row Edit opens an inline panel just below the row) -->
        @if (recruits().length === 0) {
          <p class="md-muted">No recruits yet. {{ canManage() ? 'Add a row or import a CSV.' : '' }}</p>
        } @else {
          <table class="md-tbl">
            <thead>
              <tr>
                @if (canManage()) { <th></th> }
                <th class="md-sortable" (click)="sortBy('name')">Name{{ sortArrow('name') }}</th>
                <th class="md-sortable" (click)="sortBy('server')">Server{{ sortArrow('server') }}</th>
                <th class="md-num md-sortable" (click)="sortBy('power')">Power{{ sortArrow('power') }}</th>
                <th class="md-num md-sortable" (click)="sortBy('merit')">Merit{{ sortArrow('merit') }}</th>
                <th class="md-num md-sortable" (click)="sortBy('mp')">M:P{{ sortArrow('mp') }}</th>
                <th class="md-sortable" (click)="sortBy('tier')">Tier{{ sortArrow('tier') }}</th>
                <th class="md-sortable" (click)="sortBy('projected')">Projected{{ sortArrow('projected') }}</th>
                <th class="md-sortable" (click)="sortBy('group')">Group{{ sortArrow('group') }}</th>
                <th class="md-sortable" (click)="sortBy('status')">Status{{ sortArrow('status') }}</th>
                <th>Note</th>
                @if (canManage()) { <th></th> }
              </tr>
            </thead>
            <tbody>
              @for (r of sortedRecruits(); track r.id) {
                <tr [class.md-sel]="isSelected(r)" [class.md-blink]="isOverLimitRow(r)">
                  @if (canManage()) {
                    <td><input type="checkbox" [checked]="isSelected(r)" (change)="toggleRow(r.id)" title="Select (counts toward slots + bulk-edit target)" /></td>
                  }
                  <td>{{ r.name }}</td>
                  <td class="md-val">{{ r.server_number !== null && r.server_number !== undefined ? '#' + r.server_number : '—' }}</td>
                  <td class="md-num">{{ stat(r.power) }}</td>
                  <td class="md-num">{{ stat(r.merit) }}</td>
                  <td class="md-num">{{ mp(r) }}</td>
                  <td>
                    @if (tierOf(r); as tk) { <span class="md-chip sm" [style.background]="tierColor(tk)">{{ tierLabel(tk) }}</span> }
                    @else { <span class="md-muted">—</span> }
                  </td>
                  <td class="md-val">{{ r.projected_alliance || '—' }}</td>
                  <td>
                    @if (r.group_name) { <span class="md-chip sm" [style.background]="r.group_color || '#555'">{{ r.group_name }}</span> }
                    @else { <span class="md-muted">—</span> }
                  </td>
                  <td>
                    <span class="md-status" [title]="statusLabel(r.status)">
                      @if (statusShape(r.status) === 'check') {
                        <span class="md-check" [style.color]="statusColor(r.status)">✓</span>
                      } @else {
                        <span class="md-dot" [style.background]="statusColor(r.status)"></span>
                      }
                    </span>
                  </td>
                  <td class="md-note">
                    @if (r.note) {
                      <button type="button" class="md-notebtn" (click)="toggleNote(r.id)">{{ expandedNote() === r.id ? 'hide' : 'note' }}</button>
                    } @else { <span class="md-muted">—</span> }
                  </td>
                  @if (canManage()) {
                    <td class="md-row-actions">
                      <button type="button" class="md-btn sm ghost" (click)="editingRow()?.id === r.id ? cancelRowEdit() : startRowEdit(r)">
                        {{ editingRow()?.id === r.id ? 'Close' : 'Edit' }}
                      </button>
                    </td>
                  }
                </tr>
                @if (expandedNote() === r.id && r.note) {
                  <tr class="md-noterow"><td [attr.colspan]="canManage() ? 12 : 10"><div class="md-notebox">{{ r.note }}</div></td></tr>
                }
                @if (editingRow()?.id === r.id) {
                  <tr class="md-editrow">
                    <td [attr.colspan]="canManage() ? 12 : 10">
                      <div class="md-editpanel">
                        <div class="md-editgrid">
                          <label class="md-f"><span>Name</span><input class="md-in" [value]="eName()" (input)="eName.set(val($event))" /></label>
                          <label class="md-f"><span>Alliance</span><input class="md-in" [value]="eAlliance()" (input)="eAlliance.set(val($event))" /></label>
                          <label class="md-f"><span>Server</span><input class="md-in" [value]="eServer()" (input)="eServer.set(val($event))" placeholder="Era #8" /></label>
                          <label class="md-f">
                            <span>Power {{ ePowerPreview() ? '→ ' + ePowerPreview() : '' }}</span>
                            <input class="md-in" [value]="ePower()" (input)="ePower.set(val($event))" placeholder="1.2B · 442 · 450,000,000" />
                          </label>
                          <label class="md-f">
                            <span>Merit {{ eMeritPreview() ? '→ ' + eMeritPreview() : '' }}</span>
                            <input class="md-in" [value]="eMerit()" (input)="eMerit.set(val($event))" placeholder="100 · 1.2B · 1,000" />
                          </label>
                          <label class="md-f">
                            <span>Projected alliance</span>
                            <select class="md-in" [value]="projectedSelect()" (change)="setProjected(val($event))">
                              <option value="">—</option>
                              @for (a of alliances(); track a.id) { <option [value]="a.tag">{{ a.tag }} · {{ a.name }}</option> }
                              <option value="__other__">Other…</option>
                            </select>
                          </label>
                          @if (projectedSelect() === '__other__') {
                            <label class="md-f"><span>Projected (other)</span><input class="md-in" [value]="eProjected()" (input)="eProjected.set(val($event))" placeholder="alliance" /></label>
                          }
                          <label class="md-f">
                            <span>Group</span>
                            <span class="md-f-row">
                              <input class="md-in" [value]="eGroup()" (input)="eGroup.set(val($event))" placeholder="group name" />
                              <input class="md-color" type="color" [value]="eGroupColor()" (change)="eGroupColor.set(val($event))" />
                            </span>
                          </label>
                          <label class="md-f md-f-wide"><span>Note</span><textarea class="md-in md-ta" [value]="eNote()" (input)="eNote.set(val($event))" rows="2"></textarea></label>
                          <div class="md-f md-f-wide">
                            <span class="md-f-lbl">Status</span>
                            <span class="md-swatches">
                              @for (s of statuses; track s) {
                                <button type="button" class="md-swatch lg" [class.on]="eStatus() === s" (click)="eStatus.set(s)" [title]="statusLabel(s)">
                                  @if (statusShape(s) === 'check') { <span class="md-check" [style.color]="statusColor(s)">✓</span> }
                                  @else { <span class="md-dot" [style.background]="statusColor(s)"></span> }
                                  <span class="md-swatch-lbl">{{ statusLabel(s) }}</span>
                                </button>
                              }
                            </span>
                          </div>
                        </div>
                        <div class="md-actions">
                          <button type="button" class="md-btn sm" (click)="saveRowEdit()" [disabled]="busy()">Save</button>
                          <button type="button" class="md-btn sm ghost" (click)="cancelRowEdit()">Cancel</button>
                        </div>
                      </div>
                    </td>
                  </tr>
                }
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
      .md { max-width: var(--w-content); margin: 0 auto; padding: 16px 20px 48px; }
      .md-back { color: var(--text-muted); text-decoration: none; }
      .md-muted { color: var(--text-muted); }
      .md-err { color: var(--accent-red); }
      .md-msg { color: #22c55e; }
      .md-msg.err { color: var(--accent-red); }
      .md-live { color: #22c55e; }
      .md-h3 { margin: 0 0 6px; color: var(--kvk-accent); }
      .md-tables { display: flex; gap: 16px; flex-wrap: wrap; }
      .md-panel { flex: 1; min-width: 280px; border: 1px solid var(--border); border-radius: 10px; background: var(--bg-card); padding: 10px 14px; }
      .md-panel-head { display: flex; align-items: center; justify-content: space-between; }
      .md-key { width: 100%; border-collapse: collapse; font-size: var(--fs-label); }
      .md-key th { text-align: left; font-size: var(--fs-micro); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); padding: 4px 6px; border-bottom: 1px solid var(--border); }
      .md-key td { padding: 4px 6px; border-bottom: 1px solid var(--border); }
      .md-num { text-align: right; font-variant-numeric: tabular-nums; }
      .md-neg { color: var(--accent-red); font-weight: 700; }
      .md-pos { color: #22c55e; }
      .md-over { background: color-mix(in srgb, var(--accent-red) 8%, transparent); }
      .md-chip { display: inline-block; padding: 1px 8px; border-radius: 6px; color: #0b0b0f; font-weight: 700; font-size: var(--fs-micro); }
      .md-chip.sm { font-size: 10px; padding: 1px 6px; }
      .md-groupsel { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 14px 0; }
      .md-grouppill { cursor: pointer; border: 1px solid var(--border); border-radius: 999px; background: var(--bg-card2); color: var(--text-secondary); font: inherit; font-size: var(--fs-label); padding: 3px 11px; }
      .md-grouppill.on { background: color-mix(in srgb, var(--kvk-accent) 14%, transparent); color: var(--text-primary); border-color: var(--kvk-accent); }
      .md-grouppill-wrap { display: inline-flex; align-items: center; gap: 2px; }
      .md-grouppill-cog { cursor: pointer; border: 1px solid var(--border); border-radius: 999px; background: var(--bg-card2); color: var(--text-muted); font: inherit; font-size: var(--fs-label); line-height: 1; padding: 3px 7px; }
      .md-grouppill-cog:hover { color: var(--kvk-accent); border-color: var(--kvk-accent); }
      .md-groupmgr { border: 1px solid var(--kvk-accent); border-radius: 10px; background: color-mix(in srgb, var(--kvk-accent) 5%, transparent); padding: 10px 12px; margin-bottom: 12px; }
      .md-groupmgr-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .md-groupmgr-hint { margin: 8px 0 0; font-size: var(--fs-micro); }
      .md-sep { margin-left: 4px; }
      .md-toolbar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
      .md-import { cursor: pointer; border: 1px solid var(--border); border-radius: 6px; background: var(--bg-card2); color: var(--text-primary); padding: 5px 11px; font-size: var(--fs-label); }
      .md-sel-n { color: var(--text-secondary); font-size: var(--fs-label); margin-left: 6px; }
      .md-complete { margin-left: auto; }
      .md-tbl { width: 100%; border-collapse: collapse; font-size: var(--fs-label); }
      .md-tbl th { text-align: left; font-size: var(--fs-micro); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); padding: 5px 8px; border-bottom: 1px solid var(--border); }
      .md-sortable { cursor: pointer; user-select: none; white-space: nowrap; }
      .md-sortable:hover { color: var(--text-secondary); }
      .md-tbl td { padding: 5px 8px; border-bottom: 1px solid var(--border); }
      .md-val { color: var(--text-secondary); }
      .md-sel { background: color-mix(in srgb, var(--kvk-accent) 10%, transparent); }
      .md-dot { display: inline-block; width: 9px; height: 9px; border-radius: 999px; margin-right: 5px; vertical-align: middle; }
      .md-note { text-align: center; }
      .md-notebtn, .md-notebox { font: inherit; }
      .md-notebtn { cursor: pointer; background: var(--bg-card2); border: 1px solid var(--border); border-radius: 6px; color: var(--text-primary); padding: 2px 8px; font-size: var(--fs-micro); }
      .md-noterow td { background: var(--bg-card); }
      .md-notebox { padding: 6px 8px; white-space: pre-wrap; color: var(--text-secondary); }
      .md-in { background: var(--bg-input, rgba(0,0,0,0.2)); border: 1px solid var(--border); border-radius: 6px; color: var(--text-primary); font: inherit; padding: 4px 6px; }
      select.md-in {
        appearance: none; -webkit-appearance: none;
        background-color: var(--bg-card2);
        background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'><path d='M1 1l4 4 4-4' fill='none' stroke='%23888' stroke-width='1.5'/></svg>");
        background-repeat: no-repeat;
        background-position: right 8px center;
        padding-right: 24px;
      }
      select.md-in option { background: var(--bg-card2); color: var(--text-primary); }
      .md-in-sm { width: 90px; }
      .md-in-xs { width: 110px; }
      .md-in-grp { width: 120px; }
      .md-color { width: 36px; height: 28px; border: 1px solid var(--border); border-radius: 6px; background: none; cursor: pointer; padding: 0; }
      .md-check { font-weight: 900; font-size: 13px; line-height: 1; }
      .md-status { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; }
      .md-swatches { display: inline-flex; align-items: center; gap: 3px; flex-wrap: wrap; }
      .md-swatch { cursor: pointer; display: inline-flex; align-items: center; gap: 5px; background: var(--bg-card2); border: 1px solid var(--border); border-radius: 6px; padding: 3px 6px; }
      .md-swatch.on { border-color: var(--kvk-accent); background: color-mix(in srgb, var(--kvk-accent) 14%, transparent); }
      .md-swatch.lg { padding: 4px 9px; }
      .md-swatch-lbl { font-size: var(--fs-micro); color: var(--text-secondary); }
      .md-editrow td { background: color-mix(in srgb, var(--kvk-accent) 7%, transparent); padding: 0; }
      .md-editpanel { border-left: 3px solid var(--kvk-accent); padding: 12px 14px; }
      .md-editgrid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 10px; }
      .md-f { display: flex; flex-direction: column; gap: 4px; font-size: var(--fs-label); }
      .md-f > span, .md-f-lbl { color: var(--text-muted); font-size: var(--fs-micro); }
      .md-f-wide { grid-column: 1 / -1; }
      .md-f-row { display: flex; gap: 6px; }
      .md-f-row .md-in { flex: 1; }
      .md-ta { resize: vertical; }
      .md-row-actions { white-space: nowrap; text-align: right; }
      .md-actions { display: flex; gap: 8px; margin-top: 8px; }
      .md-btn { cursor: pointer; border-radius: 6px; border: 1px solid var(--border); background: var(--bg-card2); color: var(--text-primary); font: inherit; padding: 5px 11px; }
      .md-btn.sm { padding: 3px 9px; font-size: var(--fs-label); }
      .md-btn.ghost { background: transparent; color: var(--text-muted); }
      .md-btn.danger { color: var(--accent-red); border-color: var(--accent-red-dim); }
      .md-btn:disabled { opacity: 0.5; cursor: default; }
      @keyframes md-blink { 0%, 100% { background: color-mix(in srgb, var(--accent-red) 22%, transparent); } 50% { background: transparent; } }
      .md-blink { animation: md-blink 1.1s ease-in-out infinite; }
      @media (prefers-reduced-motion: reduce) { .md-blink { animation: none; background: color-mix(in srgb, var(--accent-red) 16%, transparent); } }
    `,
  ],
})
export class MigrationDetailPage {
  private readonly store = inject(MigrationStore);
  private readonly members = inject(MemberProfileStore);
  private readonly access = inject(ACCESS);
  private readonly route = inject(ActivatedRoute);

  /** Curated server/super_admin alliance list (for the Projected dropdown). */
  protected readonly alliances = signal<Alliance[]>([]);

  protected readonly statuses = RECRUIT_STATUSES;
  protected readonly canManage = computed(() => this.access.can('manage-migration'));

  /** CSV import spec — drives the ℹ popover + the downloadable template. */
  protected readonly importColumns: ImportColumn[] = [
    { key: 'name', required: true, aliases: ['player', 'ign', 'governor'], example: 'TommyTorpedo', help: 'a name that already exists in this migration is updated, not duplicated' },
    { key: 'alliance', aliases: ['tag'], example: 'RW' },
    { key: 'server', aliases: ['server_number', 'kingdom'], example: 'Era #8', help: 'Era #, E#, or just the number (e.g. "Era #8", "E8", "008")' },
    { key: 'power', aliases: ['pwr'], example: '1.2B', help: 'B/M/K, or bare: 1 digit = billions, 2–3 = millions (e.g. 442 = 442M)' },
    { key: 'merit', aliases: ['merits'], example: '442', help: 'B/M/K, or bare = millions; "1,000"/"1000" = literal thousands' },
    { key: 'projected', aliases: ['projected_alliance', 'target'], example: 'RG', help: 'alliance you’d place them in' },
    { key: 'group', example: 'Whales', help: 'free-text group name' },
    { key: 'status', example: 'confirmed', help: 'declined | doubtful | hopeful | confirmed | invited | migrated (default hopeful)' },
    { key: 'note', aliases: ['notes', 'comment'], example: 'Leader of a 5-man group' },
  ];

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly busy = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly msgErr = signal(false);

  protected readonly migration = signal<Migration | null>(null);
  protected readonly recruits = signal<Recruit[]>([]);
  protected readonly tiers = computed<Tier[]>(() => orderedTiers(this.migration()?.tier_config ?? []));

  // selection state — ONE set of selected recruit ids. Selected rows both count
  // toward the slot tally AND are the target of bulk group/status/delete actions.
  protected readonly selected = signal<Set<string>>(new Set());
  protected readonly expandedNote = signal<string | null>(null);
  protected readonly selectedCount = computed(() => this.selected().size);

  // table sort
  protected readonly sortKey = signal<RecruitSortKey>('name');
  protected readonly sortDir = signal<'asc' | 'desc'>('asc');

  // tier edit drafts
  protected readonly editingTiers = signal(false);
  protected readonly ceilDraft = signal<Record<string, string>>({});
  protected readonly slotDraft = signal<Record<string, string>>({});

  // bulk-action inputs
  protected readonly bulkGroup = signal('');
  protected readonly bulkColor = signal('#8b5cf6');
  protected readonly bulkStatus = signal<RecruitStatus>('hopeful');

  // group manager (opened from a group pill's ⋯)
  protected readonly managingGroup = signal<string | null>(null); // the group_name being managed
  protected readonly gmName = signal('');
  protected readonly gmColor = signal('#8b5cf6');

  // single-row edit panel (shown at the top, like the group editor)
  protected readonly editingRow = signal<Recruit | null>(null);
  protected readonly eName = signal('');
  protected readonly eAlliance = signal('');
  protected readonly eServer = signal('');
  protected readonly ePower = signal('');
  protected readonly eMerit = signal('');
  protected readonly eProjected = signal('');
  /** Which option the Projected <select> shows: a curated tag, '' (none), or
   * '__other__' when the stored value isn't one of the curated alliances. */
  protected readonly projectedSelect = computed(() => {
    const v = this.eProjected().trim();
    if (!v) return '';
    return this.alliances().some(a => a.tag === v) ? v : '__other__';
  });
  protected readonly eGroup = signal('');
  protected readonly eGroupColor = signal('#8b5cf6');
  protected readonly eStatus = signal<RecruitStatus>('hopeful');
  protected readonly eNote = signal('');
  /** Live preview of how the typed power/merit will be stored (smart-parsed). */
  protected readonly ePowerPreview = computed(() => this.previewStat(this.ePower(), 'power'));
  protected readonly eMeritPreview = computed(() => this.previewStat(this.eMerit(), 'merit'));

  /** Distinct groups present (incl. an Ungrouped pseudo-group), with counts. */
  protected readonly groups = computed(() => {
    const map = new Map<string, { id: string; label: string; color: string | null; count: number }>();
    for (const r of this.recruits()) {
      const id = r.group_name ? r.group_name : UNGROUPED;
      const label = r.group_name ? r.group_name : 'Ungrouped';
      const existing = map.get(id);
      if (existing) existing.count++;
      else map.set(id, { id, label, color: r.group_color ?? null, count: 1 });
    }
    return [...map.values()].sort((a, b) => a.label.localeCompare(b.label));
  });

  /** The recruits counted toward slots = the selected rows. */
  private readonly countedRecruits = computed<Recruit[]>(() => {
    const sel = this.selected();
    return this.recruits().filter(r => sel.has(r.id));
  });

  /** Recruits sorted for display by the active column/direction. */
  protected readonly sortedRecruits = computed<Recruit[]>(() => {
    const key = this.sortKey();
    const dir = this.sortDir() === 'asc' ? 1 : -1;
    return [...this.recruits()].sort((a, b) => dir * this.cmpRecruit(a, b, key));
  });

  /** Used count per tier over the counted (selected) set. */
  protected readonly usedBy = computed<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const t of this.tiers()) out[t.key] = 0;
    const tierList = this.tiers();
    for (const r of this.countedRecruits()) {
      const key = tierForPower(r.power ?? null, tierList);
      if (key) out[key] = (out[key] ?? 0) + 1;
    }
    return out;
  });

  /** Count per tier across ALL recruits (ignores the selection; informational). */
  protected readonly allBy = computed<Record<string, number>>(() => {
    const out: Record<string, number> = {};
    for (const t of this.tiers()) out[t.key] = 0;
    const tierList = this.tiers();
    for (const r of this.recruits()) {
      const key = tierForPower(r.power ?? null, tierList);
      if (key) out[key] = (out[key] ?? 0) + 1;
    }
    return out;
  });

  /** slots - used per tier (negative = over). */
  protected readonly overBy = computed<Record<string, number>>(() => {
    const used = this.usedBy();
    const out: Record<string, number> = {};
    for (const t of this.tiers()) out[t.key] = t.slots - (used[t.key] ?? 0);
    return out;
  });

  /** Tier keys currently over their slot limit (for the blink). */
  private readonly overLimitTiers = computed<Set<string>>(() => {
    const over = this.overBy();
    return new Set(Object.keys(over).filter(k => over[k] < 0));
  });

  constructor() {
    void this.load();
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement | HTMLSelectElement).value;
  }
  /** Projected <select> → stored value: a tag is stored verbatim; 'Other' clears
   * so the free-text input takes over; '' clears. */
  protected setProjected(v: string): void {
    if (v === '__other__') this.eProjected.set('');
    else this.eProjected.set(v);
  }
  protected fmt(n: number): string {
    return formatRoster(n);
  }
  protected stat(n: number | null | undefined): string {
    return n == null ? '—' : formatRoster(n);
  }
  protected mp(r: Recruit): string {
    if (!r.power || !r.merit) return '—';
    return ((r.merit / r.power) * 100).toFixed(0) + '%';
  }
  protected statusLabel(s: RecruitStatus): string {
    return STATUS_META[s].label;
  }
  protected statusColor(s: RecruitStatus): string {
    return STATUS_META[s].color;
  }
  protected statusShape(s: RecruitStatus): 'dot' | 'check' {
    return STATUS_META[s].shape;
  }
  /** Preview text for a smart-parsed stat input ("442" → "442M"). */
  protected previewStat(input: string, kind: 'power' | 'merit'): string {
    const n = parseStat(input, kind);
    return n == null ? '' : formatRoster(n);
  }
  protected tierOf(r: Recruit): string | null {
    return tierForPower(r.power ?? null, this.tiers());
  }
  protected tierLabel(key: string): string {
    return this.tiers().find(t => t.key === key)?.label ?? key;
  }
  protected tierColor(key: string): string {
    return this.tiers().find(t => t.key === key)?.color ?? '#555';
  }
  protected floorOf(t: Tier): string {
    const ord = this.tiers();
    const idx = ord.findIndex(x => x.key === t.key);
    if (idx <= 0) return '0';
    const prevCeil = ord[idx - 1].ceiling;
    return prevCeil == null ? '0' : formatRoster(prevCeil);
  }
  protected isSelected(r: Recruit): boolean {
    return this.selected().has(r.id);
  }

  // ── sorting ──
  protected sortBy(key: RecruitSortKey): void {
    if (this.sortKey() === key) {
      this.sortDir.set(this.sortDir() === 'asc' ? 'desc' : 'asc');
    } else {
      this.sortKey.set(key);
      // numeric columns default to high→low; text columns A→Z
      this.sortDir.set(key === 'power' || key === 'merit' || key === 'mp' ? 'desc' : 'asc');
    }
  }
  protected sortArrow(key: RecruitSortKey): string {
    if (this.sortKey() !== key) return '';
    return this.sortDir() === 'asc' ? ' ▲' : ' ▼';
  }
  private cmpRecruit(a: Recruit, b: Recruit, key: RecruitSortKey): number {
    const txt = (v: string | null | undefined) => (v ?? '').toLocaleLowerCase();
    const mpOf = (r: Recruit) => (r.power && r.merit ? r.merit / r.power : -1);
    const tierIdxOf = (r: Recruit) => {
      const k = this.tierOf(r);
      return k ? this.tiers().findIndex(t => t.key === k) : -1;
    };
    switch (key) {
      case 'name': return txt(a.name).localeCompare(txt(b.name));
      case 'alliance': return txt(a.alliance).localeCompare(txt(b.alliance));
      case 'server': return (a.server_number ?? -1) - (b.server_number ?? -1);
      case 'power': return (a.power ?? -1) - (b.power ?? -1);
      case 'merit': return (a.merit ?? -1) - (b.merit ?? -1);
      case 'mp': return mpOf(a) - mpOf(b);
      case 'tier': return tierIdxOf(a) - tierIdxOf(b);
      case 'projected': return txt(a.projected_alliance).localeCompare(txt(b.projected_alliance));
      case 'group': return txt(a.group_name).localeCompare(txt(b.group_name));
      case 'status': return this.statuses.indexOf(a.status) - this.statuses.indexOf(b.status);
    }
  }
  /** A selected row blinks when it lands in an over-limit tier. */
  protected isOverLimitRow(r: Recruit): boolean {
    if (!this.selected().has(r.id)) return false;
    const key = this.tierOf(r);
    return key != null && this.overLimitTiers().has(key);
  }
  /** Ids of the recruits in a group (by group id; UNGROUPED = no group_name). */
  private groupRecruitIds(groupId: string): string[] {
    return this.recruits()
      .filter(r => (r.group_name ? r.group_name : UNGROUPED) === groupId)
      .map(r => r.id);
  }
  /** Whether every recruit in a group is currently selected. */
  protected groupFullySelected(groupId: string): boolean {
    const ids = this.groupRecruitIds(groupId);
    if (!ids.length) return false;
    const sel = this.selected();
    return ids.every(id => sel.has(id));
  }
  protected isUngrouped(groupId: string): boolean {
    return groupId === UNGROUPED;
  }

  // ── group manager (rename / recolor / disband / select members) ──
  protected openGroupManager(groupId: string): void {
    this.managingGroup.set(groupId);
    this.gmName.set(groupId);
    const color = this.recruits().find(r => r.group_name === groupId)?.group_color;
    this.gmColor.set(color ?? '#8b5cf6');
  }
  protected closeGroupManager(): void {
    this.managingGroup.set(null);
  }
  protected selectGroupMembers(groupId: string): void {
    this.selected.set(new Set(this.groupRecruitIds(groupId)));
  }
  /** Rename and/or recolor every member of the managed group. */
  protected async saveGroupMeta(): Promise<void> {
    const gid = this.managingGroup();
    if (!gid) return;
    const name = this.gmName().trim();
    if (!name) { this.flash('Group name is required.', true); return; }
    const ids = this.groupRecruitIds(gid);
    if (!ids.length) { this.closeGroupManager(); return; }
    await this.runBusy(async () => {
      await this.store.bulkUpdate(ids, { group_name: name, group_color: this.gmColor() });
      this.closeGroupManager();
      await this.reloadRecruits();
      this.flash('Group updated.');
    });
  }
  /** Disband a group — clears group_name/color on all its members (rows stay). */
  protected async disbandGroup(groupId: string): Promise<void> {
    const ids = this.groupRecruitIds(groupId);
    if (!ids.length) return;
    if (typeof window !== 'undefined' &&
        !window.confirm(`Disband "${groupId}"? Its ${ids.length} member(s) stay but become ungrouped.`)) return;
    await this.runBusy(async () => {
      await this.store.bulkUpdate(ids, { group_name: null, group_color: null });
      this.closeGroupManager();
      await this.reloadRecruits();
      this.flash('Group disbanded.');
    });
  }

  // ── selection toggles (one unified set) ──
  /** Toggle a whole group in/out of the selection. */
  protected toggleGroup(groupId: string): void {
    const ids = this.groupRecruitIds(groupId);
    const next = new Set(this.selected());
    if (this.groupFullySelected(groupId)) ids.forEach(id => next.delete(id));
    else ids.forEach(id => next.add(id));
    this.selected.set(next);
  }
  protected toggleRow(id: string): void {
    const next = new Set(this.selected());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.selected.set(next);
  }
  protected selectAll(): void {
    this.selected.set(new Set(this.recruits().map(r => r.id)));
  }
  protected clearSelection(): void {
    this.selected.set(new Set());
  }
  protected toggleNote(id: string): void {
    this.expandedNote.set(this.expandedNote() === id ? null : id);
  }

  // ── load ──
  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const m = await this.store.get(this.id);
      if (!m) { this.error.set('Migration not found.'); return; }
      this.migration.set(m);
      this.recruits.set(await this.store.listRecruits(this.id));
      try {
        this.alliances.set(await this.members.listAlliances());
      } catch {
        /* non-fatal — the Projected field falls back to free text */
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load migration.');
    } finally {
      this.loading.set(false);
    }
  }
  private async reloadRecruits(): Promise<void> {
    this.recruits.set(await this.store.listRecruits(this.id));
  }

  // ── tier edit ──
  protected toggleTierEdit(): void {
    if (this.editingTiers()) { this.cancelTierEdit(); return; }
    const c: Record<string, string> = {};
    const s: Record<string, string> = {};
    for (const t of this.tiers()) {
      c[t.key] = t.ceiling == null ? '' : String(t.ceiling);
      s[t.key] = String(t.slots);
    }
    this.ceilDraft.set(c);
    this.slotDraft.set(s);
    this.editingTiers.set(true);
  }
  protected cancelTierEdit(): void {
    this.editingTiers.set(false);
  }
  protected setCeil(key: string, v: string): void {
    this.ceilDraft.set({ ...this.ceilDraft(), [key]: v });
  }
  protected setSlots(key: string, v: string): void {
    this.slotDraft.set({ ...this.slotDraft(), [key]: v });
  }
  protected async saveTiers(): Promise<void> {
    const m = this.migration();
    if (!m) return;
    const next: Tier[] = this.tiers().map(t => ({
      ...t,
      ceiling: t.ceiling == null ? null : (parseStat(this.ceilDraft()[t.key], 'power') ?? t.ceiling),
      slots: Math.max(0, coerceNumber(this.slotDraft()[t.key]) ?? t.slots),
    }));
    await this.runBusy(async () => {
      await this.store.saveTierConfig(m.id, next);
      this.migration.set({ ...m, tier_config: next });
      this.editingTiers.set(false);
      this.flash('Tiers saved.');
    });
  }

  // ── recruit mutations ──
  protected async addBlankRow(): Promise<void> {
    await this.runBusy(async () => {
      await this.store.addRecruit(this.id, { name: 'New recruit', status: 'hopeful' });
      await this.reloadRecruits();
    });
  }
  protected async setRowStatus(r: Recruit, status: RecruitStatus): Promise<void> {
    await this.runBusy(async () => {
      await this.store.updateRecruit(r.id, { status });
      await this.reloadRecruits();
    });
  }

  // ── single-row edit panel ──
  protected startRowEdit(r: Recruit): void {
    this.editingRow.set(r);
    this.eName.set(r.name);
    this.eAlliance.set(r.alliance ?? '');
    this.eServer.set(r.server_number != null ? `Era #${r.server_number}` : '');
    this.ePower.set(r.power != null ? String(r.power) : '');
    this.eMerit.set(r.merit != null ? String(r.merit) : '');
    this.eProjected.set(r.projected_alliance ?? '');
    this.eGroup.set(r.group_name ?? '');
    this.eGroupColor.set(r.group_color ?? '#8b5cf6');
    this.eStatus.set(r.status);
    this.eNote.set(r.note ?? '');
    this.msg.set(null);
  }
  protected cancelRowEdit(): void {
    this.editingRow.set(null);
  }
  protected async saveRowEdit(): Promise<void> {
    const r = this.editingRow();
    if (!r) return;
    if (!this.eName().trim()) { this.flash('Name is required.', true); return; }
    await this.runBusy(async () => {
      await this.store.updateRecruit(r.id, {
        name: this.eName().trim(),
        alliance: this.eAlliance().trim() || null,
        server_number: parseServerLabel(this.eServer()),
        power: parseStat(this.ePower(), 'power'),
        merit: parseStat(this.eMerit(), 'merit'),
        projected_alliance: this.eProjected().trim() || null,
        group_name: this.eGroup().trim() || null,
        group_color: this.eGroup().trim() ? this.eGroupColor() : null,
        status: this.eStatus(),
        note: this.eNote().trim() || null,
      });
      this.editingRow.set(null);
      await this.reloadRecruits();
      this.flash('Recruit updated.');
    });
  }
  protected async applyGroup(): Promise<void> {
    const ids = [...this.selected()];
    if (!ids.length || !this.bulkGroup().trim()) { this.flash('Enter a group name.', true); return; }
    await this.runBusy(async () => {
      await this.store.bulkUpdate(ids, { group_name: this.bulkGroup().trim(), group_color: this.bulkColor() });
      this.bulkGroup.set('');
      await this.reloadRecruits();
      this.flash('Grouped.');
    });
  }
  /** Remove the selected rows from whatever group they're in (rows stay). */
  protected async ungroupSelected(): Promise<void> {
    const ids = [...this.selected()];
    if (!ids.length) return;
    await this.runBusy(async () => {
      await this.store.bulkUpdate(ids, { group_name: null, group_color: null });
      await this.reloadRecruits();
      this.flash('Ungrouped.');
    });
  }
  protected async applyStatus(): Promise<void> {
    const ids = [...this.selected()];
    if (!ids.length) return;
    await this.runBusy(async () => {
      await this.store.bulkUpdate(ids, { status: this.bulkStatus() });
      await this.reloadRecruits();
      this.flash('Status updated.');
    });
  }
  protected async deleteSelected(): Promise<void> {
    const ids = [...this.selected()];
    if (!ids.length) return;
    if (typeof window !== 'undefined' && !window.confirm(`Delete ${ids.length} recruit(s)?`)) return;
    await this.runBusy(async () => {
      await this.store.removeRecruits(ids);
      this.clearSelection();
      await this.reloadRecruits();
      this.flash('Deleted.');
    });
  }

  protected async onCsvPicked(e: Event): Promise<void> {
    const file = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (!file) return;
    await this.runBusy(async () => {
      const raw = await parseCsv(file);
      const rows: RecruitImportRow[] = raw
        .map(r => {
          const name = pick(r, ['name', 'player', 'ign', 'governor']);
          if (!name) return null;
          const statusRaw = pick(r, ['status']).toLocaleLowerCase();
          const status = (RECRUIT_STATUSES as readonly string[]).includes(statusRaw)
            ? (statusRaw as RecruitStatus)
            : undefined;
          return {
            name,
            alliance: pick(r, ['alliance', 'tag']) || null,
            server_number: parseServerLabel(pick(r, ['server', 'server_number', 'kingdom'])),
            power: parseStat(pick(r, ['power', 'pwr']), 'power'),
            merit: parseStat(pick(r, ['merit', 'merits']), 'merit'),
            projected_alliance: pick(r, ['projected', 'projected_alliance', 'target']) || null,
            group_name: pick(r, ['group']) || null,
            status,
            note: pick(r, ['note', 'notes', 'comment']) || null,
          } as RecruitImportRow;
        })
        .filter((r): r is RecruitImportRow => r !== null);
      if (!rows.length) { this.flash('No valid rows (need at least a name column).', true); return; }
      const res = await this.store.import(this.id, rows);
      if (!res.success) { this.flash(`Import failed: ${res.error}`, true); return; }
      await this.reloadRecruits();
      const parts = [`${res.inserted} added`];
      if (res.updated) parts.push(`${res.updated} updated`);
      this.flash(`Import done — ${parts.join(', ')}.`);
    });
  }

  protected async complete(): Promise<void> {
    if (typeof window !== 'undefined' && !window.confirm('Mark this migration complete? It moves to the archive; admins can then view it read-only.')) return;
    await this.runBusy(async () => {
      const res = await this.store.complete(this.id);
      if (!res.success) { this.flash(`Failed: ${res.error}`, true); return; }
      const m = this.migration();
      if (m) this.migration.set({ ...m, status: 'complete' });
      this.flash('Migration archived.');
    });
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
