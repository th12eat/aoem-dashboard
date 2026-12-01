import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { EventData } from '@shared/models/event-data.model';
import { beheStats, beheStageForPurity } from '@shared/models/behemoth-blessings';

/**
 * Current Behemoth (Behemoth) — the 1:1 port of v1.0's stat panel: a us/them
 * toggle over four stat boxes — Stage (admin-entered), Siege and Health (DERIVED
 * from that side's owned Bloodline Blessings: base + Iron Hoof/Mobile Fortress),
 * and Undying Stacks (always 3×). Binds the whole EventData (reads blessings +
 * behemothStage). Renders nothing until one side has a stage or blessing.
 */
@Component({
  selector: 'app-behemoth-current',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (hasData()) {
      <div class="bc-toggle" role="tablist">
        <button type="button" role="tab" class="bc-tab" [class.on]="side() === 'us'" [attr.aria-selected]="side() === 'us'" (click)="side.set('us')">
          Our Behemoth
        </button>
        <button type="button" role="tab" class="bc-tab them" [class.on]="side() === 'them'" [attr.aria-selected]="side() === 'them'" (click)="side.set('them')">
          Enemy Behemoth
        </button>
      </div>
      <div class="bc-row">
        <div class="bc-box">
          <div class="bc-val" [style.color]="sideColor()">{{ stage() || '—' }}</div>
          <div class="bc-lbl">Stage</div>
        </div>
        <div class="bc-box">
          <div class="bc-val" [style.color]="sideColor()">{{ fmtSiege() }}</div>
          <div class="bc-lbl">Siege</div>
        </div>
        <div class="bc-box">
          <div class="bc-val" [style.color]="sideColor()">{{ fmtHp() }}</div>
          <div class="bc-lbl">Health</div>
        </div>
        <div class="bc-box">
          <div class="bc-val" [style.color]="sideColor()">3×</div>
          <div class="bc-lbl">Undying Stacks</div>
        </div>
      </div>
      <p class="bc-note">
        Siege durability and Health climb with that server's Bloodline Blessings (Iron Hoof, Mobile Fortress). Undying
        Force is always 3 stacks.
      </p>
    }
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .bc-toggle {
        display: inline-flex;
        border: 1px solid var(--border);
        border-radius: 8px;
        overflow: hidden;
        margin-bottom: 12px;
      }
      .bc-tab {
        background: var(--bg-card2);
        border: none;
        color: var(--text-muted);
        padding: 6px 14px;
        font: inherit;
        font-weight: 700;
        cursor: pointer;
      }
      .bc-tab.on {
        color: #9dc0f0;
        background: rgba(61, 124, 196, 0.16);
      }
      .bc-tab.them.on {
        color: #e89a9a;
        background: rgba(196, 61, 61, 0.16);
      }
      .bc-row {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 10px;
      }
      @media (max-width: 560px) {
        .bc-row {
          grid-template-columns: repeat(2, 1fr);
        }
      }
      .bc-box {
        background: var(--bg-card2);
        border: 1px solid var(--border);
        border-radius: 10px;
        padding: 12px 10px;
        text-align: center;
      }
      .bc-val {
        font-family: var(--font-display);
        font-size: var(--fs-h3, 18px);
        color: var(--kvk-accent);
        letter-spacing: 1px;
      }
      .bc-lbl {
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--text-muted);
        margin-top: 4px;
      }
      .bc-note {
        margin: 10px 0 0;
        font-size: var(--fs-sub);
        color: var(--text-muted);
        line-height: 1.5;
      }
    `,
  ],
})
export class BehemothCurrentComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input.required<unknown>();

  readonly side = signal<'us' | 'them'>('us');
  /** Stat values take the side's colour (blue us / red them) rather than the
   * event's maroon accent, so the toggle reads clearly at a glance. */
  readonly sideColor = computed(() => (this.side() === 'us' ? '#5b8def' : '#f87171'));

  private readonly ev = computed<EventData | null>(() => {
    const d = this.data() as EventData | undefined;
    return d && typeof d === 'object' && 'meta' in d ? d : null;
  });

  readonly hasData = computed(() => {
    const e = this.ev();
    // Behemoth always HAS a current state (Juvenile at 0 purity), so show the
    // panel for any Behemoth occurrence — purity + blessings only refine it.
    return !!e;
  });

  private readonly owned = computed(() => {
    const bl = this.ev()?.blessings;
    return this.side() === 'us' ? (bl?.us ?? []) : (bl?.them ?? []);
  });
  private readonly stats = computed(() => beheStats(this.owned()));

  readonly stage = computed(() => {
    // Stage is DERIVED from that side's Bloodline Purity (Juvenile → Adolescent
    // at 210k → Adult at the cap), not entered by hand.
    const p = this.ev()?.purity;
    const purity = this.side() === 'us' ? (p?.ours ?? 0) : (p?.opp ?? 0);
    return beheStageForPurity(purity);
  });

  fmtSiege(): string {
    return `${this.stats().siege.toLocaleString('en-US')}/s`;
  }
  fmtHp(): string {
    const hp = this.stats().hp;
    return hp >= 1e6 ? `${Math.round((hp / 1e6) * 10) / 10}M` : hp.toLocaleString('en-US');
  }
}
