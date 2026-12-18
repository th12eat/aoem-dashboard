import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { AllianceHoldings, MapGeometry, MapNodeView, MapRoute, MapView } from '@shared/models/map.model';
import { dimHex } from '@shared/utils/numeric';

interface MapOptions {
  geometry?: MapGeometry;
}

const NEUTRAL = '#d9dde6';
/** Colour for an enemy-cut (severed) edge — broken grey, no owner candy-stripe. */
const SEVERED = '#6b7280';

interface RenderNode {
  id: string;
  cx: number;
  cy: number;
  r: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
  opacity: number;
  siege: boolean;
  occupant: string | null;
  tip: string;
}

/**
 * A rendered route lane. Each owner on a segment gets its OWN lane, offset
 * perpendicular to the segment so two alliances run side-by-side (parallel)
 * instead of overlapping. A pathing lane marches (dashed); a severed lane is
 * broken grey. `siege` flags a red pulse underlay.
 */
interface RenderLane {
  key: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth: number;
  opacity: number;
  pathing: boolean;
  owner: string;
  siege: boolean;
  severed: boolean;
}

/**
 * A head-on collision marker: when two owners traverse the SAME segment toward
 * each other, we drop a ⚠ danger glyph at the midpoint (their lanes converge).
 */
interface RenderClash {
  key: string;
  x: number;
  y: number;
  dim: boolean;
}

/**
 * Interactive KvK map (1.0 MapOverlay) — a raster underlay with an SVG overlay
 * of territory routes + nodes. Reusable across events: all geometry comes from
 * options.geometry, all live ownership/sieges from the bound MapView (the
 * derived single source of truth).
 *
 * Interactions: hover a node/route to highlight that alliance (others dim);
 * click a node to pin the highlight; click a server corner to focus that
 * server; Live vs Plan toggle. Siege nodes/routes pulse red.
 */
@Component({
  selector: 'app-kvk-map',
  imports: [TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './kvk-map.component.html',
  styleUrl: './kvk-map.component.scss',
})
export class KvkMapComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input.required<unknown>();

  private readonly geometry = computed<MapGeometry | null>(
    () => (this.config().options as MapOptions)?.geometry ?? null,
  );

  /** The widget binds to `mapViews: {live, plan}` (two full independent maps).
   * Back-compat: a bare MapView (older binding) is treated as the live view. */
  private readonly views = computed<{ live: MapView; plan: MapView } | null>(() => {
    const d = this.data() as { live?: MapView; plan?: MapView } | MapView | undefined;
    if (!d) return null;
    if ('live' in d && d.live) return { live: d.live, plan: d.plan ?? d.live };
    const single = d as MapView;
    return { live: single, plan: single };
  });
  /** Active view follows the Live/Plan toggle — each is a complete state. */
  private readonly view = computed<MapView | null>(() => {
    const vs = this.views();
    if (!vs) return null;
    return this.mode() === 'plan' ? vs.plan : vs.live;
  });

  readonly mode = signal<'live' | 'plan'>('live');
  /** Highlighted alliance (hover or pinned). */
  readonly hl = signal<string | null>(null);
  readonly pinned = signal(false);
  /** Focused server (click a corner crest). */
  readonly focus = signal<string | null>(null);

  readonly hasMap = computed(() => !!this.geometry() && !!this.view());
  readonly viewBox = computed(() => this.geometry()?.viewBox ?? '0 0 100 100');
  readonly underlay = computed(() => this.geometry()?.underlayAsset ?? '');
  readonly serverBadges = computed(() => this.geometry()?.serverBadges ?? []);
  readonly title = computed(() => this.config().titleKey);

  /** node id → view (for route endpoint lookup). */
  private readonly nodeById = computed(() => {
    const map = new Map<string, MapNodeView>();
    for (const n of this.view()?.nodes ?? []) map.set(n.id, n);
    return map;
  });

  /** alliance tag → holdings (server, flat colour, distinct shade). */
  private readonly holdingOf = computed(() => {
    const m = new Map<string, AllianceHoldings>();
    for (const h of this.view()?.holdings ?? []) m.set(h.tag, h);
    return m;
  });

  private outOfFocus(owner: string): boolean {
    const f = this.focus();
    return !!f && this.holdingOf().get(owner)?.server !== f;
  }
  /**
   * Colour for an owner's nodes/routes. When a server is focused, its alliances
   * break out into distinct shades; otherwise our alliances use their shade and
   * opponents render as their flat server colour (1.0 ownerColor behaviour).
   */
  private colorFor(owner: string): string {
    const h = this.holdingOf().get(owner);
    if (!h) return NEUTRAL;
    const focus = this.focus();
    if (focus && h.server === focus) return h.shade;
    return h.shade; // shades are distinct per alliance; keeps hover legible everywhere
  }

  /**
   * Rendered route lanes. For each segment we collect every owner's route on it
   * and lay them out as PARALLEL lanes (offset perpendicular to the segment), so
   * two alliances never overlap:
   *   • one owner        → a single centred lane
   *   • N owners         → N lanes fanned across the segment width
   *   • pathing          → that lane marches (dashed, animated)
   *   • severed (cut)    → broken grey lane
   * Direction is tracked per owner (which endpoint their path enters from); when
   * two owners traverse a segment toward each other we emit a clash marker
   * (see `clashes`). hl dims lanes whose owner isn't highlighted.
   */
  private readonly segments = computed(() => {
    const v = this.view();
    const nodes = this.nodeById();
    if (!v) return [];
    const routes: MapRoute[] = v.routes.actual;

    interface OwnerLane {
      owner: string;
      pathing: boolean;
      siege: boolean;
      severed: boolean;
      /** +1 if the owner's path goes a→b on this segment, -1 if b→a. */
      dir: number;
    }
    interface Segment {
      a: string;
      b: string;
      lanes: Map<string, OwnerLane>;
    }
    const segs = new Map<string, Segment>();
    for (const r of routes) {
      if (r.noLine || this.outOfFocus(r.owner)) continue;
      const pathing = r.lifecycle === 'pathing' || !!r.building || !!r.partial;
      for (let k = 0; k < r.path.length - 1; k++) {
        const ak = r.path[k];
        const bk = r.path[k + 1];
        if (!nodes.get(ak) || !nodes.get(bk)) continue;
        // Canonical segment key (order-independent) + the owner's traversal dir.
        const forward = ak < bk;
        const a = forward ? ak : bk;
        const b = forward ? bk : ak;
        const key = `${a}|${b}`;
        const seg = segs.get(key) ?? { a, b, lanes: new Map<string, OwnerLane>() };
        const lane = seg.lanes.get(r.owner) ?? {
          owner: r.owner,
          pathing: false,
          siege: false,
          severed: false,
          dir: 0,
        };
        lane.pathing = lane.pathing || pathing;
        lane.siege = lane.siege || !!r.siege;
        lane.severed = lane.severed || !!r.severed;
        lane.dir = forward ? 1 : -1;
        seg.lanes.set(r.owner, lane);
        segs.set(key, seg);
      }
    }
    return [...segs.values()];
  });

  readonly lines = computed<RenderLane[]>(() => {
    const nodes = this.nodeById();
    const hl = this.hl();
    const out: RenderLane[] = [];
    const LANE_GAP = 1.0; // perpendicular spacing between parallel lanes
    for (const seg of this.segments()) {
      const a = nodes.get(seg.a)!;
      const b = nodes.get(seg.b)!;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      // Unit perpendicular to the segment, to push lanes sideways.
      const px = -dy / len;
      const py = dx / len;
      const owners = [...seg.lanes.values()];
      owners.forEach((lane, i) => {
        // Fan lanes symmetrically around the segment centre line.
        const off = (i - (owners.length - 1) / 2) * LANE_GAP;
        const dim = hl != null && lane.owner !== hl;
        out.push({
          key: `${seg.a}|${seg.b}|${lane.owner}`,
          x1: a.x + px * off,
          y1: a.y + py * off,
          x2: b.x + px * off,
          y2: b.y + py * off,
          color: lane.severed ? SEVERED : this.colorFor(lane.owner),
          strokeWidth: hl && lane.owner === hl ? 0.9 : 0.6,
          opacity: lane.severed ? 0.55 : dim ? 0.15 : 0.95,
          pathing: lane.pathing && !lane.severed,
          owner: lane.owner,
          siege: lane.siege && !dim && !lane.severed,
          severed: lane.severed,
        });
      });
    }
    return out;
  });

  /** Head-on clash markers: a ⚠ at a segment midpoint when two owners traverse
   * it toward each other (opposite dir) and neither lane is severed. */
  readonly clashes = computed<RenderClash[]>(() => {
    const nodes = this.nodeById();
    const hl = this.hl();
    const out: RenderClash[] = [];
    for (const seg of this.segments()) {
      const lanes = [...seg.lanes.values()].filter(l => !l.severed);
      if (lanes.length < 2) continue;
      const dirs = new Set(lanes.map(l => l.dir));
      if (!(dirs.has(1) && dirs.has(-1))) continue; // need opposing directions
      const a = nodes.get(seg.a)!;
      const b = nodes.get(seg.b)!;
      const dim = hl != null && !lanes.some(l => l.owner === hl);
      out.push({ key: `${seg.a}|${seg.b}`, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dim });
    }
    return out;
  });

  /** Rendered strongholds (SH/SSH) as diamonds tucked UNDER the node dot and
   * centred on the anchor. Several diamonds sharing an anchor fan out in a row so
   * stacked strongholds are all visible. Dimmed when a highlight excludes owner. */
  readonly strongholds = computed(() => {
    const v = this.view();
    const hl = this.hl();
    if (!v) return [];
    const GAP = 1.9; // horizontal spacing between fanned diamonds (SVG units)
    const DROP = 1.55; // how far below the node centre the diamond sits
    return v.strongholds
      .filter(s => !this.outOfFocus(s.owner))
      .map(s => {
        // Centre the fan: offset each diamond left/right of the anchor so the
        // group is symmetric under the dot.
        const spread = (s.stackIndex - (s.stackCount - 1) / 2) * GAP;
        return {
          owner: s.owner,
          kind: s.kind,
          cx: s.x + spread,
          cy: s.y + DROP,
          color: s.color,
          siege: s.siege,
          fade: !!hl && s.owner !== hl,
        };
      });
  });

  /** Rendered nodes — each view (live/plan) is a full state with its own
   * occupancy. Plan omits live-siege pulses but otherwise renders identically. */
  readonly renderNodes = computed<RenderNode[]>(() => {
    const v = this.view();
    if (!v) return [];
    const hl = this.hl();
    const focus = this.focus();
    const plan = this.mode() === 'plan';
    return v.nodes
      .filter(n => n.type !== 'anchor')
      .map(n => {
        const occ = n.occupant && !this.outOfFocus(n.occupant) ? n.occupant : null;
        let fill: string;
        if (occ) fill = n.connected ? this.colorFor(occ) : dimHex(this.colorFor(occ), 0.42);
        else fill = n.active ? NEUTRAL : dimHex(NEUTRAL, 0.42);
        const fade = occ ? !!hl && occ !== hl : (!!hl && !focus) || this.outOfFocusNode(n);
        const siege = !plan && n.siege;
        const status = n.occupant
          ? `${n.occupant}${n.connected ? ' · connected' : ' · disconnected (no buff)'}`
          : n.active
            ? 'unoccupied'
            : 'inactive (not yet capturable)';
        return {
          id: n.id,
          cx: n.x,
          cy: n.y,
          r: n.type === 'aaru' ? 1.6 : 1.0,
          fill,
          stroke: siege ? '#ef4444' : '#0a0c14',
          strokeWidth: 0.3,
          opacity: fade ? 0.18 : 1,
          siege,
          occupant: occ,
          tip: `${n.label}${n.buff ? ' — ' + n.buff : ''} · ${status}${siege ? ' · UNDER SIEGE' : ''}`,
        };
      });
  });

  private outOfFocusNode(n: MapNodeView): boolean {
    return !!n.occupant && this.outOfFocus(n.occupant);
  }

  // ── legend ─────────────────────────────────────────────────────────────
  private readonly holdings = computed(() => this.view()?.holdings ?? []);
  readonly ourServer = computed(() => this.view()?.ourServer ?? '');

  /** Our alliances with their distinct shade, for the colour key. */
  readonly ourKey = computed(() =>
    this.holdings()
      .filter(h => h.server === this.ourServer())
      .map(h => ({ tag: h.tag, color: h.shade })),
  );
  /** Opponent servers (flat colour) — click to focus. */
  readonly serverKey = computed(() => {
    const ours = this.ourServer();
    const seen = new Set<string>();
    const out: { server: string; label: string; color: string }[] = [];
    for (const h of this.holdings()) {
      if (h.server === ours || !h.server || seen.has(h.server)) continue;
      seen.add(h.server);
      out.push({ server: h.server, label: h.server.replace('Era ', ''), color: h.color });
    }
    return out;
  });
  /** When a server is focused, its alliances broken out into shades + reset. */
  readonly focusKey = computed(() => {
    const f = this.focus();
    if (!f) return null;
    const alliances = this.holdings()
      .filter(h => h.server === f)
      .map(h => ({ tag: h.tag, color: h.shade }));
    return { server: f, color: this.holdings().find(h => h.server === f)?.color ?? NEUTRAL, alliances };
  });

  // ── interactions ─────────────────────────────────────────────────────────
  hoverOwner(owner: string | null): void {
    if (!this.pinned()) this.hl.set(owner);
  }
  clickNode(occupant: string | null): void {
    if (!occupant) return;
    if (this.pinned() && this.hl() === occupant) {
      this.pinned.set(false);
      this.hl.set(null);
    } else {
      this.pinned.set(true);
      this.hl.set(occupant);
    }
  }
  clickBadge(server: string): void {
    this.focus.set(this.focus() === server ? null : server);
  }
  setMode(m: 'live' | 'plan'): void {
    this.mode.set(m);
    if (m === 'plan') this.focus.set(null);
  }

  // ── zoom + pan ─────────────────────────────────────────────────────────────
  // CSS-transform zoom on the .map-view wrapper (img + svg scale together).
  // Pointer-drag pans; wheel/pinch zooms toward the cursor. Clamped 1×–5×.
  readonly zoom = signal(1);
  readonly panX = signal(0);
  readonly panY = signal(0);
  readonly transform = computed(() => `translate(${this.panX()}px, ${this.panY()}px) scale(${this.zoom()})`);

  private panning = false;
  private lastX = 0;
  private lastY = 0;
  // active touch points for pinch
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;

  private clampPan(): void {
    // keep the scaled content from drifting too far off-box
    const z = this.zoom();
    const limit = 300 * (z - 1);
    this.panX.set(Math.max(-limit, Math.min(limit, this.panX())));
    this.panY.set(Math.max(-limit, Math.min(limit, this.panY())));
  }
  private setZoom(next: number): void {
    this.zoom.set(Math.max(1, Math.min(5, next)));
    if (this.zoom() === 1) {
      this.panX.set(0);
      this.panY.set(0);
    } else {
      this.clampPan();
    }
  }

  onWheel(e: WheelEvent): void {
    e.preventDefault();
    this.setZoom(this.zoom() * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
  }
  onPanStart(e: PointerEvent): void {
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    } else if (this.zoom() > 1) {
      this.panning = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    }
  }
  onPanMove(e: PointerEvent): void {
    if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (this.pinchDist) this.setZoom(this.zoom() * (d / this.pinchDist));
      this.pinchDist = d;
      return;
    }
    if (!this.panning) return;
    this.panX.update(v => v + (e.clientX - this.lastX));
    this.panY.update(v => v + (e.clientY - this.lastY));
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.clampPan();
  }
  onPanEnd(e: PointerEvent): void {
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this.pinchDist = 0;
    if (this.pointers.size === 0) this.panning = false;
  }
  resetZoom(): void {
    this.setZoom(1);
  }
}
