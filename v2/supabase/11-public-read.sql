-- ============================================================================
-- 11-public-read.sql — open ANONYMOUS read on the public dashboard-data tables
-- ============================================================================
-- The v2 dashboards are a PUBLIC site (a visitor or the /v2 beta hits Supabase
-- with the anon key, not a signed-in session). The original policies scoped
-- SELECT to `authenticated` only, so anonymous visitors saw NOTHING — the
-- History page + dashboards came up empty for anyone not logged in (e.g. the
-- backfilled Behemoth 2026-10-26 occurrence). This adds anon read to the four
-- read-only dashboard tables. WRITES are unchanged (still authenticated + the
-- role checks), and dashboard_access stays private (own-row only).
--
-- `anon` and `authenticated` are the two Supabase roles; granting `TO anon,
-- authenticated` covers both signed-out and signed-in readers. Idempotent:
-- DROP POLICY IF EXISTS then CREATE. Paste + Run in the Supabase SQL editor.
-- ============================================================================

BEGIN;

-- events — occurrence index (type/date/status)
DROP POLICY IF EXISTS "signed-in users read events" ON events;
DROP POLICY IF EXISTS "anyone reads events" ON events;
CREATE POLICY "anyone reads events"
  ON events FOR SELECT TO anon, authenticated USING (true);

-- event_data — the per-occurrence jsonb doc (the actual dashboard data)
DROP POLICY IF EXISTS "signed-in users read event_data" ON event_data;
DROP POLICY IF EXISTS "anyone reads event_data" ON event_data;
CREATE POLICY "anyone reads event_data"
  ON event_data FOR SELECT TO anon, authenticated USING (true);

-- event_map_state — per-occurrence map occupancy/routes/strongholds
DROP POLICY IF EXISTS "signed-in users read map state" ON event_map_state;
DROP POLICY IF EXISTS "anyone reads map state" ON event_map_state;
CREATE POLICY "anyone reads map state"
  ON event_map_state FOR SELECT TO anon, authenticated USING (true);

-- server_rosters — shared roster seed (our server number + alliances)
DROP POLICY IF EXISTS "signed-in users read rosters" ON server_rosters;
DROP POLICY IF EXISTS "anyone reads rosters" ON server_rosters;
CREATE POLICY "anyone reads rosters"
  ON server_rosters FOR SELECT TO anon, authenticated USING (true);

INSERT INTO schema_migrations (filename, note) VALUES
  ('11-public-read.sql', 'anon SELECT on events/event_data/event_map_state/server_rosters (public dashboards)')
  ON CONFLICT (filename) DO NOTHING;

COMMIT;
