/**
 * Access model — roles + the capabilities they grant.
 *
 * Deliberately a CAPABILITY ladder, not scattered role checks: consumers ask
 * `can('edit-geometry')`, never `role === 'admin'`. That keeps the role taxonomy
 * swappable — the Supabase `dashboard_access.role` is a COMPUTED effective tier
 * (derived from in-game rank + any entrusted floor; see supabase/21-roles-rank.sql),
 * and it maps straight onto one of these roles with nothing downstream changing.
 *
 * Tiers are cumulative supersets (top last):
 *   member       → view the outward dashboards only (never sees /admin exists)
 *   strategist   → + edit LIVE STATE (occupancy/siege/routes) + MAP GEOMETRY + data entry
 *   admin        → + manage members (roster / rank assignment)
 *   server_admin → + delete events, revert logged changes (the server leader)
 *   super_admin  → + Catherine bot config + site meta + the alliance LIST (owner tier)
 *
 * Rank⇔role (set in-game, derived server-side): R1/R2→member, R3→strategist,
 * R4/R5→admin. server_admin + super_admin are rank-independent grants (an
 * "entrusted floor"). The `developer` tier was DISSOLVED — its powers moved:
 * map geometry down to strategist, event delete up to server_admin.
 */
export type Role = 'member' | 'strategist' | 'admin' | 'server_admin' | 'super_admin';

export type Capability =
  | 'view-dashboard'
  | 'edit-live-state'
  | 'edit-geometry'
  | 'view-governors'
  | 'delete-event'
  | 'revert-tx'
  | 'manage-members'
  | 'view-migration'
  | 'manage-migration'
  | 'manage-governors'
  | 'manage-catherine'
  | 'manage-landing'
  | 'manage-site';

/** Capabilities granted by each role (cumulative). */
const ROLE_CAPABILITIES: Record<Role, readonly Capability[]> = {
  member: ['view-dashboard'],
  strategist: ['view-dashboard', 'edit-live-state', 'edit-geometry', 'view-governors'],
  admin: ['view-dashboard', 'edit-live-state', 'edit-geometry', 'view-governors', 'manage-members', 'view-migration'],
  server_admin: [
    'view-dashboard',
    'edit-live-state',
    'edit-geometry',
    'view-governors',
    'manage-members',
    'view-migration',
    'manage-migration',
    'manage-governors',
    'delete-event',
    'revert-tx',
    // Server leaders curate the public landing page (Discord/recruiter/creators).
    // Distinct from super_admin's 'manage-site'; landing_config RLS gates writes
    // to server_admin+ to match.
    'manage-landing',
  ],
  super_admin: [
    'view-dashboard',
    'edit-live-state',
    'edit-geometry',
    'view-governors',
    'manage-members',
    'view-migration',
    'manage-migration',
    'manage-governors',
    'delete-event',
    'revert-tx',
    'manage-catherine',
    'manage-landing',
    'manage-site',
  ],
};

/** True if `role` grants `capability`. Pure — the unit-test target. */
export function roleHas(role: Role, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role].includes(capability);
}

/** Map an external role string (a Supabase role value, a ?role= param) to a
 * known Role, defaulting to the least-privileged `member`. The retired
 * `developer` tier maps to `admin` (its tool powers folded into admin+). */
export function parseRole(raw: string | null | undefined): Role {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'super_admin':
    case 'super-admin':
    case 'superadmin':
    case 'owner':
      return 'super_admin';
    case 'server_admin':
    case 'server-admin':
    case 'serveradmin':
      return 'server_admin';
    case 'admin':
    case 'developer': // retired tier → folded into admin
    case 'dev':
      return 'admin';
    case 'strategist':
      return 'strategist';
    default:
      return 'member';
  }
}
