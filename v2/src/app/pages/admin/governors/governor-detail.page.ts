import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { GovernorStore } from '@core/governor/governor.store';
import { meritPowerPct, type Governor, type GovernorAppearance } from '@core/governor/governor.schema';
import { formatRoster } from '@shared/utils/numeric';

/**
 * Governor detail — a read-only profile for one governor row: its current stored
 * stats plus every appearance we have across past KvK rosters (same name+server),
 * newest first. KvK docs are the only place historical snapshots live, so this is
 * the player's stat history "for free" without a new table.
 */
@Component({
  selector: 'app-governor-detail',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="gd-tag"><a class="gd-back" routerLink="/admin/governors">← Governors</a></div>
      <h1 class="kvk-title">{{ governor()?.name || 'GOVERNOR' }}</h1>
      <div class="kvk-subtitle">
        @if (governor(); as g) { #{{ g.server_number }}{{ g.alliance ? ' · ' + g.alliance : '' }} }
      </div>
    </header>

    <main class="gd">
      @if (loading()) {
        <p class="gd-muted">Loading…</p>
      } @else if (error()) {
        <p class="gd-err">{{ error() }}</p>
      } @else if (governor(); as g) {
        <!-- current stored stats -->
        <section class="gd-card">
          <h3 class="gd-h3">Current record</h3>
          <dl class="gd-dl">
            <dt>Server</dt><dd>#{{ g.server_number }}</dd>
            <dt>Alliance</dt><dd>{{ g.alliance || '—' }}</dd>
            <dt>Power</dt><dd>{{ stat(g.power) }}</dd>
            <dt>Merit</dt><dd>{{ stat(g.merit) }}</dd>
            <dt>M:P</dt><dd>{{ mp(g.power, g.merit) }}</dd>
            <dt>As of</dt><dd>{{ g.as_of || '—' }}</dd>
            <dt>Source</dt><dd>{{ g.source || '—' }}</dd>
          </dl>
        </section>

        <!-- KvK appearance history -->
        <section class="gd-card">
          <h3 class="gd-h3">KvK appearances ({{ appearances().length }})</h3>
          @if (apLoading()) {
            <p class="gd-muted">Scanning events…</p>
          } @else if (appearances().length === 0) {
            <p class="gd-muted">No past-KvK roster appearances found for this name on #{{ g.server_number }}.</p>
          } @else {
            <table class="gd-tbl">
              <thead>
                <tr><th>Event</th><th>Date</th><th class="gd-num">Rank</th><th>Alliance</th><th class="gd-num">Power</th><th class="gd-num">Merit</th><th class="gd-num">M:P</th></tr>
              </thead>
              <tbody>
                @for (a of appearances(); track $index) {
                  <tr>
                    <td>{{ a.eventTitle }}</td>
                    <td class="gd-muted">{{ a.date || '—' }}</td>
                    <td class="gd-num">{{ a.rank ?? '—' }}</td>
                    <td class="gd-val">{{ a.alliance || '—' }}</td>
                    <td class="gd-num">{{ stat(a.power) }}</td>
                    <td class="gd-num">{{ stat(a.merit) }}</td>
                    <td class="gd-num">{{ mp(a.power, a.merit) }}</td>
                  </tr>
                }
              </tbody>
            </table>
          }
        </section>
      } @else {
        <p class="gd-muted">Governor not found.</p>
      }
    </main>
  `,
  styles: [
    `
      :host { display: block; }
      .gd { max-width: var(--w-content); margin: 0 auto; padding: 16px 20px 48px; display: flex; flex-direction: column; gap: 16px; }
      .gd-back { color: var(--text-muted); text-decoration: none; }
      .gd-muted { color: var(--text-muted); }
      .gd-err { color: var(--accent-red); }
      .gd-card { border: 1px solid var(--border); border-radius: 12px; background: var(--bg-card); padding: 14px 18px; }
      .gd-h3 { margin: 0 0 8px; color: var(--kvk-accent); }
      .gd-dl { display: grid; grid-template-columns: 120px 1fr; gap: 6px 14px; margin: 0; }
      .gd-dl dt { color: var(--text-muted); text-transform: uppercase; font-size: var(--fs-micro); letter-spacing: 0.04em; align-self: center; }
      .gd-dl dd { margin: 0; }
      .gd-tbl { width: 100%; border-collapse: collapse; font-size: var(--fs-body); }
      .gd-tbl th { text-align: left; font-size: var(--fs-micro); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); padding: 6px 10px; border-bottom: 1px solid var(--border); }
      .gd-tbl td { padding: 7px 10px; border-bottom: 1px solid var(--border); }
      .gd-num { text-align: right; font-variant-numeric: tabular-nums; }
      .gd-val { color: var(--text-secondary); }
    `,
  ],
})
export class GovernorDetailPage {
  private readonly store = inject(GovernorStore);
  private readonly route = inject(ActivatedRoute);

  private readonly id = this.route.snapshot.paramMap.get('id') ?? '';
  protected readonly loading = signal(true);
  protected readonly apLoading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly governor = signal<Governor | null>(null);
  protected readonly appearances = signal<GovernorAppearance[]>([]);

  constructor() {
    void this.load();
  }

  protected stat(n: number | null | undefined): string {
    return n == null ? '—' : formatRoster(n);
  }
  protected mp(power: number | null | undefined, merit: number | null | undefined): string {
    const pct = meritPowerPct(power, merit);
    return pct ? pct.toFixed(0) + '%' : '—';
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      const g = await this.store.get(this.id);
      this.governor.set(g);
      this.loading.set(false);
      if (g) {
        this.apLoading.set(true);
        try {
          this.appearances.set(await this.store.listAppearances(g.name, g.server_number));
        } finally {
          this.apLoading.set(false);
        }
      } else {
        this.apLoading.set(false);
      }
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load the governor.');
      this.loading.set(false);
      this.apLoading.set(false);
    }
  }
}
