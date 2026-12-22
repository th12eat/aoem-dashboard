import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { DomSanitizer, type SafeResourceUrl } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { DashboardAuthService } from '@core/services/dashboard-auth.service';
import { EventRegistryService } from '@core/services/event-registry.service';
import { PageTitleService } from '@core/services/page-title.service';
import { DiscordService } from '@core/landing/discord.service';
import { LandingStore } from '@core/landing/landing.store';
import { EventCalendarComponent } from '@shared/components/event-calendar/event-calendar.component';
import { SocialFeedComponent } from '@shared/components/social-feed/social-feed.component';
import { TranslateModule } from '@ngx-translate/core';

/**
 * Public front door for Rage Dynasty (Era #008). WoW-guild-style landing:
 *   • Hero banner (RD brand) + Discord join CTA
 *   • Two-column cards: Calendar (member-gated → recruitment ad for guests) and
 *     Social feed (public). Discord live-count strip + Decree (member-gated).
 *   • Section breaks for KvK dashboards and Tools.
 *
 * Member gating: the calendar and decree are guild-internal, so guests see a
 * styled "join us" ad (calendar) and a "log in" placeholder (decree) instead.
 * Everything else is public to work as a recruiting page.
 */
@Component({
  selector: 'app-home',
  imports: [RouterLink, TranslateModule, EventCalendarComponent, SocialFeedComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- ░░ HERO ░░ -->
    <section class="hero" data-kvk="golden">
      <div class="hero-bg" aria-hidden="true"></div>
      <div class="hero-inner">
        <img class="hero-logo" src="assets/brand/rd-logo.webp" alt="Rage Dynasty" />
        <div class="hero-copy">
          <div class="hero-tag">{{ cfg().tagline }}</div>
          <h1 class="hero-title">RAGE <span>DYNASTY</span></h1>
          <p class="hero-sub">
            The command center for Era #008 — live KvK dashboards, scouting intel, event schedules, and the tools that
            keep the alliance moving as one.
          </p>
          <div class="hero-cta">
            <a class="btn btn-primary" [href]="cfg().discordInvite" target="_blank" rel="noopener">
              <span class="btn-ico">💬</span> Join our Discord
              @if (presence() !== null) {
                <span class="btn-count">{{ presence() }} online</span>
              }
            </a>
            <a class="btn btn-ghost" routerLink="/dashboards">Enter the dashboards →</a>
          </div>
        </div>
      </div>
    </section>

    <main class="wrap">
      <!-- ░░ CALENDAR + SOCIAL ░░ -->
      <div class="two-col">
        <!-- Calendar card (member-gated) -->
        <section class="card">
          <div class="card-head">
            <h2 class="card-h">📅 Event Calendar</h2>
            @if (isMember()) {
              <span class="card-hint">week · day · month</span>
            }
          </div>
          @if (isMember()) {
            <app-event-calendar />
          } @else {
            <!-- Recruitment "ad" for guests -->
            <div class="recruit">
              <div class="recruit-glow" aria-hidden="true"></div>
              <div class="recruit-badge">⚔️ NOW RECRUITING</div>
              <h3 class="recruit-h">Interested in joining Era #008?</h3>
              <p class="recruit-p">
                Rage Dynasty runs a full event calendar — KvKs, workshops, invasions and more. Members see it all here.
                Reach out to <strong>{{ cfg().recruiter.name }}</strong> to get in.
              </p>
              <a class="btn btn-primary" [href]="cfg().recruiter.discordUrl" target="_blank" rel="noopener">
                <span class="btn-ico">🤝</span> Message {{ cfg().recruiter.name }}
              </a>
              <div class="recruit-foot">
                Already a member? <a routerLink="/login" [queryParams]="{ returnUrl: '/home' }">Log in</a> to see the
                calendar.
              </div>
            </div>
          }
        </section>

        <!-- Social card (public) -->
        <section class="card">
          <div class="card-head">
            <h2 class="card-h">📣 Community Content</h2>
            <span class="card-hint">creators we follow</span>
          </div>
          <app-social-feed [cfg]="cfg()" />
        </section>
      </div>

      <!-- ░░ DISCORD + DECREE strip ░░ -->
      <div class="two-col">
        <section class="card discord-card">
          <div class="card-head"><h2 class="card-h">🏰 The Keep</h2></div>
          @if (discordWidgetUrl(); as url) {
            <!-- Discord's official server widget: live online members + voice
                 channels, with its own join button. Needs "Enable Server Widget"
                 on in the server's settings. Falls back below if no guild id. -->
            <iframe
              class="discord-widget"
              [src]="url"
              title="Discord server widget"
              height="500"
              frameborder="0"
              sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts"
              referrerpolicy="no-referrer"
            ></iframe>
          } @else {
            <div class="discord-body">
              <div class="discord-stat">
                <span class="discord-num">{{ presence() ?? '—' }}</span>
                <span class="discord-lbl">members online</span>
              </div>
              <a class="btn btn-primary" [href]="cfg().discordInvite" target="_blank" rel="noopener">
                <span class="btn-ico">💬</span> Join the Discord
              </a>
            </div>
          }
        </section>

        <section class="card">
          <div class="card-head"><h2 class="card-h">📜 Latest Decree</h2></div>
          @if (isMember()) {
            <div class="decree-soon">
              <p>The latest announcement from leadership will appear here.</p>
              <span class="soon-chip">Catherine integration — coming soon</span>
            </div>
          } @else {
            <div class="decree-soon">
              <p>
                <a routerLink="/login" [queryParams]="{ returnUrl: '/home' }">Log in</a> to read the latest decree from
                leadership.
              </p>
            </div>
          }
        </section>
      </div>

      <!-- ░░ KvK DASHBOARDS ░░ -->
      <div class="section-break">
        <span class="sb-line"></span><span class="sb-label">⚔️ KvK Dashboards</span><span class="sb-line"></span>
      </div>
      <div class="grid">
        @for (d of dashboards; track d.slug) {
          <a class="tile" [attr.data-kvk]="d.kvkTheme" [routerLink]="['/dashboards', d.slug]">
            <span class="tile-tag">{{ d.tagKey || 'hub.beta' | translate }}</span>
            <span class="tile-title">{{ d.titleKey | translate }}</span>
            @if (d.subtitleKey) {
              <span class="tile-sub">{{ d.subtitleKey | translate }}</span>
            }
          </a>
        }
        <a class="tile" data-kvk="history" routerLink="/dashboards/history">
          <span class="tile-tag">📜 Record</span>
          <span class="tile-title">{{ 'kvkHistory.title' | translate }}</span>
          <span class="tile-sub">{{ 'kvkHistory.subtitle' | translate }}</span>
        </a>
      </div>

      <!-- ░░ TOOLS ░░ -->
      <div class="section-break">
        <span class="sb-line"></span><span class="sb-label">🛠️ Tools</span><span class="sb-line"></span>
      </div>
      <div class="grid">
        <a
          class="tile"
          data-kvk="generic"
          href="https://guillomef06.github.io/activity-tracker/app/"
          target="_blank"
          rel="noopener"
        >
          <span class="tile-tag">External ↗</span>
          <span class="tile-title">DKP Tracker</span>
          <span class="tile-sub">Player DKP standings &amp; activity</span>
        </a>
        <a class="tile" data-kvk="generic" routerLink="/alliances">
          <span class="tile-tag">🏰 Roster</span>
          <span class="tile-title">Alliances</span>
          <span class="tile-sub">Leadership &amp; rosters</span>
        </a>
        <a class="tile" data-kvk="generic" routerLink="/profile">
          <span class="tile-tag">👤 You</span>
          <span class="tile-title">My Profile</span>
          <span class="tile-sub">Account, nickname &amp; availability</span>
        </a>
      </div>

      <footer class="home-foot">
        <img src="assets/brand/rd-icon-48.png" alt="" width="28" height="28" />
        <span>Rage Dynasty · Era #008 · Age of Empires Mobile</span>
      </footer>
    </main>
  `,
  styleUrl: './home.page.scss',
})
export class HomePage {
  private readonly auth = inject(DashboardAuthService);
  private readonly registry = inject(EventRegistryService);
  private readonly pageTitle = inject(PageTitleService);
  private readonly discord = inject(DiscordService);
  private readonly landing = inject(LandingStore);
  private readonly sanitizer = inject(DomSanitizer);

  /** Admin-editable landing settings (LandingStore signal; defaults until loaded). */
  protected readonly cfg = this.landing.config;
  protected readonly dashboards = this.registry.list();
  protected readonly isMember = computed(() => this.auth.isAuthenticated());
  private readonly presenceSig = signal<number | null>(null);
  protected readonly presence = this.presenceSig.asReadonly();

  /** Trusted src for Discord's official server-widget iframe, built from the
   * configured guild id. Null (→ fall back to the invite button) when no id is
   * set. The URL is a fixed discord.com template with only the numeric id
   * interpolated, so bypassing sanitization here is safe. */
  protected readonly discordWidgetUrl = computed<SafeResourceUrl | null>(() => {
    const id = this.cfg().discordGuildId?.trim();
    if (!id || !/^\d+$/.test(id)) return null;
    return this.sanitizer.bypassSecurityTrustResourceUrl(`https://discord.com/widget?id=${id}&theme=dark`);
  });

  constructor() {
    this.pageTitle.set(null);
    this.pageTitle.setTheme('golden');
    // Load config first, then the Discord widget for whichever guild it names.
    void this.landing.load().then(c => {
      void this.discord.load(c.discordGuildId).then(w => this.presenceSig.set(w.presenceCount));
    });
  }
}
