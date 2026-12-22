import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, signal } from '@angular/core';
import { CatherineStore } from '@core/catherine/catherine.store';
import {
  SEED_ITEMS,
  buildSeedRecord,
  seedFormDefaults,
  seedFormFromRecord,
  validateTimesField,
  weekdayWarning,
  type SeedItem,
  type SeedFormDefaults,
} from '@core/catherine/event-seed';
import type { EventRecord } from '@core/catherine/catherine.schema';
import type { PresetChoice } from '@core/catherine/event-presets';

/** Payload for the "set up" path — the KvK preset the editor should pre-fill with. */
export interface SeedSetupRequest {
  preset: PresetChoice;
}

/** The inline setup form's live state (one open at a time). */
interface OpenForm {
  item: SeedItem;
  date: string;
  times: string;
  scope: string;
  defaults: SeedFormDefaults;
}

/**
 * "Seed events" panel — the dashboard port of v1's managed-command catalog. Lists
 * the known AoEM events; seeding one opens an inline form pre-filled with the
 * MINIMUM required info from the catalog (next occurrence date, fixed times) and
 * asks only for what the catalog can't know (the first date + time). On submit it
 * writes a real record — and, for rotating series, a rotation anchor derived from
 * the time you entered — so the bot cycles it forward automatically after.
 *
 * KvKs route to the full editor (they need a start date + per-stage times).
 * Re-seedable: already-present ids are marked; re-seeding re-materialises the
 * occurrence you enter (idempotent upsert on the same id).
 */
@Component({
  selector: 'app-event-seed-panel',
  imports: [],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="sp-card">
      <div class="sp-head">
        <h3>Seed events</h3>
        <p class="sp-sub">
          The known AoEM calendar. Seeding one asks for the minimum info (pre-filled from the catalog), then it cycles
          forward automatically. Already on the calendar are marked; re-seeding refreshes to the occurrence you enter.
        </p>
      </div>

      <h4 class="sp-grp">Recurring</h4>
      <div class="sp-list">
        @for (it of recurringItems; track it.id) {
          <div class="sp-item" [class.seeded]="isSeeded(it)" [class.open]="isOpen(it)">
            <div class="sp-item-row">
              <div class="sp-item-main">
                <span class="sp-name">{{ it.name }}</span>
                <span class="sp-cadence">{{ it.cadence }}</span>
              </div>
              @if (isOpen(it)) {
                <button type="button" class="sp-ghost" (click)="close()">Cancel</button>
              } @else {
                <button type="button" class="sp-setup" (click)="open(it)">
                  {{ isSeeded(it) ? 'Edit / re-seed →' : 'Set up →' }}
                </button>
              }
            </div>

            @if (isOpen(it)) {
              <div class="sp-form">
                <div class="sp-form-grid">
                  <label
                    ><span>First date (UTC)</span>
                    <input type="date" [value]="form()!.date" (input)="setField('date', val($event))" />
                  </label>
                  @if (form()!.defaults.showTimes) {
                    <label
                      ><span>Time (HH:MM UTC)</span>
                      <input
                        [value]="form()!.times"
                        (input)="setField('times', val($event))"
                        [placeholder]="form()!.defaults.timesPlaceholder"
                        [class.bad]="timeError()"
                      />
                    </label>
                  }
                  <label
                    ><span>Scope</span>
                    <select [value]="form()!.scope" (change)="setField('scope', val($event))">
                      @for (s of scopeOptions(); track s.value) {
                        <option [value]="s.value" [selected]="s.value === form()!.scope">{{ s.label }}</option>
                      }
                    </select>
                  </label>
                </div>
                @if (timeError()) {
                  <p class="sp-err-line">⚠ {{ timeError() }}</p>
                }
                @if (dateWarning()) {
                  <p class="sp-warn-line">📅 {{ dateWarning() }}</p>
                }
                @if (form()!.defaults.timesHint) {
                  <p class="sp-hint">🔁 {{ form()!.defaults.timesHint }}</p>
                }
                <div class="sp-form-actions">
                  <button
                    type="button"
                    class="sp-add"
                    [disabled]="busyId() === it.id || !canSubmit()"
                    (click)="submit()"
                  >
                    {{ busyId() === it.id ? 'Adding…' : isSeeded(it) ? 'Save changes' : 'Add to calendar' }}
                  </button>
                </div>
              </div>
            }
          </div>
        }
      </div>

      <h4 class="sp-grp">KvK — needs a start date &amp; stage times</h4>
      <p class="sp-note">
        💡 Creating a KvK in <strong>Admin → Events</strong> now auto-adds its calendar event. Use these only to add a
        KvK calendar entry by hand (opens the full editor).
      </p>
      <div class="sp-list">
        @for (it of kvkItems; track it.id) {
          <div class="sp-item" [class.seeded]="isSeeded(it)">
            <div class="sp-item-row">
              <div class="sp-item-main">
                <span class="sp-name">{{ it.name }}</span>
                <span class="sp-cadence">{{ it.cadence }}</span>
              </div>
              <button type="button" class="sp-setup" (click)="requestSetup(it)">
                {{ isSeeded(it) ? 'Add again →' : 'Set up →' }}
              </button>
            </div>
          </div>
        }
      </div>

      <h4 class="sp-grp">TMG — The Mightiest Governor</h4>
      <div class="sp-list">
        <div class="sp-item" [class.open]="tmgOpen()">
          <div class="sp-item-row">
            <div class="sp-item-main">
              <span class="sp-name">The Mightiest Governor</span>
              <span class="sp-cadence">
                Every other week · auto-cycles from an anchor date (not a one-off calendar row).
                @if (tmgAnchor()) {
                  · anchor set to {{ tmgAnchor() }}
                }
              </span>
            </div>
            @if (tmgOpen()) {
              <button type="button" class="sp-ghost" (click)="tmgOpen.set(false)">Cancel</button>
            } @else {
              <button type="button" class="sp-setup" (click)="openTmg()">
                {{ tmgAnchor() ? 'Change anchor →' : 'Set anchor →' }}
              </button>
            }
          </div>
          @if (tmgOpen()) {
            <div class="sp-form">
              <div class="sp-form-grid">
                <label
                  ><span>Anchor date (a TMG Monday, UTC)</span>
                  <input type="date" [value]="tmgDraft()" (input)="tmgDraft.set(val($event))" />
                </label>
              </div>
              <p class="sp-hint">
                🔁 Pick any Monday a TMG cycle starts on. Catherine auto-creates each 7-day TMG cycle every 2 weeks from
                here — you never hand-make TMG calendar rows.
              </p>
              <div class="sp-form-actions">
                <button type="button" class="sp-add" [disabled]="tmgBusy() || !tmgDraft().trim()" (click)="saveTmg()">
                  {{ tmgBusy() ? 'Saving…' : 'Save anchor' }}
                </button>
              </div>
            </div>
          }
        </div>
      </div>

      @if (msg()) {
        <p class="sp-msg" [class.err]="err()">{{ msg() }}</p>
      }
    </section>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .sp-card {
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 16px;
      }
      .sp-head h3 {
        margin: 0;
        color: var(--kvk-accent);
      }
      .sp-sub {
        margin: 6px 0 4px;
        color: var(--text-muted);
        font-size: var(--fs-label);
        line-height: 1.5;
      }
      .sp-grp {
        margin: 16px 0 8px;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
      }
      .sp-list {
        display: grid;
        gap: 8px;
      }
      .sp-item {
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 10px 12px;
      }
      .sp-item.seeded {
        border-style: dashed;
      }
      .sp-item.open {
        border-color: var(--kvk-accent);
      }
      .sp-item-row {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .sp-item-main {
        display: flex;
        flex-direction: column;
        gap: 2px;
        flex: 1;
        min-width: 0;
      }
      .sp-name {
        font-weight: 700;
      }
      .sp-cadence {
        font-size: var(--fs-micro);
        color: var(--text-secondary);
      }
      .sp-setup,
      .sp-add,
      .sp-ghost {
        cursor: pointer;
        white-space: nowrap;
        border-radius: 8px;
        border: 1px solid var(--border);
        background: var(--bg-card);
        color: var(--text-primary);
        font: inherit;
        padding: 6px 12px;
      }
      .sp-add {
        border-color: var(--kvk-accent);
        color: var(--kvk-accent);
      }
      .sp-add:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .sp-form {
        margin-top: 10px;
        padding-top: 10px;
        border-top: 1px solid var(--border);
      }
      .sp-form-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
        gap: 10px;
      }
      .sp-form-grid label {
        display: grid;
        gap: 4px;
        font-size: var(--fs-label);
      }
      .sp-form-grid label span {
        color: var(--text-muted);
        font-size: var(--fs-micro);
      }
      .sp-form-grid input,
      .sp-form-grid select {
        padding: 6px 8px;
        border-radius: 6px;
        border: 1px solid var(--border);
        background: var(--bg-input, var(--bg-card));
        color: var(--text-primary);
        font: inherit;
      }
      .sp-form-grid input.bad {
        border-color: var(--accent-red);
      }
      .sp-hint {
        margin: 8px 0 0;
        font-size: var(--fs-micro);
        color: var(--text-muted);
        line-height: 1.5;
      }
      .sp-err-line {
        margin: 8px 0 0;
        font-size: var(--fs-micro);
        color: var(--accent-red);
        line-height: 1.5;
      }
      .sp-warn-line {
        margin: 8px 0 0;
        font-size: var(--fs-micro);
        color: var(--accent-gold);
        line-height: 1.5;
      }
      .sp-form-actions {
        margin-top: 10px;
        display: flex;
        justify-content: flex-end;
      }
      .sp-msg {
        margin: 12px 0 0;
        color: #22c55e;
      }
      .sp-msg.err {
        color: var(--accent-red);
      }
      .sp-note {
        margin: 0 0 8px;
        font-size: var(--fs-micro);
        color: var(--text-muted);
        line-height: 1.5;
      }
    `,
  ],
})
export class EventSeedPanelComponent {
  private readonly store = inject(CatherineStore);

  readonly guildId = input.required<string>();
  /** Ids already on the calendar for this guild — to mark seeded items. */
  readonly seededIds = input<readonly string[]>([]);
  /** The full seeded records (keyed by id) so re-seed pre-fills EXISTING values
   * (date/time/scope), not the catalog's next-occurrence defaults. */
  readonly seededRecords = input<Record<string, EventRecord>>({});
  /** This guild's alliance keys — the scope dropdown's options beyond 'server'. */
  readonly allianceKeys = input<readonly string[]>([]);
  /** Today's UTC date (YYYY-MM-DD), passed in so this stays pure/SSR-safe. */
  readonly todayISO = input.required<string>();

  /** A series/n-week item was added — parent should refresh the event list. */
  readonly seeded = output<void>();
  /** A KvK item needs setup — parent should open the editor with this preset. */
  readonly setup = output<SeedSetupRequest>();

  protected readonly recurringItems = SEED_ITEMS.filter(i => i.kind !== 'kvk');
  protected readonly kvkItems = SEED_ITEMS.filter(i => i.kind === 'kvk');

  protected readonly busyId = signal<string | null>(null);
  protected readonly msg = signal<string | null>(null);
  protected readonly err = signal(false);
  protected readonly form = signal<OpenForm | null>(null);

  // ── TMG anchor (not a calendar row — the bot cycles it from config.tmg.anchor)
  protected readonly tmgAnchor = signal<string>('');
  protected readonly tmgOpen = signal(false);
  protected readonly tmgDraft = signal<string>('');
  protected readonly tmgBusy = signal(false);

  constructor() {
    // Load the current TMG anchor so the card shows it + the form pre-fills.
    effect(() => {
      const id = this.guildId();
      if (!id) return;
      void this.store.getTmgAnchor(id).then(a => this.tmgAnchor.set(a));
    });
  }

  protected openTmg(): void {
    this.msg.set(null);
    this.err.set(false);
    this.tmgDraft.set(this.tmgAnchor());
    this.tmgOpen.set(true);
  }
  protected async saveTmg(): Promise<void> {
    const anchor = this.tmgDraft().trim();
    if (!anchor) return;
    this.tmgBusy.set(true);
    this.msg.set(null);
    this.err.set(false);
    try {
      await this.store.setTmgAnchor(this.guildId(), anchor);
      this.tmgAnchor.set(anchor);
      this.tmgOpen.set(false);
      this.msg.set(`TMG anchor set to ${anchor}. Catherine will auto-cycle TMG from here.`);
    } catch (e) {
      this.err.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Failed to set TMG anchor.');
    } finally {
      this.tmgBusy.set(false);
    }
  }

  protected scopeOptions(): { value: string; label: string }[] {
    const opts = [{ value: 'server', label: 'server (public board)' }];
    for (const k of this.allianceKeys()) opts.push({ value: k, label: `${k} (alliance-only)` });
    return opts;
  }

  protected isSeeded(it: SeedItem): boolean {
    return this.seededIds().includes(it.id);
  }
  protected isOpen(it: SeedItem): boolean {
    return this.form()?.item.id === it.id;
  }

  protected open(it: SeedItem): void {
    const defaults = seedFormDefaults(it, this.todayISO());
    this.msg.set(null);
    this.err.set(false);
    // Re-seed pre-fills the EXISTING record's date/time/scope so you edit what's
    // there, not silently reset to the catalog's next-occurrence defaults.
    const existing = this.seededRecords()[it.id];
    const cur = existing ? seedFormFromRecord(existing) : null;
    this.form.set({
      item: it,
      date: cur?.date || defaults.date,
      times: cur?.times || defaults.times,
      scope: cur?.scope || 'server',
      defaults,
    });
  }
  protected close(): void {
    this.form.set(null);
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement | HTMLSelectElement).value;
  }
  /** Mutate one field on the open form (keeps the signal reactive for validation). */
  protected setField(key: 'date' | 'times' | 'scope', value: string): void {
    const f = this.form();
    if (!f) return;
    this.form.set({ ...f, [key]: value });
  }

  /** Inline time-field error (null = ok). Empty allowed for calendar-only. */
  protected readonly timeError = computed<string | null>(() => {
    const f = this.form();
    if (!f || !f.defaults.showTimes) return null;
    return validateTimesField(f.times, true);
  });
  /** Non-blocking warning when the date isn't on the item's catalog weekday. */
  protected readonly dateWarning = computed<string | null>(() => {
    const f = this.form();
    if (!f) return null;
    return weekdayWarning(f.item, f.date);
  });

  /** A submit needs a date and a valid time (unless the form hides times). */
  protected canSubmit(): boolean {
    const f = this.form();
    if (!f) return false;
    if (!f.date.trim()) return false;
    return this.timeError() === null;
  }

  protected async submit(): Promise<void> {
    const f = this.form();
    if (!f || !this.canSubmit()) return;
    const result = buildSeedRecord(f.item, this.guildId(), { date: f.date, times: f.times, scope: f.scope });
    if (!result) {
      this.requestSetup(f.item); // not buildable here → editor
      return;
    }
    this.busyId.set(f.item.id);
    this.msg.set(null);
    this.err.set(false);
    try {
      await this.store.saveEvent(this.guildId(), result.event);
      if (result.rotationAnchor) {
        await this.store.mergeRotationAnchors(this.guildId(), {
          [result.rotationAnchor.name]: { date: result.rotationAnchor.date, idx: result.rotationAnchor.idx },
        });
      }
      this.msg.set(`Added "${f.item.name}" to the calendar.`);
      this.form.set(null);
      this.seeded.emit();
    } catch (e) {
      this.err.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Seed failed.');
    } finally {
      this.busyId.set(null);
    }
  }

  protected requestSetup(it: SeedItem): void {
    const kind = it.kind === 'nweek' ? 'nweek' : it.kind;
    this.setup.emit({ preset: { kind, key: it.key } as PresetChoice });
  }
}
