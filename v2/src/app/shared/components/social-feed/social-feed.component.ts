import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import type { SocialCreator } from '@core/landing/landing.schema';

type RegionFilter = 'na' | 'sa';

/**
 * Curated community-content card. Shows the hand-maintained creator list from
 * landing.config.ts as outbound links (no platform API keys needed). A region
 * toggle prioritises creators by viewer locale — North America surfaces the
 * English-first creators, South America the Spanish-first ones — with 'global'
 * creators always shown. The prioritised group renders first; the rest follow
 * under a muted "also" divider so nothing is hidden, just re-ordered.
 */
@Component({
  selector: 'app-social-feed',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="sf">
      <div class="sf-toolbar">
        <span class="sf-label">Region</span>
        <div class="sf-toggle">
          <button type="button" [class.on]="region() === 'na'" (click)="region.set('na')">🌎 NA / EN</button>
          <button type="button" [class.on]="region() === 'sa'" (click)="region.set('sa')">🌎 SA / ES</button>
        </div>
      </div>

      <div class="sf-list">
        @for (c of primary(); track c.url) {
          <a class="sf-item" [href]="c.url" target="_blank" rel="noopener">
            <span class="sf-ico" [class]="'p-' + c.platform">{{ icon(c.platform) }}</span>
            <span class="sf-main">
              <span class="sf-name">{{ c.name }}</span>
              @if (c.blurb) { <span class="sf-blurb">{{ c.blurb }}</span> }
            </span>
            <span class="sf-lang">{{ c.lang.toUpperCase() }}</span>
          </a>
        }
      </div>

      @if (secondary().length) {
        <div class="sf-divider">Also worth a watch</div>
        <div class="sf-list">
          @for (c of secondary(); track c.url) {
            <a class="sf-item muted" [href]="c.url" target="_blank" rel="noopener">
              <span class="sf-ico" [class]="'p-' + c.platform">{{ icon(c.platform) }}</span>
              <span class="sf-main">
                <span class="sf-name">{{ c.name }}</span>
                @if (c.blurb) { <span class="sf-blurb">{{ c.blurb }}</span> }
              </span>
              <span class="sf-lang">{{ c.lang.toUpperCase() }}</span>
            </a>
          }
        </div>
      }
    </div>
  `,
  styleUrl: './social-feed.component.scss',
})
export class SocialFeedComponent {
  /** Curated creators (from LandingStore via the parent). */
  readonly creators = input<SocialCreator[]>([]);
  protected readonly region = signal<RegionFilter>('na');

  /** Prioritised group: creators matching the chosen region, plus globals. */
  protected readonly primary = computed<SocialCreator[]>(() =>
    this.creators().filter(c => c.region === this.region() || c.region === 'global'),
  );
  /** The rest (the other region's creators), shown under the divider. */
  protected readonly secondary = computed<SocialCreator[]>(() =>
    this.creators().filter(c => c.region !== this.region() && c.region !== 'global'),
  );

  protected icon(p: SocialCreator['platform']): string {
    return { youtube: '▶', twitch: '🟣', twitter: '𝕏', facebook: 'f' }[p];
  }
}
