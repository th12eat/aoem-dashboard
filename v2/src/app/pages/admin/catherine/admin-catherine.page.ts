import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CatherineStore, type EventRow, type GuildConfigRow } from '@core/catherine/catherine.store';
import { GuildConfigSchema, type EventRecord, type GuildConfig } from '@core/catherine/catherine.schema';
import { GuildConfigEditorComponent } from './guild-config-editor.component';
import { EventEditorComponent } from './event-editor.component';
import { EventSeedPanelComponent, type SeedSetupRequest } from './event-seed-panel.component';
import { EventCalendarComponent } from '@shared/components/event-calendar/event-calendar.component';
import type { PresetChoice } from '@core/catherine/event-presets';

/** What the page is currently showing: the roster, or one of the editors/panels. */
type View =
  | { mode: 'list' }
  | { mode: 'config'; guildId: string; config: GuildConfig }
  | { mode: 'event'; guildId: string; event: EventRecord | null; preset: PresetChoice | null }
  | { mode: 'seed'; guildId: string };

/**
 * Catherine (super_admin) — the dashboard liaison for the Discord bot. Reads and
 * WRITES the shared Supabase tables (catherine_guild_config / catherine_events)
 * the bot consumes, so this is the primary data-entry surface now that Catherine
 * runs on DATA_SOURCE=supabase. RLS gates these tables to super_admin.
 *
 * The page is a roster of configured guilds + their scheduled events, with
 * full structured editors for the guild config and each event (the 8-type
 * schedule union + all KvK overrides). A fresh install starts empty; "Add a
 * guild" seeds the first guild_config row so the scheduler has something to run.
 */
@Component({
  selector: 'app-admin-catherine',
  imports: [
    RouterLink,
    GuildConfigEditorComponent,
    EventEditorComponent,
    EventSeedPanelComponent,
    EventCalendarComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="ac-back" routerLink="/admin">← Admin</a> · Server Events</div>
      <h1 class="kvk-title">SERVER EVENTS</h1>
      <div class="kvk-subtitle">
        The server's event calendar — seed &amp; schedule the recurring events. Catherine (the Discord bot) reads these
        from the database and posts them; the landing calendar shows them too.
      </div>
    </header>

    <main class="ac">
      @if (loading()) {
        <p class="ac-muted">Loading Catherine's data…</p>
      } @else if (error()) {
        <p class="ac-err">{{ error() }}</p>
        <p class="ac-muted">
          If this says the table doesn't exist, run <code>catherine/supabase/01-catherine-tables.sql</code> in Supabase.
          If it's a permission error, your account needs the <code>super_admin</code> role.
        </p>
      } @else {
        @switch (view().mode) {
          @case ('config') {
            <app-guild-config-editor
              [guildId]="asConfig().guildId"
              [config]="asConfig().config"
              (saved)="onConfigSaved(asConfig().guildId, $event)"
              (cancelled)="backToList()"
            />
          }
          @case ('event') {
            <app-event-editor
              [guildId]="asEvent().guildId"
              [event]="asEvent().event"
              [preset]="asEvent().preset"
              [allianceKeys]="allianceKeysFor(asEvent().guildId)"
              [existingIds]="existingEventIds(asEvent().guildId)"
              (saved)="onEventSaved()"
              (cancelled)="backToList()"
            />
          }
          @case ('seed') {
            <div class="ac-seed-wrap">
              <button type="button" class="ac-ghost ac-seed-back" (click)="backToList()">← Back</button>
              <app-event-seed-panel
                [guildId]="asSeed().guildId"
                [seededIds]="existingEventIds(asSeed().guildId)"
                [seededRecords]="seededRecordsFor(asSeed().guildId)"
                [allianceKeys]="allianceKeysFor(asSeed().guildId)"
                [todayISO]="todayISO()"
                (seeded)="onSeedAdded()"
                (setup)="onSeedSetup(asSeed().guildId, $event)"
              />
            </div>
          }
          @default {
            <section class="ac-card">
              <div class="ac-card-h">
                <h3>Guild configuration</h3>
                <button type="button" class="ac-add" (click)="newGuild()">+ Add a guild</button>
              </div>
              @if (guilds().length === 0) {
                <p class="ac-empty">
                  🪄 No guild configured yet. Catherine does nothing until a guild has a board channel set. Click
                  <strong>Add a guild</strong> to seed the first config row.
                </p>
              } @else {
                @for (g of guilds(); track g.guildId) {
                  <div class="ac-guild">
                    <div class="ac-guild-h">
                      <span class="ac-guild-id">Guild {{ g.guildId }}</span>
                      <span class="ac-pill" [class.ok]="hasBoard(g)">
                        {{ hasBoard(g) ? 'board set' : 'no board channel' }}
                      </span>
                      <span class="ac-spacer"></span>
                      <button type="button" class="ac-ghost" (click)="editGuild(g)">Edit config</button>
                      <button type="button" class="ac-ghost" (click)="openSeed(g.guildId)">⚡ Seed events</button>
                      <button type="button" class="ac-ghost" (click)="newEvent(g.guildId)">+ Event</button>
                    </div>
                    <dl class="ac-kv">
                      <dt>Board channel</dt>
                      <dd>{{ g.config.board_channel_id || '—' }}</dd>
                      <dt>Member role</dt>
                      <dd>{{ g.config.server_member_role_id || '—' }}</dd>
                      <dt>Alliances</dt>
                      <dd>{{ allianceKeys(g) || '—' }}</dd>
                    </dl>
                  </div>
                }
              }
            </section>

            <section class="ac-card">
              <h3>
                Scheduled events <span class="ac-count">{{ events().length }}</span>
              </h3>
              @if (events().length === 0) {
                <p class="ac-empty">No events yet. Use <strong>+ Event</strong> on a guild above to add one.</p>
              } @else {
                <table class="ac-tbl">
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Guild</th>
                      <th>Scope</th>
                      <th>Schedule</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (e of events(); track e.guildId + '/' + e.id) {
                      <tr>
                        <td>{{ e.event.name }}</td>
                        <td class="ac-gid">{{ e.guildId }}</td>
                        <td class="ac-scope">{{ e.event.scope }}</td>
                        <td class="ac-sched">{{ e.event.schedule.type }}</td>
                        <td class="ac-actions">
                          <button type="button" class="ac-ghost" (click)="editEvent(e)">Edit</button>
                          <button type="button" class="ac-del" (click)="removeEvent(e)" [disabled]="busyId() === e.id">
                            ✕
                          </button>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              }
              @if (actionMsg()) {
                <p class="ac-msg" [class.err]="actionErr()">{{ actionMsg() }}</p>
              }
            </section>

            @if (events().length > 0) {
              <section class="ac-card">
                <div class="ac-card-h">
                  <h3>Calendar preview</h3>
                  <button type="button" class="ac-ghost" (click)="showCalendar.set(!showCalendar())">
                    {{ showCalendar() ? 'Hide' : 'Show' }}
                  </button>
                </div>
                <p class="ac-muted">
                  How these schedules land on the member calendar (same view the landing page shows). All times UTC.
                </p>
                @if (showCalendar()) {
                  <app-event-calendar />
                }
              </section>
            }
          }
        }
      }
    </main>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .ac {
        max-width: var(--w-content);
        margin: 0 auto;
        padding: 16px 20px 48px;
        display: grid;
        gap: 16px;
      }
      .ac-back {
        color: var(--text-muted);
        text-decoration: none;
      }
      .ac-muted {
        color: var(--text-muted);
      }
      .ac-err {
        color: var(--accent-red);
      }
      .ac-card {
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 12px;
        padding: 16px;
      }
      .ac-card-h {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 12px;
      }
      .ac-card h3 {
        margin: 0;
        color: var(--kvk-accent);
      }
      .ac-count {
        margin-left: 6px;
        font-size: var(--fs-label);
        color: var(--text-muted);
      }
      .ac-empty {
        color: var(--text-secondary);
        line-height: 1.5;
      }
      .ac-add,
      .ac-ghost,
      .ac-del {
        cursor: pointer;
        border-radius: 8px;
        border: 1px solid var(--border);
        background: var(--bg-card);
        color: var(--text-primary);
        font: inherit;
      }
      .ac-add {
        padding: 6px 12px;
        border-color: var(--kvk-accent);
        color: var(--kvk-accent);
      }
      .ac-ghost {
        padding: 4px 10px;
        font-size: var(--fs-label);
        margin-left: 6px;
      }
      .ac-del {
        padding: 4px 9px;
        color: var(--accent-red);
        border-color: var(--accent-red-dim);
        margin-left: 6px;
      }
      .ac-del:disabled {
        opacity: 0.5;
        cursor: default;
      }
      .ac-guild {
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 12px;
        margin-bottom: 10px;
      }
      .ac-guild-h {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .ac-spacer {
        flex: 1;
      }
      .ac-guild-id {
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      .ac-pill {
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        border: 1px solid var(--accent-red-dim);
        color: var(--accent-red);
        border-radius: 999px;
        padding: 2px 9px;
      }
      .ac-pill.ok {
        border-color: rgba(34, 197, 94, 0.5);
        color: #22c55e;
      }
      .ac-kv {
        display: grid;
        grid-template-columns: 140px 1fr;
        gap: 4px 12px;
        margin: 10px 0 0;
        font-size: var(--fs-label);
      }
      .ac-kv dt {
        color: var(--text-muted);
      }
      .ac-kv dd {
        margin: 0;
        font-variant-numeric: tabular-nums;
      }
      .ac-tbl {
        width: 100%;
        border-collapse: collapse;
        font-size: var(--fs-body);
      }
      .ac-tbl th {
        text-align: left;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
        padding: 6px 10px;
        border-bottom: 1px solid var(--border);
      }
      .ac-tbl td {
        padding: 8px 10px;
        border-bottom: 1px solid var(--border);
      }
      .ac-gid {
        font-variant-numeric: tabular-nums;
        color: var(--text-muted);
      }
      .ac-scope,
      .ac-sched {
        color: var(--text-secondary);
      }
      .ac-actions {
        white-space: nowrap;
        text-align: right;
      }
      .ac-msg {
        color: #22c55e;
        margin: 10px 0 0;
      }
      .ac-msg.err {
        color: var(--accent-red);
      }
      .ac-seed-wrap {
        display: grid;
        gap: 12px;
      }
      .ac-seed-back {
        justify-self: start;
        margin-left: 0;
      }
    `,
  ],
})
export class AdminCatherinePage {
  private readonly store = inject(CatherineStore);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly guilds = signal<GuildConfigRow[]>([]);
  protected readonly view = signal<View>({ mode: 'list' });
  protected readonly busyId = signal<string | null>(null);
  protected readonly actionMsg = signal<string | null>(null);
  protected readonly actionErr = signal(false);
  protected readonly showCalendar = signal(false);

  private readonly eventRows = signal<EventRow[]>([]);
  protected readonly events = computed(() =>
    [...this.eventRows()].sort((a, b) => a.event.name.localeCompare(b.event.name)),
  );

  constructor() {
    void this.load();
  }

  // ── narrowing helpers for the template (@switch can't narrow the union) ──
  protected asConfig(): Extract<View, { mode: 'config' }> {
    return this.view() as Extract<View, { mode: 'config' }>;
  }
  protected asEvent(): Extract<View, { mode: 'event' }> {
    return this.view() as Extract<View, { mode: 'event' }>;
  }
  protected asSeed(): Extract<View, { mode: 'seed' }> {
    return this.view() as Extract<View, { mode: 'seed' }>;
  }

  /** Today's UTC date (YYYY-MM-DD) for the seed panel's pure occurrence math. */
  protected todayISO(): string {
    return new Date().toISOString().slice(0, 10);
  }

  protected hasBoard(g: GuildConfigRow): boolean {
    return !!g.config.board_channel_id;
  }
  protected allianceKeys(g: GuildConfigRow): string {
    return Object.keys(g.config.alliances ?? {}).join(', ');
  }
  /** Event ids already in use for a guild — feeds the editor's collision guard. */
  protected existingEventIds(guildId: string): string[] {
    return this.eventRows()
      .filter(r => r.guildId === guildId)
      .map(r => r.id);
  }
  /** A guild's alliance keys — feeds the editor's scope dropdown. */
  protected allianceKeysFor(guildId: string): string[] {
    const g = this.guilds().find(r => r.guildId === guildId);
    return Object.keys(g?.config.alliances ?? {});
  }
  /** A guild's seeded events keyed by id — lets the seed panel's re-seed form
   * pre-fill existing date/time/scope instead of catalog defaults. */
  protected seededRecordsFor(guildId: string): Record<string, EventRecord> {
    const out: Record<string, EventRecord> = {};
    for (const r of this.eventRows()) if (r.guildId === guildId) out[r.id] = r.event;
    return out;
  }

  // ── navigation ──
  protected backToList(): void {
    this.view.set({ mode: 'list' });
  }
  protected newGuild(): void {
    // A placeholder guild id the owner replaces with the real Discord guild id
    // isn't possible — the id is the PK — so prompt for it up front.
    const id = this.promptGuildId();
    if (!id) return;
    // A full-doc save would WIPE an existing guild, so never open a blank form on
    // an id that already exists — edit the real config instead.
    const existing = this.guilds().find(g => g.guildId === id);
    if (existing) {
      if (typeof window !== 'undefined') {
        window.alert(`Guild ${id} already exists — opening its config to edit.`);
      }
      this.editGuild(existing);
      return;
    }
    this.view.set({ mode: 'config', guildId: id, config: GuildConfigSchema.parse({}) });
  }
  protected editGuild(g: GuildConfigRow): void {
    this.view.set({ mode: 'config', guildId: g.guildId, config: g.config });
  }
  protected newEvent(guildId: string): void {
    this.view.set({ mode: 'event', guildId, event: null, preset: null });
  }
  protected editEvent(e: EventRow): void {
    this.view.set({ mode: 'event', guildId: e.guildId, event: e.event, preset: null });
  }
  protected openSeed(guildId: string): void {
    this.view.set({ mode: 'seed', guildId });
  }
  /** Seed panel asked to set up a KvK — open the editor pre-filled from the preset. */
  protected onSeedSetup(guildId: string, req: SeedSetupRequest): void {
    this.view.set({ mode: 'event', guildId, event: null, preset: req.preset });
  }

  /** Browser prompt for the new guild's Discord id — snowflake kept as a string. */
  private promptGuildId(): string | null {
    if (typeof window === 'undefined') return null;
    const id = window.prompt('Discord guild (server) id:')?.trim();
    if (!id) return null; // cancelled / blank
    if (!/^\d+$/.test(id)) {
      window.alert('Guild id must be all digits.');
      return null;
    }
    return id;
  }

  // ── save callbacks ──
  protected async onConfigSaved(guildId: string, config: GuildConfig): Promise<void> {
    // Reflect the new/updated row without a full refetch, then return to the list.
    const rows = this.guilds().filter(r => r.guildId !== guildId);
    this.guilds.set([...rows, { guildId, config }].sort((a, b) => a.guildId.localeCompare(b.guildId)));
    this.backToList();
  }
  protected onEventSaved(): void {
    this.backToList();
    void this.load(); // simplest correct refresh for the (small) event list
  }
  /** A seed was added — refresh the event list (updates seeded-marks) but STAY on
   * the seed panel so the admin can add several in a row. */
  protected onSeedAdded(): void {
    void this.load();
  }

  protected async removeEvent(e: EventRow): Promise<void> {
    if (typeof window !== 'undefined' && !window.confirm(`Delete event "${e.event.name}"?`)) return;
    this.busyId.set(e.id);
    this.actionMsg.set(null);
    this.actionErr.set(false);
    try {
      await this.store.deleteEvent(e.guildId, e.id);
      this.eventRows.set(this.eventRows().filter(r => !(r.guildId === e.guildId && r.id === e.id)));
      this.actionMsg.set(`Deleted "${e.event.name}".`);
    } catch (err) {
      this.actionErr.set(true);
      this.actionMsg.set(err instanceof Error ? err.message : 'Delete failed.');
    } finally {
      this.busyId.set(null);
    }
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const [guilds, events] = await Promise.all([this.store.listGuildConfigs(), this.store.listEvents()]);
      this.guilds.set([...guilds].sort((a, b) => a.guildId.localeCompare(b.guildId)));
      this.eventRows.set(events);
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : "Failed to load Catherine's data.");
    } finally {
      this.loading.set(false);
    }
  }
}
