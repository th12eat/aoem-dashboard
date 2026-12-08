import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MemberProfileStore } from '@core/member/member-profile.store';
import { PageTitleService } from '@core/services/page-title.service';
import type { Alliance } from '@core/member/member-profile.schema';

/**
 * Alliances hub — a card per active alliance, each linking to its own page. A
 * general-navigation destination (any signed-in member); today each alliance
 * page shows the leadership hierarchy, with more alliance features to come.
 */
@Component({
  selector: 'app-alliances-hub',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag">Alliances</div>
      <h1 class="kvk-title">ALLIANCES</h1>
      <div class="kvk-subtitle">Pick an alliance to see its leadership</div>
    </header>

    <main class="grid">
      @if (loading()) {
        <p class="al-muted">Loading…</p>
      } @else if (error()) {
        <p class="al-err">{{ error() }}</p>
      } @else if (alliances().length === 0) {
        <p class="al-muted">No alliances yet.</p>
      } @else {
        @for (a of alliances(); track a.id) {
          <a class="card" data-kvk="generic" [routerLink]="['/alliances', a.id]">
            <span class="card-tag">{{ a.tag }}</span>
            <span class="card-title">{{ a.name }}</span>
            <span class="card-sub">Leadership hierarchy</span>
          </a>
        }
      }
    </main>
  `,
  styles: [
    `
      .grid {
        max-width: var(--w-content);
        margin: 0 auto;
        padding: 0 20px 48px;
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
        gap: 16px;
      }
      .al-muted {
        color: var(--text-muted);
      }
      .al-err {
        color: var(--accent-red);
      }
      .card {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 20px;
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-left: 3px solid var(--kvk-accent);
        border-radius: 10px;
        text-decoration: none;
        transition:
          transform 0.12s,
          border-color 0.12s;
      }
      .card:hover {
        transform: translateY(-2px);
        border-color: var(--kvk-accent-dim);
      }
      .card-tag {
        font-size: var(--fs-h3, 1.2rem);
        color: var(--kvk-accent);
      }
      .card-title {
        font-family: var(--font-display);
        font-size: var(--fs-h2);
        letter-spacing: 1px;
        color: var(--text-primary);
      }
      .card-sub {
        font-family: var(--font-ui);
        font-size: var(--fs-label);
        color: var(--text-secondary);
      }
    `,
  ],
})
export class AlliancesHubPage {
  private readonly store = inject(MemberProfileStore);
  private readonly pageTitle = inject(PageTitleService);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly alliances = signal<Alliance[]>([]);

  constructor() {
    this.pageTitle.set('Alliances');
    this.pageTitle.setTheme('generic');
    void this.load();
  }

  private async load(): Promise<void> {
    try {
      this.alliances.set(await this.store.listAlliances());
    } catch (e) {
      this.error.set(e instanceof Error ? e.message : 'Failed to load alliances.');
    } finally {
      this.loading.set(false);
    }
  }
}
