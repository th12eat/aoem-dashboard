import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { ClockService } from '@core/services/clock.service';
import type { EventDashboardConfig } from '@shared/models/event-dashboard-config.model';
import type { EventMeta } from '@shared/models/event-data.model';
import { fmtServer, serverNumber } from '@shared/utils/corners';

/**
 * Rich event header — the 1:1 port of the 1.0 Stormlands header. Fed the full
 * EventDashboardConfig (+ live EventMeta), it renders, over a background image:
 *   • top-right jump buttons (📜 / ❓)                           (config.header.buttons)
 *   • a lockable live badge (Storm Incursion)                    (config.header.badge)
 *   • tag · title · server-crest row with a VS divider           (config.header.crests)
 *   • the event-meta box: Start | End | Timezone, a live
 *     days/hours/min/sec countdown, and a stage indicator that
 *     flips to "Event Complete" after the end date               (data: EventMeta)
 *   • the "<fight-time label> <value>" line + a stub calendar pill
 *
 * Self-contained & clock-driven (1s tick). Accent + background come from the
 * [data-kvk] host set by the page.
 */
@Component({
  selector: 'app-event-header',
  imports: [TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './event-header.component.html',
  styleUrl: './event-header.component.scss',
})
export class EventHeaderComponent {
  readonly config = input.required<EventDashboardConfig>();
  readonly data = input<EventMeta | null>(null);
  /** Emits a jump target: switch to `tab` then scroll to `anchor` (if any). */
  readonly jump = output<{ tab?: string; anchor?: string }>();

  private readonly clock = inject(ClockService);
  private readonly now = this.clock.now;

  /** Help modal open state (❓ button). */
  readonly helpOpen = signal(false);
  readonly help = computed(() => this.header().help);

  readonly header = computed(() => this.config().header ?? {});
  readonly titleKey = computed(() => this.config().titleKey);
  /** Optional accented tail word (v1.0's "<span>CONQUEST</span>"). */
  readonly titleAccentKey = computed(() => this.config().titleAccentKey);
  readonly subtitleKey = computed(() => this.config().subtitleKey);
  /** 1.0-styled eyebrow line above the title (TME "Command Center"). When set,
   * it replaces the generic grey subtitle treatment. */
  readonly eyebrowKey = computed(() => this.header().eyebrowKey);

  /** Dynamic ATTACKING/DEFENDING badge (prep-tug leader attacks; pre-start →
   * attacking). Null for events without an attackDefense config. */
  readonly attackDefense = computed(() => {
    const cfg = this.header().attackDefense;
    if (!cfg) return null;
    const m = this.data();
    const started = m?.prepStarted === true;
    // Behind on summed prep points → defending; leading/tied/pre-start → attacking.
    const defending = started && (m?.prepOursTotal ?? 0) < (m?.prepOppTotal ?? 0);
    return {
      defending,
      labelKey: defending ? cfg.defendLabelKey : cfg.attackLabelKey,
      glyph: defending ? cfg.defendGlyph : cfg.attackGlyph,
    };
  });
  /** Crests are data-driven: derived from meta.kingdoms (the per-event corner
   * identities/colours), falling back to any config-provided list. */
  readonly crests = computed(() => {
    const kingdoms = this.data()?.kingdoms;
    if (kingdoms && kingdoms.length) {
      // Normalise every crest to ONE house style ("Era 8" / "Era 24"), so a
      // mix of stored display formats (some padded "Era #008", some spaced
      // "Era 24" from different adapters) can't show two conventions side by
      // side. Fall back to the raw display if it has no parseable number.
      return kingdoms.map(k => {
        const n = serverNumber(k.display);
        const label = Number.isFinite(n) ? fmtServer(n, 'spaced') : k.display;
        return { label, color: k.color, rgb: k.rgb, us: k.us };
      });
    }
    return this.header().crests ?? [];
  });
  readonly vsAfter = computed(() => this.header().vsAfterIndex ?? 1);
  readonly buttons = computed(() => this.header().buttons ?? []);
  readonly timezone = computed(() => this.header().timezone ?? 'UTC+0');
  /** Fight time (e.g. Temple of Zeus) is data-driven from meta.zeusTime. */
  readonly fightTime = computed(() => this.data()?.zeusTime ?? this.header().fightTime);
  readonly fightTimeLabelKey = computed(() => this.header().fightTimeLabelKey);
  readonly calendarStub = computed(() => this.header().calendarStub === true);

  /** Background image CSS value for --kvk-bg. */
  readonly bgStyle = computed(() => {
    const bg = this.header().backgroundAsset;
    return bg ? `url('${bg}')` : 'none';
  });

  // ── event-meta box: dates + live countdown + stage ──────────────────────
  private readonly startMs = computed(() => Date.parse(this.data()?.eventStart ?? ''));
  private readonly endMs = computed(() => Date.parse(this.data()?.eventEnd ?? ''));

  /** The multi-stage schedule, if the config supplies one. */
  private readonly stages = computed(() => this.header().stages ?? []);

  /** Each stage resolved to absolute start/end ms. Day offsets (preferred) are
   * computed from the occurrence's eventStart; otherwise the legacy absolute
   * dates are used. So the same stage list works for every occurrence. */
  private readonly stageBounds = computed(() => {
    const start = this.startMs();
    const toMs = (dayOffset: number | undefined, date: string | undefined): number => {
      if (dayOffset != null && Number.isFinite(start)) return start + dayOffset * 86400000;
      if (date) return Date.parse(`${date}T00:00:00Z`);
      return NaN;
    };
    const stages = this.stages();
    const invEnd = Date.parse(this.data()?.invasionEnd ?? '');
    const bounds = stages.map(s => ({
      startMs: toMs(s.startDayOffset, s.startDate),
      endMs: toMs(s.endDayOffset, s.endDate),
    }));
    // A stage flagged endsAtInvasion closes at the real invasion completion
    // time (if known) instead of running its whole day offset — and the NEXT
    // stage (Recovery) starts there. So the ~90-min invasion hands straight to
    // Recovery. No-op when the occurrence has no invasion time set.
    if (Number.isFinite(invEnd)) {
      stages.forEach((s, i) => {
        if (s.endsAtInvasion && invEnd < bounds[i].endMs) {
          bounds[i].endMs = invEnd;
          if (bounds[i + 1]) bounds[i + 1].startMs = invEnd;
        }
      });
    }
    return bounds;
  });

  /** The active stage index by wall-clock: the last stage whose start ≤ now.
   * -1 before the first stage starts; stages.length once all have ended. */
  private readonly activeStageIdx = computed(() => {
    const st = this.stageBounds();
    if (!st.length) return -1;
    const t = this.now();
    let idx = -1;
    st.forEach((s, i) => {
      if (Number.isFinite(s.startMs) && t >= s.startMs) idx = i;
    });
    const last = st[st.length - 1];
    if (Number.isFinite(last.endMs) && t >= last.endMs) return st.length;
    return idx;
  });

  /** Left/right date-cell labels + values. Stage-driven when a schedule exists,
   * else the plain Start/End of the whole event. */
  readonly startLabelKey = computed(() => {
    const st = this.stages();
    const i = this.activeStageIdx();
    if (st.length && i >= 0 && i < st.length) return st[i].fromLabelKey;
    return 'widget.countdown.start';
  });
  readonly endLabelKey = computed(() => {
    const st = this.stages();
    const i = this.activeStageIdx();
    if (st.length && i >= 0 && i < st.length) return st[i].toLabelKey;
    return 'widget.countdown.end';
  });
  readonly startLabel = computed(() => {
    const st = this.stageBounds();
    const i = this.activeStageIdx();
    if (st.length && i >= 0 && i < st.length) return this.fmtMs(st[i].startMs);
    return this.fmt(this.data()?.eventStart);
  });
  readonly endLabel = computed(() => {
    const st = this.stageBounds();
    const i = this.activeStageIdx();
    if (st.length && i >= 0 && i < st.length) return this.fmtMs(st[i].endMs);
    return this.fmt(this.data()?.eventEnd);
  });

  readonly phase = computed<'before' | 'live' | 'over'>(() => {
    const t = this.now();
    if (this.data()?.eventOver) return 'over';
    const st = this.stages();
    if (st.length) {
      const i = this.activeStageIdx();
      if (i < 0) return 'before';
      if (i >= st.length) return 'over';
      return 'live';
    }
    if (Number.isFinite(this.startMs()) && t < this.startMs()) return 'before';
    if (Number.isFinite(this.endMs()) && t >= this.endMs()) return 'over';
    return 'live';
  });

  /** i18n key for the in-progress status line. Stage-specific when a schedule
   * is set (e.g. "Prep Stage in Progress"), else the generic live label. */
  readonly liveLabelKey = computed(() => {
    const st = this.stages();
    const i = this.activeStageIdx();
    if (st.length && i >= 0 && i < st.length) return st[i].liveLabelKey;
    return 'widget.countdown.live';
  });

  /** Live-status dot colour for the active stage (config override, e.g. Recovery
   * green). Null → the default red dot. */
  readonly liveDotColor = computed(() => {
    const st = this.stages();
    const i = this.activeStageIdx();
    return st.length && i >= 0 && i < st.length ? (st[i].liveDotColor ?? null) : null;
  });

  readonly countdown = computed(() => {
    const st = this.stageBounds();
    const i = this.activeStageIdx();
    // Count down to the end of the active stage (stage-driven), else to the
    // event start (before) / end (live) as before.
    let target: number;
    if (st.length && i >= 0 && i < st.length) {
      target = st[i].endMs;
    } else {
      target = this.phase() === 'before' ? this.startMs() : this.endMs();
    }
    if (!Number.isFinite(target)) return null;
    const ms = Math.max(0, target - this.now());
    return {
      d: Math.floor(ms / 86400000),
      h: Math.floor((ms % 86400000) / 3600000),
      m: Math.floor((ms % 3600000) / 60000),
      s: Math.floor((ms % 60000) / 1000),
    };
  });

  // ── lockable live badge (Storm Incursion) ───────────────────────────────
  readonly badgeState = computed(() => {
    const badge = this.header().badge;
    if (!badge) return null;
    const d = new Date(this.now());
    const today = d.toISOString().slice(0, 10);
    const nowMin = d.getUTCHours() * 60 + d.getUTCMinutes();
    // Prefer day offsets from this occurrence's eventStart (so a fresh
    // occurrence tracks its own window); fall back to the fixed dates.
    const start = this.startMs();
    const offDate = (off: number | undefined, fixed: string): string => {
      if (off != null && Number.isFinite(start)) return new Date(start + off * 86400000).toISOString().slice(0, 10);
      return fixed;
    };
    const startDate = offDate(badge.startDayOffset, badge.startDate);
    const endDate = offDate(badge.endDayOffset, badge.endDate);
    const inRange = today >= startDate && today <= endDate;

    // Time-aware boundaries: the schedule isn't "over" merely because it's the
    // end date — it's over only once the LAST window of the last day has closed.
    const lastWindowEnd = badge.windows.reduce((mx, w) => Math.max(mx, w.endMin), 0);
    const before = today < startDate;
    const over = today > endDate || (today === endDate && nowMin >= lastWindowEnd);
    // Is there another day of windows after today (within range)? If so, once
    // today's windows have all passed we point "next" at tomorrow's first slot;
    // on the final day we do NOT wrap (that was the "shows 01:00 forever" bug).
    const tomorrow = new Date(this.now() + 86400000).toISOString().slice(0, 10);
    const hasTomorrow = tomorrow <= endDate;

    let live = false;
    let nextStart: number | null = null;
    for (const w of badge.windows) {
      if (inRange && nowMin >= w.startMin && nowMin < w.endMin) live = true;
      if (inRange && nowMin < w.startMin && nextStart === null) nextStart = w.startMin;
    }
    // Wrap to tomorrow's first window only when today's are done AND a tomorrow
    // exists; never on/after the final window of the last day.
    if (nextStart === null && !over && hasTomorrow && badge.windows.length) nextStart = badge.windows[0].startMin;

    // Once over, if the badge has an "after" CTA (e.g. Invasion → Attack-Defense),
    // surface it as an active button instead of an idle lock.
    if (over && badge.afterLabelKey) {
      return {
        badge,
        live: false,
        locked: false,
        lockedKey: null,
        nextLabel: '',
        after: {
          labelKey: badge.afterLabelKey,
          glyph: badge.afterGlyph ?? badge.glyph,
          jumpToTab: badge.afterJumpToTab,
          jumpToAnchor: badge.afterJumpToAnchor,
        },
      };
    }

    const lockedKey = before ? badge.lockedBeforeKey : over ? badge.lockedAfterKey : null;
    const nextLabel = nextStart !== null ? this.minToHHMM(nextStart) : '';
    return { badge, live, locked: before || over, lockedKey, nextLabel, after: null };
  });

  private fmt(iso?: string): string {
    return this.fmtMs(Date.parse(iso ?? ''));
  }
  private fmtMs(ms: number): string {
    if (!Number.isFinite(ms)) return '—';
    return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  private minToHHMM(min: number): string {
    const h = Math.floor(min / 60);
    const m = min % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  onButton(b: { jumpToTab?: string; jumpToAnchor?: string; help?: boolean }): void {
    if (b.help) {
      this.helpOpen.set(true);
      return;
    }
    if (b.jumpToTab || b.jumpToAnchor) this.jump.emit({ tab: b.jumpToTab, anchor: b.jumpToAnchor });
  }
  onBadge(): void {
    const s = this.badgeState();
    if (!s || s.locked) return;
    // The "after" CTA (e.g. Invasion) jumps to its own target; otherwise the
    // live/next badge jumps to the badge's default target.
    if (s.after && (s.after.jumpToTab || s.after.jumpToAnchor)) {
      this.jump.emit({ tab: s.after.jumpToTab, anchor: s.after.jumpToAnchor });
      return;
    }
    if (s.badge.jumpToTab || s.badge.jumpToAnchor) {
      this.jump.emit({ tab: s.badge.jumpToTab, anchor: s.badge.jumpToAnchor });
    }
  }
}
