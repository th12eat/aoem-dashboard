import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ACCESS } from '@core/access/access.service';

/**
 * Admin hub — the settings-style landing for /admin. A simple card grid routing
 * to each admin area, so the control center isn't one monolithic page:
 *   • Events    — the occurrence list + create / publish / edit (strategist+)
 *   • Members   — view roles / profiles (super_admin)
 *   • Catherine — the Discord bot's config + events (super_admin)
 * Cards gate on capability: a strategist sees only Events; a super_admin sees all.
 */
@Component({
  selector: 'app-admin-hub',
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="kvk-header" data-kvk="generic">
      <div class="kvk-tag">Admin · Control Center</div>
      <h1 class="kvk-title">ADMIN</h1>
      <div class="kvk-subtitle">Pick an area to manage</div>
      <div class="ah-whoami">
        Signed in as <strong>{{ role() }}</strong>
      </div>
    </header>

    <main class="ah">
      <div class="ah-grid">
        <a class="ah-card" routerLink="/admin/events">
          <span class="ah-ico">📅</span>
          <span class="ah-title">Events</span>
          <span class="ah-desc">Every occurrence — create, publish, edit data, mark complete.</span>
          <span class="ah-badge">strategist+</span>
        </a>

        <a class="ah-card" routerLink="/admin/event-timings">
          <span class="ah-ico">⏰</span>
          <span class="ah-title">Event Timings</span>
          <span class="ah-desc"
            >Your alliance's kickoff &amp; boss times (Fallen Frontier, Marauder's, Warrior's Trial, Altar).</span
          >
          <span class="ah-badge">your alliance</span>
        </a>

        @if (canMembers()) {
          <a class="ah-card" routerLink="/admin/members">
            <span class="ah-ico">👥</span>
            <span class="ah-title">Members</span>
            <span class="ah-desc">Roster &amp; ranks — assign in-game ranks; dashboard roles follow.</span>
            <span class="ah-badge">admin+</span>
          </a>
        }

        @if (canMembers()) {
          <a class="ah-card" routerLink="/admin/approvals">
            <span class="ah-ico">✅</span>
            <span class="ah-title">Approvals</span>
            <span class="ah-desc">Pending server &amp; alliance change requests awaiting review.</span>
            <span class="ah-badge">admin+</span>
          </a>
        }

        @if (canMembers()) {
          <a class="ah-card" routerLink="/admin/txlog">
            <span class="ah-ico">🧾</span>
            <span class="ah-title">Activity log</span>
            <span class="ah-desc">Audit of admin changes — review, and revert bad-faith edits.</span>
            <span class="ah-badge">admin+</span>
          </a>
        }

        @if (canMigration()) {
          <a class="ah-card" routerLink="/admin/migration">
            <span class="ah-ico">🚚</span>
            <span class="ah-title">Migration</span>
            <span class="ah-desc">Recruitment table &amp; power-tier slot planning for incoming players.</span>
            <span class="ah-badge">{{ canManageMigration() ? 'server admin+' : 'admin+ (view)' }}</span>
          </a>
        }

        @if (canGovernors()) {
          <a class="ah-card" routerLink="/admin/governors">
            <span class="ah-ico">📇</span>
            <span class="ah-title">Governors</span>
            <span class="ah-desc">Master searchable player database across all KvKs &amp; our roster.</span>
            <span class="ah-badge">{{ canManageGovernors() ? 'server admin+' : 'strategist+ (view)' }}</span>
          </a>
        }

        @if (canLanding()) {
          <a class="ah-card" routerLink="/admin/landing">
            <span class="ah-ico">🏛️</span>
            <span class="ah-title">Landing Page</span>
            <span class="ah-desc">Public front door — Discord link, recruiter contact &amp; social creators.</span>
            <span class="ah-badge">server admin+</span>
          </a>
        }

        @if (canCatherine()) {
          <a class="ah-card" routerLink="/admin/server-events">
            <span class="ah-ico">📅</span>
            <span class="ah-title">Server Events</span>
            <span class="ah-desc"
              >The server's event calendar — seed &amp; schedule. Catherine posts them to Discord.</span
            >
            <span class="ah-badge is-sa">super admin</span>
          </a>
        }
      </div>
    </main>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .ah-whoami {
        font-size: var(--fs-label);
        color: var(--text-muted);
      }
      .ah-whoami strong {
        color: var(--kvk-accent);
        text-transform: capitalize;
      }
      .ah {
        max-width: var(--w-content);
        margin: 0 auto;
        padding: 16px 20px 48px;
      }
      .ah-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
        gap: 16px;
      }
      .ah-card {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 20px;
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 12px;
        text-decoration: none;
        color: var(--text-primary);
        transition:
          border-color 0.15s,
          transform 0.1s;
      }
      .ah-card:hover {
        border-color: var(--kvk-accent);
        transform: translateY(-2px);
      }
      .ah-ico {
        font-size: 28px;
      }
      .ah-title {
        font-family: var(--font-display);
        font-size: 20px;
        letter-spacing: 1px;
        color: var(--kvk-accent);
      }
      .ah-desc {
        font-size: var(--fs-label);
        color: var(--text-secondary);
        line-height: 1.45;
      }
      .ah-badge {
        align-self: flex-start;
        margin-top: 6px;
        font-size: var(--fs-micro);
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--text-muted);
        border: 1px solid var(--border);
        border-radius: 999px;
        padding: 2px 9px;
      }
      .ah-badge.is-sa {
        color: #f5b942;
        border-color: rgba(245, 185, 66, 0.5);
      }
    `,
  ],
})
export class AdminHubPage {
  private readonly access = inject(ACCESS);
  /** Current effective role — surfaced so UI-vs-DB role drift is obvious. */
  protected role(): string {
    return this.access.role();
  }
  protected canMembers(): boolean {
    return this.access.can('manage-members');
  }
  protected canMigration(): boolean {
    return this.access.can('view-migration');
  }
  protected canManageMigration(): boolean {
    return this.access.can('manage-migration');
  }
  protected canGovernors(): boolean {
    return this.access.can('view-governors');
  }
  protected canManageGovernors(): boolean {
    return this.access.can('manage-governors');
  }
  protected canCatherine(): boolean {
    return this.access.can('manage-catherine');
  }
  protected canLanding(): boolean {
    return this.access.can('manage-landing');
  }
}
