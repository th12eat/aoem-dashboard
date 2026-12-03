import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { ClockService } from '@core/services/clock.service';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { EventMeta } from '@shared/models/event-data.model';
import { fmtServer } from '@shared/utils/corners';

interface TimeWindow {
  /** Verbatim label, e.g. "19:00 – 20:00 UTC". */
  label: string;
  /** Window start minutes-from-UTC-midnight. */
  startMin: number;
  /** Window end minutes-from-UTC-midnight. */
  endMin: number;
  /** Optional side tag: renders a server-# chip (from the bound meta.kingdoms)
   * + colours the cell blue (us) / red (them). Requires binding to `meta`. */
  side?: 'us' | 'them';
}

interface ScheduleOptions {
  /** Verbatim intro text. */
  intro?: string;
  /** Daily recurring windows (UTC). */
  windows?: TimeWindow[];
  /** Verbatim footnote. */
  footnote?: string;
  /** Active date range (YYYY-MM-DD). Outside it, the widget shows a locked
   * state with the matching message instead of the windows. Used only when the
   * day-offset fields below are absent. */
  startDate?: string;
  endDate?: string;
  /** Preferred: active window as day offsets from the bound meta.eventStart
   * (0 = eventStart day). Resolves per-occurrence so a fresh occurrence's
   * schedule tracks its own dates. Requires the widget be bound to `meta`. */
  startDayOffset?: number;
  endDayOffset?: number;
  /** Verbatim locked-before / locked-after messages. */
  lockedBefore?: string;
  lockedAfter?: string;
  /** Emoji shown in the locked state (e.g. ⚡ / 🐉). */
  lockGlyph?: string;
}

type WindowState = 'live' | 'next' | 'passed' | 'upcoming';

/**
 * Daily recurring event windows with live status (1.0 Storm Erosion / Storm
 * Incursion schedules). Each window shows LIVE / NEXT / passed based on the
 * current UTC time-of-day; the live one pulses and shows a countdown to close.
 * Windows + prose are authored verbatim in config.options. 1-second tick.
 */
@Component({
  selector: 'app-schedule-windows',
  imports: [TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (title()) {
      <h3 class="widget-title">{{ title()! | translate }}</h3>
    }
    <!-- When out of its active window the schedule is LOCKED: show the lock
         banner, but keep the windows visible beneath it (dimmed) so players can
         still read the upcoming times (v1.0 behaviour). -->
    @if (lockState(); as lock) {
      <div class="sw-locked">
        <div class="sw-lock-glyph">{{ lock.glyph }}🔒</div>
        <div class="sw-lock-msg">{{ lock.message }}</div>
      </div>
    }
    @if (intro()) {
      <p class="sw-intro">{{ intro() }}</p>
    }
    <div class="sw-grid" [class.is-dim]="lockState()">
      @for (w of computedWindows(); track $index) {
        <div
          class="sw-slot"
          [class.is-live]="!lockState() && w.state === 'live'"
          [class.is-next]="!lockState() && w.state === 'next'"
          [class.is-passed]="!lockState() && w.state === 'passed'"
          [class.side-us]="w.side === 'us'"
          [class.side-them]="w.side === 'them'"
        >
          <div class="sw-label">
            {{ w.label }}
            @if (w.chip) {
              <span class="sw-chip" [style.color]="w.chipColor" [style.border-color]="w.chipColor">{{ w.chip }}</span>
            }
          </div>
          <div class="sw-state">
            @if (lockState()) {
              {{ 'widget.schedule.upcoming' | translate }}
            } @else {
              @switch (w.state) {
                @case ('live') {
                  <span class="sw-dot"></span>{{ 'widget.schedule.liveNow' | translate }} · {{ w.countdown }}
                }
                @case ('next') {
                  {{ 'widget.schedule.next' | translate }}
                }
                @case ('passed') {
                  {{ 'widget.schedule.passed' | translate }}
                }
                @default {
                  {{ 'widget.schedule.upcoming' | translate }}
                }
              }
            }
            </div>
          </div>
        }
      </div>
      @if (footnote()) {
        <p class="sw-foot">{{ footnote() }}</p>
      }
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .sw-intro {
        color: var(--text-secondary);
        line-height: 1.55;
        margin: 0 0 12px;
      }
      .sw-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
        gap: 10px;
      }
      .sw-slot {
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 9px;
        padding: 12px 14px;
        text-align: center;
      }
      /* Side tint (ours blue / theirs red) — v1.0 coloured the window cell. */
      .sw-slot.side-us {
        background: rgba(61, 124, 196, 0.1);
        border-color: var(--accent-blue-dim);
      }
      .sw-slot.side-them {
        background: rgba(196, 61, 61, 0.1);
        border-color: var(--accent-red-dim);
      }
      /* Server-# chip next to the time. */
      .sw-chip {
        display: inline-block;
        margin-left: 6px;
        padding: 0 7px;
        border: 1px solid;
        border-radius: 999px;
        font-size: var(--fs-micro);
        font-weight: 700;
        letter-spacing: 0.3px;
        vertical-align: middle;
      }
      .sw-slot.is-passed {
        opacity: 0.5;
      }
      /* Next/live pop in GOLD regardless of which side's window it is (v1.0),
         so it reads clearly over the blue/red side tint. */
      .sw-slot.is-next {
        border-color: var(--accent-gold);
        box-shadow: 0 0 0 1px var(--accent-gold-dim);
      }
      .sw-slot.is-live {
        border-color: var(--accent-gold);
        background: rgba(212, 168, 67, 0.14);
        animation: scionPulse 1.4s ease-in-out infinite;
      }
      @keyframes scionPulse {
        0%,
        100% {
          box-shadow: 0 0 0 0 rgba(212, 168, 67, 0.55);
        }
        50% {
          box-shadow: 0 0 0 6px rgba(212, 168, 67, 0);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .sw-slot.is-live {
          animation: none;
          box-shadow: 0 0 0 2px var(--accent-gold);
        }
      }
      .sw-label {
        font-family: var(--font-ui);
        font-weight: 700;
        font-size: var(--fs-lead);
        color: var(--text-primary);
      }
      .sw-state {
        margin-top: 4px;
        font-family: var(--font-ui);
        font-size: var(--fs-micro);
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: var(--text-muted);
      }
      .is-next .sw-state {
        color: var(--accent-gold);
      }
      .is-live .sw-state {
        color: var(--accent-gold);
      }
      .sw-dot {
        display: inline-block;
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: var(--accent-gold);
        margin-right: 5px;
        animation: tabNowPulse 1.4s ease-in-out infinite;
      }
      .sw-foot {
        color: var(--text-muted);
        font-size: var(--fs-sub);
        line-height: 1.5;
        margin: 10px 0 0;
      }
      /* Compact banner above the (still-visible) windows grid. */
      .sw-locked {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 10px 14px;
        margin-bottom: 12px;
        background: rgba(var(--kvk-accent-rgb), 0.1);
        border: 1px solid var(--kvk-accent-dim);
        border-radius: 8px;
      }
      .sw-lock-glyph {
        font-size: 20px;
        flex: none;
      }
      .sw-lock-msg {
        font-size: var(--fs-label);
        line-height: 1.5;
        color: var(--text-secondary);
      }
      /* Dim the windows while locked — they're a preview, not live timing. */
      .sw-grid.is-dim {
        opacity: 0.6;
      }
    `,
  ],
})
export class ScheduleWindowsComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input.required<unknown>();

  private readonly clock = inject(ClockService);
  private readonly now = this.clock.now;

  private readonly opts = computed<ScheduleOptions>(() => (this.config().options as ScheduleOptions) ?? {});
  readonly title = computed(() => this.config().titleKey);
  readonly intro = computed(() => this.opts().intro);
  readonly footnote = computed(() => this.opts().footnote);

  /** eventStart (ms) from the bound meta, when the widget is bound to `meta`. */
  private readonly startMs = computed(() => {
    const d = this.data() as { eventStart?: string } | undefined;
    return Date.parse(d?.eventStart ?? '');
  });

  /** Active range resolved to YYYY-MM-DD: day offsets (preferred) against the
   * occurrence's eventStart, else the legacy fixed dates. */
  private readonly activeRange = computed<{ start?: string; end?: string }>(() => {
    const o = this.opts();
    const base = this.startMs();
    const off = (dayOffset: number | undefined, fixed: string | undefined): string | undefined => {
      if (dayOffset != null && Number.isFinite(base)) return new Date(base + dayOffset * 86400000).toISOString().slice(0, 10);
      return fixed;
    };
    return { start: off(o.startDayOffset, o.startDate), end: off(o.endDayOffset, o.endDate) };
  });

  /** Minutes-from-UTC-midnight at which the LAST window of a day closes — used
   * to lock the schedule once the final window of the end date has passed,
   * rather than waiting for the calendar to roll to the next day. */
  private lastWindowEnd(): number {
    return (this.opts().windows ?? []).reduce((mx, w) => Math.max(mx, w.endMin), 0);
  }

  /** Current UTC minutes-from-midnight (fractional seconds included). */
  private nowMin(): number {
    const d = new Date(this.now());
    return d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
  }

  /** Locked before start / after end (1.0 lock overlay). Time-aware on the end
   * date: the schedule locks once the last window closes, not at next midnight. */
  readonly lockState = computed<{ glyph: string; message: string } | null>(() => {
    const o = this.opts();
    const { start, end } = this.activeRange();
    if (!start && !end) return null;
    const today = new Date(this.now()).toISOString().slice(0, 10);
    const glyph = o.lockGlyph ?? '⚡';
    if (start && today < start) return { glyph, message: o.lockedBefore ?? '' };
    if (end && today > end) return { glyph, message: o.lockedAfter ?? '' };
    if (end && today === end && this.nowMin() >= this.lastWindowEnd()) return { glyph, message: o.lockedAfter ?? '' };
    return null;
  });

  /** True when the event still runs TOMORROW (UTC) — i.e. tomorrow ≤ the active
   * end date. Lets the schedule wrap "next" to the first window overnight on
   * every day except the last. Also true when there's no end date (open-ended). */
  private hasTomorrow(): boolean {
    const { end } = this.activeRange();
    if (!end) return true;
    const tomorrow = new Date(this.now() + 86400000).toISOString().slice(0, 10);
    return tomorrow <= end;
  }

  /** Per-side server chip + colour from the bound meta.kingdoms (us vs them). */
  private readonly sideInfo = computed(() => {
    const m = this.data() as EventMeta | undefined;
    const kingdoms = m?.kingdoms ?? [];
    const us = kingdoms.find(k => k.us);
    const them = kingdoms.find(k => !k.us);
    const chip = (k: { server: string } | undefined) => (k ? fmtServer(k.server, 'hashed') : '');
    return {
      us: { chip: chip(us), color: '#5b8def' },
      them: { chip: chip(them), color: '#f87171' },
    };
  });

  /** When the schedule STARTS on the enemy server (admin toggle; default us),
   * swap each window's side — the windows alternate from whichever side is
   * first. Config authors the default (us-first) alternation; this flips it. */
  private readonly flipSides = computed(() => (this.data() as EventMeta | undefined)?.scionStart === 'them');
  private flipSide(side: 'us' | 'them' | undefined): 'us' | 'them' | undefined {
    if (!side || !this.flipSides()) return side;
    return side === 'us' ? 'them' : 'us';
  }

  readonly computedWindows = computed(() => {
    const windows = this.opts().windows ?? [];
    const sides = this.sideInfo();
    const d = new Date(this.now());
    const nowMin = d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;

    // The "next" window is the earliest one that hasn't started yet today.
    let nextIdx = -1;
    windows.forEach((w, i) => {
      if (nowMin < w.startMin && nextIdx === -1) nextIdx = i;
    });
    // Once all of today's windows have passed, point "next" at tomorrow's FIRST
    // window — but only while the event still runs tomorrow (not on the last
    // day). So on Days 2–3 after 19:00, the 01:00 slot flags next; on Day 4
    // after 19:00, everything just reads passed.
    let wrapped = false;
    if (nextIdx === -1 && windows.length && this.hasTomorrow()) {
      nextIdx = 0;
      wrapped = true;
    }

    return windows.map((w, i) => {
      let state: WindowState;
      if (i === nextIdx && (wrapped || nowMin < w.startMin)) state = 'next';
      else if (nowMin >= w.startMin && nowMin < w.endMin) state = 'live';
      else if (nowMin >= w.endMin) state = 'passed';
      else state = 'upcoming';

      let countdown = '';
      if (state === 'live') {
        const msLeft = (w.endMin - nowMin) * 60000;
        const m = Math.floor(msLeft / 60000);
        const s = Math.floor((msLeft % 60000) / 1000);
        countdown = `${m}m ${s}s`;
      }
      const side = this.flipSide(w.side);
      const sv = side ? sides[side] : null;
      return { label: w.label, state, countdown, side: side ?? null, chip: sv?.chip ?? '', chipColor: sv?.color ?? '' };
    });
  });
}
