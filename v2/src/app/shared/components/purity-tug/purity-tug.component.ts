import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { PurityData } from '@shared/models/event-data.model';

/**
 * Bloodline Purity race (Behemoth) — the 1:1 port of v1.0's purity tug: a
 * head-to-head of runestones donated, rendered as a proportional bar with the
 * us/opp counts flanking a centre label. Blue = us, red = opponent, matching
 * the Behemoth score tug. Binds to `purity` (PurityData); when none is entered
 * yet it still shows the race at 0 → 0 (labels from config options), like the
 * Behemoth score bar — never blank.
 */
@Component({
  selector: 'app-purity-tug',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (view(); as p) {
      <div class="pt">
        <div class="pt-row">
          <span class="pt-us">{{ fmt(p.ours) }} <span class="pt-name">{{ p.ourLabel }}</span></span>
          <span class="pt-mid">Bloodline Purity · runestones donated</span>
          <span class="pt-them"><span class="pt-name">{{ p.oppLabel }}</span> {{ fmt(p.opp) }}</span>
        </div>
        <div class="pt-bar">
          <div class="pt-fill us" [style.width.%]="usPct()"></div>
          <div class="pt-fill them" [style.width.%]="100 - usPct()"></div>
        </div>
        <div class="pt-cap">Donating Awaken Runestones tips Bloodline Purity toward your server.</div>
      </div>
    }
  `,
  styles: [
    `
      :host {
        display: block;
      }
      /* Mirrors the Behemoth Points bar (behemoth-score) 1:1 so the two tugs
         read identically — same row weight, bar height/radius, and gradients. */
      .pt-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 10px;
        font-size: var(--fs-label);
        font-weight: 700;
        margin-bottom: 6px;
      }
      .pt-us {
        color: #5b8def;
      }
      .pt-them {
        color: #f87171;
      }
      .pt-name {
        color: var(--text-muted);
        font-weight: 600;
        font-size: var(--fs-sub);
      }
      .pt-mid {
        color: var(--text-secondary);
        font-size: var(--fs-sub);
        font-weight: 600;
        letter-spacing: 0.3px;
        text-align: center;
      }
      .pt-bar {
        display: flex;
        height: 22px;
        border-radius: 6px;
        overflow: hidden;
        border: 1px solid var(--border);
        background: var(--bg-card2);
      }
      .pt-fill.us {
        background: linear-gradient(90deg, rgba(61, 124, 196, 0.55), rgba(91, 141, 239, 0.85));
      }
      .pt-fill.them {
        background: linear-gradient(90deg, rgba(196, 61, 61, 0.85), rgba(196, 61, 61, 0.55));
      }
      .pt-fill {
        transition: width 0.3s ease;
      }
      .pt-cap {
        margin-top: 6px;
        font-size: var(--fs-micro);
        color: var(--text-muted);
        line-height: 1.5;
      }
    `,
  ],
})
export class PurityTugComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input<PurityData | null>(null);

  /** Render data: the bound PurityData, or a 0→0 fallback with labels from the
   * config options (so the race shows at zero before any donations). */
  readonly view = computed<PurityData>(() => {
    const p = this.data();
    if (p) return p;
    const o = this.config().options as { ourLabel?: string; oppLabel?: string } | undefined;
    return { ours: 0, opp: 0, ourLabel: o?.ourLabel ?? 'Us', oppLabel: o?.oppLabel ?? 'Opponent' };
  });

  /** Our share of the combined total (50 when both are zero). */
  readonly usPct = computed(() => {
    const p = this.view();
    const total = p.ours + p.opp;
    return total > 0 ? Math.round((p.ours / total) * 1000) / 10 : 50;
  });

  /** Thousands separators (purity is a plain count, e.g. 382,673). */
  fmt(n: number): string {
    return Number.isFinite(n) ? n.toLocaleString('en-US') : '—';
  }
}
