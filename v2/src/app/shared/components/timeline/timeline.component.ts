import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { ClockService } from '@core/services/clock.service';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { EventMeta } from '@shared/models/event-data.model';

/** A zone band — a contiguous run of stages sharing a colour + label. */
interface TimelineZone {
  id: string;
  /** Verbatim band label (e.g. "Zone 1"). */
  label: string;
  /** Reached/current colour. */
  bright: string;
  /** Not-yet-reached colour. */
  dark: string;
}

interface TimelineStage {
  /** Verbatim stage label (e.g. "Zone 2 — Forts & Cities"). */
  label: string;
  /** Verbatim day label (e.g. "Day 2–5"). */
  dayLabel: string;
  /** Zone id (keys into `zones`). */
  zone: string;
  /** Days from the event's eventStart at which this stage opens (data-driven:
   * no hardcoded dates — resolved against the live meta.eventStart). */
  dayOffset: number;
}

interface TimelineOptions {
  zones?: TimelineZone[];
  stages?: TimelineStage[];
}

/**
 * Event timeline (1.0 StageLine) — a zone-banded dot-and-line track:
 *   • a zone-label row, each label centred on its zone's span, bright once
 *     reached and dark before;
 *   • per-node dots coloured bright (reached) / dark (future), the current node
 *     pulsing;
 *   • connecting lines bright up to the current node; the segment LEAVING the
 *     current node runs a barber-pole animation (white over the zone colour).
 *
 * Fully data-driven: stage dates are computed from the bound meta.eventStart +
 * each stage's dayOffset, so a new occurrence needs only new dates in its data.
 */
@Component({
  selector: 'app-timeline',
  imports: [TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (title()) {
      <h3 class="widget-title">{{ title()! | translate }}</h3>
    }
    <div class="sl">
      <!-- zone labels, centred on each zone's span midpoint -->
      <div class="sl-zones">
        @for (run of zoneRuns(); track run.firstIdx) {
          <span
            class="sl-zone"
            [style.left.%]="run.centerPct"
            [style.color]="run.reached ? run.bright : run.dark"
            >{{ run.label }}</span
          >
        }
      </div>
      <!-- dots + connecting lines -->
      <div class="sl-track">
        @for (n of nodes(); track n.idx) {
          <div class="sl-node">
            @if (!n.isLast) {
              @if (n.lineActive) {
                <!-- Material-style "playing" indicator: the reached fraction is a
                     wavy animated line in the zone colour; the rest is the flat
                     dark track. Fill = progress from this stage to the next. -->
                <div class="sl-line sl-line-wave">
                  <svg class="sl-wave" viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden="true">
                    <!-- dark track underneath -->
                    <line x1="0" y1="4" x2="100" y2="4" [attr.stroke]="n.dark" stroke-width="2" vector-effect="non-scaling-stroke" />
                    <!-- flat remainder from the fill point to the end -->
                    <line [attr.x1]="n.fillPct" y1="4" x2="100" y2="4" [attr.stroke]="n.dark" stroke-width="2" vector-effect="non-scaling-stroke" />
                    <!-- animated squiggle clipped to the filled fraction -->
                    <clipPath [attr.id]="'wv' + n.idx"><rect x="0" y="0" [attr.width]="n.fillPct" height="8" /></clipPath>
                    <path class="sl-wave-path" [attr.clip-path]="'url(#wv' + n.idx + ')'" [attr.stroke]="n.bright"
                      d="M-10 4 Q -7.5 0.5 -5 4 T 0 4 T 5 4 T 10 4 T 15 4 T 20 4 T 25 4 T 30 4 T 35 4 T 40 4 T 45 4 T 50 4 T 55 4 T 60 4 T 65 4 T 70 4 T 75 4 T 80 4 T 85 4 T 90 4 T 95 4 T 100 4 T 105 4 T 110 4"
                      fill="none" stroke-width="2.5" vector-effect="non-scaling-stroke" />
                  </svg>
                </div>
              } @else {
                <div class="sl-line" [style.background]="n.lineColor"></div>
              }
            }
            <div
              class="sl-dot"
              [class.sl-dot-pulse]="n.isCurrent"
              [style.background]="n.dotColor"
              [style.border-color]="n.dotColor"
            ></div>
            <div class="sl-day" [style.color]="n.labelColor">{{ n.dayLabel }}</div>
            <div class="sl-label" [style.color]="n.textColor">{{ n.label }}</div>
          </div>
        }
      </div>
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .sl-zones {
        position: relative;
        height: 18px;
        margin-bottom: 6px;
      }
      .sl-zone {
        position: absolute;
        transform: translateX(-50%);
        font-family: var(--font-ui);
        font-size: 12px;
        font-weight: 700;
        letter-spacing: 1px;
        text-transform: uppercase;
        white-space: nowrap;
      }
      .sl-track {
        display: flex;
        align-items: flex-start;
        gap: 0;
      }
      .sl-node {
        flex: 1;
        display: flex;
        flex-direction: column;
        align-items: center;
        text-align: center;
        position: relative;
      }
      .sl-line {
        position: absolute;
        top: 7px;
        left: 50%;
        width: 100%;
        height: 3px;
      }
      /* Material "active" segment: a taller slot holding the wave SVG. */
      .sl-line-wave {
        top: 2px;
        height: 12px;
        background: none;
        overflow: hidden;
      }
      .sl-wave {
        display: block;
        width: 100%;
        height: 100%;
      }
      /* scroll the over-long path left by one wavelength (10 user units) for a
         seamless "playing" ripple. */
      .sl-wave-path {
        animation: slWave 1.1s linear infinite;
      }
      @keyframes slWave {
        to {
          transform: translateX(-10px);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .sl-wave-path {
          animation: none;
        }
      }
      .sl-dot {
        width: 16px;
        height: 16px;
        border-radius: 50%;
        border: 2px solid;
        position: relative;
        z-index: 2;
      }
      .sl-day {
        font-size: 10px;
        font-weight: 700;
        margin-top: 6px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
      }
      .sl-label {
        font-size: 11px;
        margin-top: 2px;
        line-height: 1.25;
        padding: 0 4px;
      }
    `,
  ],
})
export class TimelineComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input.required<unknown>();

  private readonly clock = inject(ClockService);
  private readonly now = this.clock.now;

  readonly title = computed(() => this.config().titleKey);
  private readonly opts = computed<TimelineOptions>(() => (this.config().options as TimelineOptions) ?? {});
  private readonly zones = computed(() => {
    const map = new Map<string, TimelineZone>();
    for (const z of this.opts().zones ?? []) map.set(z.id, z);
    return map;
  });
  private readonly stages = computed<TimelineStage[]>(() => this.opts().stages ?? []);

  /** eventStart (ms) from the bound meta — the anchor for all stage dates. */
  private readonly startMs = computed(() => Date.parse((this.data() as EventMeta | undefined)?.eventStart ?? ''));

  private stageStartMs(s: TimelineStage): number {
    return Number.isFinite(this.startMs()) ? this.startMs() + s.dayOffset * 86400000 : NaN;
  }

  /** Index of the latest stage whose start has passed; -1 before the first. */
  private readonly currentIndex = computed(() => {
    const t = this.now();
    let idx = -1;
    this.stages().forEach((s, i) => {
      const ms = this.stageStartMs(s);
      if (Number.isFinite(ms) && t >= ms) idx = i;
    });
    return idx;
  });

  /** 0..1 progress from the CURRENT stage's start to the NEXT stage's start —
   * how far the active segment's squiggle is filled. 0 at the moment a stage
   * opens, ~1 just before the next opens. NaN when either bound is unknown. */
  private readonly segProgress = computed(() => {
    const cur = this.currentIndex();
    const stages = this.stages();
    if (cur < 0 || cur >= stages.length - 1) return NaN;
    const a = this.stageStartMs(stages[cur]);
    const b = this.stageStartMs(stages[cur + 1]);
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return NaN;
    return Math.max(0, Math.min(1, (this.now() - a) / (b - a)));
  });

  /** Per-node render model (colours, current flag, active line). */
  readonly nodes = computed(() => {
    const cur = this.currentIndex();
    const stages = this.stages();
    const zones = this.zones();
    return stages.map((s, i) => {
      const z = zones.get(s.zone) ?? { bright: '#475569', dark: '#334155', label: '', id: s.zone };
      const reached = cur >= 0 && i <= cur;
      const isCurrent = i === cur;
      const lineActive = i === cur && i < stages.length - 1;
      return {
        idx: i,
        dayLabel: s.dayLabel,
        label: s.label,
        bright: z.bright,
        dark: z.dark,
        isLast: i === stages.length - 1,
        isCurrent,
        dotColor: reached ? z.bright : z.dark,
        lineColor: cur >= i ? z.bright : z.dark,
        lineActive,
        // fill fraction (0..1) of the active segment's squiggle; 0 otherwise.
        fillPct: lineActive && Number.isFinite(this.segProgress()) ? Math.round(this.segProgress() * 100) : 0,
        labelColor: reached ? z.bright : z.dark,
        textColor: isCurrent ? '#e8eaf0' : reached ? '#94a3b8' : '#64748b',
      };
    });
  });

  /** Contiguous zone runs, each positioned at its span midpoint. */
  readonly zoneRuns = computed(() => {
    const stages = this.stages();
    const zones = this.zones();
    const cur = this.currentIndex();
    const n = stages.length || 1;
    const dotPct = (i: number) => ((i + 0.5) / n) * 100;
    const runs: { zone: string; firstIdx: number; lastIdx: number }[] = [];
    stages.forEach((s, i) => {
      const last = runs[runs.length - 1];
      if (last && last.zone === s.zone) last.lastIdx = i;
      else runs.push({ zone: s.zone, firstIdx: i, lastIdx: i });
    });
    return runs.map(r => {
      const z = zones.get(r.zone) ?? { bright: '#475569', dark: '#334155', label: '', id: r.zone };
      return {
        firstIdx: r.firstIdx,
        label: z.label,
        bright: z.bright,
        dark: z.dark,
        reached: cur >= r.firstIdx,
        centerPct: (dotPct(r.firstIdx) + dotPct(Math.min(r.lastIdx + 1, n - 1))) / 2,
      };
    });
  });
}
