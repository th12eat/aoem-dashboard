import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { LandingStore } from '@core/landing/landing.store';
import { DEFAULT_LANDING, type LandingConfig, type SocialCreator } from '@core/landing/landing.schema';

/**
 * /admin/landing — server_admin+ editor for the public landing page's content:
 *   • Discord: server (guild) id for the live count + the public invite link
 *   • Recruiter: name + Discord profile link shown in the guest "join us" ad
 *   • Social creators: add/edit/remove the curated list (platform/url/region/lang)
 *
 * Writes the landing_config singleton via LandingStore (RLS gates to server_admin+).
 * A local editable draft is kept so edits aren't live until "Save".
 */
@Component({
  selector: 'app-admin-landing',
  imports: [RouterLink, FormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="golden">
      <div class="kvk-tag"><a class="al-back" routerLink="/admin">← Admin</a> · Landing</div>
      <h1 class="kvk-title">LANDING PAGE</h1>
      <div class="kvk-subtitle">Public front door — Discord, recruiter &amp; social creators</div>
    </header>

    <main class="al">
      @if (loading()) {
        <p class="ui-muted">Loading…</p>
      } @else {
        <!-- Discord -->
        <section class="ui-card">
          <h3 class="al-h">Discord</h3>
          <div class="al-grid">
            <label class="al-field">
              <span>Server (guild) ID <em>— for the live online count</em></span>
              <input
                class="ui-input"
                [ngModel]="draft().discordGuildId"
                (ngModelChange)="patch({ discordGuildId: $event })"
                placeholder="e.g. 112233445566778899"
              />
            </label>
            <label class="al-field">
              <span>Invite link</span>
              <input
                class="ui-input"
                [ngModel]="draft().discordInvite"
                (ngModelChange)="patch({ discordInvite: $event })"
                placeholder="https://discord.gg/XXXX"
              />
            </label>
          </div>
          <p class="ui-muted al-note">
            The live count needs <strong>Server Settings → Widget → Enable Server Widget</strong> ON in Discord. Without
            it, the count shows “—” but the invite button still works.
          </p>
        </section>

        <!-- Recruiter -->
        <section class="ui-card">
          <h3 class="al-h">Recruiter (guest “join us” ad)</h3>
          <div class="al-grid">
            <label class="al-field">
              <span>Name shown to visitors</span>
              <input
                class="ui-input"
                [ngModel]="draft().recruiter.name"
                (ngModelChange)="patchRecruiter({ name: $event })"
                placeholder="e.g. TommyTorpedo"
              />
            </label>
            <label class="al-field">
              <span>Discord profile / contact link</span>
              <input
                class="ui-input"
                [ngModel]="draft().recruiter.discordUrl"
                (ngModelChange)="patchRecruiter({ discordUrl: $event })"
                placeholder="https://discord.com/users/<id>"
              />
            </label>
          </div>
        </section>

        <!-- Social creators -->
        <section class="ui-card">
          <div class="al-card-h">
            <h3 class="al-h">Social creators</h3>
            <button type="button" class="ui-btn ui-btn--sm" (click)="addCreator()">+ Add creator</button>
          </div>
          @if (draft().creators.length === 0) {
            <p class="ui-muted">No creators yet. Add the Twitch/YouTube/Twitter/Facebook channels to feature.</p>
          }
          @for (c of draft().creators; track $index) {
            <div class="al-creator">
              <div class="al-grid">
                <label class="al-field">
                  <span>Name</span>
                  <input class="ui-input" [ngModel]="c.name" (ngModelChange)="patchCreator($index, { name: $event })" />
                </label>
                <label class="al-field">
                  <span>Platform</span>
                  <select
                    class="ui-input"
                    [ngModel]="c.platform"
                    (ngModelChange)="patchCreator($index, { platform: $event })"
                  >
                    @for (p of platforms; track p) {
                      <option [value]="p">{{ p }}</option>
                    }
                  </select>
                </label>
                <label class="al-field al-wide">
                  <span>Channel / profile URL</span>
                  <input
                    class="ui-input"
                    [ngModel]="c.url"
                    (ngModelChange)="patchCreator($index, { url: $event })"
                    placeholder="https://…"
                  />
                </label>
                @if (c.platform === 'youtube' || c.platform === 'twitch') {
                  <label class="al-field al-wide">
                    <span>
                      Feed ID
                      <em
                        >—
                        {{
                          c.platform === 'youtube'
                            ? 'YouTube channel id (UC…)'
                            : 'Twitch channel login (the name in the URL)'
                        }}; enables latest-posts aggregation</em
                      >
                    </span>
                    <input
                      class="ui-input"
                      [ngModel]="c.feedId ?? ''"
                      (ngModelChange)="patchCreator($index, { feedId: $event })"
                      [placeholder]="c.platform === 'youtube' ? 'UCxxxxxxxxxxxxxxxxxxxxxx' : 'channelname'"
                    />
                  </label>
                }
                <label class="al-field">
                  <span>Region</span>
                  <select
                    class="ui-input"
                    [ngModel]="c.region"
                    (ngModelChange)="patchCreator($index, { region: $event })"
                  >
                    <option value="na">NA (English-first)</option>
                    <option value="sa">SA (Spanish-first)</option>
                    <option value="global">Global (always shown)</option>
                  </select>
                </label>
                <label class="al-field">
                  <span>Language</span>
                  <select class="ui-input" [ngModel]="c.lang" (ngModelChange)="patchCreator($index, { lang: $event })">
                    <option value="en">EN</option>
                    <option value="es">ES</option>
                  </select>
                </label>
                <label class="al-field al-wide">
                  <span>Blurb <em>(optional)</em></span>
                  <input
                    class="ui-input"
                    [ngModel]="c.blurb ?? ''"
                    (ngModelChange)="patchCreator($index, { blurb: $event })"
                    placeholder="e.g. English guides & meta"
                  />
                </label>
              </div>
              <button type="button" class="ui-btn ui-btn--sm ui-btn--danger" (click)="removeCreator($index)">
                Remove
              </button>
            </div>
          }
        </section>

        <!-- Facebook + X (embed / link, not aggregated) -->
        <section class="ui-card">
          <h3 class="al-h">Facebook &amp; X</h3>
          <p class="ui-muted al-note">
            These can't be aggregated for free (Facebook needs an embed; X has no free read API), so the landing page
            shows a Facebook <strong>page timeline embed</strong> and an X <strong>link</strong>.
          </p>
          <div class="al-grid">
            <label class="al-field al-wide">
              <span>Facebook Page URL <em>— shows an embedded timeline; blank hides it</em></span>
              <input
                class="ui-input"
                [ngModel]="draft().facebookPageUrl"
                (ngModelChange)="patch({ facebookPageUrl: $event })"
                placeholder="https://www.facebook.com/YourPage"
              />
            </label>
            <label class="al-field">
              <span>X / Twitter handle <em>— without @; blank hides it</em></span>
              <input
                class="ui-input"
                [ngModel]="draft().twitterHandle"
                (ngModelChange)="patch({ twitterHandle: $event })"
                placeholder="RageDynasty"
              />
            </label>
          </div>
        </section>

        <!-- Actions -->
        <div class="al-actions">
          <button type="button" class="ui-btn ui-btn--primary" (click)="save()" [disabled]="saving() || !dirty()">
            {{ saving() ? 'Saving…' : 'Save changes' }}
          </button>
          <button type="button" class="ui-btn ui-btn--ghost" (click)="reset()" [disabled]="saving() || !dirty()">
            Discard
          </button>
          @if (msg()) {
            <span class="al-msg" [class.err]="err()">{{ msg() }}</span>
          }
        </div>
      }
    </main>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .al {
        max-width: var(--w-content);
        margin: 0 auto;
        padding: 16px 20px 48px;
        display: grid;
        gap: 16px;
      }
      .al-back {
        color: var(--text-secondary);
        text-decoration: none;
      }
      .al-h {
        font-family: var(--font-display);
        font-size: var(--fs-h3);
        letter-spacing: 1px;
        margin: 0 0 12px;
      }
      .al-card-h {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 12px;
      }
      .al-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 12px;
      }
      .al-field {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-family: var(--font-ui);
        font-size: var(--fs-label);
        color: var(--text-secondary);
      }
      .al-field em {
        color: var(--text-muted);
        font-style: normal;
      }
      .al-field.al-wide {
        grid-column: 1 / -1;
      }
      .al-note {
        margin-top: 10px;
      }
      .al-creator {
        border: 1px solid var(--border);
        border-radius: 9px;
        padding: 12px;
        margin-bottom: 10px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .al-actions {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .al-msg {
        font-family: var(--font-ui);
        font-size: var(--fs-label);
        color: var(--accent-green);
      }
      .al-msg.err {
        color: var(--accent-red);
      }
      @media (max-width: 640px) {
        .al-grid {
          grid-template-columns: 1fr;
        }
      }
    `,
  ],
})
export class AdminLandingPage {
  private readonly store = inject(LandingStore);

  protected readonly platforms: SocialCreator['platform'][] = ['youtube', 'twitch', 'twitter', 'facebook'];
  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly msg = signal<string | null>(null);
  protected readonly err = signal(false);

  /** Editable working copy; saved state kept to compute dirtiness. */
  private readonly saved = signal<LandingConfig>(DEFAULT_LANDING);
  protected readonly draft = signal<LandingConfig>(DEFAULT_LANDING);
  protected readonly dirty = computed(() => JSON.stringify(this.draft()) !== JSON.stringify(this.saved()));

  constructor() {
    void this.store.load(true).then(cfg => {
      this.saved.set(cfg);
      this.draft.set(structuredClone(cfg));
      this.loading.set(false);
    });
  }

  protected patch(p: Partial<LandingConfig>): void {
    this.draft.update(d => ({ ...d, ...p }));
    this.clearMsg();
  }
  protected patchRecruiter(p: Partial<LandingConfig['recruiter']>): void {
    this.draft.update(d => ({ ...d, recruiter: { ...d.recruiter, ...p } }));
    this.clearMsg();
  }
  protected patchCreator(i: number, p: Partial<SocialCreator>): void {
    this.draft.update(d => {
      const creators = d.creators.map((c, idx) => (idx === i ? { ...c, ...p } : c));
      return { ...d, creators };
    });
    this.clearMsg();
  }
  protected addCreator(): void {
    this.draft.update(d => ({
      ...d,
      creators: [...d.creators, { name: '', platform: 'youtube', url: '', region: 'global', lang: 'en' }],
    }));
    this.clearMsg();
  }
  protected removeCreator(i: number): void {
    this.draft.update(d => ({ ...d, creators: d.creators.filter((_, idx) => idx !== i) }));
    this.clearMsg();
  }

  protected reset(): void {
    this.draft.set(structuredClone(this.saved()));
    this.clearMsg();
  }

  async save(): Promise<void> {
    this.saving.set(true);
    this.clearMsg();
    const { error } = await this.store.save(this.draft());
    this.saving.set(false);
    if (error) {
      this.err.set(true);
      this.msg.set(`Save failed: ${error}`);
      return;
    }
    this.saved.set(structuredClone(this.draft()));
    this.err.set(false);
    this.msg.set('Saved. The landing page updates on next load.');
  }

  private clearMsg(): void {
    if (this.msg()) this.msg.set(null);
  }
}
