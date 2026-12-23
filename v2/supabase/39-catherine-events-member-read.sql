-- ============================================================================
-- 39-catherine-events-member-read.sql — let any member SEE the event calendar
-- ============================================================================
-- BUG: catherine_events READ was gated to super_admin only (catherine repo's
-- 01-catherine-tables.sql). The member-facing dashboard calendar
-- (CalendarService → catherine_events) therefore silently returned [] for every
-- non-super-admin, so members saw an EMPTY calendar — the reported issue.
--
-- The scheduled events are broadcast data (the bot already posts them publicly in
-- Discord); any signed-in member should be able to see the schedule on the
-- dashboard. WRITE stays super_admin (the Server Events editor); the bot uses the
-- service-role key and bypasses RLS entirely regardless.
--
-- This REPLACES the super_admin SELECT policy on catherine_events with an
-- authenticated-read policy. Write policies (insert/update/delete) are untouched.
-- Idempotent. Run in Supabase → SQL Editor.
-- ============================================================================

-- swap the read policy: super_admin-only → any authenticated user
DROP POLICY IF EXISTS "super_admin reads events" ON catherine_events;
DROP POLICY IF EXISTS "authenticated reads events" ON catherine_events;
CREATE POLICY "authenticated reads events" ON catherine_events
  FOR SELECT TO authenticated USING (true);

-- The calendar also needs the guild config? No — CalendarService reads only
-- catherine_events. Guild config stays super_admin-only (it holds role/channel
-- ids, not schedule data). Left unchanged intentionally.

INSERT INTO schema_migrations (filename, note) VALUES
  ('39-catherine-events-member-read.sql', 'open catherine_events SELECT to any authenticated member so the dashboard calendar is visible; writes stay super_admin')
ON CONFLICT (filename) DO NOTHING;
