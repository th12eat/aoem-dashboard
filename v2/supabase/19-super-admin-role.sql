-- ============================================================================
-- Add the `super_admin` tier to the dashboard capability ladder
-- ============================================================================
-- Extends dashboard_access.role with a tier ABOVE `developer`, for the settings-
-- style admin hub's sensitive sections (Members, Catherine bot config, site
-- meta). Rationale: `developer` means "can edit map geometry" — a KvK-strategist
-- power — and must NOT also confer control over the Discord bot, member roles, or
-- site config. `super_admin` is the owner tier that gates those.
--
-- Ladder (cumulative, highest last):
--   member     → view dashboards only (DEFAULT, no row)
--   strategist → + edit live state (occupancy/siege/routes)
--   developer  → + edit map geometry
--   super_admin→ + manage members / manage Catherine / manage site meta
--
-- Still INDEPENDENT of activity-tracker's user_profiles.role (also has a
-- "super_admin", unrelated — the two apps share only the auth identity).
--
-- Paste into Supabase → SQL Editor and run. Run BEFORE Catherine's SQL
-- (catherine/supabase/01-catherine-tables.sql), whose RLS references the
-- is_dashboard_super_admin() helper defined here.
-- ============================================================================

-- ── widen the role CHECK constraint to admit 'super_admin' ───────────────────
ALTER TABLE dashboard_access DROP CONSTRAINT IF EXISTS dashboard_access_role_check;
ALTER TABLE dashboard_access
  ADD CONSTRAINT dashboard_access_role_check
  CHECK (role IN ('member', 'strategist', 'developer', 'super_admin'));

-- ── helper: is the caller a dashboard super_admin? ───────────────────────────
-- Same SECURITY DEFINER + pinned search_path pattern as is_dashboard_developer,
-- so RLS policies can call it without recursing through dashboard_access's own
-- RLS. A super_admin implicitly satisfies developer-gated policies too (see the
-- updated is_dashboard_developer below), keeping the ladder cumulative.
CREATE OR REPLACE FUNCTION is_dashboard_super_admin(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.dashboard_access
    WHERE user_id = uid AND role = 'super_admin'
  );
$$;

REVOKE ALL ON FUNCTION is_dashboard_super_admin(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION is_dashboard_super_admin(UUID) TO authenticated;

-- ── make the ladder cumulative: super_admin counts as developer ──────────────
-- Existing developer-gated policies (server_rosters, map geometry, etc.) call
-- is_dashboard_developer(). Redefine it so a super_admin also passes, so the top
-- tier inherits every lower capability without touching those policies.
CREATE OR REPLACE FUNCTION is_dashboard_developer(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.dashboard_access
    WHERE user_id = uid AND role IN ('developer', 'super_admin')
  );
$$;

-- ============================================================================
-- SEEDING — promote yourself to super_admin (one-time, from the SQL editor,
-- which bypasses RLS). You are already `developer`; this lifts you to the top.
-- ============================================================================
--
--   INSERT INTO dashboard_access (user_id, role, note)
--   VALUES ('PASTE-YOUR-AUTH-UID-HERE', 'super_admin', 'TommyTorpedo — owner')
--   ON CONFLICT (user_id) DO UPDATE SET role = 'super_admin';
--
-- Or by Discord identity (same as 01-dashboard-access.sql option B):
--
--   INSERT INTO dashboard_access (user_id, role, note)
--   SELECT id, 'super_admin', 'TommyTorpedo — owner'
--   FROM auth.users
--   WHERE raw_user_meta_data->>'user_name' = 'YOUR_DISCORD_USERNAME'
--   ON CONFLICT (user_id) DO UPDATE SET role = 'super_admin';
--
-- Verify:
--   SELECT role FROM dashboard_access WHERE user_id = auth.uid();  -- as yourself
-- ============================================================================
