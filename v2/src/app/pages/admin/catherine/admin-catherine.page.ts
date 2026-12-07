import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SupabaseService } from '@core/services/supabase.service';

interface GuildRow {
  guildId: string;
  doc: Record<string, unknown>;
}
interface EventRow {
  guildId: string;
  id: string;
  doc: Record<string, unknown>;
}

/**
 * Catherine (super_admin) — the dashboard liaison for the Discord bot. Reads the
 * shared Supabase tables (catherine_guild_config / catherine_events) the bot
 * uses, so this is where the bot's data is seeded and edited now that Catherine
 * runs on DATA_SOURCE=supabase. RLS gates these tables to super_admin.
 *
 * FIRST CUT: surfaces the current guild config + scheduled events (read-only),
 * with a clear empty state for a fresh install. Full config/event editor forms
 * are the next step — this establishes the page, the live read, and the
 * seeding entry point.
 */
@Component({
  selector: 'app-admin-catherine',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag"><a class="ac-back" routerLink="/admin">← Admin</a> · Catherine</div>
      <h1 class="kvk-title">CATHERINE</h1>
      <div class="kvk-subtitle">The Discord bot — guild config &amp; scheduled events</div>
    </header>

    <main class="ac">
      @if (loading()) {
        <p class="ac-muted">Loading Catherine's data…</p>
      } @else if (error()) {
        <p class="ac-err">{{ error() }}</p>
        <p class="ac-muted">
          If this says the table doesn't exist, run <code>catherine/supabase/01-catherine-tables.sql</code> in Supabase.
        </p>
      } @else {
        <section class="ac-card">
          <h3>Guild configuration</h3>
          @if (guilds().length === 0) {
            <p class="ac-empty">
              🪄 No guild configured yet. Catherine does nothing until a guild has a board channel set.
              Guild-config and event editors land here next; for now, seed a guild via the bot's local admin
              or the seed script.
            </p>
          } @else {
            @for (g of guilds(); track g.guildId) {
              <div class="ac-guild">
                <div class="ac-guild-h">
                  <span class="ac-guild-id">Guild {{ g.guildId }}</span>
                  <span class="ac-pill" [class.ok]="hasBoard(g)">
                    {{ hasBoard(g) ? 'board set' : 'no board channel' }}
                  </span>
                </div>
                <dl class="ac-kv">
                  <dt>Board channel</dt>
                  <dd>{{ str(g.doc['board_channel_id']) || '—' }}</dd>
                  <dt>Member role</dt>
                  <dd>{{ str(g.doc['server_member_role_id']) || '—' }}</dd>
                  <dt>Alliances</dt>
                  <dd>{{ allianceKeys(g) || '—' }}</dd>
                </dl>
              </div>
            }
          }
        </section>

        <section class="ac-card">
          <h3>Scheduled events <span class="ac-count">{{ events().length }}</span></h3>
          @if (events().length === 0) {
            <p class="ac-empty">No events yet.</p>
          } @else {
            <table class="ac-tbl">
              <thead>
                <tr><th>Name</th><th>Scope</th><th>Schedule</th></tr>
              </thead>
              <tbody>
                @for (e of events(); track e.id) {
                  <tr>
                    <td>{{ str(e.doc['name']) }}</td>
                    <td class="ac-scope">{{ str(e.doc['scope']) }}</td>
                    <td class="ac-sched">{{ scheduleType(e) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </section>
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
      .ac-card h3 {
        margin: 0 0 12px;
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
      .ac-guild {
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 12px;
      }
      .ac-guild-h {
        display: flex;
        align-items: center;
        justify-content: space-between;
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
      .ac-scope,
      .ac-sched {
        color: var(--text-secondary);
      }
    `,
  ],
})
export class AdminCatherinePage {
  private readonly supabase = inject(SupabaseService);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly guilds = signal<GuildRow[]>([]);
  private readonly eventRows = signal<EventRow[]>([]);
  protected readonly events = computed(() =>
    [...this.eventRows()].sort((a, b) => str(a.doc['name']).localeCompare(str(b.doc['name']))),
  );

  constructor() {
    void this.load();
  }

  protected str = str;
  protected hasBoard(g: GuildRow): boolean {
    return !!g.doc['board_channel_id'];
  }
  protected allianceKeys(g: GuildRow): string {
    const a = g.doc['alliances'];
    return a && typeof a === 'object' ? Object.keys(a).join(', ') : '';
  }
  protected scheduleType(e: EventRow): string {
    const s = e.doc['schedule'];
    return s && typeof s === 'object' ? String((s as { type?: unknown }).type ?? '—') : '—';
  }

  private async load(): Promise<void> {
    try {
      const { data: cfgs, error: cfgErr } = await this.supabase.from('catherine_guild_config').select('guild_id, doc');
      if (cfgErr) throw new Error(cfgErr.message);
      this.guilds.set(
        ((cfgs ?? []) as { guild_id: string; doc: Record<string, unknown> }[]).map(r => ({
          guildId: r.guild_id,
          doc: r.doc ?? {},
        })),
      );

      const { data: evs, error: evErr } = await this.supabase.from('catherine_events').select('guild_id, id, doc');
      if (evErr) throw new Error(evErr.message);
      this.eventRows.set(
        ((evs ?? []) as { guild_id: string; id: string; doc: Record<string, unknown> }[]).map(r => ({
          guildId: r.guild_id,
          id: r.id,
          doc: r.doc ?? {},
        })),
      );
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : "Failed to load Catherine's data.");
    } finally {
      this.loading.set(false);
    }
  }
}

/** Null-safe string coercion, shared by the template + the sort comparator. */
function str(v: unknown): string {
  return v == null ? '' : String(v);
}
