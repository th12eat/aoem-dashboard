import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { ChaosRiftData, ChaosRiftSession } from '@shared/models/event-data.model';

/** The three fixed daily session times (UTC), indexed 1–3. */
const SESSION_TIMES = ['02:00', '12:00', '20:00'];
const DAYS = [1, 2, 3];

interface Cell {
  session?: ChaosRiftSession;
  result: 'win' | 'loss' | 'draw' | '';
  kingdom: string;
  alliance: string;
  servers: string;
}

/**
 * Chaos Rift session tracker — the 3-day × 3-session (02/12/20 UTC) Rift
 * Battlefield grid, modelled after Primordial's workshop cadence but with
 * per-session results. Binds `chaosRift` (ChaosRiftData); each cell shows that
 * session's servers, result (colour-coded), and the Kingdom/Alliance points we
 * scored. Our running totals sit above the grid. Renders nothing until data
 * exists (an admin fills it in the data editor).
 */
@Component({
  selector: 'app-chaos-rift-sessions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (data(); as d) {
      <div class="cr-totals">
        <div class="cr-total">
          <div class="cr-total-val">{{ fmt(d.kingdomPointsTotal) }}</div>
          <div class="cr-total-lbl">Our Kingdom Points</div>
        </div>
        <div class="cr-total">
          <div class="cr-total-val">{{ fmt(d.alliancePointsTotal) }}</div>
          <div class="cr-total-lbl">Our Alliance Points</div>
        </div>
      </div>

      <table class="cr-grid">
        <thead>
          <tr>
            <th class="cr-corner">Day</th>
            @for (t of times; track t) {
              <th>{{ t }} UTC</th>
            }
          </tr>
        </thead>
        <tbody>
          @for (day of days; track day) {
            <tr>
              <th class="cr-day">Day {{ day }}</th>
              @for (si of [1, 2, 3]; track si) {
                @let c = cell(day, si);
                <td class="cr-cell" [attr.data-r]="c.result">
                  @if (c.servers || c.result || c.kingdom || c.alliance) {
                    <div class="cr-res">{{ resultLabel(c.result) }}</div>
                    @if (c.servers) {
                      <div class="cr-srv">{{ c.servers }}</div>
                    }
                    <div class="cr-pts">
                      @if (c.kingdom) {
                        <span class="cr-k">👑 {{ c.kingdom }}</span>
                      }
                      @if (c.alliance) {
                        <span class="cr-a">🏰 {{ c.alliance }}</span>
                      }
                    </div>
                  } @else {
                    <span class="cr-empty">—</span>
                  }
                </td>
              }
            </tr>
          }
        </tbody>
      </table>
      <p class="cr-note">
        Each contest day the Rift Battlefield opens at 02:00 / 12:00 / 20:00 UTC (3h each). Results + points are
        recorded per session by an admin.
      </p>
    }
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .cr-totals {
        display: flex;
        gap: 12px;
        margin-bottom: 14px;
      }
      .cr-total {
        flex: 1;
        background: var(--bg-card2);
        border: 1px solid var(--border);
        border-radius: 10px;
        padding: 12px;
        text-align: center;
      }
      .cr-total-val {
        font-family: var(--font-display);
        font-size: var(--fs-stat);
        color: var(--kvk-accent);
        line-height: 1;
      }
      .cr-total-lbl {
        margin-top: 4px;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
      }
      .cr-grid {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
      }
      .cr-grid th {
        font-family: var(--font-ui);
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--text-muted);
        padding: 6px;
        text-align: center;
      }
      .cr-grid th.cr-day {
        text-align: left;
        color: var(--text-secondary);
      }
      .cr-cell {
        border: 1px solid var(--border);
        border-radius: 8px;
        padding: 8px;
        vertical-align: top;
        text-align: center;
        height: 64px;
      }
      .cr-cell[data-r='win'] {
        background: rgba(47, 210, 122, 0.12);
        border-color: rgba(47, 210, 122, 0.45);
      }
      .cr-cell[data-r='loss'] {
        background: rgba(196, 61, 61, 0.12);
        border-color: var(--accent-red-dim);
      }
      .cr-cell[data-r='draw'] {
        background: var(--bg-card2);
      }
      .cr-res {
        font-family: var(--font-ui);
        font-weight: 700;
        font-size: var(--fs-label);
      }
      .cr-cell[data-r='win'] .cr-res {
        color: #2fd27a;
      }
      .cr-cell[data-r='loss'] .cr-res {
        color: var(--accent-red);
      }
      .cr-srv {
        font-size: var(--fs-micro);
        color: var(--text-secondary);
        margin-top: 2px;
      }
      .cr-pts {
        margin-top: 4px;
        display: flex;
        gap: 8px;
        justify-content: center;
        flex-wrap: wrap;
        font-size: var(--fs-micro);
        font-variant-numeric: tabular-nums;
      }
      .cr-k {
        color: var(--text-primary);
      }
      .cr-a {
        color: var(--text-secondary);
      }
      .cr-empty {
        color: var(--text-muted);
      }
      .cr-note {
        margin: 10px 0 0;
        font-size: var(--fs-micro);
        color: var(--text-muted);
        line-height: 1.5;
      }
    `,
  ],
})
export class ChaosRiftSessionsComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input.required<ChaosRiftData | null>();

  protected readonly times = SESSION_TIMES;
  protected readonly days = DAYS;

  /** The session cell for a (day, sessionIndex), or an empty placeholder. */
  protected cell(day: number, sessionIndex: number): Cell {
    const s = this.data()?.sessions.find(x => x.day === day && x.sessionIndex === sessionIndex);
    return {
      session: s,
      result: s?.result ?? '',
      servers: s?.servers ?? '',
      kingdom: s?.kingdomPoints ? this.fmt(s.kingdomPoints) : '',
      alliance: s?.alliancePoints ? this.fmt(s.alliancePoints) : '',
    };
  }

  protected resultLabel(r: Cell['result']): string {
    return r === 'win' ? 'WIN' : r === 'loss' ? 'LOSS' : r === 'draw' ? 'DRAW' : '';
  }

  /** Compact number (12345 → "12.3K", 2_000_000 → "2M"). */
  protected fmt(n: number): string {
    if (!n) return '0';
    const abs = Math.abs(n);
    if (abs >= 1e9) return (n / 1e9).toFixed(2).replace(/\.0+$/, '') + 'B';
    if (abs >= 1e6) return (n / 1e6).toFixed(2).replace(/\.0+$/, '') + 'M';
    if (abs >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return String(n);
  }
}
