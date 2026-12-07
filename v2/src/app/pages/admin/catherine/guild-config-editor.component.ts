import { ChangeDetectionStrategy, Component, inject, input, OnInit, output, signal } from '@angular/core';
import { CatherineStore } from '@core/catherine/catherine.store';
import { GuildConfigSchema, type GuildConfig } from '@core/catherine/catherine.schema';
import { compact, parseList, joinList, parseIntOrUndef } from '@core/catherine/catherine-form.util';

/** Managed top-level keys the form owns; any OTHER key on the loaded doc is an
 * unmanaged passthrough extra we copy through verbatim on save. */
const MANAGED_KEYS = [
  'server_member_role_id',
  'board_channel_id',
  'board_message_id',
  'kvk_default_url',
  'alliances',
  'legion',
  'tmg',
  'rotation',
  'city_clash_targets',
  'wc_vanguard',
  'kvk_stage_msgs',
] as const;

interface AllianceDraft {
  key: string;
  r4_role_id: string;
  member_role_id: string;
}
interface KvDraft {
  key: string;
  value: string;
}
interface RosterDayDraft {
  day: string;
  names: string; // comma list
}
interface RosterTagDraft {
  tag: string;
  days: RosterDayDraft[];
}
interface RotationDraft {
  key: string;
  date: string;
  idx: string;
}
interface ClashPair {
  a: string;
  b: string;
}
interface ClashDraft {
  key: string;
  pairs: ClashPair[];
}
interface StageMsgDraft {
  key: string;
  channelId: string;
  messageIds: string; // comma list
}

export interface GuildDraft {
  server_member_role_id: string;
  board_channel_id: string;
  board_message_id: string;
  kvk_default_url: string;
  alliances: AllianceDraft[];
  legionSlots: KvDraft[];
  legionSeedAnchor: string;
  legionSeedEvent: string;
  legionRoster: RosterTagDraft[];
  tmgAnchor: string;
  rotation: RotationDraft[];
  cityClash: ClashDraft[];
  wcVanguard: KvDraft[];
  stageMsgs: StageMsgDraft[];
}

/**
 * Full structured editor for one guild's Catherine config (GuildConfigSchema).
 * Everything the bot reads is editable here — roles/channels, alliance role
 * pairs, the legion slots/seed/roster, tmg + rotation anchors, city-clash
 * targets, WC vanguard, and the kvk stage-message map — so the dashboard is the
 * sole data-entry surface now that Catherine runs on DATA_SOURCE=supabase.
 *
 * The form holds a flat "draft" (records flattened to add/removable entry rows)
 * and reassembles the nested doc on save, dropping empties and preserving any
 * unmanaged passthrough keys (e.g. _migrations) verbatim. Writes validate through
 * the mirrored zod schema before hitting Supabase.
 */
@Component({
  selector: 'app-guild-config-editor',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="gce">
      <div class="gce-bar">
        <strong class="gce-title">Guild {{ guildId() }} — configuration</strong>
        <span class="gce-spacer"></span>
        <button type="button" class="gce-ghost" (click)="cancelled.emit()">Cancel</button>
        <button type="button" class="gce-save" (click)="save()" [disabled]="saving()">
          {{ saving() ? 'Saving…' : '☁ Save config' }}
        </button>
      </div>
      @if (msg()) {
        <p class="gce-msg" [class.err]="err()">{{ msg() }}</p>
      }

      <section class="gce-sec">
        <h4>Core</h4>
        <div class="gce-grid">
          <label
            ><span>Board channel id</span
            ><input [value]="d().board_channel_id" (input)="set('board_channel_id', val($event))" placeholder="channel id"
          /></label>
          <label
            ><span>Board message id</span
            ><input [value]="d().board_message_id" (input)="set('board_message_id', val($event))" placeholder="(bot sets this)"
          /></label>
          <label
            ><span>Server member role id</span
            ><input
              [value]="d().server_member_role_id"
              (input)="set('server_member_role_id', val($event))"
              placeholder="role id"
          /></label>
          <label
            ><span>Default KvK URL</span
            ><input [value]="d().kvk_default_url" (input)="set('kvk_default_url', val($event))" placeholder="https://…"
          /></label>
        </div>
      </section>

      <section class="gce-sec">
        <h4>Alliances <button type="button" class="gce-add" (click)="addAlliance()">+ add</button></h4>
        @if (d().alliances.length === 0) {
          <p class="gce-empty">No alliances. Each needs a tag (e.g. WC1) + its R4 and member role ids.</p>
        }
        @for (a of d().alliances; track $index) {
          <div class="gce-row">
            <input class="gce-tag" [value]="a.key" (input)="a.key = val($event)" placeholder="tag" />
            <input [value]="a.r4_role_id" (input)="a.r4_role_id = val($event)" placeholder="R4 role id" />
            <input [value]="a.member_role_id" (input)="a.member_role_id = val($event)" placeholder="member role id" />
            <button type="button" class="gce-del" (click)="removeAt(d().alliances, $index)">✕</button>
          </div>
        }
      </section>

      <section class="gce-sec">
        <h4>Legion</h4>
        <div class="gce-grid">
          <label><span>Seed anchor (YYYY-MM-DD)</span><input [value]="d().legionSeedAnchor" (input)="set('legionSeedAnchor', val($event))" placeholder="2026-01-05" /></label>
          <label><span>Seed event id</span><input [value]="d().legionSeedEvent" (input)="set('legionSeedEvent', val($event))" placeholder="event id" /></label>
        </div>
        <div class="gce-sub">
          <span class="gce-sub-h">Slots <button type="button" class="gce-add" (click)="addKv(d().legionSlots)">+ add</button></span>
          @for (s of d().legionSlots; track $index) {
            <div class="gce-row">
              <input class="gce-tag" [value]="s.key" (input)="s.key = val($event)" placeholder="slot key" />
              <input [value]="s.value" (input)="s.value = val($event)" placeholder="role id" />
              <button type="button" class="gce-del" (click)="removeAt(d().legionSlots, $index)">✕</button>
            </div>
          }
        </div>
        <div class="gce-sub">
          <span class="gce-sub-h">Roster <button type="button" class="gce-add" (click)="addRosterTag()">+ tag</button></span>
          @for (r of d().legionRoster; track $index; let ti = $index) {
            <div class="gce-nest">
              <div class="gce-nest-h">
                <input class="gce-tag" [value]="r.tag" (input)="r.tag = val($event)" placeholder="alliance tag" />
                <button type="button" class="gce-add" (click)="addRosterDay(r)">+ day</button>
                <button type="button" class="gce-del" (click)="removeAt(d().legionRoster, ti)">✕ tag</button>
              </div>
              @for (day of r.days; track $index; let di = $index) {
                <div class="gce-row">
                  <input class="gce-tag" [value]="day.day" (input)="day.day = val($event)" placeholder="day key" />
                  <input [value]="day.names" (input)="day.names = val($event)" placeholder="names, comma-separated" />
                  <button type="button" class="gce-del" (click)="removeAt(r.days, di)">✕</button>
                </div>
              }
            </div>
          }
        </div>
      </section>

      <section class="gce-sec">
        <h4>TMG &amp; rotation</h4>
        <div class="gce-grid">
          <label><span>TMG anchor (YYYY-MM-DD)</span><input [value]="d().tmgAnchor" (input)="set('tmgAnchor', val($event))" placeholder="2026-01-05" /></label>
        </div>
        <div class="gce-sub">
          <span class="gce-sub-h">Rotation anchors <button type="button" class="gce-add" (click)="addRotation()">+ add</button></span>
          @for (r of d().rotation; track $index) {
            <div class="gce-row">
              <input class="gce-tag" [value]="r.key" (input)="r.key = val($event)" placeholder="key" />
              <input [value]="r.date" (input)="r.date = val($event)" placeholder="YYYY-MM-DD" />
              <input [value]="r.idx" (input)="r.idx = val($event)" placeholder="idx" inputmode="numeric" />
              <button type="button" class="gce-del" (click)="removeAt(d().rotation, $index)">✕</button>
            </div>
          }
        </div>
      </section>

      <section class="gce-sec">
        <h4>City clash targets <button type="button" class="gce-add" (click)="addClash()">+ key</button></h4>
        @for (c of d().cityClash; track $index; let ci = $index) {
          <div class="gce-nest">
            <div class="gce-nest-h">
              <input class="gce-tag" [value]="c.key" (input)="c.key = val($event)" placeholder="key" />
              <button type="button" class="gce-add" (click)="addPair(c)">+ pair</button>
              <button type="button" class="gce-del" (click)="removeAt(d().cityClash, ci)">✕ key</button>
            </div>
            @for (p of c.pairs; track $index; let pi = $index) {
              <div class="gce-row">
                <input [value]="p.a" (input)="p.a = val($event)" placeholder="from" />
                <input [value]="p.b" (input)="p.b = val($event)" placeholder="to" />
                <button type="button" class="gce-del" (click)="removeAt(c.pairs, pi)">✕</button>
              </div>
            }
          </div>
        }
      </section>

      <section class="gce-sec">
        <h4>WC vanguard <button type="button" class="gce-add" (click)="addKv(d().wcVanguard)">+ add</button></h4>
        @for (w of d().wcVanguard; track $index) {
          <div class="gce-row">
            <input class="gce-tag" [value]="w.key" (input)="w.key = val($event)" placeholder="key" />
            <input [value]="w.value" (input)="w.value = val($event)" placeholder="value" />
            <button type="button" class="gce-del" (click)="removeAt(d().wcVanguard, $index)">✕</button>
          </div>
        }
      </section>

      <section class="gce-sec">
        <h4>KvK stage messages <button type="button" class="gce-add" (click)="addStageMsg()">+ add</button></h4>
        <p class="gce-hint">Channel id + the pinned message ids (comma-separated) per stage key.</p>
        @for (m of d().stageMsgs; track $index) {
          <div class="gce-row">
            <input class="gce-tag" [value]="m.key" (input)="m.key = val($event)" placeholder="stage key" />
            <input [value]="m.channelId" (input)="m.channelId = val($event)" placeholder="channel id" />
            <input [value]="m.messageIds" (input)="m.messageIds = val($event)" placeholder="message ids, comma-separated" />
            <button type="button" class="gce-del" (click)="removeAt(d().stageMsgs, $index)">✕</button>
          </div>
        }
      </section>
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .gce {
        display: grid;
        gap: 16px;
      }
      .gce-bar {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .gce-title {
        font-variant-numeric: tabular-nums;
      }
      .gce-spacer {
        flex: 1;
      }
      .gce-ghost,
      .gce-save,
      .gce-add,
      .gce-del {
        cursor: pointer;
        border-radius: 8px;
        border: 1px solid var(--border);
        background: var(--bg-card);
        color: var(--text-primary);
        font: inherit;
      }
      .gce-ghost {
        padding: 6px 12px;
      }
      .gce-save {
        padding: 6px 14px;
        border-color: var(--kvk-accent);
        color: var(--kvk-accent);
      }
      .gce-save:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .gce-add {
        font-size: var(--fs-micro);
        padding: 2px 8px;
        margin-left: 8px;
        color: var(--text-secondary);
      }
      .gce-del {
        padding: 2px 8px;
        color: var(--accent-red);
        border-color: var(--accent-red-dim);
      }
      .gce-msg {
        color: #22c55e;
      }
      .gce-msg.err {
        color: var(--accent-red);
      }
      .gce-sec {
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 14px 16px;
      }
      .gce-sec h4 {
        margin: 0 0 10px;
        color: var(--kvk-accent);
        display: flex;
        align-items: center;
      }
      .gce-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
        gap: 10px 16px;
      }
      .gce-grid label {
        display: grid;
        gap: 4px;
        font-size: var(--fs-label);
      }
      .gce-grid label span {
        color: var(--text-muted);
      }
      input {
        background: var(--bg-input, rgba(0, 0, 0, 0.2));
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 6px 8px;
        color: var(--text-primary);
        font: inherit;
        min-width: 0;
      }
      .gce-row {
        display: flex;
        gap: 8px;
        margin-top: 6px;
      }
      .gce-row input {
        flex: 1;
      }
      .gce-row input.gce-tag {
        flex: 0 0 120px;
      }
      .gce-sub {
        margin-top: 12px;
      }
      .gce-sub-h {
        display: block;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
      }
      .gce-nest {
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 8px 10px;
        margin-top: 8px;
      }
      .gce-nest-h {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .gce-nest-h .gce-tag {
        flex: 0 0 140px;
      }
      .gce-empty,
      .gce-hint {
        color: var(--text-muted);
        font-size: var(--fs-label);
        margin: 0 0 4px;
      }
    `,
  ],
})
export class GuildConfigEditorComponent implements OnInit {
  private readonly store = inject(CatherineStore);

  readonly guildId = input.required<string>();
  readonly config = input.required<GuildConfig>();
  readonly saved = output<GuildConfig>();
  readonly cancelled = output<void>();

  protected readonly saving = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly err = signal(false);

  /** The editable draft, seeded once from the input config in ngOnInit. The
   * signal re-renders the template; the draft object is mutated in place by the
   * add/remove handlers (its reference is re-set so OnPush sees the change). */
  private readonly draft = signal<GuildDraft>(blankDraft());
  protected readonly d = this.draft.asReadonly();

  ngOnInit(): void {
    this.draft.set(toDraft(this.config()));
  }

  /** Force a re-render after an in-place mutation of the draft's arrays. */
  private touch(): void {
    this.draft.set({ ...this.draft() });
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }

  protected set<K extends keyof GuildDraft>(key: K, value: GuildDraft[K]): void {
    const cur = this.d();
    (cur[key] as GuildDraft[K]) = value;
  }

  protected removeAt(arr: unknown[], i: number): void {
    arr.splice(i, 1);
    this.touch();
  }
  protected addAlliance(): void {
    this.d().alliances.push({ key: '', r4_role_id: '', member_role_id: '' });
    this.touch();
  }
  protected addKv(arr: KvDraft[]): void {
    arr.push({ key: '', value: '' });
    this.touch();
  }
  protected addRosterTag(): void {
    this.d().legionRoster.push({ tag: '', days: [] });
    this.touch();
  }
  protected addRosterDay(r: RosterTagDraft): void {
    r.days.push({ day: '', names: '' });
    this.touch();
  }
  protected addRotation(): void {
    this.d().rotation.push({ key: '', date: '', idx: '' });
    this.touch();
  }
  protected addClash(): void {
    this.d().cityClash.push({ key: '', pairs: [] });
    this.touch();
  }
  protected addPair(c: ClashDraft): void {
    c.pairs.push({ a: '', b: '' });
    this.touch();
  }
  protected addStageMsg(): void {
    this.d().stageMsgs.push({ key: '', channelId: '', messageIds: '' });
    this.touch();
  }

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.msg.set(null);
    this.err.set(false);
    try {
      const assembled = fromDraft(this.d(), this.config());
      const parsed = GuildConfigSchema.parse(assembled); // fail loud on bad shape
      await this.store.saveGuildConfig(this.guildId(), parsed);
      this.msg.set('Saved. Catherine picks it up on her next tick.');
      this.saved.emit(parsed);
    } catch (e) {
      this.err.set(true);
      this.msg.set(e instanceof Error ? e.message : 'Save failed.');
    } finally {
      this.saving.set(false);
    }
  }
}

// ── draft ⇄ config ──────────────────────────────────────────────────────────

function blankDraft(): GuildDraft {
  return {
    server_member_role_id: '',
    board_channel_id: '',
    board_message_id: '',
    kvk_default_url: '',
    alliances: [],
    legionSlots: [],
    legionSeedAnchor: '',
    legionSeedEvent: '',
    legionRoster: [],
    tmgAnchor: '',
    rotation: [],
    cityClash: [],
    wcVanguard: [],
    stageMsgs: [],
  };
}

export function toDraft(cfg: GuildConfig): GuildDraft {
  const legion = cfg.legion ?? {};
  const roster = legion.roster ?? {};
  return {
    server_member_role_id: str(cfg.server_member_role_id),
    board_channel_id: str(cfg.board_channel_id),
    board_message_id: str(cfg.board_message_id),
    kvk_default_url: cfg.kvk_default_url ?? '',
    alliances: Object.entries(cfg.alliances ?? {}).map(([key, v]) => ({
      key,
      r4_role_id: str(v.r4_role_id),
      member_role_id: str(v.member_role_id),
    })),
    legionSlots: Object.entries(legion.slots ?? {}).map(([key, value]) => ({ key, value: str(value) })),
    legionSeedAnchor: legion.seed?.anchor ?? '',
    legionSeedEvent: legion.seed?.event ?? '',
    legionRoster: Object.entries(roster).map(([tag, days]) => ({
      tag,
      days: Object.entries(days).map(([day, names]) => ({ day, names: joinList(names) })),
    })),
    tmgAnchor: cfg.tmg?.anchor ?? '',
    rotation: Object.entries(cfg.rotation?.anchors ?? {}).map(([key, v]) => ({
      key,
      date: v.date,
      idx: String(v.idx),
    })),
    cityClash: Object.entries(cfg.city_clash_targets ?? {}).map(([key, pairs]) => ({
      key,
      pairs: pairs.map(([a, b]) => ({ a, b })),
    })),
    wcVanguard: Object.entries(cfg.wc_vanguard ?? {}).map(([key, value]) => ({ key, value })),
    stageMsgs: Object.entries(cfg.kvk_stage_msgs ?? {}).map(([key, [channelId, messageIds]]) => ({
      key,
      channelId: str(channelId),
      messageIds: joinList(messageIds.map(String)),
    })),
  };
}

export function fromDraft(d: GuildDraft, original: GuildConfig): GuildConfig {
  // Preserve unmanaged passthrough keys (e.g. _migrations) verbatim.
  const extras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(original)) {
    if (!(MANAGED_KEYS as readonly string[]).includes(k)) extras[k] = v;
  }

  const alliances: Record<string, { r4_role_id: string; member_role_id: string }> = {};
  for (const a of d.alliances) {
    if (a.key.trim()) alliances[a.key.trim()] = { r4_role_id: a.r4_role_id.trim(), member_role_id: a.member_role_id.trim() };
  }

  const legionSlots: Record<string, string> = {};
  for (const s of d.legionSlots) if (s.key.trim()) legionSlots[s.key.trim()] = s.value.trim();

  const roster: Record<string, Record<string, string[]>> = {};
  for (const r of d.legionRoster) {
    if (!r.tag.trim()) continue;
    const days: Record<string, string[]> = {};
    for (const day of r.days) if (day.day.trim()) days[day.day.trim()] = parseList(day.names);
    roster[r.tag.trim()] = days;
  }
  const legion = compact({
    slots: legionSlots,
    seed:
      d.legionSeedAnchor.trim() || d.legionSeedEvent.trim()
        ? { anchor: d.legionSeedAnchor.trim(), event: d.legionSeedEvent.trim() }
        : undefined,
    roster,
  });

  const rotationAnchors: Record<string, { date: string; idx: number }> = {};
  for (const r of d.rotation) {
    if (r.key.trim()) rotationAnchors[r.key.trim()] = { date: r.date.trim(), idx: parseIntOrUndef(r.idx) ?? 0 };
  }

  const cityClash: Record<string, [string, string][]> = {};
  for (const c of d.cityClash) {
    if (!c.key.trim()) continue;
    cityClash[c.key.trim()] = c.pairs.filter(p => p.a.trim() || p.b.trim()).map(p => [p.a.trim(), p.b.trim()] as [string, string]);
  }

  const wcVanguard: Record<string, string> = {};
  for (const w of d.wcVanguard) if (w.key.trim()) wcVanguard[w.key.trim()] = w.value.trim();

  const stageMsgs: Record<string, [string, string[]]> = {};
  for (const m of d.stageMsgs) {
    if (m.key.trim()) stageMsgs[m.key.trim()] = [m.channelId.trim(), parseList(m.messageIds)];
  }

  const assembled = {
    ...extras,
    ...compact({
      server_member_role_id: d.server_member_role_id.trim() || undefined,
      board_channel_id: d.board_channel_id.trim() || undefined,
      board_message_id: d.board_message_id.trim() || undefined,
      kvk_default_url: d.kvk_default_url.trim() || undefined,
      alliances,
      legion: Object.keys(legion).length ? legion : undefined,
      tmg: d.tmgAnchor.trim() ? { anchor: d.tmgAnchor.trim() } : undefined,
      rotation: Object.keys(rotationAnchors).length ? { anchors: rotationAnchors } : undefined,
      city_clash_targets: cityClash,
      wc_vanguard: wcVanguard,
      kvk_stage_msgs: stageMsgs,
    }),
  };
  return assembled as GuildConfig;
}

function str(v: unknown): string {
  return v == null ? '' : String(v);
}
