-- ============================================================================
-- 20-member-profiles.sql — member profile data model (Phase 1 of the overhaul)
-- ============================================================================
-- Adds the dashboard's own per-member profile layer on the SHARED Supabase
-- project. Keyed to auth.users(id), INDEPENDENT of activity-tracker's
-- user_profiles (which this does not touch). This is the data foundation for a
-- feature-rich self-service profile: in-game name + nickname history, server,
-- alliance (with a pending-approval request model), languages, countries,
-- timezone, gender, and interval change-logs for server/alliance history.
--
-- Design notes:
--   • Canonical current name = member_profiles.in_game_name (decoupled from the
--     login username). Every CONFIRMED change appends to member_name_history.
--     A 1-hour edit lock lets a typo be fixed without leaving a permanent entry:
--     within the hour the newest history row is OVERWRITTEN; after it, the next
--     change APPENDS. Enforced authoritatively in the change_member_name RPC
--     (client gating is UX only) — matching the project's "DB is the authority"
--     stance (see 01-dashboard-access.sql, access.service.ts).
--   • Alliance selection writes a PENDING request row (no approval UI yet). The
--     profile's alliance_id reflects the last CONFIRMED alliance and so lags
--     pending by design; a later phase adds approve/deny + Discord sync.
--   • "Other"/"None" alliances are SENTINELS, not rows: NULL = None,
--     '__other__' = Other (freeform in alliance_other / history.note). No hard
--     FK to dashboard_alliances, so the sentinels and the pending flow stay simple.
--   • Server defaults to Era #008 (prefix 'Era' + number 8), mirroring
--     corners.ts ourServerNumber()=8. Only super_admin may change a server.
--
-- Ladder/roles are NOT expanded here — admin-gated edits reuse the existing
-- super_admin tier (is_dashboard_super_admin, from 19).
--
-- Depends on 01 (is_dashboard_developer) + 19 (is_dashboard_super_admin).
-- Paste this whole file into Supabase → SQL Editor and run it. Alliances
-- auto-seed; no manual seeding needed.
-- ============================================================================

-- ── shared updated_at touch trigger fn (member tables) ───────────────────────
CREATE OR REPLACE FUNCTION member_touch()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ============================================================================
-- dashboard_alliances — the canonical alliance source (super_admin-managed)
-- ============================================================================
-- A stable, identity-bearing list (unlike server_rosters, which is developer-
-- gated display data). `id` is a stable SLUG (never the display tag) so history
-- rows + a future Discord-role sync can reference a durable value even if the
-- tag glyphs change. 'Other'/'None' are sentinels elsewhere, NOT rows here.
CREATE TABLE IF NOT EXISTS dashboard_alliances (
  id            TEXT PRIMARY KEY,                 -- stable slug, e.g. 'ragewarriors'
  server_number INTEGER NOT NULL DEFAULT 8,
  tag           TEXT NOT NULL,                    -- display tag (superscript glyphs ok)
  name          TEXT NOT NULL,
  sort          INTEGER NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE dashboard_alliances IS
  'Canonical dashboard alliance list (stable slug id). "Other"=__other__ and "None"=NULL are sentinels stored on referring columns, never rows here.';

DROP TRIGGER IF EXISTS trg_dashboard_alliances_touch ON dashboard_alliances;
CREATE TRIGGER trg_dashboard_alliances_touch
  BEFORE UPDATE ON dashboard_alliances
  FOR EACH ROW EXECUTE FUNCTION member_touch();

-- seed the four Era-8 alliances (tags/names verbatim from 06-server-rosters.sql,
-- superscript glyphs preserved; slugs are plain-ascii stable ids).
INSERT INTO dashboard_alliances (id, server_number, tag, name, sort) VALUES
  ('ragewarriors', 8, 'ʀ★ᴡ', 'ʀᴀɢᴇᴡᴀʀʀɪᴏʀꜱ', 1),
  ('rageofgods',   8, 'ʀ★ɢ', 'ʀᴀɢᴇᴏꜰɢᴏᴅꜱ',   2),
  ('mythic',       8, 'ʀ★ᴍ', 'ᴍʏᴛʜɪᴄ',         3),
  ('rageunion',    8, 'ʀ★ᴜ', 'ʀᴀɢᴇᴜɴɪᴏɴ',     4)
ON CONFLICT (id) DO NOTHING;

ALTER TABLE dashboard_alliances ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "signed-in users read alliances" ON dashboard_alliances;
CREATE POLICY "signed-in users read alliances"
  ON dashboard_alliances FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "super_admin writes alliances (insert)" ON dashboard_alliances;
CREATE POLICY "super_admin writes alliances (insert)"
  ON dashboard_alliances FOR INSERT TO authenticated
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

DROP POLICY IF EXISTS "super_admin writes alliances (update)" ON dashboard_alliances;
CREATE POLICY "super_admin writes alliances (update)"
  ON dashboard_alliances FOR UPDATE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()))
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

DROP POLICY IF EXISTS "super_admin writes alliances (delete)" ON dashboard_alliances;
CREATE POLICY "super_admin writes alliances (delete)"
  ON dashboard_alliances FOR DELETE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()));

-- ============================================================================
-- member_profiles — one row per user (the canonical profile)
-- ============================================================================
CREATE TABLE IF NOT EXISTS member_profiles (
  user_id         UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  in_game_name    TEXT,                               -- canonical current name (RPC keeps synced w/ history)
  server_prefix   TEXT NOT NULL DEFAULT 'Era',
  server_number   INTEGER NOT NULL DEFAULT 8,         -- Era #008 default (corners.ts ourServerNumber)
  alliance_id     TEXT,                               -- current CONFIRMED alliance; NULL=None, '__other__'=Other, else dashboard_alliances.id
  alliance_other  TEXT,                               -- freeform when alliance_id = '__other__'
  primary_lang    TEXT,                               -- one of LANGS (14)
  secondary_lang  TEXT,                               -- one of LANGS (14)
  country_origin  TEXT,
  country_current TEXT,
  timezone        TEXT,                               -- IANA
  gender          TEXT NOT NULL DEFAULT 'n_a' CHECK (gender IN ('male','female','other','n_a')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE member_profiles IS
  'Dashboard per-member profile, keyed to auth.users.id. in_game_name/server_*/alliance_id are written via RPCs or the pending flow, NOT direct client UPDATE.';
COMMENT ON COLUMN member_profiles.alliance_id IS
  'Current CONFIRMED alliance. NULL=None, ''__other__''=Other (see alliance_other), else dashboard_alliances.id. Lags pending requests by design.';

DROP TRIGGER IF EXISTS trg_member_profiles_touch ON member_profiles;
CREATE TRIGGER trg_member_profiles_touch
  BEFORE UPDATE ON member_profiles
  FOR EACH ROW EXECUTE FUNCTION member_touch();

-- BEFORE UPDATE guard: only a super_admin may change the server fields. RLS is
-- row-level, not column-level, so this is the authoritative per-column gate
-- (the client's manage-members check is UX only). The set_member_server RPC is
-- SECURITY DEFINER so it bypasses this guard; a direct client UPDATE does not.
CREATE OR REPLACE FUNCTION member_profiles_guard_server()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF (NEW.server_prefix IS DISTINCT FROM OLD.server_prefix
      OR NEW.server_number IS DISTINCT FROM OLD.server_number)
     AND NOT public.is_dashboard_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only a super_admin may change a member''s server'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_member_profiles_guard_server ON member_profiles;
CREATE TRIGGER trg_member_profiles_guard_server
  BEFORE UPDATE ON member_profiles
  FOR EACH ROW EXECUTE FUNCTION member_profiles_guard_server();

ALTER TABLE member_profiles ENABLE ROW LEVEL SECURITY;

-- Read: any signed-in user (members admin + future roster/availability views
-- read others; matches server_rosters / user_profiles enrichment).
DROP POLICY IF EXISTS "signed-in users read profiles" ON member_profiles;
CREATE POLICY "signed-in users read profiles"
  ON member_profiles FOR SELECT TO authenticated USING (true);

-- Insert: a user creates only their own row (first-visit upsert / init RPC).
DROP POLICY IF EXISTS "users create own profile" ON member_profiles;
CREATE POLICY "users create own profile"
  ON member_profiles FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

-- Update: a user may update their own row (the server-field guard trigger still
-- blocks server changes); a super_admin may update anyone.
DROP POLICY IF EXISTS "users update own profile" ON member_profiles;
CREATE POLICY "users update own profile"
  ON member_profiles FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "super_admin updates any profile" ON member_profiles;
CREATE POLICY "super_admin updates any profile"
  ON member_profiles FOR UPDATE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()))
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

-- ============================================================================
-- member_name_history — nickname audit (1hr lock + 25 cap, RPC-owned writes)
-- ============================================================================
CREATE TABLE IF NOT EXISTS member_name_history (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  locked_until TIMESTAMPTZ NOT NULL,         -- now()+1h at create; edits within window overwrite THIS row
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_member_name_history_user
  ON member_name_history (user_id, created_at DESC);

COMMENT ON TABLE member_name_history IS
  'Lifetime nickname log. Writes ONLY via change_member_name() RPC; clients have SELECT only.';

ALTER TABLE member_name_history ENABLE ROW LEVEL SECURITY;

-- Read own + super_admin (super_admin reads all for future admin tooling /
-- historical rename). No client INSERT/UPDATE/DELETE policy → the SECURITY
-- DEFINER RPC is the only writer.
DROP POLICY IF EXISTS "read own name history or super_admin" ON member_name_history;
CREATE POLICY "read own name history or super_admin"
  ON member_name_history FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_dashboard_super_admin(auth.uid()));

-- ============================================================================
-- member_server_history + member_alliance_history — interval change-logs
-- ============================================================================
-- One open row (ended_at IS NULL) at a time per user per table. A CONFIRMED
-- change closes the open row and opens a new one. An alliance PENDING row is a
-- request (does not close the confirmed row); approval (later phase) closes it.
CREATE TABLE IF NOT EXISTS member_server_history (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  value          TEXT NOT NULL,                -- e.g. 'Era 8'
  status         TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending','confirmed','denied','superseded')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at       TIMESTAMPTZ,                  -- NULL = currently open
  note           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_member_server_history_user
  ON member_server_history (user_id, effective_from DESC);

CREATE TABLE IF NOT EXISTS member_alliance_history (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id        UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  value          TEXT,                         -- alliance_id, NULL=None, '__other__'=Other
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','denied','superseded')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at       TIMESTAMPTZ,
  note           TEXT,                         -- freeform for 'Other'
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_member_alliance_history_user
  ON member_alliance_history (user_id, effective_from DESC);

ALTER TABLE member_server_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_alliance_history ENABLE ROW LEVEL SECURITY;

-- Server history: read own + super_admin; writes via RPC only (no client policy).
DROP POLICY IF EXISTS "read own server history or super_admin" ON member_server_history;
CREATE POLICY "read own server history or super_admin"
  ON member_server_history FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_dashboard_super_admin(auth.uid()));

-- Alliance history: read own + super_admin.
DROP POLICY IF EXISTS "read own alliance history or super_admin" ON member_alliance_history;
CREATE POLICY "read own alliance history or super_admin"
  ON member_alliance_history FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR is_dashboard_super_admin(auth.uid()));

-- Alliance INSERT: a user may file their OWN request, and ONLY as 'pending'.
-- This is the entire Phase-1 alliance write path (no RPC). Status transitions
-- (pending→confirmed/denied) are a later-phase super_admin action.
DROP POLICY IF EXISTS "users request own alliance (pending only)" ON member_alliance_history;
CREATE POLICY "users request own alliance (pending only)"
  ON member_alliance_history FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND status = 'pending');

DROP POLICY IF EXISTS "super_admin writes alliance history" ON member_alliance_history;
CREATE POLICY "super_admin writes alliance history"
  ON member_alliance_history FOR INSERT TO authenticated
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

DROP POLICY IF EXISTS "super_admin updates alliance history" ON member_alliance_history;
CREATE POLICY "super_admin updates alliance history"
  ON member_alliance_history FOR UPDATE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()))
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

-- ============================================================================
-- RPCs (SECURITY DEFINER, pinned search_path, authenticated-only)
-- ============================================================================

-- init_member_profile(): first-visit seed. Creates the profile row (Era 8) and
-- the initial CONFIRMED server-history row atomically. Idempotent — a no-op if
-- the profile already exists. Returns nothing meaningful (the app re-reads).
CREATE OR REPLACE FUNCTION init_member_profile()
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid UUID := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.member_profiles (user_id)
  VALUES (uid)
  ON CONFLICT (user_id) DO NOTHING;

  -- Seed the opening confirmed server row only if the user has none yet.
  IF NOT EXISTS (SELECT 1 FROM public.member_server_history WHERE user_id = uid) THEN
    INSERT INTO public.member_server_history (user_id, value, status)
    VALUES (uid, 'Era 8', 'confirmed');
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION init_member_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION init_member_profile() TO authenticated;

-- change_member_name(p_name): authoritative name-change path.
--   • rate limit: ≥5 genuine new names in the last 24h → rate_limited. Because
--     an in-window overwrite bumps only updated_at (not created_at), counting
--     created_at in the last 24h naturally counts only genuine new names.
--   • 1hr lock: if the newest row is still locked, OVERWRITE its name (leaving
--     locked_until + created_at fixed → typo fixes vanish, window doesn't extend);
--     else APPEND a new row locked for 1h.
--   • 25 cap: prune oldest rows beyond 25.
--   • sync member_profiles.in_game_name (creating the profile row if missing).
CREATE OR REPLACE FUNCTION change_member_name(p_name TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid        UUID := auth.uid();
  v_name     TEXT := btrim(coalesce(p_name, ''));
  v_recent   INTEGER;
  v_newest   public.member_name_history%ROWTYPE;
  v_locked   TIMESTAMPTZ;
  v_count    INTEGER;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  IF length(v_name) < 1 OR length(v_name) > 32 THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  SELECT * INTO v_newest
  FROM public.member_name_history
  WHERE user_id = uid
  ORDER BY created_at DESC
  LIMIT 1;

  -- Within the lock window → overwrite the newest row (typo fix). No rate-limit
  -- charge: an overwrite is not a new name.
  IF v_newest.id IS NOT NULL AND v_newest.locked_until > now() THEN
    UPDATE public.member_name_history
      SET name = v_name, updated_at = now()
    WHERE id = v_newest.id;
    v_locked := v_newest.locked_until;
  ELSE
    -- Genuine new name → rate-limit on new names created in the last 24h.
    SELECT count(*) INTO v_recent
    FROM public.member_name_history
    WHERE user_id = uid AND created_at >= now() - interval '1 day';

    IF v_recent >= 5 THEN
      RETURN jsonb_build_object('error', 'rate_limited');
    END IF;

    v_locked := now() + interval '1 hour';
    INSERT INTO public.member_name_history (user_id, name, locked_until)
    VALUES (uid, v_name, v_locked);

    -- Prune oldest beyond 25 distinct history rows.
    SELECT count(*) INTO v_count FROM public.member_name_history WHERE user_id = uid;
    IF v_count > 25 THEN
      DELETE FROM public.member_name_history
      WHERE id IN (
        SELECT id FROM public.member_name_history
        WHERE user_id = uid
        ORDER BY created_at ASC
        LIMIT (v_count - 25)
      );
    END IF;
  END IF;

  -- Sync the fast-read canonical name (create the profile row if first-ever).
  INSERT INTO public.member_profiles (user_id, in_game_name)
  VALUES (uid, v_name)
  ON CONFLICT (user_id) DO UPDATE SET in_game_name = EXCLUDED.in_game_name, updated_at = now();

  SELECT count(*) INTO v_recent
  FROM public.member_name_history
  WHERE user_id = uid AND created_at >= now() - interval '1 day';

  RETURN jsonb_build_object(
    'success', true,
    'name', v_name,
    'locked_until', v_locked,
    'remaining_today', greatest(0, 5 - v_recent)
  );
END;
$$;

REVOKE ALL ON FUNCTION change_member_name(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION change_member_name(TEXT) TO authenticated;

-- set_member_server(p_user_id, p_prefix, p_number): super_admin-only. Closes the
-- open server-history row, opens a new CONFIRMED one, and updates the profile.
-- SECURITY DEFINER so it bypasses the server-guard trigger; the internal check
-- is the real gate.
CREATE OR REPLACE FUNCTION set_member_server(p_user_id UUID, p_prefix TEXT, p_number INTEGER)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_prefix TEXT := btrim(coalesce(p_prefix, ''));
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_dashboard_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only a super_admin may set a member''s server' USING ERRCODE = '42501';
  END IF;
  IF v_prefix = '' OR p_number IS NULL OR p_number <= 0 THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  -- Ensure a profile row exists to update.
  INSERT INTO public.member_profiles (user_id) VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  -- Close the currently-open server row (if any).
  UPDATE public.member_server_history
    SET ended_at = now(), status = 'superseded'
  WHERE user_id = p_user_id AND ended_at IS NULL;

  INSERT INTO public.member_server_history (user_id, value, status)
  VALUES (p_user_id, v_prefix || ' ' || p_number, 'confirmed');

  UPDATE public.member_profiles
    SET server_prefix = v_prefix, server_number = p_number, updated_at = now()
  WHERE user_id = p_user_id;

  RETURN jsonb_build_object('success', true, 'value', v_prefix || ' ' || p_number);
END;
$$;

REVOKE ALL ON FUNCTION set_member_server(UUID, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_member_server(UUID, TEXT, INTEGER) TO authenticated;

-- ── record this migration in the ledger ──────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('20-member-profiles.sql', 'member_profiles + name/server/alliance history + dashboard_alliances + RPCs')
ON CONFLICT (filename) DO NOTHING;
