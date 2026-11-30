import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';
import type { EventData } from '@shared/models/event-data.model';
import { beheStats, calcBehemoth } from '@shared/models/behemoth-blessings';

/** Compact big-number formatter: 5,000,000,000 → "5B", verbatim from v1.0. */
function fmtBig(n: number): string {
  const s = n < 0 ? '-' : '';
  n = Math.abs(n);
  if (n >= 1e9) return s + (n / 1e9).toFixed(2).replace(/\.?0+$/, '') + 'B';
  if (n >= 1e6) return s + (n / 1e6).toFixed(2).replace(/\.?0+$/, '') + 'M';
  if (n >= 1e3) return s + (n / 1e3).toFixed(1).replace(/\.?0+$/, '') + 'K';
  return s + String(Math.round(n));
}

interface SideOut {
  ownerEarns: string;
  citPts: string;
  remPts: string;
  remSlain: boolean;
  enemyEarns: string;
  chip: string;
  burned: number;
  stackPts: string;
  killPts: string;
}

/**
 * Score Projector (Behemoth Attack-Defense) — a 1:1 port of v1.0's invasion
 * calculator. Each side drags its Behemoth's HP% (how far it's been beaten
 * down) and time-alive; the widget projects invasion points. Max HP + siege
 * come from that server's owned Bloodline Blessings (beheStats), and the HP bar
 * is segmented by Undying-stack ticks. Each column shows points the elephant
 * scores FOR its owner (citadel damage + remaining HP) and the points the
 * opponent scores AGAINST it (chip damage + stacks burned + kill). The footer
 * sums each side's grand total (own-owner + offense vs the other) and names the
 * leader. Self-contained — binds the whole EventData to read blessings.
 */
@Component({
  selector: 'app-behemoth-calc',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <p class="bk-sub">
      Drag each Behemoth's <strong>health</strong> (how far it's been beaten down) and <strong>time alive</strong> to
      project invasion points. Ticks on the health bar mark each <strong>Undying Force stack</strong>. Max HP &amp;
      siege come from each server's Bloodline Blessings above.
    </p>
    <div class="bk-grid">
      <!-- OURS (blue) -->
      <div class="bk-side us">
        <h5>Our Behemoth · {{ ourLabel() }}</h5>
        <div class="bk-row">
          <div class="clab"><span>Health remaining</span><span class="cval">{{ usHp() }}%</span></div>
          <div class="hp-track">
            <input type="range" class="rng-us" min="0" max="100" [value]="usHp()" (input)="usHp.set(+$any($event.target).value)" />
          </div>
          <div class="hp-ticks">
            @for (t of usTicks(); track t.i) {
              <span [style.left.%]="t.pct">★{{ t.i }}</span>
            }
          </div>
        </div>
        <div class="bk-behe">🐘</div>
        <div class="bk-row">
          <div class="clab"><span>Time alive</span><span class="cval">{{ usTime() }}m</span></div>
          <input type="range" class="rng-us" min="0" max="90" [value]="usTime()" (input)="usTime.set(+$any($event.target).value)" />
        </div>
        <div class="bk-out">
          <div class="co-line"><b>Points FOR us</b><b>{{ us().ownerEarns }}</b></div>
          <div class="co-line sub"><span>Citadel damage dealt</span><b>{{ us().citPts }}</b></div>
          <div class="co-line sub"><span>Remaining-HP score{{ us().remSlain ? ' (SLAIN)' : '' }}</span><b>{{ us().remPts }}</b></div>
          <div class="co-line"><b>Points AGAINST us</b><b>{{ us().enemyEarns }}</b></div>
          <div class="co-line sub"><span>Chip damage taken</span><b>{{ us().chip }}</b></div>
          <div class="co-line sub"><span>Stacks burned ({{ us().burned }})</span><b>{{ us().stackPts }}</b></div>
          <div class="co-line sub"><span>Slain bonus</span><b>{{ us().killPts }}</b></div>
        </div>
      </div>
      <!-- THEIRS (red) -->
      <div class="bk-side them">
        <h5>Enemy Behemoth · {{ oppLabel() }}</h5>
        <div class="bk-row">
          <div class="clab"><span>Health remaining</span><span class="cval">{{ thHp() }}%</span></div>
          <div class="hp-track">
            <input type="range" class="rng-them" min="0" max="100" [value]="thHp()" (input)="thHp.set(+$any($event.target).value)" />
          </div>
          <div class="hp-ticks">
            @for (t of thTicks(); track t.i) {
              <span [style.left.%]="t.pct">★{{ t.i }}</span>
            }
          </div>
        </div>
        <div class="bk-behe">🐘</div>
        <div class="bk-row">
          <div class="clab"><span>Time alive</span><span class="cval">{{ thTime() }}m</span></div>
          <input type="range" class="rng-them" min="0" max="90" [value]="thTime()" (input)="thTime.set(+$any($event.target).value)" />
        </div>
        <div class="bk-out">
          <div class="co-line"><b>Points FOR them</b><b>{{ th().ownerEarns }}</b></div>
          <div class="co-line sub"><span>Citadel damage dealt</span><b>{{ th().citPts }}</b></div>
          <div class="co-line sub"><span>Remaining-HP score{{ th().remSlain ? ' (SLAIN)' : '' }}</span><b>{{ th().remPts }}</b></div>
          <div class="co-line"><b>Points AGAINST them</b><b>{{ th().enemyEarns }}</b></div>
          <div class="co-line sub"><span>Chip damage taken</span><b>{{ th().chip }}</b></div>
          <div class="co-line sub"><span>Stacks burned ({{ th().burned }})</span><b>{{ th().stackPts }}</b></div>
          <div class="co-line sub"><span>Slain bonus</span><b>{{ th().killPts }}</b></div>
        </div>
      </div>
    </div>
    <div class="bk-diff" [class]="diff().cls">
      <div class="cd-totals">
        <span class="cd-t us">OUR TOTAL {{ diff().ourTotal }}</span>
        <span class="cd-t them">THEIR TOTAL {{ diff().theirTotal }}</span>
      </div>
      <div class="cd-lead" [innerHTML]="diff().lead"></div>
      <div class="cd-sub">{{ diff().sub }}</div>
    </div>
    <p class="bk-note">
      Projection only — models chip damage, Undying stacks burned, the kill bonus, and remaining-HP score. Actual
      scoring also includes citadel damage from other sources.
    </p>
  `,
  styleUrl: './behemoth-calc.component.scss',
})
export class BehemothCalcComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input.required<unknown>();

  readonly usHp = signal(100);
  readonly usTime = signal(90);
  readonly thHp = signal(100);
  readonly thTime = signal(90);

  private readonly ev = computed<EventData | null>(() => {
    const d = this.data() as EventData | undefined;
    return d && typeof d === 'object' && 'meta' in d ? d : null;
  });

  readonly ourLabel = computed(() => (this.config().options as { ourLabel?: string })?.ourLabel ?? '#008');
  readonly oppLabel = computed(() => (this.config().options as { oppLabel?: string })?.oppLabel ?? '#077');

  private readonly usStats = computed(() => beheStats(this.ev()?.blessings?.us ?? []));
  private readonly thStats = computed(() => beheStats(this.ev()?.blessings?.them ?? []));

  /** Undying-stack ticks placed by HP value (left→right as HP decreases). */
  private ticks(stacks: number): { i: number; pct: number }[] {
    const lives = stacks + 1;
    const seg = 100 / lives;
    const out: { i: number; pct: number }[] = [];
    for (let i = 1; i < lives; i++) out.push({ i, pct: 100 - i * seg });
    return out;
  }
  readonly usTicks = computed(() => this.ticks(this.usStats().stacks));
  readonly thTicks = computed(() => this.ticks(this.thStats().stacks));

  private calc(hpPct: number, timeMin: number, stats: { hp: number; siege: number; stacks: number }): SideOut {
    const c = calcBehemoth(hpPct, timeMin, stats.hp, stats.siege, stats.stacks);
    return {
      ownerEarns: fmtBig(c.ownerEarns),
      citPts: fmtBig(c.citPts),
      remPts: fmtBig(c.remPts),
      remSlain: c.slain,
      enemyEarns: fmtBig(c.enemyEarns),
      chip: fmtBig(c.chip),
      burned: c.burned,
      stackPts: fmtBig(c.stackPts),
      killPts: fmtBig(c.killPts),
    };
  }

  readonly us = computed(() => this.calc(this.usHp(), this.usTime(), this.usStats()));
  readonly th = computed(() => this.calc(this.thHp(), this.thTime(), this.thStats()));

  readonly diff = computed(() => {
    const us = calcBehemoth(this.usHp(), this.usTime(), this.usStats().hp, this.usStats().siege, this.usStats().stacks);
    const th = calcBehemoth(this.thHp(), this.thTime(), this.thStats().hp, this.thStats().siege, this.thStats().stacks);
    // A side's grand total = owner points from ITS OWN behemoth + offense it
    // deals to the OTHER behemoth (that behemoth's enemyEarns).
    const ourTotal = us.ownerEarns + th.enemyEarns;
    const theirTotal = th.ownerEarns + us.enemyEarns;
    const d = ourTotal - theirTotal;
    const base = { ourTotal: fmtBig(ourTotal), theirTotal: fmtBig(theirTotal) };
    if (Math.abs(d) < 1) return { ...base, cls: 'tie', lead: 'Dead even', sub: `${fmtBig(ourTotal)} vs ${fmtBig(theirTotal)}` };
    if (d > 0) return { ...base, cls: 'us', lead: `&#9664; ${this.ourLabel()} leads`, sub: `by ${fmtBig(d)}` };
    return { ...base, cls: 'them', lead: `${this.oppLabel()} leads &#9654;`, sub: `by ${fmtBig(-d)}` };
  });
}
