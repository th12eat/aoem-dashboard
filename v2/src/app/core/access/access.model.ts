/**
 * Access model — roles + the capabilities they grant.
 *
 * Deliberately a CAPABILITY ladder, not scattered role checks: consumers ask
 * `can('edit-geometry')`, never `role === 'developer'`. That keeps the role
 * taxonomy swappable — when Supabase OAuth lands, a profile's `role` claim
 * ("Strategist" / "Developer") maps to one of these and nothing downstream
 * changes.
 *
 * Tiers are cumulative supersets:
 *   member      → view the outward dashboards only (never sees /admin exists)
 *   strategist  → + edit LIVE STATE (occupancy/siege/routes) + future data entry
 *   developer   → + edit GEOMETRY (semi-permanent map structure; node pos/attrs)
 *   super_admin → + MANAGE the settings hub's sensitive sections: members
 *                 (roles/profiles), Catherine (the Discord bot's config/events),
 *                 and site meta. The OWNER tier — distinct from developer because
 *                 "can edit a map" must not confer "can run the bot / grant roles".
 *
 * Mirrors the DB ladder in supabase/19-super-admin-role.sql (dashboard_access.role
 * + is_dashboard_super_admin). Independent of activity-tracker's
 * user_profiles.role, which also has a "super_admin" (unrelated).
 */
export type Role = 'member' | 'strategist' | 'developer' | 'super_admin';

export type Capability =
  | 'view-dashboard'
  | 'edit-live-state'
  | 'edit-geometry'
  | 'manage-members'
  | 'manage-catherine'
  | 'manage-site';

/** Capabilities granted by each role (cumulative). */
const ROLE_CAPABILITIES: Record<Role, readonly Capability[]> = {
  member: ['view-dashboard'],
  strategist: ['view-dashboard', 'edit-live-state'],
  developer: ['view-dashboard', 'edit-live-state', 'edit-geometry'],
  super_admin: [
    'view-dashboard',
    'edit-live-state',
    'edit-geometry',
    'manage-members',
    'manage-catherine',
    'manage-site',
  ],
};

/** True if `role` grants `capability`. Pure — the unit-test target. */
export function roleHas(role: Role, capability: Capability): boolean {
  return ROLE_CAPABILITIES[role].includes(capability);
}

/** Map an external role string (e.g. a Supabase "Strategist" claim, a ?role=
 * param) to a known Role, defaulting to the least-privileged `member`. */
export function parseRole(raw: string | null | undefined): Role {
  switch ((raw ?? '').trim().toLowerCase()) {
    case 'super_admin':
    case 'super-admin':
    case 'superadmin':
    case 'owner':
      return 'super_admin';
    case 'developer':
    case 'dev':
      return 'developer';
    case 'strategist':
      return 'strategist';
    default:
      return 'member';
  }
}
