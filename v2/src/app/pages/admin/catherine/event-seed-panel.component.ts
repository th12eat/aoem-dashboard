import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { CatherineStore } from '@core/catherine/catherine.store';
import { SEED_ITEMS, buildSeedRecord, type SeedItem } from '@core/catherine/event-seed';
import type { PresetChoice } from '@core/catherine/event-presets';

/** Payload for the "set up" path — the KvK preset the editor should pre-fill with. */
export interface SeedSetupRequest {
  preset: PresetChoice;
}

/**
 * "Seed events" panel — the dashboard port of v1's managed-command catalog. Lists
 * every known AoEM event so an admin can populate the server's calendar in one
 * click instead of hand-entering each recurring event:
 *   • instant items (weeklies, n-week windows) → writes a live record (and, for
 *     rotating series, a rotation anchor in config) immediately, then it cycles
 *     forward on its own via the bot's rollover.
 *   • setup items (KvKs) → emits (setup) so the parent opens the editor pre-filled
 *     (they need a start date we can't guess).
 * Re-seedable: already-present ids are shown as "on calendar" and re-adding simply
 * re-materialises the next occurrence (idempotent upsert on the same id).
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
          The known AoEM calendar. Add the recurring events once — they then cycle forward automatically. Already on the
          calendar are marked; adding again just refreshes to the next occurrence.
        </p>
      </div>

      <h4 class="sp-grp">Recurring — add instantly</h4>
      <div class="sp-grid">
        @for (it of instantItems(); track it.id) {
          <div class="sp-item" [class.seeded]="isSeeded(it)">
            <div class="sp-item-main">
              <span class="sp-name">{{ it.name }}</span>
              <span class="sp-cadence">{{ it.cadence }}</span>
              @if (it.note) {
                <span class="sp-note">{{ it.note }}</span>
              }
            </div>
            <button type="button" class="sp-add" [disabled]="busyId() === it.id" (click)="addInstant(it)">
              {{ isSeeded(it) ? 'Re-seed' : '+ Add' }}
            </button>
          </div>
        }
      </div>

      <h4 class="sp-grp">KvK — needs a start date</h4>
      <div class="sp-grid">
        @for (it of setupItems(); track it.id) {
          <div class="sp-item" [class.seeded]="isSeeded(it)">
            <div class="sp-item-main">
              <span class="sp-name">{{ it.name }}</span>
              <span class="sp-cadence">{{ it.cadence }}</span>
            </div>
            <button type="button" class="sp-setup" (click)="requestSetup(it)">
              {{ isSeeded(it) ? 'Add again →' : 'Set up →' }}
            </button>
          </div>
        }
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
      .sp-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
        gap: 8px;
      }
      .sp-item {
        display: flex;
        align-items: center;
        gap: 10px;
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 10px 12px;
      }
      .sp-item.seeded {
        opacity: 0.68;
        border-style: dashed;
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
      .sp-note {
        font-size: var(--fs-micro);
        color: var(--text-muted);
        font-style: italic;
      }
      .sp-add,
      .sp-setup {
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
      .sp-msg {
        margin: 12px 0 0;
        color: #22c55e;
      }
      .sp-msg.err {
        color: var(--accent-red);
      }
    `,
  ],
})
export class EventSeedPanelComponent {
  private readonly store = inject(CatherineStore);

  readonly guildId = input.required<string>();
  /** Ids already on the calendar for this guild — to mark seeded items. */
  readonly seededIds = input<readonly string[]>([]);
  /** Today's UTC date (YYYY-MM-DD), passed in so this stays pure/SSR-safe. */
  readonly todayISO = input.required<string>();

  /** A series/n-week item was added — parent should refresh the event list. */
  readonly seeded = output<void>();
  /** A KvK item needs setup — parent should open the editor with this preset. */
  readonly setup = output<SeedSetupRequest>();

  protected readonly busyId = signal<string | null>(null);
  protected readonly msg = signal<string | null>(null);
  protected readonly err = signal(false);

  protected readonly instantItems = computed(() => SEED_ITEMS.filter(i => i.readiness === 'instant'));
  protected readonly setupItems = computed(() => SEED_ITEMS.filter(i => i.readiness === 'setup'));

  protected isSeeded(it: SeedItem): boolean {
    return this.seededIds().includes(it.id);
  }

  protected async addInstant(it: SeedItem): Promise<void> {
    const result = buildSeedRecord(it, this.guildId(), this.todayISO());
    if (!result) {
      this.requestSetup(it); // not instant-buildable → route to editor
      return;
    }
    this.busyId.set(it.id);
    this.msg.set(null);
    this.err.set(false);
    try {
      await this.store.saveEvent(this.guildId(), result.event);
      if (result.rotationAnchor) {
        await this.store.mergeRotationAnchors(this.guildId(), {
          [result.rotationAnchor.name]: { date: result.rotationAnchor.date, idx: result.rotationAnchor.idx },
        });
      }
      this.msg.set(`Added "${it.name}" to the calendar.`);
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
