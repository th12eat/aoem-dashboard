import { ChangeDetectionStrategy, Component, computed, inject, input, OnInit, output, signal } from '@angular/core';
import { CatherineStore } from '@core/catherine/catherine.store';
import {
  EventRecordSchema,
  SCHEDULE_TYPES,
  WEEKDAY_LABELS,
  type EventRecord,
  type Schedule,
  type ScheduleType,
} from '@core/catherine/catherine.schema';
import { compact, parseList, joinList, parseIntOrUndef, formatZodError } from '@core/catherine/catherine-form.util';
import { SERIES, NWEEK_EVENTS, KVK_CATALOG, KVK_ORDER } from '@core/catherine/event-catalog';
import { applyPreset, seriesTimeHint, type PresetChoice } from '@core/catherine/event-presets';

/** Keys the structured form owns on an EventRecord; everything else on a loaded
 * record (unknown passthrough overrides) rides through verbatim. */
const MANAGED_KEYS = [
  'id',
  'guild_id',
  'name',
  'scope',
  'schedule',
  'duration',
  'created_by',
  'inv_time',
  'inv_side',
  'inv_alliances',
  'scion_flip',
  'inv_atk',
  'inv_def',
  'ws_time',
  'ws2_d2',
  'ws2_d3',
  'ws2_d4',
  'sd_time',
  'sd_host',
  'sd_corner',
  'zeus_times',
  'erosion',
  'tmg_roster',
  'tmg_caps',
  'wt_bosses',
] as const;

interface KvDraft {
  key: string;
  value: string;
}

export interface EventDraft {
  id: string;
  name: string;
  scope: string;
  duration: string;

  // schedule (one flattened set; only the active type's fields are read on save)
  type: ScheduleType;
  datetime: string; // once
  rangeEnd: string; // once
  short: string; // kvk
  start: string; // kvk
  series: string; // series
  date: string; // series
  anchor: string; // everyother / everyotherweek / everynweek
  intervalWeeks: string; // everynweek
  calendarOnly: boolean; // everynweek
  days: boolean[]; // weekly / everyotherweek / everynweek (7 flags Mon..Sun)
  times: string; // comma list, HH:MM — series/daily/weekly/everyother/everyotherweek/everynweek

  // KvK overrides
  invTime: string;
  invSide: '' | 'defense' | 'attack';
  invAlliances: string; // comma list
  scionFlip: boolean;
  invAtk: string;
  invDef: string;
  wsTime: string;
  ws2d2: string;
  ws2d3: string;
  ws2d4: string;
  sdTime: string;
  sdHost: string;
  sdCorner: '' | 'N' | 'E' | 'S' | 'W';
  zeusTimes: KvDraft[];
  erosionTime: string;
  erosionCadence: string;
  erosionStartDay: string;
  erosionEndDay: string;
  tmgRoster: string; // comma list
  tmgCaps: { key: string; daily: string; overall: string }[];
  wtBosses: { label: string; dayOffset: string; time: string }[];
}

/** Plain-English labels for the cryptic schedule-type keys (shown in the dropdown). */
const SCHEDULE_TYPE_LABELS: Record<ScheduleType, string> = {
  once: 'One-time',
  kvk: 'KvK (multi-day war)',
  series: 'Weekly series (rolls forward)',
  daily: 'Daily',
  weekly: 'Weekly (fixed day/time)',
  everyother: 'Every other week',
  everyotherweek: 'Every other week (by weekday)',
  everynweek: 'Every N weeks',
};

/** Which schedule types use the shared times/days fields — drives the template. */
const USES_TIMES: ReadonlySet<ScheduleType> = new Set([
  'series',
  'daily',
  'weekly',
  'everyother',
  'everyotherweek',
  'everynweek',
]);
const USES_DAYS: ReadonlySet<ScheduleType> = new Set(['weekly', 'everyotherweek', 'everynweek']);
const USES_ANCHOR: ReadonlySet<ScheduleType> = new Set(['everyother', 'everyotherweek', 'everynweek']);

/**
 * Create/edit form for one Catherine event (EventRecordSchema). Covers the full
 * 8-type schedule discriminated union — only the active type's fields render —
 * plus every KvK per-cycle override (invasion, warstorm, scion defense, zeus
 * times, erosion, TMG roster + caps). Validates through the mirrored zod schema
 * on save so a bad shape never reaches the bot's table.
 */
@Component({
  selector: 'app-event-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ee">
      <div class="ee-bar">
        <strong class="ee-title">{{ isNew() ? 'New event' : 'Edit event' }} — guild {{ guildId() }}</strong>
        <span class="ee-spacer"></span>
        <button type="button" class="ee-ghost" (click)="cancelled.emit()">Cancel</button>
        <button type="button" class="ee-save" (click)="save()" [disabled]="saving()">
          {{ saving() ? 'Saving…' : '☁ Save event' }}
        </button>
      </div>
      @if (msg()) {
        <p class="ee-msg" [class.err]="err()">{{ msg() }}</p>
      }

      @if (isNew()) {
        <section class="ee-sec ee-preset">
          <h4>Start from a preset</h4>
          <p class="ee-preset-hint">
            Pick a known event to pre-fill its cadence, duration &amp; windows from the catalog — then tweak below. Or
            leave it and build a custom event by hand.
          </p>
          <label class="ee-type">
            <span>Preset</span>
            <select (change)="onPreset(val($event)); $any($event.target).value = ''">
              <option value="">— choose an event —</option>
              <optgroup label="Weekly / recurring">
                @for (s of seriesPresets; track s) {
                  <option [value]="'series:' + s">{{ s }}</option>
                }
              </optgroup>
              <optgroup label="Every-N-week windows">
                @for (s of nweekPresets; track s) {
                  <option [value]="'nweek:' + s">{{ s }}</option>
                }
              </optgroup>
              <optgroup label="KvK">
                @for (k of kvkPresets; track k.short) {
                  <option [value]="'kvk:' + k.short">{{ k.name }} ({{ k.short }})</option>
                }
              </optgroup>
            </select>
          </label>
          @if (presetHint()) {
            <p class="ee-preset-note">⏱ {{ presetHint() }}</p>
          }
        </section>
      }

      <section class="ee-sec">
        <h4>Identity</h4>
        <div class="ee-grid">
          <label
            ><span>Event id</span
            ><input [value]="d().id" (input)="set('id', val($event))" [disabled]="!isNew()" placeholder="unique id"
          /></label>
          <label
            ><span>Name</span><input [value]="d().name" (input)="set('name', val($event))" placeholder="display name"
          /></label>
          <label
            ><span>Scope</span>
            <select [value]="d().scope" (change)="set('scope', val($event))">
              @for (s of scopeOptions(); track s.value) {
                <option [value]="s.value" [selected]="s.value === d().scope">{{ s.label }}</option>
              }
            </select>
          </label>
          <label
            ><span>Duration (minutes)</span
            ><input
              [value]="d().duration"
              (input)="set('duration', val($event))"
              inputmode="numeric"
              placeholder="optional"
          /></label>
        </div>
        <p class="ee-field-note">
          <strong>Server</strong> events show on the public board; <strong>alliance</strong>-scoped events are private
          to that alliance's members.
        </p>
      </section>

      <section class="ee-sec">
        <h4>Schedule</h4>
        <label class="ee-type"
          ><span>Recurrence type</span>
          <select [value]="d().type" (change)="setType(val($event))">
            @for (t of scheduleTypes; track t) {
              <option [value]="t" [selected]="t === d().type">{{ scheduleTypeLabel(t) }}</option>
            }
          </select>
        </label>
        @if (scheduleHint()) {
          <p class="ee-field-note">🔁 {{ scheduleHint() }}</p>
        }

        <div class="ee-grid">
          @if (d().type === 'once') {
            <label
              ><span>Datetime (YYYY-MM-DDTHH:MM)</span
              ><input [value]="d().datetime" (input)="set('datetime', val($event))" placeholder="2026-01-05T19:00"
            /></label>
            <label
              ><span>Range end (YYYY-MM-DD, optional)</span
              ><input [value]="d().rangeEnd" (input)="set('rangeEnd', val($event))" placeholder="2026-01-07"
            /></label>
          }
          @if (d().type === 'kvk') {
            <label
              ><span>Short code</span
              ><input [value]="d().short" (input)="set('short', val($event))" placeholder="e.g. DD"
            /></label>
            <label
              ><span>Start (YYYY-MM-DDTHH:MM)</span
              ><input [value]="d().start" (input)="set('start', val($event))" placeholder="2026-01-05T00:00"
            /></label>
          }
          @if (d().type === 'series') {
            <label
              ><span>Series key</span
              ><input [value]="d().series" (input)="set('series', val($event))" placeholder="series name"
            /></label>
            <label
              ><span>Date (YYYY-MM-DD)</span
              ><input [value]="d().date" (input)="set('date', val($event))" placeholder="2026-01-05"
            /></label>
          }
          @if (usesAnchor()) {
            <label
              ><span>Anchor date (YYYY-MM-DD)</span
              ><input [value]="d().anchor" (input)="set('anchor', val($event))" placeholder="2026-01-05"
            /></label>
          }
          @if (d().type === 'everynweek') {
            <label
              ><span>Interval (weeks)</span
              ><input
                [value]="d().intervalWeeks"
                (input)="set('intervalWeeks', val($event))"
                inputmode="numeric"
                placeholder="e.g. 3"
            /></label>
            <label class="ee-chk"
              ><input type="checkbox" [checked]="d().calendarOnly" (change)="set('calendarOnly', checked($event))" />
              Calendar only</label
            >
          }
          @if (usesTimes()) {
            <label class="ee-wide"
              ><span>Times (HH:MM, comma-separated, UTC)</span
              ><input [value]="d().times" (input)="set('times', val($event))" placeholder="19:00, 21:00"
            /></label>
          }
        </div>

        @if (usesDays()) {
          <div class="ee-days">
            <span class="ee-days-h">Days of week</span>
            @for (lbl of weekdayLabels; track $index; let i = $index) {
              <label class="ee-day"
                ><input type="checkbox" [checked]="d().days[i]" (change)="toggleDay(i, checked($event))" />
                {{ lbl }}</label
              >
            }
          </div>
        }
      </section>

      @if (isWarriorTrial()) {
        <section class="ee-sec">
          <h4>
            Alliance bosses
            <span class="ee-adv-hint">— up to 5 boss fight times Catherine pings (T-10 + start) &amp; lists</span>
          </h4>
          <p class="ee-field-note">
            Each boss fires on a day within the event window (Day 1 = first day, offset 0) at a UTC time. Leave empty
            until you map them out near the end of the event.
          </p>
          @for (b of d().wtBosses; track $index; let i = $index) {
            <div class="ee-row">
              <input
                class="ee-tag"
                [value]="b.label"
                (input)="b.label = val($event)"
                [placeholder]="'Boss ' + (i + 1) + ' label (optional)'"
              />
              <select [value]="b.dayOffset" (change)="b.dayOffset = val($event); touch()">
                <option value="0">Day 1</option>
                <option value="1">Day 2</option>
                <option value="2">Day 3</option>
                <option value="3">Day 4</option>
                <option value="4">Day 5</option>
              </select>
              <input [value]="b.time" (input)="b.time = val($event)" placeholder="HH:MM UTC" />
              <button type="button" class="ee-del" (click)="removeAt(d().wtBosses, i)">✕</button>
            </div>
          }
          @if (d().wtBosses.length < 5) {
            <button type="button" class="ee-add" (click)="addBoss()">+ add boss</button>
          }
        </section>
      }

      @if (d().type === 'kvk') {
        <details class="ee-sec ee-adv">
          <summary>
            KvK per-cycle overrides
            <span class="ee-adv-hint">— times for this KvK's invasion / warstorm / scion / zeus / erosion windows</span>
          </summary>

          <h5>Invasion</h5>
          <div class="ee-grid">
            <label
              ><span>Invasion time (HH:MM)</span
              ><input [value]="d().invTime" (input)="set('invTime', val($event))" placeholder="19:00"
            /></label>
            <label
              ><span>Side</span>
              <select [value]="d().invSide" (change)="set('invSide', $any(val($event)))">
                <option value="">—</option>
                <option value="defense">defense</option>
                <option value="attack">attack</option>
              </select>
            </label>
            <label class="ee-wide"
              ><span>Invasion alliances (comma)</span
              ><input [value]="d().invAlliances" (input)="set('invAlliances', val($event))" placeholder="WC1, REU"
            /></label>
            <label
              ><span>Attacker</span
              ><input [value]="d().invAtk" (input)="set('invAtk', val($event))" placeholder="tag/label"
            /></label>
            <label
              ><span>Defender</span
              ><input [value]="d().invDef" (input)="set('invDef', val($event))" placeholder="tag/label"
            /></label>
            <label class="ee-chk"
              ><input type="checkbox" [checked]="d().scionFlip" (change)="set('scionFlip', checked($event))" /> Scion
              flip</label
            >
          </div>

          <h5>Warstorm</h5>
          <div class="ee-grid">
            <label
              ><span>WS time (HH:MM)</span
              ><input [value]="d().wsTime" (input)="set('wsTime', val($event))" placeholder="19:00"
            /></label>
            <label
              ><span>WS2 day 2 (HH:MM)</span
              ><input [value]="d().ws2d2" (input)="set('ws2d2', val($event))" placeholder="19:00"
            /></label>
            <label
              ><span>WS2 day 3 (HH:MM)</span
              ><input [value]="d().ws2d3" (input)="set('ws2d3', val($event))" placeholder="19:00"
            /></label>
            <label
              ><span>WS2 day 4 (HH:MM)</span
              ><input [value]="d().ws2d4" (input)="set('ws2d4', val($event))" placeholder="19:00"
            /></label>
          </div>

          <h5>Scion defense</h5>
          <div class="ee-grid">
            <label
              ><span>SD time (HH:MM)</span
              ><input [value]="d().sdTime" (input)="set('sdTime', val($event))" placeholder="19:00"
            /></label>
            <label
              ><span>SD host</span
              ><input [value]="d().sdHost" (input)="set('sdHost', val($event))" placeholder="tag/label"
            /></label>
            <label
              ><span>SD corner</span>
              <select [value]="d().sdCorner" (change)="set('sdCorner', $any(val($event)))">
                <option value="">—</option>
                <option value="N">N</option>
                <option value="E">E</option>
                <option value="S">S</option>
                <option value="W">W</option>
              </select>
            </label>
          </div>

          <h5>Zeus times <button type="button" class="ee-add" (click)="addZeus()">+ add</button></h5>
          @for (z of d().zeusTimes; track $index) {
            <div class="ee-row">
              <input class="ee-tag" [value]="z.key" (input)="z.key = val($event)" placeholder="key" />
              <input [value]="z.value" (input)="z.value = val($event)" placeholder="HH:MM" />
              <button type="button" class="ee-del" (click)="removeAt(d().zeusTimes, $index)">✕</button>
            </div>
          }

          <h5>Erosion</h5>
          <div class="ee-grid">
            <label
              ><span>Time (HH:MM)</span
              ><input [value]="d().erosionTime" (input)="set('erosionTime', val($event))" placeholder="19:00"
            /></label>
            <label
              ><span>Cadence</span
              ><input
                [value]="d().erosionCadence"
                (input)="set('erosionCadence', val($event))"
                inputmode="numeric"
                placeholder="e.g. 2"
            /></label>
            <label
              ><span>Start day</span
              ><input [value]="d().erosionStartDay" (input)="set('erosionStartDay', val($event))" inputmode="numeric"
            /></label>
            <label
              ><span>End day</span
              ><input [value]="d().erosionEndDay" (input)="set('erosionEndDay', val($event))" inputmode="numeric"
            /></label>
          </div>

          <h5>TMG</h5>
          <div class="ee-grid">
            <label class="ee-wide"
              ><span>Roster (comma)</span
              ><input [value]="d().tmgRoster" (input)="set('tmgRoster', val($event))" placeholder="tag1, tag2"
            /></label>
          </div>
          <span class="ee-sub-h">Caps <button type="button" class="ee-add" (click)="addCap()">+ add</button></span>
          @for (c of d().tmgCaps; track $index) {
            <div class="ee-row">
              <input class="ee-tag" [value]="c.key" (input)="c.key = val($event)" placeholder="tag" />
              <input [value]="c.daily" (input)="c.daily = val($event)" placeholder="daily" inputmode="numeric" />
              <input [value]="c.overall" (input)="c.overall = val($event)" placeholder="overall" inputmode="numeric" />
              <button type="button" class="ee-del" (click)="removeAt(d().tmgCaps, $index)">✕</button>
            </div>
          }
        </details>
      }
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .ee {
        display: grid;
        gap: 16px;
      }
      .ee-bar {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .ee-spacer {
        flex: 1;
      }
      .ee-ghost,
      .ee-save,
      .ee-add,
      .ee-del {
        cursor: pointer;
        border-radius: 8px;
        border: 1px solid var(--border);
        background: var(--bg-card);
        color: var(--text-primary);
        font: inherit;
      }
      .ee-ghost {
        padding: 6px 12px;
      }
      .ee-save {
        padding: 6px 14px;
        border-color: var(--kvk-accent);
        color: var(--kvk-accent);
      }
      .ee-save:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .ee-add {
        font-size: var(--fs-micro);
        padding: 2px 8px;
        margin-left: 8px;
        color: var(--text-secondary);
      }
      .ee-del {
        padding: 2px 8px;
        color: var(--accent-red);
        border-color: var(--accent-red-dim);
      }
      .ee-msg {
        color: #22c55e;
      }
      .ee-msg.err {
        color: var(--accent-red);
      }
      .ee-sec {
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 14px 16px;
      }
      .ee-sec h4 {
        margin: 0 0 10px;
        color: var(--kvk-accent);
      }
      .ee-preset {
        border-color: var(--accent-gold-dim);
        background: linear-gradient(180deg, rgba(212, 168, 67, 0.06), var(--bg-card));
      }
      .ee-preset-hint {
        margin: 0 0 10px;
        font-size: var(--fs-sub);
        color: var(--text-muted);
        line-height: 1.5;
      }
      .ee-preset-note {
        margin: 8px 0 0;
        font-size: var(--fs-sub);
        color: var(--accent-gold);
      }
      .ee-field-note {
        margin: 8px 0 0;
        font-size: var(--fs-sub);
        color: var(--text-muted);
        line-height: 1.5;
      }
      .ee-adv-hint {
        font-weight: 400;
        font-size: var(--fs-sub);
        color: var(--text-muted);
      }
      .ee-sec h5 {
        margin: 14px 0 6px;
        color: var(--text-secondary);
      }
      .ee-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
        gap: 10px 16px;
      }
      .ee-grid label,
      .ee-type {
        display: grid;
        gap: 4px;
        font-size: var(--fs-label);
      }
      .ee-grid label span,
      .ee-type span {
        color: var(--text-muted);
      }
      .ee-wide {
        grid-column: 1 / -1;
      }
      .ee-chk {
        display: flex !important;
        align-items: center;
        gap: 6px;
        align-self: end;
      }
      .ee-type {
        max-width: 240px;
        margin-bottom: 10px;
      }
      input,
      select {
        background: var(--bg-input, rgba(0, 0, 0, 0.2));
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 6px 8px;
        color: var(--text-primary);
        font: inherit;
        min-width: 0;
      }
      .ee-days {
        display: flex;
        flex-wrap: wrap;
        gap: 12px;
        align-items: center;
        margin-top: 10px;
      }
      .ee-days-h {
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
      }
      .ee-day {
        display: flex;
        align-items: center;
        gap: 4px;
        font-size: var(--fs-label);
      }
      .ee-adv summary {
        cursor: pointer;
        color: var(--kvk-accent);
        font-weight: 600;
      }
      .ee-sub-h {
        display: block;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
        margin-top: 10px;
      }
      .ee-row {
        display: flex;
        gap: 8px;
        margin-top: 6px;
      }
      .ee-row input {
        flex: 1;
      }
      .ee-row input.ee-tag {
        flex: 0 0 120px;
      }
    `,
  ],
})
export class EventEditorComponent implements OnInit {
  private readonly store = inject(CatherineStore);

  readonly guildId = input.required<string>();
  /** The event to edit, or null to create a new one. */
  readonly event = input<EventRecord | null>(null);
  /** Ids already used in this guild — so a NEW event can't silently overwrite an
   * existing one via the upsert on (guild_id, id). */
  readonly existingIds = input<readonly string[]>([]);
  /** Optional catalog preset to pre-fill a NEW event with (from the seed panel's
   * "Set up →" action). Applied on init, same path as the in-form picker. */
  readonly preset = input<PresetChoice | null>(null);
  /** The guild's alliance keys (e.g. WC1/REU) — the scope dropdown's options
   * beyond 'server'. Supplied by the parent from the guild config. */
  readonly allianceKeys = input<readonly string[]>([]);
  readonly saved = output<EventRecord>();
  readonly cancelled = output<void>();

  protected readonly scheduleTypes = SCHEDULE_TYPES;
  protected readonly weekdayLabels = WEEKDAY_LABELS;

  protected readonly saving = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly err = signal(false);
  protected readonly isNew = signal(true);

  private readonly draft = signal<EventDraft>(blankEventDraft());
  protected readonly d = this.draft.asReadonly();

  // ── preset catalog (mirrors Catherine's game-data) for the quick-create picker ──
  /** Recurring presets grouped: weekly series + every-N-week windows. */
  protected readonly seriesPresets = Object.keys(SERIES);
  protected readonly nweekPresets = Object.keys(NWEEK_EVENTS);
  protected readonly kvkPresets = KVK_ORDER.map(s => ({ short: s, name: KVK_CATALOG[s].name }));
  protected readonly presetHint = signal<string>('');

  /** Scope dropdown options: always 'server', plus this guild's alliance keys. */
  protected readonly scopeOptions = computed(() => {
    const opts = [{ value: 'server', label: 'server (public board)' }];
    for (const k of this.allianceKeys()) opts.push({ value: k, label: `${k} (alliance-only)` });
    // If the loaded event has a scope not in the known set (legacy/custom), keep it.
    const cur = this.d().scope;
    if (cur && !opts.some(o => o.value === cur)) opts.push({ value: cur, label: cur });
    return opts;
  });

  /** A plain-English label for each schedule type (the raw keys are cryptic). */
  protected scheduleTypeLabel(t: ScheduleType): string {
    return SCHEDULE_TYPE_LABELS[t] ?? t;
  }

  /** A hint under the recurrence type — rotation/fixed notes for the active series. */
  protected readonly scheduleHint = computed(() => {
    const d = this.d();
    if (d.type === 'series' && d.series) return seriesTimeHint(d.series);
    return '';
  });

  ngOnInit(): void {
    const ev = this.event();
    this.isNew.set(ev === null);
    if (ev) {
      this.draft.set(toEventDraft(ev));
    } else {
      const p = this.preset();
      if (p) this.applyPresetChoice(p);
    }
  }

  /** Apply a catalog preset from the picker, pre-filling the whole draft. The
   * `value` is "series:Name", "nweek:Name", or "kvk:SHORT". */
  protected onPreset(value: string): void {
    if (!value) return;
    const [kind, ...rest] = value.split(':');
    this.applyPresetChoice({ kind, key: rest.join(':') } as PresetChoice);
  }

  /** Pre-fill the draft from a catalog preset (shared by the picker + seed panel). */
  private applyPresetChoice(choice: PresetChoice): void {
    this.draft.set(
      applyPreset(
        this.draft() as unknown as Record<string, unknown> & { days: boolean[] },
        choice,
        this.d().scope,
      ) as unknown as EventDraft,
    );
    this.presetHint.set(choice.kind === 'series' ? seriesTimeHint(choice.key) : '');
  }

  protected touch(): void {
    this.draft.set({ ...this.draft() });
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement | HTMLSelectElement).value;
  }
  protected checked(e: Event): boolean {
    return (e.target as HTMLInputElement).checked;
  }

  protected set<K extends keyof EventDraft>(key: K, value: EventDraft[K]): void {
    const cur = this.d();
    (cur[key] as EventDraft[K]) = value;
    this.touch();
  }
  protected setType(t: string): void {
    this.set('type', t as ScheduleType);
  }
  protected toggleDay(i: number, on: boolean): void {
    this.d().days[i] = on;
    this.touch();
  }
  protected usesTimes(): boolean {
    return USES_TIMES.has(this.d().type);
  }
  protected usesDays(): boolean {
    return USES_DAYS.has(this.d().type);
  }
  protected usesAnchor(): boolean {
    return USES_ANCHOR.has(this.d().type);
  }

  protected removeAt(arr: unknown[], i: number): void {
    arr.splice(i, 1);
    this.touch();
  }
  protected addZeus(): void {
    this.d().zeusTimes.push({ key: '', value: '' });
    this.touch();
  }
  protected addCap(): void {
    this.d().tmgCaps.push({ key: '', daily: '', overall: '' });
    this.touch();
  }
  protected addBoss(): void {
    if (this.d().wtBosses.length >= 5) return; // max 5 alliance bosses
    this.d().wtBosses.push({ label: '', dayOffset: '0', time: '' });
    this.touch();
  }
  /** Warrior's Trial is the only event with the alliance-boss timings block. */
  protected isWarriorTrial(): boolean {
    return this.d().name.trim().toLowerCase().startsWith("warrior's trial");
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.msg.set(null);
    this.err.set(false);
    try {
      const assembled = fromEventDraft(this.d(), this.guildId(), this.event());
      const parsed = EventRecordSchema.parse(assembled);
      // A new event whose id already exists would overwrite that event (upsert on
      // guild_id,id). Block it — editing an existing one is exempt (same id).
      if (this.isNew() && this.existingIds().includes(parsed.id)) {
        this.err.set(true);
        this.msg.set(`An event with id "${parsed.id}" already exists in this guild. Choose a different id.`);
        return;
      }
      await this.store.saveEvent(this.guildId(), parsed);
      this.msg.set('Saved. Catherine picks it up on her next tick.');
      this.saved.emit(parsed);
    } catch (e) {
      this.err.set(true);
      this.msg.set(formatZodError(e));
    } finally {
      this.saving.set(false);
    }
  }
}

// ── draft ⇄ record ──────────────────────────────────────────────────────────

export function blankEventDraft(): EventDraft {
  return {
    id: '',
    name: '',
    scope: 'server',
    duration: '',
    type: 'once',
    datetime: '',
    rangeEnd: '',
    short: '',
    start: '',
    series: '',
    date: '',
    anchor: '',
    intervalWeeks: '',
    calendarOnly: false,
    days: [false, false, false, false, false, false, false],
    times: '',
    invTime: '',
    invSide: '',
    invAlliances: '',
    scionFlip: false,
    invAtk: '',
    invDef: '',
    wsTime: '',
    ws2d2: '',
    ws2d3: '',
    ws2d4: '',
    sdTime: '',
    sdHost: '',
    sdCorner: '',
    zeusTimes: [],
    erosionTime: '',
    erosionCadence: '',
    erosionStartDay: '',
    erosionEndDay: '',
    tmgRoster: '',
    tmgCaps: [],
    wtBosses: [],
  };
}

export function toEventDraft(ev: EventRecord): EventDraft {
  const d = blankEventDraft();
  d.id = ev.id;
  d.name = ev.name;
  d.scope = ev.scope;
  d.duration = ev.duration != null ? String(ev.duration) : '';

  const s = ev.schedule;
  d.type = s.type;
  const daysFlags = (days: number[] | undefined): boolean[] => {
    const flags = [false, false, false, false, false, false, false];
    for (const n of days ?? []) if (n >= 0 && n <= 6) flags[n] = true;
    return flags;
  };
  switch (s.type) {
    case 'once':
      d.datetime = s.datetime;
      d.rangeEnd = s.rangeEnd ?? '';
      break;
    case 'kvk':
      d.short = s.short;
      d.start = s.start;
      break;
    case 'series':
      d.series = s.series;
      d.date = s.date;
      d.times = joinList(s.times);
      break;
    case 'daily':
      d.times = joinList(s.times);
      break;
    case 'weekly':
      d.days = daysFlags(s.days);
      d.times = joinList(s.times);
      break;
    case 'everyother':
      d.anchor = s.anchor;
      d.times = joinList(s.times);
      break;
    case 'everyotherweek':
      d.anchor = s.anchor;
      d.days = daysFlags(s.days);
      d.times = joinList(s.times);
      break;
    case 'everynweek':
      d.anchor = s.anchor;
      d.intervalWeeks = s.interval_weeks != null ? String(s.interval_weeks) : '';
      d.calendarOnly = s.calendarOnly ?? false;
      d.days = daysFlags(s.days);
      d.times = joinList(s.times);
      break;
  }

  d.invTime = ev.inv_time ?? '';
  d.invSide = ev.inv_side ?? '';
  d.invAlliances = joinList(ev.inv_alliances);
  d.scionFlip = ev.scion_flip ?? false;
  d.invAtk = ev.inv_atk ?? '';
  d.invDef = ev.inv_def ?? '';
  d.wsTime = ev.ws_time ?? '';
  d.ws2d2 = ev.ws2_d2 ?? '';
  d.ws2d3 = ev.ws2_d3 ?? '';
  d.ws2d4 = ev.ws2_d4 ?? '';
  d.sdTime = ev.sd_time ?? '';
  d.sdHost = ev.sd_host ?? '';
  d.sdCorner = ev.sd_corner ?? '';
  d.zeusTimes = Object.entries(ev.zeus_times ?? {}).map(([key, value]) => ({ key, value }));
  if (ev.erosion) {
    d.erosionTime = ev.erosion.time ?? '';
    d.erosionCadence = ev.erosion.cadence != null ? String(ev.erosion.cadence) : '';
    d.erosionStartDay = ev.erosion.start_day != null ? String(ev.erosion.start_day) : '';
    d.erosionEndDay = ev.erosion.end_day != null ? String(ev.erosion.end_day) : '';
  }
  d.tmgRoster = joinList(ev.tmg_roster);
  d.tmgCaps = Object.entries(ev.tmg_caps ?? {}).map(([key, cap]) => ({
    key,
    daily: cap.daily != null ? String(cap.daily) : '',
    overall: cap.overall != null ? String(cap.overall) : '',
  }));
  d.wtBosses = (ev.wt_bosses ?? []).map(b => ({
    label: b.label ?? '',
    dayOffset: b.dayOffset != null ? String(b.dayOffset) : '',
    time: b.time ?? '',
  }));
  return d;
}

/** Build the discriminated-union schedule from the flat draft. */
function buildSchedule(d: EventDraft): Schedule {
  const times = parseList(d.times);
  const timesOpt = times.length ? times : undefined;
  const dayNums = d.days.map((on, i) => (on ? i : -1)).filter(i => i >= 0);
  switch (d.type) {
    case 'once':
      return compact({
        type: 'once',
        datetime: d.datetime.trim(),
        rangeEnd: d.rangeEnd.trim() || undefined,
      }) as Schedule;
    case 'kvk':
      return { type: 'kvk', short: d.short.trim(), start: d.start.trim() };
    case 'series':
      return compact({ type: 'series', series: d.series.trim(), date: d.date.trim(), times: timesOpt }) as Schedule;
    case 'daily':
      return compact({ type: 'daily', times: timesOpt }) as Schedule;
    case 'weekly':
      return compact({ type: 'weekly', days: dayNums, times: timesOpt }) as Schedule;
    case 'everyother':
      return compact({ type: 'everyother', anchor: d.anchor.trim(), times: timesOpt }) as Schedule;
    case 'everyotherweek':
      return compact({
        type: 'everyotherweek',
        anchor: d.anchor.trim(),
        days: dayNums.length ? dayNums : undefined,
        times: timesOpt,
      }) as Schedule;
    case 'everynweek':
      return compact({
        type: 'everynweek',
        anchor: d.anchor.trim(),
        interval_weeks: parseIntOrUndef(d.intervalWeeks),
        days: dayNums.length ? dayNums : undefined,
        times: timesOpt,
        calendarOnly: d.calendarOnly || undefined,
      }) as Schedule;
  }
}

export function fromEventDraft(d: EventDraft, guildId: string, original: EventRecord | null): EventRecord {
  // Preserve any unmanaged passthrough keys from a loaded record.
  const extras: Record<string, unknown> = {};
  if (original) {
    for (const [k, v] of Object.entries(original)) {
      if (!(MANAGED_KEYS as readonly string[]).includes(k)) extras[k] = v;
    }
  }

  const zeus: Record<string, string> = {};
  for (const z of d.zeusTimes) if (z.key.trim()) zeus[z.key.trim()] = z.value.trim();

  const erosion = compact({
    time: d.erosionTime.trim() || undefined,
    cadence: parseIntOrUndef(d.erosionCadence),
    start_day: parseIntOrUndef(d.erosionStartDay),
    end_day: parseIntOrUndef(d.erosionEndDay),
  });

  const tmgCaps: Record<string, { daily?: number; overall?: number }> = {};
  for (const c of d.tmgCaps) {
    if (!c.key.trim()) continue;
    tmgCaps[c.key.trim()] = compact({ daily: parseNumOrUndef(c.daily), overall: parseNumOrUndef(c.overall) });
  }

  // Warrior's Trial bosses: keep only rows with a time; dayOffset defaults to 0.
  const wtBosses = d.wtBosses
    .filter(b => b.time.trim())
    .map(b =>
      compact({
        label: b.label.trim() || undefined,
        dayOffset: parseIntOrUndef(b.dayOffset) ?? 0,
        time: b.time.trim(),
      }),
    ) as { label?: string; dayOffset: number; time: string }[];

  const assembled = {
    ...extras,
    id: d.id.trim(),
    guild_id: guildId,
    name: d.name.trim(),
    scope: d.scope.trim(),
    schedule: buildSchedule(d),
    ...compact({
      duration: parseIntOrUndef(d.duration),
      created_by: original?.created_by,
      inv_time: d.invTime.trim() || undefined,
      inv_side: d.invSide || undefined,
      inv_alliances: parseList(d.invAlliances),
      scion_flip: d.scionFlip || undefined,
      inv_atk: d.invAtk.trim() || undefined,
      inv_def: d.invDef.trim() || undefined,
      ws_time: d.wsTime.trim() || undefined,
      ws2_d2: d.ws2d2.trim() || undefined,
      ws2_d3: d.ws2d3.trim() || undefined,
      ws2_d4: d.ws2d4.trim() || undefined,
      sd_time: d.sdTime.trim() || undefined,
      sd_host: d.sdHost.trim() || undefined,
      sd_corner: d.sdCorner || undefined,
      zeus_times: zeus,
      erosion: Object.keys(erosion).length ? erosion : undefined,
      tmg_roster: parseList(d.tmgRoster),
      tmg_caps: tmgCaps,
      wt_bosses: wtBosses.length ? wtBosses : undefined,
    }),
  };
  return assembled as EventRecord;
}

function parseNumOrUndef(text: string): number | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}
