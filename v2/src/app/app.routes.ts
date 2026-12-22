import { Routes } from '@angular/router';
import { requireAuth } from '@core/access/require-auth.guard';
import { requireCapability } from '@core/access/require-capability.guard';

/**
 * Application routes. Lazy `loadComponent` throughout, mirroring
 * activity-tracker. The `/dashboards/:slug` route is the single config-driven
 * page that renders ANY event — "new event = new config", not a new route.
 *
 * AUTH WALL: everything except the auth pages (/login, /join, /recover)
 * requires a signed-in account via `requireAuth` — guests see nothing, not even
 * the dashboards. `/admin*` additionally requires the `edit-live-state`
 * capability (strategist+); finer gating (geometry editing) happens inside the
 * editor via the capability ladder.
 */
export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'home' },
  {
    // Public front door (Rage Dynasty). No auth guard — guests see the recruiting
    // page; the calendar + decree inside gate themselves to signed-in members.
    path: 'home',
    loadComponent: () => import('@pages/home/home.page').then(m => m.HomePage),
  },
  {
    path: 'dashboards',
    canActivate: [requireAuth],
    loadComponent: () => import('@pages/dashboards-hub/dashboards-hub.page').then(m => m.DashboardsHubPage),
  },
  {
    path: 'dashboards/history',
    canActivate: [requireAuth],
    loadComponent: () => import('@pages/history/history.page').then(m => m.HistoryPage),
  },
  {
    path: 'dashboards/:slug',
    canActivate: [requireAuth],
    loadComponent: () => import('@pages/event-dashboard/event-dashboard.page').then(m => m.EventDashboardPage),
  },
  {
    // A specific past occurrence of a type (same page; reads the :date param).
    path: 'dashboards/:slug/history/:date',
    canActivate: [requireAuth],
    loadComponent: () => import('@pages/event-dashboard/event-dashboard.page').then(m => m.EventDashboardPage),
  },
  {
    path: 'login',
    loadComponent: () => import('@pages/login/login.page').then(m => m.LoginPage),
  },
  {
    path: 'join',
    loadComponent: () => import('@pages/join/join.page').then(m => m.JoinPage),
  },
  {
    path: 'recover',
    loadComponent: () => import('@pages/recover/recover.page').then(m => m.RecoverPage),
  },
  {
    path: 'alliances',
    canActivate: [requireAuth],
    loadComponent: () => import('@pages/alliances/alliances-hub.page').then(m => m.AlliancesHubPage),
  },
  {
    path: 'alliances/:id',
    canActivate: [requireAuth],
    loadComponent: () => import('@pages/alliances/alliance.page').then(m => m.AlliancePage),
  },
  {
    path: 'profile',
    canActivate: [requireAuth],
    loadComponent: () => import('@pages/profile/profile.page').then(m => m.ProfilePage),
  },
  {
    // Viewing another member's profile. Any signed-in member may open it (to use
    // the Co-pilot/Transfer pills); the page shows a LIMITED read-only card to
    // non-admins and the full read-only view to admins (gated in-component).
    path: 'profile/:userId',
    canActivate: [requireAuth],
    loadComponent: () => import('@pages/profile/profile.page').then(m => m.ProfilePage),
  },
  {
    // /admin is the settings-style HUB: a card grid routing to each area. The
    // event list + lifecycle actions live at /admin/events; members + Catherine
    // are super_admin-only sections.
    path: 'admin',
    canActivate: [requireAuth, requireCapability('edit-live-state')],
    loadComponent: () => import('@pages/admin/hub/admin-hub.page').then(m => m.AdminHubPage),
  },
  {
    path: 'admin/events',
    canActivate: [requireAuth, requireCapability('edit-live-state')],
    loadComponent: () => import('@pages/admin/events/admin-events.page').then(m => m.AdminEventsPage),
  },
  {
    // Per-alliance event-timing nuances. Reachable by strategist+ so alliance
    // R4/R5 admins get here; per-alliance WRITE is gated in-page + by RLS.
    path: 'admin/event-timings',
    canActivate: [requireAuth, requireCapability('edit-live-state')],
    loadComponent: () => import('@pages/admin/event-timings/event-timings.page').then(m => m.EventTimingsPage),
  },
  {
    path: 'admin/members',
    canActivate: [requireAuth, requireCapability('manage-members')],
    loadComponent: () => import('@pages/admin/members/admin-members.page').then(m => m.AdminMembersPage),
  },
  {
    path: 'admin/txlog',
    canActivate: [requireAuth, requireCapability('manage-members')],
    loadComponent: () => import('@pages/admin/txlog/admin-txlog.page').then(m => m.AdminTxLogPage),
  },
  {
    path: 'admin/approvals',
    canActivate: [requireAuth, requireCapability('manage-members')],
    loadComponent: () => import('@pages/admin/approvals/admin-approvals.page').then(m => m.AdminApprovalsPage),
  },
  {
    path: 'admin/catherine',
    canActivate: [requireAuth, requireCapability('manage-catherine')],
    loadComponent: () => import('@pages/admin/catherine/admin-catherine.page').then(m => m.AdminCatherinePage),
  },
  {
    // Friendly alias — events are a first-class server-calendar concern now, not
    // "Catherine config". Same page/capability; Catherine is just one consumer.
    path: 'admin/server-events',
    canActivate: [requireAuth, requireCapability('manage-catherine')],
    loadComponent: () => import('@pages/admin/catherine/admin-catherine.page').then(m => m.AdminCatherinePage),
  },
  {
    path: 'admin/landing',
    canActivate: [requireAuth, requireCapability('manage-landing')],
    loadComponent: () => import('@pages/admin/landing/admin-landing.page').then(m => m.AdminLandingPage),
  },
  {
    path: 'admin/migration',
    canActivate: [requireAuth, requireCapability('view-migration')],
    loadComponent: () => import('@pages/admin/migration/admin-migration.page').then(m => m.AdminMigrationPage),
  },
  {
    path: 'admin/migration/:id',
    canActivate: [requireAuth, requireCapability('view-migration')],
    loadComponent: () => import('@pages/admin/migration/migration-detail.page').then(m => m.MigrationDetailPage),
  },
  {
    path: 'admin/governors',
    canActivate: [requireAuth, requireCapability('view-governors')],
    loadComponent: () => import('@pages/admin/governors/admin-governors.page').then(m => m.AdminGovernorsPage),
  },
  {
    path: 'admin/governors/:id',
    canActivate: [requireAuth, requireCapability('view-governors')],
    loadComponent: () => import('@pages/admin/governors/governor-detail.page').then(m => m.GovernorDetailPage),
  },
  {
    path: 'admin/:slug/data/:date',
    canActivate: [requireAuth, requireCapability('edit-live-state')],
    loadComponent: () => import('@pages/admin/events/event-data-editor.page').then(m => m.EventDataEditorPage),
  },
  { path: '**', redirectTo: 'home' },
];
