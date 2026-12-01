import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { EventData } from '@shared/models/event-data.model';
import { BLESSING_ROWS, blessOpenNodes, type BlessingRow } from '@shared/models/behemoth-blessings';
import { fmtServer } from '@shared/utils/corners';

type CellState = 'base' | 'owned' | 'open' | 'locked' | 'none';
interface Cell {
  value: string;
  us: CellState;
  them: CellState;
}
interface Row {
  name: string;
  buff: string;
  t1: Cell | null;
  t2: Cell | null;
}

/**
 * Bloodline Blessings table (Behemoth) — the 1:1 port of v1.0's blessings grid
 * WITH its live data connection: each Tier I/II cell is lit per side from the
 * owned-node lists (BlessingsData). Owned → that side's colour, open → gold
 * pulse (next unlock), locked → greyed. Base (step-0) rows are always on. Binds
 * to `blessings`; a missing slice falls back to all-locked (static reference).
 */
@Component({
  selector: 'app-behemoth-blessings',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table class="bl-tbl">
      <thead>
        <tr>
          <th rowspan="2" class="bl-nm">Blessing</th>
          <th rowspan="2" class="bl-nm bl-bf">Buff</th>
          <th colspan="2" class="bl-grp us">{{ ourLabel() }}</th>
          <th colspan="2" class="bl-grp them">{{ oppLabel() }}</th>
        </tr>
        <tr>
          <th class="bl-t">I</th>
          <th class="bl-t">II</th>
          <th class="bl-t">I</th>
          <th class="bl-t">II</th>
        </tr>
      </thead>
      <tbody>
        @for (r of rows(); track r.name) {
          <tr>
            <td class="bl-name">{{ r.name }}</td>
            <td class="bl-bf">{{ r.buff }}</td>
            <!-- US I / II -->
            <td class="bl-v" [class]="r.t1 ? r.t1.us : 'none'">{{ r.t1 ? r.t1.value : '–' }}</td>
            <td class="bl-v" [class]="r.t2 ? r.t2.us : 'none'">{{ r.t2 ? r.t2.value : '–' }}</td>
            <!-- THEM I / II -->
            <td class="bl-v" [class]="r.t1 ? r.t1.them : 'none'">{{ r.t1 ? r.t1.value : '–' }}</td>
            <td class="bl-v" [class]="r.t2 ? r.t2.them : 'none'">{{ r.t2 ? r.t2.value : '–' }}</td>
          </tr>
        }
      </tbody>
    </table>
    <div class="bl-legend">
      <span class="lg-us">■ {{ ourLabel() }} owned</span>
      <span class="lg-them">■ {{ oppLabel() }} owned</span>
      <span class="lg-open">■ Open to donate next</span>
      <span class="lg-none">■ Locked</span>
    </div>
  `,
  styleUrl: './behemoth-blessings.component.scss',
})
export class BehemothBlessingsComponent {
  readonly config = input.required<WidgetConfig>();
  /** Bound to the whole EventData (reads blessings + meta.kingdoms for labels). */
  readonly data = input.required<unknown>();

  private readonly ev = computed<EventData | null>(() => {
    const d = this.data() as EventData | undefined;
    return d && typeof d === 'object' && 'meta' in d ? d : null;
  });

  /** Hashed server labels (#008 / #077) derived from the kingdoms — the opponent
   * # varies per matchup, so it can't be a static config string. */
  readonly ourLabel = computed(() => {
    const k = this.ev()?.meta.kingdoms.find(x => x.us);
    return k ? fmtServer(k.server, 'hashed') : 'Us';
  });
  readonly oppLabel = computed(() => {
    const k = this.ev()?.meta.kingdoms.find(x => !x.us);
    return k ? fmtServer(k.server, 'hashed') : 'Opponent';
  });

  readonly rows = computed<Row[]>(() => {
    const d = this.ev()?.blessings;
    const usOwned = new Set(d?.us ?? []);
    const themOwned = new Set(d?.them ?? []);
    const usOpen = blessOpenNodes(d?.us ?? []);
    const themOpen = blessOpenNodes(d?.them ?? []);

    const cell = (t: BlessingRow['t1'] | BlessingRow['t2']): Cell | null => {
      if (!t) return null;
      if ('base' in t) return { value: t.value, us: 'base', them: 'base' };
      const state = (owned: Set<string>, open: Set<string>): CellState =>
        owned.has(t.node) ? 'owned' : open.has(t.node) ? 'open' : 'locked';
      return { value: t.value, us: state(usOwned, usOpen), them: state(themOwned, themOpen) };
    };

    return BLESSING_ROWS.map(r => ({ name: r.name, buff: r.buff, t1: cell(r.t1), t2: cell(r.t2) }));
  });
}
