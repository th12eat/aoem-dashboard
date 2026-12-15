import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CalendarService } from '@core/calendar/calendar.service';
import { toISODate, type EventOccurrence } from '@core/calendar/event-occurrences';

type View = 'day' | 'week' | 'month';

interface DayCell {
  iso: string;
  dayNum: number;
  inMonth: boolean; // month view: whether the cell belongs to the focused month
  isToday: boolean;
  occ: EventOccurrence[];
}

/**
 * Member-facing events calendar. Reads Catherine event occurrences via
 * CalendarService and renders them in three zoom levels:
 *   • week  (default) — 7 day columns with timed chips
 *   • day   — a single day, hour-ordered list (finer granularity)
 *   • month — a classic month grid for the upcoming-KvK bird's-eye view
 *
 * All times are UTC (Catherine stores HH:MM UTC); a small note says so. The
 * component is self-contained: give it nothing and it shows the current week.
 * It does NOT gate itself — the parent decides whether to render it (members
 * only) or show the recruitment ad instead.
 */
@Component({
  selector: 'app-event-calendar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="cal">
      <div class="cal-toolbar">
        <div class="cal-nav">
          <button type="button" class="cal-btn" (click)="step(-1)" aria-label="Previous">‹</button>
          <button type="button" class="cal-btn cal-today" (click)="goToday()">Today</button>
          <button type="button" class="cal-btn" (click)="step(1)" aria-label="Next">›</button>
        </div>
        <div class="cal-title">{{ rangeLabel() }}</div>
        <div class="cal-views">
          @for (v of views; track v) {
            <button type="button" class="cal-view" [class.on]="view() === v" (click)="setView(v)">{{ v }}</button>
          }
        </div>
      </div>

      @if (loading()) {
        <div class="cal-empty">Loading events…</div>
      } @else {
        @switch (view()) {
          @case ('month') {
            <div class="cal-grid month">
              @for (w of weekdayLabels; track w) {
                <div class="cal-dow">{{ w }}</div>
              }
              @for (c of monthCells(); track c.iso) {
                <div class="cal-cell" [class.dim]="!c.inMonth" [class.today]="c.isToday">
                  <div class="cal-daynum">{{ c.dayNum }}</div>
                  @for (o of c.occ; track $index) {
                    <div class="cal-chip" [class.kvk]="o.isKvk" [title]="chipTitle(o)">
                      @if (o.time) { <span class="cal-time">{{ o.time }}</span> }
                      <span class="cal-name">{{ o.event.name }}</span>
                    </div>
                  }
                </div>
              }
            </div>
          }
          @case ('week') {
            <div class="cal-grid week">
              @for (c of weekCells(); track c.iso) {
                <div class="cal-col" [class.today]="c.isToday">
                  <div class="cal-colhead">
                    <span class="cal-dow">{{ weekdayLabels[(c.dayNum + 0) % 7] }}</span>
                  </div>
                  <div class="cal-colhead2">{{ shortDate(c.iso) }}</div>
                  <div class="cal-colbody">
                    @for (o of c.occ; track $index) {
                      <div class="cal-chip" [class.kvk]="o.isKvk" [title]="chipTitle(o)">
                        @if (o.time) { <span class="cal-time">{{ o.time }}{{ o.endTime ? '–' + o.endTime : '' }}</span> }
                        <span class="cal-name">{{ o.event.name }}</span>
                        <span class="cal-scope">{{ scopeLabel(o.event.scope) }}</span>
                      </div>
                    } @empty {
                      <div class="cal-none">—</div>
                    }
                  </div>
                </div>
              }
            </div>
          }
          @case ('day') {
            <div class="cal-day">
              @for (o of dayOcc(); track $index) {
                <div class="cal-row" [class.kvk]="o.isKvk">
                  <div class="cal-row-time">{{ o.time ?? 'all day' }}{{ o.endTime ? '–' + o.endTime : '' }}</div>
                  <div class="cal-row-main">
                    <span class="cal-name">{{ o.event.name }}</span>
                    <span class="cal-scope">{{ scopeLabel(o.event.scope) }}</span>
                  </div>
                </div>
              } @empty {
                <div class="cal-empty">No events this day.</div>
              }
            </div>
          }
        }
        <div class="cal-foot">All times UTC · {{ count() }} event{{ count() === 1 ? '' : 's' }} in view</div>
      }
    </div>
  `,
  styleUrl: './event-calendar.component.scss',
})
export class EventCalendarComponent {
  private readonly calendar = inject(CalendarService);

  protected readonly views: View[] = ['day', 'week', 'month'];
  protected readonly weekdayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

  protected readonly view = signal<View>('week');
  /** Focus date (UTC midnight) — the anchor of the current view. */
  protected readonly focus = signal<Date>(this.startOfTodayUtc());
  protected readonly loading = signal(true);
  private readonly occ = signal<EventOccurrence[]>([]);

  private readonly todayISO = toISODate(this.startOfTodayUtc());

  constructor() {
    void this.refresh();
  }

  // ── window bounds for the current view ──────────────────────────────────────
  private windowBounds(): { from: Date; to: Date } {
    const f = this.focus();
    if (this.view() === 'day') return { from: new Date(f), to: new Date(f) };
    if (this.view() === 'week') {
      const from = this.startOfWeek(f);
      const to = new Date(from);
      to.setUTCDate(to.getUTCDate() + 6);
      return { from, to };
    }
    // month: pad to full weeks (Mon-start) so the grid is rectangular
    const first = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth(), 1));
    const last = new Date(Date.UTC(f.getUTCFullYear(), f.getUTCMonth() + 1, 0));
    const from = this.startOfWeek(first);
    const to = this.startOfWeek(last);
    to.setUTCDate(to.getUTCDate() + 6);
    return { from, to };
  }

  private async refresh(): Promise<void> {
    this.loading.set(true);
    const { from, to } = this.windowBounds();
    const occ = await this.calendar.occurrences(toISODate(from), toISODate(to));
    this.occ.set(occ);
    this.loading.set(false);
  }

  // ── derived cells ───────────────────────────────────────────────────────────
  private byDate = computed(() => {
    const map = new Map<string, EventOccurrence[]>();
    for (const o of this.occ()) {
      const arr = map.get(o.date) ?? [];
      arr.push(o);
      map.set(o.date, arr);
    }
    return map;
  });

  protected readonly count = computed(() => this.occ().length);

  protected readonly weekCells = computed<DayCell[]>(() => {
    const from = this.startOfWeek(this.focus());
    return Array.from({ length: 7 }, (_, i) => this.cell(from, i, from.getUTCMonth()));
  });

  protected readonly monthCells = computed<DayCell[]>(() => {
    const { from, to } = this.windowBounds();
    const focusMonth = this.focus().getUTCMonth();
    const days = Math.round((to.getTime() - from.getTime()) / 86_400_000) + 1;
    return Array.from({ length: days }, (_, i) => this.cell(from, i, focusMonth));
  });

  protected readonly dayOcc = computed<EventOccurrence[]>(() => this.byDate().get(toISODate(this.focus())) ?? []);

  private cell(from: Date, offset: number, focusMonth: number): DayCell {
    const d = new Date(from);
    d.setUTCDate(d.getUTCDate() + offset);
    const iso = toISODate(d);
    return {
      iso,
      dayNum: d.getUTCDate(),
      inMonth: d.getUTCMonth() === focusMonth,
      isToday: iso === this.todayISO,
      occ: this.byDate().get(iso) ?? [],
    };
  }

  // ── navigation ────────────────────────────────────────────────────────────
  protected setView(v: View): void {
    this.view.set(v);
    void this.refresh();
  }

  protected step(dir: 1 | -1): void {
    const f = new Date(this.focus());
    if (this.view() === 'day') f.setUTCDate(f.getUTCDate() + dir);
    else if (this.view() === 'week') f.setUTCDate(f.getUTCDate() + 7 * dir);
    else f.setUTCMonth(f.getUTCMonth() + dir);
    this.focus.set(f);
    void this.refresh();
  }

  protected goToday(): void {
    this.focus.set(this.startOfTodayUtc());
    void this.refresh();
  }

  // ── labels / formatting ─────────────────────────────────────────────────────
  protected readonly rangeLabel = computed(() => {
    const f = this.focus();
    if (this.view() === 'month') {
      return f.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    }
    if (this.view() === 'day') {
      return f.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
    }
    const from = this.startOfWeek(f);
    const to = new Date(from);
    to.setUTCDate(to.getUTCDate() + 6);
    const a = from.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    const b = to.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
    return `${a} – ${b}`;
  });

  protected shortDate(iso: string): string {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  protected scopeLabel(scope: string): string {
    return scope === 'server' ? 'Server' : scope;
  }

  protected chipTitle(o: EventOccurrence): string {
    const t = o.time ? `${o.time}${o.endTime ? '–' + o.endTime : ''} UTC · ` : '';
    return `${t}${o.event.name} (${this.scopeLabel(o.event.scope)})`;
  }

  // ── date helpers (UTC, Mon-start weeks) ──────────────────────────────────────
  private startOfTodayUtc(): Date {
    const n = new Date();
    return new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()));
  }

  private startOfWeek(d: Date): Date {
    const r = new Date(d);
    const dow = (r.getUTCDay() + 6) % 7; // Mon=0
    r.setUTCDate(r.getUTCDate() - dow);
    return r;
  }
}
