import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CatherineStore } from '@core/catherine/catherine.store';
import { AllianceTimingsStore, type AllianceTimingRow } from '@core/catherine/alliance-timings.store';
import { AllianceIdentityService } from '@core/catherine/alliance-identity.service';
import {
  NUANCE_DEFS,
  nuanceDefault,
  type NuanceDef,
  type KickoffTiming,
  type WtBossTiming,
} from '@core/catherine/event-catalog';

/** One alliance's editable timing state for a nuance event (in the open form). */
interface AllianceDraft {
  allianceKey: string;
  canEdit: boolean;
  overridden: boolean;
  // kickoff/altar
  dayOffset: string;
  time: string;
  // wt_bosses
  bosses: { label: string; dayOffset: string; time: string }[];
}

/**
 * Per-alliance event-timing editor. Server events are server-wide, but a few carry
 * a per-ALLIANCE nuance (Fallen Frontier / Marauder's kickoff, Warrior's Trial
 * bosses, Stormlands Altar Incursion). Each alliance sets its OWN timing (persist-
 * per-type, inherited from a catalog default until changed).
 *
 * Reachable by strategist+ (so alliance R4/R5 admins get here), but WRITE is gated
 * per alliance: you can only edit your own alliance's row (AllianceIdentityService),
 * server_admin+ edits any. Rows you can't edit are shown read-only. RLS enforces
 * the same server-side.
 */
@Component({
  selector: 'app-event-timings',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="et-back" routerLink="/admin">← Admin</a> · Event Timings</div>
      <h1 class="kvk-title">EVENT TIMINGS</h1>
      <div class="kvk-subtitle">Per-alliance nuance times — set yours once; it carries to every future event.</div>
    </header>

    <main class="et">
      @if (loading()) {
        <p class="et-muted">Loading…</p>
      } @else if (error()) {
        <p class="et-err">{{ error() }}</p>
      } @else if (!guildId()) {
        <p class="et-muted">No Discord guild configured yet. A super-admin adds one in Server Events.</p>
      } @else {
        @if (allianceKeys().length === 0) {
          <p class="et-muted">
            No alliances configured for this guild yet — add them in
            <a routerLink="/admin/server-events">Server Events</a>.
          </p>
        }
        @for (def of defs; track def.eventKey) {
          <section class="et-card">
            <div class="et-card-h">
              <h3>{{ def.eventName }}</h3>
              <span class="et-kind">{{ kindLabel(def) }}</span>
            </div>
            @if (def.note) {
              <p class="et-note">{{ def.note }}</p>
            }
            <table class="et-tbl">
              <thead>
                <tr>
                  <th>Alliance</th>
                  <th>{{ def.kind === 'wt_bosses' ? 'Boss times' : 'Kickoff' }}</th>
                  <th>Source</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (a of alliancesFor(def); track a.allianceKey) {
                  <tr>
                    <td class="et-al">{{ a.allianceKey }}</td>
                    <td class="et-when">{{ summary(def, a.allianceKey) }}</td>
                    <td class="et-src">
                      <span class="et-pill" [class.ovr]="isOverridden(def, a.allianceKey)">
                        {{ isOverridden(def, a.allianceKey) ? 'set' : 'default' }}
                      </span>
                    </td>
                    <td class="et-act">
                      @if (a.canEdit) {
                        <button type="button" class="et-ghost" (click)="openForm(def, a.allianceKey)">Edit</button>
                        @if (isOverridden(def, a.allianceKey)) {
                          <button type="button" class="et-ghost et-reset" (click)="reset(def, a.allianceKey)">
                            Reset
                          </button>
                        }
                      } @else {
                        <span class="et-ro">read-only</span>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>

            @if (openKey() === def.eventKey && form(); as f) {
              <div class="et-form">
                <div class="et-form-h">
                  Editing <strong>{{ f.allianceKey }}</strong> — {{ def.eventName }}
                </div>
                @if (def.kind === 'wt_bosses') {
                  @for (b of f.bosses; track $index; let i = $index) {
                    <div class="et-row">
                      <input
                        class="et-tag"
                        [value]="b.label"
                        (input)="b.label = val($event)"
                        [placeholder]="'Boss ' + (i + 1)"
                      />
                      <select [value]="b.dayOffset" (change)="b.dayOffset = val($event)">
                        @for (d of dayOpts(def); track d) {
                          <option [value]="d">Day {{ d + 1 }}</option>
                        }
                      </select>
                      <input
                        [value]="b.time"
                        (input)="b.time = val($event)"
                        placeholder="HH:MM UTC"
                        [class.bad]="badTime(b.time)"
                      />
                    </div>
                  }
                } @else {
                  <div class="et-row">
                    <select [value]="f.dayOffset" (change)="f.dayOffset = val($event)">
                      @for (d of dayOpts(def); track d) {
                        <option [value]="d">Day {{ d + 1 }}</option>
                      }
                    </select>
                    <input
                      [value]="f.time"
                      (input)="f.time = val($event)"
                      placeholder="HH:MM UTC"
                      [class.bad]="badTime(f.time)"
                    />
                  </div>
                }
                @if (formError()) {
                  <p class="et-err-line">⚠ {{ formError() }}</p>
                }
                <div class="et-form-actions">
                  <button type="button" class="et-ghost" (click)="closeForm()">Cancel</button>
                  <button type="button" class="et-save" [disabled]="saving() || !!formError()" (click)="save(def)">
                    {{ saving() ? 'Saving…' : 'Save' }}
                  </button>
                </div>
              </div>
            }
          </section>
        }
        @if (msg()) {
          <p class="et-msg" [class.err]="msgErr()">{{ msg() }}</p>
        }
      }
    </main>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .et {
        max-width: var(--w-content);
        margin: 0 auto;
        padding: 16px 20px 48px;
        display: grid;
        gap: 14px;
      }
      .et-back {
        color: var(--text-muted);
        text-decoration: none;
      }
      .et-muted {
        color: var(--text-muted);
      }
      .et-err {
        color: var(--accent-red);
      }
      .et-card {
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 16px;
      }
      .et-card-h {
        display: flex;
        align-items: baseline;
        gap: 10px;
        margin-bottom: 4px;
      }
      .et-card h3 {
        margin: 0;
        color: var(--kvk-accent);
      }
      .et-kind {
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
      }
      .et-note {
        margin: 0 0 10px;
        color: var(--text-secondary);
        font-size: var(--fs-label);
        line-height: 1.5;
      }
      .et-tbl {
        width: 100%;
        border-collapse: collapse;
        font-size: var(--fs-label);
      }
      .et-tbl th {
        text-align: left;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
        padding: 6px 8px;
        border-bottom: 1px solid var(--border);
      }
      .et-tbl td {
        padding: 7px 8px;
        border-bottom: 1px solid var(--border);
      }
      .et-al {
        font-weight: 700;
      }
      .et-when {
        color: var(--text-secondary);
        font-variant-numeric: tabular-nums;
      }
      .et-pill {
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        border: 1px solid var(--border);
        color: var(--text-muted);
        border-radius: 999px;
        padding: 1px 8px;
      }
      .et-pill.ovr {
        border-color: var(--kvk-accent);
        color: var(--kvk-accent);
      }
      .et-act {
        white-space: nowrap;
        text-align: right;
      }
      .et-ro {
        font-size: var(--fs-micro);
        color: var(--text-muted);
      }
      .et-ghost,
      .et-save {
        cursor: pointer;
        border-radius: 8px;
        border: 1px solid var(--border);
        background: var(--bg-card);
        color: var(--text-primary);
        font: inherit;
        padding: 4px 10px;
        font-size: var(--fs-label);
        margin-left: 6px;
      }
      .et-reset {
        color: var(--accent-red);
        border-color: var(--accent-red-dim);
      }
      .et-save {
        padding: 6px 14px;
        border-color: var(--kvk-accent);
        color: var(--kvk-accent);
      }
      .et-save:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .et-form {
        margin-top: 12px;
        padding-top: 12px;
        border-top: 1px solid var(--border);
      }
      .et-form-h {
        font-size: var(--fs-label);
        color: var(--text-secondary);
        margin-bottom: 8px;
      }
      .et-row {
        display: flex;
        gap: 8px;
        margin-bottom: 6px;
      }
      .et-row input,
      .et-row select {
        padding: 6px 8px;
        border-radius: 6px;
        border: 1px solid var(--border);
        background: var(--bg-input, var(--bg-card));
        color: var(--text-primary);
        font: inherit;
      }
      .et-row input.bad {
        border-color: var(--accent-red);
      }
      .et-tag {
        flex: 0 0 120px;
      }
      .et-form-actions {
        margin-top: 10px;
        display: flex;
        justify-content: flex-end;
      }
      .et-err-line {
        color: var(--accent-red);
        font-size: var(--fs-micro);
        margin: 6px 0 0;
      }
      .et-msg {
        color: #22c55e;
      }
      .et-msg.err {
        color: var(--accent-red);
      }
    `,
  ],
})
export class EventTimingsPage {
  private readonly catherine = inject(CatherineStore);
  private readonly timings = inject(AllianceTimingsStore);
  private readonly identity = inject(AllianceIdentityService);

  protected readonly defs = Object.values(NUANCE_DEFS);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly guildId = signal<string>('');
  protected readonly allianceKeys = signal<string[]>([]);
  private readonly rows = signal<AllianceTimingRow[]>([]);

  protected readonly openKey = signal<string | null>(null);
  protected readonly form = signal<AllianceDraft | null>(null);
  protected readonly saving = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly msgErr = signal(false);

  constructor() {
    void this.load();
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [guilds] = await Promise.all([this.catherine.listGuildConfigs(), this.identity.load()]);
      const g = guilds[0]; // single-server deployment
      if (!g) {
        this.loading.set(false);
        return;
      }
      this.guildId.set(g.guildId);
      this.allianceKeys.set(Object.keys(g.config.alliances ?? {}));
      this.rows.set(await this.timings.list(g.guildId));
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load timings.');
    } finally {
      this.loading.set(false);
    }
  }

  protected kindLabel(def: NuanceDef): string {
    return def.kind === 'wt_bosses' ? '5 alliance bosses' : def.kind === 'altar' ? 'altar incursion' : 'kickoff';
  }
  protected dayOpts(def: NuanceDef): number[] {
    return Array.from({ length: def.windowDays }, (_, i) => i);
  }

  /** The alliances to list for an event, each with edit rights resolved. */
  protected alliancesFor(def: NuanceDef): { allianceKey: string; canEdit: boolean }[] {
    return this.allianceKeys().map(k => ({ allianceKey: k, canEdit: this.identity.canEdit(k) }));
  }

  private rowFor(eventKey: string, allianceKey: string): AllianceTimingRow | undefined {
    return this.rows().find(r => r.eventKey === eventKey && r.allianceKey === allianceKey);
  }
  protected isOverridden(def: NuanceDef, allianceKey: string): boolean {
    return !!this.rowFor(def.eventKey, allianceKey);
  }

  /** Human one-liner of the effective timing (override or catalog default). */
  protected summary(def: NuanceDef, allianceKey: string): string {
    const row = this.rowFor(def.eventKey, allianceKey);
    if (def.kind === 'wt_bosses') {
      const bosses =
        (row?.doc as { bosses?: WtBossTiming[] })?.bosses ?? (nuanceDefault(def.eventKey) as WtBossTiming[]);
      return bosses.map(b => `D${b.dayOffset + 1} ${b.time}`).join(' · ');
    }
    const k = (row?.doc as KickoffTiming) ?? (nuanceDefault(def.eventKey) as KickoffTiming);
    return `Day ${k.dayOffset + 1} · ${k.time} UTC`;
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected badTime(t: string): boolean {
    return !/^([01]\d|2[0-3]):[0-5]\d$/.test(t.trim());
  }

  protected formError(): string | null {
    const f = this.form();
    if (!f) return null;
    const open = this.defs.find(d => d.eventKey === this.openKey());
    if (!open) return null;
    if (open.kind === 'wt_bosses') {
      if (f.bosses.some(b => this.badTime(b.time))) return 'Every boss needs a valid HH:MM time.';
    } else if (this.badTime(f.time)) {
      return 'Enter a valid HH:MM (24-hour UTC) time.';
    }
    return null;
  }

  protected openForm(def: NuanceDef, allianceKey: string): void {
    if (!this.identity.canEdit(allianceKey)) return;
    this.msg.set(null);
    const row = this.rowFor(def.eventKey, allianceKey);
    if (def.kind === 'wt_bosses') {
      const bosses =
        (row?.doc as { bosses?: WtBossTiming[] })?.bosses ?? (nuanceDefault(def.eventKey) as WtBossTiming[]);
      this.form.set({
        allianceKey,
        canEdit: true,
        overridden: !!row,
        dayOffset: '0',
        time: '',
        bosses: bosses.map(b => ({ label: b.label ?? '', dayOffset: String(b.dayOffset), time: b.time })),
      });
    } else {
      const k = (row?.doc as KickoffTiming) ?? (nuanceDefault(def.eventKey) as KickoffTiming);
      this.form.set({
        allianceKey,
        canEdit: true,
        overridden: !!row,
        dayOffset: String(k.dayOffset),
        time: k.time,
        bosses: [],
      });
    }
    this.openKey.set(def.eventKey);
  }
  protected closeForm(): void {
    this.openKey.set(null);
    this.form.set(null);
  }

  protected async save(def: NuanceDef): Promise<void> {
    const f = this.form();
    if (!f || this.formError()) return;
    this.saving.set(true);
    this.msg.set(null);
    this.msgErr.set(false);
    try {
      const doc =
        def.kind === 'wt_bosses'
          ? {
              bosses: f.bosses.map(b => ({
                label: b.label.trim() || undefined,
                dayOffset: Number(b.dayOffset),
                time: b.time.trim(),
              })),
            }
          : { dayOffset: Number(f.dayOffset), time: f.time.trim() };
      const row: AllianceTimingRow = {
        guildId: this.guildId(),
        eventKey: def.eventKey,
        allianceKey: f.allianceKey,
        kind: def.kind,
        doc: doc as AllianceTimingRow['doc'],
      };
      await this.timings.save(row);
      // reflect without a refetch
      this.rows.set([
        ...this.rows().filter(r => !(r.eventKey === def.eventKey && r.allianceKey === f.allianceKey)),
        row,
      ]);
      this.msg.set(`Saved ${def.eventName} timing for ${f.allianceKey}.`);
      this.closeForm();
    } catch (e) {
      this.msgErr.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      this.saving.set(false);
    }
  }

  protected async reset(def: NuanceDef, allianceKey: string): Promise<void> {
    if (!this.identity.canEdit(allianceKey)) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Reset ${allianceKey}'s ${def.eventName} timing to the default?`)
    )
      return;
    this.msg.set(null);
    this.msgErr.set(false);
    try {
      await this.timings.remove(this.guildId(), def.eventKey, allianceKey);
      this.rows.set(this.rows().filter(r => !(r.eventKey === def.eventKey && r.allianceKey === allianceKey)));
      this.msg.set(`${allianceKey}'s ${def.eventName} timing reset to default.`);
    } catch (e) {
      this.msgErr.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Reset failed.');
    }
  }
}
