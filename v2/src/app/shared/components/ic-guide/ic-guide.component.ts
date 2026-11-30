import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { EventData, EventMeta } from '@shared/models/event-data.model';
import { invasionAllianceColor, type InvasionSide } from '@shared/models/invasion-plan.model';
import { IMPERIAL_CITY_GEOMETRY as GEO } from '../../../configs/imperial-city.geo';

interface TowerRow {
  tag: string;
  color: string;
  tower: string; // label, e.g. "Sword (N)"
}
interface SiegeRow {
  tag: string;
  color: string;
  trebs: number;
  rams: number;
  esc: number;
}

/** Tower node id → short "Name (compass)" label, from the geometry. */
const TOWER_LABEL: Record<string, string> = Object.fromEntries(
  GEO.nodes.filter(n => n.kind === 'tower').map(n => [n.id, `${n.label.replace(' Sacred Tower', '')} (${n.compass})`]),
);

/**
 * TME "PvE Guide" tab content (1:1 with v1.0's Map-tab reference sections, minus
 * the interactive map which lives in the Daily Plan's Invasion tab):
 *   • Tower Assignments — our alliances → assigned Sacred Tower, with a
 *     side-flipped priority warning (defense concedes Pike W; offense treats
 *     Arrow E as low priority).
 *   • War Machines — the fixed per-alliance siege kit (12 Trebs / 3 Rams /
 *     3 Escalades), dimmed with a "defense only" warning when we're attacking.
 *   • IC Hold Rules — the win-condition rules, verbatim.
 *
 * Binds the whole EventData (no `bind`): reads our alliances (Event Setup) +
 * the invasion plan's tower assignments + the resolved attack/defense side.
 */
@Component({
  selector: 'app-ic-guide',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Tower Assignments -->
    <section class="icg-card">
      <h3 class="icg-title">Tower Assignments</h3>
      @if (towerRows().length) {
        @for (r of towerRows(); track r.tag) {
          <div class="icg-row">
            <span class="icg-tag" [style.color]="r.color">{{ r.tag }}</span>
            <span class="icg-tower">🗼 {{ r.tower }}</span>
          </div>
        }
      } @else {
        <p class="icg-empty">No alliances set yet — add them on the event's data editor (Event setup), then assign towers in the Invasion plan.</p>
      }
      <p class="icg-warn">⚠️ {{ side() === 'defend' ? towerWarnDef : towerWarnOff }}</p>
    </section>

    <!-- War Machines -->
    <section class="icg-card" [class.dim]="side() !== 'defend'">
      <h3 class="icg-title" [class.muted]="side() !== 'defend'">War Machines (Per Alliance)</h3>
      @if (side() !== 'defend') {
        <p class="icg-warn center">⚠️ {{ siegeWarn }}</p>
      }
      <div class="icg-siege">
        <div class="icg-sh"></div>
        <div class="icg-sh">Trebs (12)</div>
        <div class="icg-sh">Rams (3)</div>
        <div class="icg-sh">Esc (3)</div>
        @for (r of siegeRows(); track r.tag) {
          <span class="icg-tag" [style.color]="r.color">{{ r.tag }}</span>
          <span class="icg-sv">{{ r.trebs }}</span>
          <span class="icg-sv">{{ r.rams }}</span>
          <span class="icg-sv">{{ r.esc }}</span>
        }
      </div>
      <p class="icg-note">{{ siegeDesc }}</p>
      <p class="icg-note muted">{{ siegeStats }}</p>
      @if (side() === 'defend') {
        <p class="icg-warn">⚠️ {{ siegeWarn }}</p>
      }
    </section>

    <!-- IC Hold Rules -->
    <section class="icg-card">
      <h3 class="icg-title">IC Hold Rules</h3>
      <ul class="icg-rules">
        <li>{{ icRule1 }}</li>
        <li>{{ icRule2 }}</li>
        <li>{{ icRule3 }}</li>
      </ul>
    </section>
  `,
  styleUrl: './ic-guide.component.scss',
})
export class IcGuideComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input.required<unknown>();

  // ── verbatim v1.0 strings ──────────────────────────────────────────────────
  readonly towerWarnDef = 'Pikeman (W) likely conceded — WC1 attempts if Swordsman secured.';
  readonly towerWarnOff = 'Archer Tower (E) is low priority — contest only if opportunity arises.';
  readonly siegeWarn = '4hr build time — once spent, gone. Siege only on DEFENSE.';
  readonly siegeDesc =
    'Trebuchets & rams on gates first. After gates fall, remaining siege hunts enemy Krakens (whale citadels). Escalades spread as jump points between gate and IC.';
  readonly siegeStats = 'Rams: ~500 dmg/2s (infinite) · Trebs: ~2,500 dmg/3s (50 shots) · Citadel HP: ~1.25M';
  readonly icRule1 = '4-hour IC contest window after gates fall';
  readonly icRule2 = 'Win by: holding IC longest over 4hrs OR holding 1 consecutive hour';
  readonly icRule3 = 'After 4hrs, map reverts to open PvP for 2 more hours before event ends';

  private readonly eventData = computed<EventData | null>(() => {
    const d = this.data() as EventData | undefined;
    return d && typeof d === 'object' && 'meta' in d ? d : null;
  });
  private readonly meta = computed<EventMeta | undefined>(() => this.eventData()?.meta);

  /** Our alliances with their index-assigned marker colour (legend parity). */
  private readonly ourAlliances = computed(() => (this.meta()?.ourAlliances ?? []).map((tag, i) => ({ tag, color: invasionAllianceColor(i) })));

  /** Resolved side — explicit plan override, else the prep leader attacks. */
  readonly side = computed<InvasionSide>(() => {
    const plan = this.eventData()?.invasionPlan;
    if (plan?.side) return plan.side;
    const m = this.meta();
    return m?.prepStarted && (m?.prepOursTotal ?? 0) < (m?.prepOppTotal ?? 0) ? 'defend' : 'attack';
  });

  readonly towerRows = computed<TowerRow[]>(() => {
    const assigns = this.eventData()?.invasionPlan?.towers ?? [];
    return this.ourAlliances().map(a => {
      // An alliance may hold several towers — join their labels (kept in the
      // geometry's N→E→S→W node order for a stable read).
      const labels = GEO.nodes
        .filter(n => n.kind === 'tower' && assigns.some(t => t.tag === a.tag && t.tower === n.id))
        .map(n => TOWER_LABEL[n.id]);
      return { tag: a.tag, color: a.color, tower: labels.length ? labels.join(' / ') : '—' };
    });
  });

  /** Fixed 12/3/3 per alliance (v1.0). */
  readonly siegeRows = computed<SiegeRow[]>(() => this.ourAlliances().map(a => ({ tag: a.tag, color: a.color, trebs: 12, rams: 3, esc: 3 })));
}
