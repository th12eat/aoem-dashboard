import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import type { LandingConfig } from '@core/landing/landing.schema';
import { SocialFeedService, type FeedItem } from '@core/landing/social-feed.service';

type RegionFilter = 'na' | 'sa';

/**
 * Community-content card. Shows a SCROLLABLE feed of creators' latest YouTube +
 * Twitch content (thumbnails/titles/dates) pulled from `social_feed_cache` (the
 * aggregator Action writes it). A region toggle prioritises by viewer locale
 * (NA/EN ↔ SA/ES; 'global' always shown). Below the feed: an optional Facebook
 * page-plugin embed and an X/Twitter link card — those two can't be aggregated
 * for free (FB needs a token, X has no free read API), so they're an embed + a
 * link rather than items in the feed.
 *
 * Fails gracefully: if the cache is empty (aggregator hasn't run yet), it shows
 * the curated creator links from config so the card is never blank.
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

      @if (visibleItems().length > 0) {
        <!-- Scrollable latest-content feed -->
        <div class="sf-scroll">
          @for (it of visibleItems(); track it.id) {
            <a class="sf-card" [href]="it.url" target="_blank" rel="noopener">
              <div class="sf-thumb">
                @if (it.thumb) {
                  <img [src]="it.thumb" alt="" loading="lazy" />
                } @else {
                  <span class="sf-thumb-ph">{{ platformIcon(it.platform) }}</span>
                }
                <span class="sf-badge" [class]="'p-' + it.platform">{{ platformIcon(it.platform) }}</span>
                @if (it.isLive) {
                  <span class="sf-live">● LIVE</span>
                }
              </div>
              <div class="sf-meta">
                <span class="sf-title" [title]="it.title">{{ it.title }}</span>
                <span class="sf-byline">{{ it.creator }} · {{ ago(it.publishedAt) }}</span>
              </div>
            </a>
          }
        </div>
      } @else {
        <!-- Fallback: curated links when the cache is empty -->
        <div class="sf-list">
          @for (c of fallbackCreators(); track c.url) {
            <a class="sf-item" [href]="c.url" target="_blank" rel="noopener">
              <span class="sf-ico" [class]="'p-' + c.platform">{{ platformIcon(c.platform) }}</span>
              <span class="sf-main">
                <span class="sf-name">{{ c.name }}</span>
                @if (c.blurb) {
                  <span class="sf-blurb">{{ c.blurb }}</span>
                }
              </span>
              <span class="sf-lang">{{ c.lang.toUpperCase() }}</span>
            </a>
          } @empty {
            <div class="sf-empty">Latest content will appear here shortly.</div>
          }
        </div>
      }

      <!-- Facebook page embed (optional) -->
      @if (cfg()?.facebookPageUrl) {
        <div class="sf-sub">
          <span class="sf-sub-h">📘 Facebook</span>
          <iframe
            class="sf-fb"
            [src]="fbEmbedUrl()"
            title="Facebook page"
            loading="lazy"
            frameborder="0"
            scrolling="no"
            allow="encrypted-media"
          ></iframe>
        </div>
      }

      <!-- X / Twitter link card (no free read API → link, not a feed) -->
      @if (cfg()?.twitterHandle) {
        <a class="sf-x" [href]="'https://x.com/' + cfg()!.twitterHandle" target="_blank" rel="noopener">
          <span class="sf-x-ico">𝕏</span>
          <span class="sf-x-main">
            <span class="sf-name">&#64;{{ cfg()!.twitterHandle }}</span>
            <span class="sf-blurb">Latest posts on X →</span>
          </span>
        </a>
      }
    </div>
  `,
  styleUrl: './social-feed.component.scss',
})
export class SocialFeedComponent {
  /** Landing config (creators fallback + FB/X links). */
  readonly cfg = input<LandingConfig | null>(null);

  private readonly feed = inject(SocialFeedService);
  private readonly sanitizer = inject(DomSanitizer);
  protected readonly region = signal<RegionFilter>('na');
  protected readonly items = this.feed.items;

  constructor() {
    void this.feed.load();
  }

  /** Feed items filtered to the chosen region (+ globals). */
  protected readonly visibleItems = computed<FeedItem[]>(() =>
    this.items().filter(i => i.region === this.region() || i.region === 'global'),
  );

  /** Fallback curated links (region-prioritised) when the cache is empty. */
  protected readonly fallbackCreators = computed(() => {
    const creators = this.cfg()?.creators ?? [];
    const prim = creators.filter(c => c.region === this.region() || c.region === 'global');
    const rest = creators.filter(c => c.region !== this.region() && c.region !== 'global');
    return [...prim, ...rest];
  });

  protected readonly fbEmbedUrl = computed<SafeResourceUrl>(() => {
    const page = this.cfg()?.facebookPageUrl ?? '';
    const href = encodeURIComponent(page);
    // Facebook Page Plugin — a scrollable timeline iframe, no API key needed.
    const url = `https://www.facebook.com/plugins/page.php?href=${href}&tabs=timeline&width=340&height=500&small_header=true&adapt_container_width=true&hide_cover=false&show_facepile=false`;
    return this.sanitizer.bypassSecurityTrustResourceUrl(url);
  });

  protected platformIcon(p: string): string {
    return { youtube: '▶', twitch: '🟣', twitter: '𝕏', facebook: 'f' }[p] ?? '•';
  }

  /** Compact "3d ago" relative time from an ISO date. */
  protected ago(iso: string | null): string {
    if (!iso) return '';
    const then = Date.parse(iso);
    if (Number.isNaN(then)) return '';
    const mins = Math.max(1, Math.round((Date.now() - then) / 60000));
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.round(hrs / 24);
    if (days < 30) return `${days}d ago`;
    return `${Math.round(days / 30)}mo ago`;
  }
}
