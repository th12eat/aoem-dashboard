import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { PrepData } from '@shared/models/event-data.model';

/**
 * Behemoth Points score tug — a single head-to-head bar (us vs opponent, in
 * billions), the 1:1 port of v1.0's lone Behemoth Points tug. Behemoth has only
 * one scoring race, so unlike TME's prepTug (per-stage bars + a grand Total)
 * this is ONE bar with no redundant total. Binds to `prep` (reusing its
 * totalOurs/Opp + labels, which the Behemoth adapter fills from scoreUs/Them).
 */
@Component({
  selector: 'app-behemoth-score',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (prep(); as p) {
      <div class="bs">
        <div class="bs-row">
          <span class="bs-us">{{ p.totalOurs }}B <span class="bs-name">{{ p.ourLabel }}</span></span>
          <span class="bs-mid">Behemoth Points</span>
          <span class="bs-them"><span class="bs-name">{{ p.oppLabel }}</span> {{ p.totalOpp }}B</span>
        </div>
        <div class="bs-bar">
          <div class="bs-fill us" [style.width.%]="usPct()"></div>
          <div class="bs-fill them" [style.width.%]="100 - usPct()"></div>
        </div>
      </div>
    }
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .bs-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 10px;
        font-size: var(--fs-label);
        font-weight: 700;
        margin-bottom: 6px;
      }
      .bs-us {
        color: #5b8def;
      }
      .bs-them {
        color: #f87171;
      }
      .bs-name {
        color: var(--text-muted);
        font-weight: 600;
        font-size: var(--fs-sub);
      }
      .bs-mid {
        color: var(--text-secondary);
        font-size: var(--fs-sub);
        font-weight: 600;
        letter-spacing: 0.3px;
      }
      .bs-bar {
        display: flex;
        height: 22px;
        border-radius: 6px;
        overflow: hidden;
        border: 1px solid var(--border);
        background: var(--bg-card2);
      }
      .bs-fill.us {
        background: linear-gradient(90deg, rgba(61, 124, 196, 0.55), rgba(91, 141, 239, 0.85));
      }
      .bs-fill.them {
        background: linear-gradient(90deg, rgba(196, 61, 61, 0.85), rgba(196, 61, 61, 0.55));
      }
      .bs-fill {
        transition: width 0.3s ease;
      }
    `,
  ],
})
export class BehemothScoreComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input<PrepData | null>(null);

  readonly prep = computed(() => this.data());
  readonly usPct = computed(() => {
    const p = this.data();
    if (!p) return 50;
    const total = p.totalOurs + p.totalOpp;
    return total > 0 ? Math.round((p.totalOurs / total) * 1000) / 10 : 50;
  });
}
