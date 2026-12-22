-- ============================================================================
-- 38-alliance-event-timings.sql — per-alliance event nuance timings (+ RLS)
-- ============================================================================
-- Server events are server-wide, but SOME carry a per-ALLIANCE nuance timing the
-- alliance sets for itself (one time, set-and-forget, inherited by every future
-- occurrence until changed):
--   • Fallen Frontier   — one "everyone online" kickoff (day within window + time)
--   • Marauder's Hunt   — one kickoff (day within window + time)
--   • Warrior's Trial   — five alliance-boss fight times
--   • Stormlands Altar  — the Incursion time set by the altar-controlling alliance
--
-- These CANNOT live inside the single catherine_events row (RLS gates rows, not
-- JSON sub-fields, so it couldn't stop alliance A editing alliance B's timing in
-- the same doc). So each alliance's timing is its OWN row here, gated by RLS:
--   • an ALLIANCE ADMIN (owns an account in that alliance at rank R4/R5) may
--     write only their own alliance's row,
--   • server_admin+ may write any,
--   • any signed-in user may read (the bot uses the service key, bypassing RLS).
--
-- PERSIST-PER-TYPE: keyed by (guild_id, event_key, alliance_key) where event_key
-- is the stable event-type slug (NOT an occurrence) — so the timing carries to
-- every future occurrence. A missing row → the catalog default (app/bot side).
--
-- Depends on: 20 (dashboard_alliances, dashboard_accounts, member_account,
-- is_account_* ), 21 (is_dashboard_server_admin, dashboard rank model),
-- 01 (catherine_* tables live in the catherine repo; this table is dashboard-owned
-- but the bot reads it via the service key).
-- Paste into Supabase → SQL Editor and run.
-- ============================================================================

-- ── 1. the Catherine-key bridge on dashboard_alliances ───────────────────────
-- The bot scopes events/roles by a guild-config alliance KEY (legacy 'WC1'/'REU'/
-- 'FUN'/'MyT'), while the dashboard alliance PK is a slug ('ragewarriors'…). Map
-- them so a user's owned-account alliance resolves to the key events are scoped by.
ALTER TABLE dashboard_alliances ADD COLUMN IF NOT EXISTS catherine_key TEXT;
COMMENT ON COLUMN dashboard_alliances.catherine_key IS
  'The Catherine guild-config alliance key this alliance maps to (EventRecord.scope / catherine_guild_config.alliances key, e.g. WC1). NULL = not linked to the bot yet.';

-- Seed the Era-8 mapping (only if unset — never clobber a chosen mapping).
UPDATE dashboard_alliances SET catherine_key = 'WC1' WHERE id = 'ragewarriors' AND catherine_key IS NULL;
UPDATE dashboard_alliances SET catherine_key = 'REU' WHERE id = 'rageofgods'   AND catherine_key IS NULL;
UPDATE dashboard_alliances SET catherine_key = 'MyT' WHERE id = 'mythic'       AND catherine_key IS NULL;
UPDATE dashboard_alliances SET catherine_key = 'FUN' WHERE id = 'rageunion'    AND catherine_key IS NULL;

-- ── 2. helper: does the caller admin the alliance behind a catherine_key? ─────
-- True when `uid` OWNS an account (owner link) in the dashboard_alliance whose
-- catherine_key = p_key, at rank R4 or R5 (alliance leadership). SECURITY DEFINER
-- so it can read the member/account tables under RLS.
CREATE OR REPLACE FUNCTION is_alliance_admin_for_key(uid UUID, p_key TEXT)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.member_account ma
    JOIN public.dashboard_accounts da ON da.id = ma.account_id
    JOIN public.dashboard_alliances al ON al.id = da.alliance_id
    WHERE ma.member_user_id = uid
      AND ma.role = 'owner'
      AND al.catherine_key = p_key
      AND da.rank IN ('R4', 'R5')
  );
$$;
COMMENT ON FUNCTION is_alliance_admin_for_key(UUID, TEXT) IS
  'True if the user owns an R4/R5 account in the alliance mapped to the given Catherine key. Gates per-alliance event-timing writes.';

-- ── 3. the per-alliance timings table ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS catherine_alliance_timings (
  guild_id      TEXT NOT NULL,                    -- Discord guild snowflake (string)
  event_key     TEXT NOT NULL,                    -- stable event-TYPE slug (not occurrence): 'fallen-frontier' | 'marauders-hunt' | 'warriors-trial' | 'stormlands-altar'
  alliance_key  TEXT NOT NULL,                    -- Catherine guild-config alliance key (WC1/REU/…)
  kind          TEXT NOT NULL,                    -- 'kickoff' | 'wt_bosses' | 'altar'
  doc           JSONB NOT NULL DEFAULT '{}'::jsonb, -- payload (shape per kind; see app)
  updated_by    UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (guild_id, event_key, alliance_key)
);
COMMENT ON TABLE catherine_alliance_timings IS
  'Per-alliance nuance timings for server events (persist-per-type). One row per (guild, event-type, alliance). Missing row = catalog default. The bot reads via service key; the dashboard writes under the RLS below.';

DROP TRIGGER IF EXISTS trg_cat_alliance_timings_touch ON catherine_alliance_timings;
CREATE TRIGGER trg_cat_alliance_timings_touch
  BEFORE UPDATE ON catherine_alliance_timings
  FOR EACH ROW EXECUTE FUNCTION member_touch();

-- ── 4. RLS ───────────────────────────────────────────────────────────────────
ALTER TABLE catherine_alliance_timings ENABLE ROW LEVEL SECURITY;

-- read: any signed-in user (the bot uses the service key → bypasses RLS entirely)
DROP POLICY IF EXISTS "signed-in read alliance timings" ON catherine_alliance_timings;
CREATE POLICY "signed-in read alliance timings" ON catherine_alliance_timings
  FOR SELECT TO authenticated USING (true);

-- write (insert/update/delete): server_admin+ for any row, OR the alliance's own
-- R4/R5 admin for their row only. Split by command so WITH CHECK covers the new row.
DROP POLICY IF EXISTS "alliance admin writes own timing" ON catherine_alliance_timings;
CREATE POLICY "alliance admin writes own timing" ON catherine_alliance_timings
  FOR INSERT TO authenticated
  WITH CHECK (
    is_dashboard_server_admin(auth.uid())
    OR is_alliance_admin_for_key(auth.uid(), alliance_key)
  );

DROP POLICY IF EXISTS "alliance admin updates own timing" ON catherine_alliance_timings;
CREATE POLICY "alliance admin updates own timing" ON catherine_alliance_timings
  FOR UPDATE TO authenticated
  USING (
    is_dashboard_server_admin(auth.uid())
    OR is_alliance_admin_for_key(auth.uid(), alliance_key)
  )
  WITH CHECK (
    is_dashboard_server_admin(auth.uid())
    OR is_alliance_admin_for_key(auth.uid(), alliance_key)
  );

DROP POLICY IF EXISTS "alliance admin deletes own timing" ON catherine_alliance_timings;
CREATE POLICY "alliance admin deletes own timing" ON catherine_alliance_timings
  FOR DELETE TO authenticated
  USING (
    is_dashboard_server_admin(auth.uid())
    OR is_alliance_admin_for_key(auth.uid(), alliance_key)
  );

INSERT INTO schema_migrations (filename, note) VALUES
  ('38-alliance-event-timings.sql', 'per-alliance event nuance timings table + RLS + dashboard_alliances.catherine_key bridge')
ON CONFLICT (filename) DO NOTHING;
