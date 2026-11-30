import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { EventData, InvasionPhase } from '@shared/models/event-data.model';
import { beheStats } from '@shared/models/behemoth-blessings';

/** Citadel clusters + markers, extracted verbatim from v1.0's battlefield SVG.
 * Positions are fixed; only their colours/labels swap between the two views. */
const ENEMY_CITADELS: [number, number][] = [
  [694, 158], [314, 132], [275, 37], [403, 134], [724, 210], [688, 324], [301, 75], [229, 78], [563, 141],
  [552, 186], [633, 235], [735, 334], [603, 270], [448, 40], [689, 275], [632, 113], [675, 190], [543, 352],
  [520, 133], [685, 567], [668, 116], [543, 294], [329, 106], [649, 56], [597, 323],
];
const HOME_CITADELS: [number, number][] = [
  [115, 348], [91, 386], [111, 215], [148, 506], [137, 433], [624, 568], [106, 61], [25, 381], [51, 245],
  [186, 568], [544, 509], [102, 105], [176, 474], [56, 445], [32, 216], [182, 122],
];
/** Home cities taking Behemoth damage (orange; dashed outer ring). */
const HOME_UNDER_FIRE: [number, number][] = [
  [180, 264], [254, 513], [184, 177], [444, 517], [296, 517], [194, 375], [356, 506], [214, 282], [124, 248],
];
/** Portal diamonds: two enemy-side (top), two home-side (bottom). */
const ENEMY_PORTALS: [number, number][] = [[380, 155], [525, 300]];
const HOME_PORTALS: [number, number][] = [[380, 445], [235, 300]];

const BLUE = '#5b8def';
const RED = '#c43d3d';

/**
 * Behemoth battlefield map — a 1:1 port of v1.0's two-server invasion diagram.
 * The invading Behemoth sits centre with its HP (from the invader's Bloodline
 * Blessings) and 3× Undying Force. Home citadels rally it down (solid); visiting
 * citadels counter-rally (dashed) to keep it scoring. A toggle flips between:
 *   • #008 (our server) — the DEFENSE window: #077's Behemoth invades us.
 *   • #077 (enemy server) — the ATTACK window: our Behemoth invades them.
 * The geometry is identical across views; only the home/away colours + labels
 * swap. Below the map, each view shows its invasion coord/date/time (from
 * atkDef) and a live-only spawn screenshot slot. Binds the whole EventData.
 */
@Component({
  selector: 'app-behemoth-battlefield',
  imports: [TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bf-toggle" role="tablist" aria-label="Choose battlefield">
      <button type="button" role="tab" class="bf-btn us" [class.active]="view() === '008'" [attr.aria-selected]="view() === '008'" (click)="view.set('008')">
        <span>Behemoth on {{ ourTag() }}</span>
        <span class="bf-sub">our server</span>
      </button>
      <button type="button" role="tab" class="bf-btn them" [class.active]="view() === '087'" [attr.aria-selected]="view() === '087'" (click)="view.set('087')">
        <span>Behemoth on {{ oppTag() }}</span>
        <span class="bf-sub">enemy server</span>
      </button>
    </div>

    <div class="bf-box">
      <svg viewBox="0 0 760 600" xmlns="http://www.w3.org/2000/svg" class="bf-svg">
        <defs>
          <marker id="bf-rally" markerWidth="11" markerHeight="11" refX="7" refY="3.2" orient="auto">
            <polygon points="0,0 9,3.2 0,6.4" [attr.fill]="homeColor()" />
          </marker>
          <marker id="bf-counter" markerWidth="11" markerHeight="11" refX="7" refY="3.2" orient="auto">
            <polygon points="0,0 9,3.2 0,6.4" [attr.fill]="awayColor()" />
          </marker>
        </defs>
        <rect x="0" y="0" width="760" height="600" fill="#0d0f18" rx="12" />
        <line x1="40" y1="-40" x2="720" y2="640" stroke="rgba(255,255,255,0.07)" stroke-width="2" stroke-dasharray="6,8" />
        <!-- corner labels -->
        <text x="740" y="34" text-anchor="end" class="bf-lbl" [attr.fill]="awayColorFaint()">{{ awayCitLabel() }}</text>
        <text x="20" y="582" text-anchor="start" class="bf-lbl" [attr.fill]="homeColorFaint()">{{ homeCitLabel() }}</text>
        <!-- teleport zone -->
        <rect x="235" y="155" width="290" height="290" fill="rgba(var(--kvk-accent-rgb),0.04)" stroke="rgba(var(--kvk-accent-rgb),0.35)" stroke-width="1.5" stroke-dasharray="5,5" rx="8" />
        <text x="380" y="173" text-anchor="middle" font-size="10.5" letter-spacing="1" fill="rgba(var(--kvk-accent-rgb),0.5)" class="bf-ui">TELEPORT ZONE — no citadels</text>
        <!-- enemy (away) citadels -->
        @for (c of enemyCitadels; track $index) {
          <circle [attr.cx]="c[0]" [attr.cy]="c[1]" r="6" [attr.fill]="awayFill()" [attr.stroke]="awayColor()" stroke-width="1.2" />
        }
        <!-- home citadels -->
        @for (c of homeCitadels; track $index) {
          <circle [attr.cx]="c[0]" [attr.cy]="c[1]" r="6" [attr.fill]="homeFill()" [attr.stroke]="homeColor()" stroke-width="1.2" />
        }
        <!-- home cities under fire (orange) -->
        @for (c of underFire; track $index) {
          <circle [attr.cx]="c[0]" [attr.cy]="c[1]" r="12" fill="none" stroke="#e8944a" stroke-width="1.2" stroke-dasharray="2,2" opacity="0.7" />
          <circle [attr.cx]="c[0]" [attr.cy]="c[1]" r="7" fill="rgba(232,148,74,0.9)" stroke="#e8944a" stroke-width="1.2" />
        }
        <!-- portals -->
        @for (p of enemyPortals; track $index) {
          <g>
            <rect [attr.x]="p[0] - 13" [attr.y]="p[1] - 13" width="26" height="26" rx="6" [attr.transform]="'rotate(45 ' + p[0] + ' ' + p[1] + ')'" fill="rgba(13,15,24,0.9)" [attr.stroke]="awayColor()" stroke-width="2" />
            <circle [attr.cx]="p[0]" [attr.cy]="p[1]" r="4" [attr.fill]="awayColor()" />
          </g>
        }
        @for (p of homePortals; track $index) {
          <g>
            <rect [attr.x]="p[0] - 13" [attr.y]="p[1] - 13" width="26" height="26" rx="6" [attr.transform]="'rotate(45 ' + p[0] + ' ' + p[1] + ')'" fill="rgba(13,15,24,0.9)" [attr.stroke]="homeColor()" stroke-width="2" />
            <circle [attr.cx]="p[0]" [attr.cy]="p[1]" r="4" [attr.fill]="homeColor()" />
          </g>
        }
        <!-- Behemoth -->
        <circle cx="380" cy="300" r="34" fill="rgba(var(--kvk-accent-rgb),0.12)" stroke="rgba(var(--kvk-accent-rgb),0.55)" stroke-width="2" />
        <text x="380" y="313" text-anchor="middle" font-size="38">🐘</text>
        <text x="380" y="244" text-anchor="middle" font-size="15" letter-spacing="1.5" fill="#8a2d54" class="bf-disp">BEHEMOTH</text>
        <text x="380" y="352" text-anchor="middle" font-size="15" font-weight="700" fill="#8a2d54" class="bf-ui">{{ invaderHp() }}</text>
        <g font-size="12.5" font-weight="700" class="bf-ui">
          <text x="380" y="371" text-anchor="middle" fill="#8a2d54">Undying Force</text>
          <path d="M346 380 l5 -2 5 2 v4 q0 4 -5 6 q-5 -2 -5 -6 z" fill="rgba(var(--kvk-accent-rgb),0.85)" stroke="#8a2d54" stroke-width="0.8" />
          <path d="M369 380 l5 -2 5 2 v4 q0 4 -5 6 q-5 -2 -5 -6 z" fill="rgba(var(--kvk-accent-rgb),0.85)" stroke="#8a2d54" stroke-width="0.8" />
          <path d="M392 380 l5 -2 5 2 v4 q0 4 -5 6 q-5 -2 -5 -6 z" fill="rgba(var(--kvk-accent-rgb),0.85)" stroke="#8a2d54" stroke-width="0.8" />
          <text x="409" y="389" text-anchor="start" fill="#8a2d54">3×</text>
        </g>
        <!-- rally (home, solid) + counter-rally (away, dashed) -->
        <line x1="194" y1="375" x2="341" y2="316" [attr.stroke]="homeColor()" stroke-width="3" marker-end="url(#bf-rally)" />
        <text x="268" y="362" text-anchor="middle" font-size="13" font-weight="700" [attr.fill]="homeColor()" class="bf-ui">RALLY</text>
        <line x1="403" y1="134" x2="337" y2="329" [attr.stroke]="awayColor()" stroke-width="2.5" stroke-dasharray="6,4" marker-end="url(#bf-counter)" />
        <text x="384" y="224" text-anchor="middle" font-size="13" font-weight="700" [attr.fill]="awayColor()" class="bf-ui">COUNTER-RALLY</text>
        <text x="190" y="409" text-anchor="middle" font-size="11" fill="#e8944a" class="bf-ui">⚠ any {{ homeIsUs() ? 'of our' : 'of their' }} cities can be hit (infinite range)</text>
      </svg>
    </div>

    <div class="bf-legend">
      <span class="bf-slot"><b [style.color]="homeColor()">■</b> {{ homeCitLabel() }} · portals ◆</span>
      <span class="bf-slot"><b [style.color]="awayColor()">■</b> {{ awayCitLabel() }} · portals ◆</span>
      <span class="bf-slot"><b style="color:#e8944a">■</b> Taking Behemoth damage</span>
    </div>

    <!-- invasion facts + live-only spawn screenshot -->
    <div class="bf-spawn">
      <h4>{{ spawnHead() }}</h4>
      @if (phase(); as p) {
        <div class="bf-facts">
          @if (p.coord) { <span><b>Coord</b> {{ p.coord }}</span> }
          @if (p.date) { <span><b>Date</b> {{ p.date }}</span> }
          @if (p.time) { <span><b>Window</b> {{ p.time }}</span> }
        </div>
        @if (p.screenshot) {
          <img class="bf-shot" [src]="p.screenshot" alt="Spawn point screenshot" loading="lazy" />
        } @else {
          <div class="bf-pending">📸 <strong>Spawn screenshot pending</strong><br />{{ pendingNote() }}</div>
        }
      } @else {
        <div class="bf-pending">
          📍 <strong>Invasion point pending</strong><br />Coordinate is chosen during Beast Taming; it posts here once set.
        </div>
      }
    </div>
  `,
  styleUrl: './behemoth-battlefield.component.scss',
})
export class BehemothBattlefieldComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input.required<unknown>();

  /** '008' = our server is home (defense); '087' = enemy server is home (attack). */
  readonly view = signal<'008' | '087'>('008');

  readonly enemyCitadels = ENEMY_CITADELS;
  readonly homeCitadels = HOME_CITADELS;
  readonly underFire = HOME_UNDER_FIRE;
  readonly enemyPortals = ENEMY_PORTALS;
  readonly homePortals = HOME_PORTALS;

  private readonly ev = computed<EventData | null>(() => {
    const d = this.data() as EventData | undefined;
    return d && typeof d === 'object' && 'meta' in d ? d : null;
  });

  readonly ourTag = computed(() => (this.config().options as { ourTag?: string })?.ourTag ?? '#008');
  readonly oppTag = computed(() => (this.config().options as { oppTag?: string })?.oppTag ?? '#077');

  /** In the #008 view OUR server is home. */
  readonly homeIsUs = computed(() => this.view() === '008');
  readonly homeColor = computed(() => (this.homeIsUs() ? BLUE : RED));
  readonly awayColor = computed(() => (this.homeIsUs() ? RED : BLUE));
  readonly homeFill = computed(() => (this.homeIsUs() ? 'rgba(91,141,239,0.5)' : 'rgba(196,61,61,0.5)'));
  readonly awayFill = computed(() => (this.homeIsUs() ? 'rgba(196,61,61,0.5)' : 'rgba(91,141,239,0.5)'));
  readonly homeColorFaint = computed(() => (this.homeIsUs() ? 'rgba(91,141,239,0.85)' : 'rgba(196,61,61,0.85)'));
  readonly awayColorFaint = computed(() => (this.homeIsUs() ? 'rgba(196,61,61,0.8)' : 'rgba(91,141,239,0.8)'));
  readonly homeCitLabel = computed(() => (this.homeIsUs() ? 'OUR CITADELS' : 'ENEMY CITADELS'));
  readonly awayCitLabel = computed(() => (this.homeIsUs() ? 'ENEMY CITADELS' : 'OUR CITADELS'));

  /** The invader is whoever is NOT home: #008 view → they invade us. */
  readonly invaderHp = computed(() => {
    const e = this.ev();
    const side = this.homeIsUs() ? e?.blessings?.them : e?.blessings?.us;
    const hp = beheStats(side ?? []).hp;
    return `${hp >= 1e6 ? `${Math.round((hp / 1e6) * 10) / 10}M` : hp.toLocaleString('en-US')} HP`;
  });

  /** #008 view is the DEFENSE phase (they invade us); #087 is ATTACK (we invade). */
  readonly phase = computed<InvasionPhase | null>(() => {
    const ad = this.ev()?.atkDef;
    if (!ad) return null;
    return this.homeIsUs() ? ad.defense : ad.attack;
  });
  readonly spawnHead = computed(() => (this.homeIsUs() ? `Where the Behemoth spawns on ${this.ourTag()}` : `Where our Behemoth spawns on ${this.oppTag()}`));
  readonly pendingNote = computed(() =>
    this.homeIsUs()
      ? `${this.oppTag()}'s Behemoth invasion point on ${this.ourTag()} posts once the coordinate is set during Beast Taming (Defense phase).`
      : `Our Behemoth invasion point on ${this.oppTag()} posts once the coordinate is set during Beast Taming (Attack phase).`,
  );
}
