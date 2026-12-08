-- ============================================================================
-- 20-member-profiles.sql — member/account entity model (Phase 1a of the overhaul)
-- ============================================================================
-- The dashboard's own per-member + per-account data layer on the SHARED Supabase
-- project. Keyed to auth.users(id) for the human login, independent of
-- activity-tracker's user_profiles/servers (which this does not touch). Every
-- new entity table is dashboard_-namespaced so it cannot collide with AT's own
-- `servers`/`alliances` tables on the shared DB.
--
-- CORE MODEL (confirmed with the owner):
--   Tool > Server > Alliance > Member  ⇅(owner/pilot)⇅  Account/Player
--   • Member  = a LOGIN/person (auth.users + member_profiles human attrs).
--   • Account = the in-game entity (dashboard_accounts): in-game name + nickname
--     history, server, alliance, rank, (later) power/merit. Transient — traded/
--     inherited/piloted. The thing a KvK roster string resolves to.
--   • member_account = the M:N link, carrying relationship role owner|pilot.
--     90% of members own exactly one account; the model does not assume it.
--   • An account with NO member_account link is an OPPONENT (login-less) — that's
--     how opponent history is tracked/searched without anyone logging in.
--   • Game attrs + all history key to the ACCOUNT, not the login. A member's
--     "alliance" is derived from their owned account(s).
--
-- Design notes:
--   • Canonical current name = dashboard_accounts.in_game_name (RPC-synced with
--     member_name_history). 1-hour edit lock lets a typo be fixed without a
--     permanent entry; enforced in change_member_name() (client gating is UX).
--   • Alliance selection writes a PENDING member_alliance_history row (no approval
--     UI yet). "Other"/"None" are SENTINELS, not rows: NULL=None, '__other__'=Other.
--   • rank (R1–R5) lives on the account, alliance-scoped (scope = its alliance_id).
--     1a stores it; count constraints (1×R5/alliance, ≤8 R4) land in 1b.
--
-- ROLE/POWER MATRIX (confirmed; BUILT IN 1b, documented here for reference — this
-- file does NOT yet change dashboard_access):
--   developer role DISSOLVES. Ladder (alliance-scoped, cumulative, top last):
--     member < strategist(R3) < admin(R4) < admin(R5) < server_admin < super_admin
--   • map geometry edit      → strategist (R3)+
--   • historical event edit  → admin (R4)+        (safe because of the 1b tx log)
--   • event deletion         → server_admin+
--   • roster assignment      → admin (R4)+         (assign members to ranks)
--   • alliance LIST edit      → super_admin ONLY    (which alliances exist ≠ roster)
--   • revert a logged change  → server_admin+
--
-- Depends on 01 (is_dashboard_developer) + 19 (is_dashboard_super_admin).
-- NOTE: supersedes/deprecates the standalone `server_rosters` table (06) as the
-- alliance source — dashboard_alliances is now canonical; the KvK data editor
-- reads it via ServerRosterService. 06 is left in place untouched.
--
-- Paste this whole file into Supabase → SQL Editor and run it. Servers + alliances
-- auto-seed. Clean create (none of these tables existed before).
-- ============================================================================

-- ── shared updated_at touch trigger fn (all member/account tables) ───────────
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
-- dashboard_servers — the Server entity (dashboard-namespaced; NOT AT's servers)
-- ============================================================================
CREATE TABLE IF NOT EXISTS dashboard_servers (
  id         INTEGER PRIMARY KEY,                 -- the server number (8); = corners.ourServerNumber()
  prefix     TEXT NOT NULL DEFAULT 'Era',
  name       TEXT,                                -- optional display, e.g. 'Era #008'
  is_active  BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE dashboard_servers IS
  'Dashboard-owned Server entity. Dashboard-namespaced to avoid colliding with activity-tracker''s own servers table on the shared DB.';

INSERT INTO dashboard_servers (id, prefix, name) VALUES (8, 'Era', 'Era #008')
ON CONFLICT (id) DO NOTHING;

DROP TRIGGER IF EXISTS trg_dashboard_servers_touch ON dashboard_servers;
CREATE TRIGGER trg_dashboard_servers_touch
  BEFORE UPDATE ON dashboard_servers
  FOR EACH ROW EXECUTE FUNCTION member_touch();

ALTER TABLE dashboard_servers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "signed-in users read servers" ON dashboard_servers;
CREATE POLICY "signed-in users read servers"
  ON dashboard_servers FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "super_admin writes servers (insert)" ON dashboard_servers;
CREATE POLICY "super_admin writes servers (insert)"
  ON dashboard_servers FOR INSERT TO authenticated
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

DROP POLICY IF EXISTS "super_admin writes servers (update)" ON dashboard_servers;
CREATE POLICY "super_admin writes servers (update)"
  ON dashboard_servers FOR UPDATE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()))
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

DROP POLICY IF EXISTS "super_admin writes servers (delete)" ON dashboard_servers;
CREATE POLICY "super_admin writes servers (delete)"
  ON dashboard_servers FOR DELETE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()));

-- ============================================================================
-- dashboard_alliances — canonical alliance source (super_admin-managed)
-- ============================================================================
-- `id` is a stable SLUG (never the display tag) so history rows + a future
-- Discord-role sync reference a durable value even if the tag glyphs change.
-- "Other"/"None" are sentinels elsewhere, NOT rows here. This is now the single
-- alliance source — the KvK data editor reads it (supersedes server_rosters/06).
CREATE TABLE IF NOT EXISTS dashboard_alliances (
  id            TEXT PRIMARY KEY,                 -- stable slug, e.g. 'ragewarriors'
  server_number INTEGER NOT NULL DEFAULT 8 REFERENCES dashboard_servers(id),
  tag           TEXT NOT NULL,                    -- display tag (superscript glyphs ok)
  name          TEXT NOT NULL,
  sort          INTEGER NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE dashboard_alliances IS
  'Canonical dashboard alliance list (stable slug id). "Other"=__other__ and "None"=NULL are sentinels on referring columns, never rows here. Supersedes server_rosters (06) as the alliance source.';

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
-- member_profiles — the Member (human) layer, one row per login
-- ============================================================================
-- HUMAN attributes only. Game attributes live on dashboard_accounts. Keyed to
-- auth.users(id): the login IS the member (no separate identity table needed).
CREATE TABLE IF NOT EXISTS member_profiles (
  user_id         UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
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
  'Member (human login) profile, keyed to auth.users.id. Game data (name/server/alliance/rank + history) lives on dashboard_accounts, linked via member_account.';

DROP TRIGGER IF EXISTS trg_member_profiles_touch ON member_profiles;
CREATE TRIGGER trg_member_profiles_touch
  BEFORE UPDATE ON member_profiles
  FOR EACH ROW EXECUTE FUNCTION member_touch();

ALTER TABLE member_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "signed-in users read member profiles" ON member_profiles;
CREATE POLICY "signed-in users read member profiles"
  ON member_profiles FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "users create own member profile" ON member_profiles;
CREATE POLICY "users create own member profile"
  ON member_profiles FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "users update own member profile" ON member_profiles;
CREATE POLICY "users update own member profile"
  ON member_profiles FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "super_admin updates any member profile" ON member_profiles;
CREATE POLICY "super_admin updates any member profile"
  ON member_profiles FOR UPDATE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()))
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

-- ============================================================================
-- dashboard_accounts — the Account/Player (in-game) entity
-- ============================================================================
CREATE TABLE IF NOT EXISTS dashboard_accounts (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  in_game_name   TEXT,                                -- canonical current name (RPC-synced w/ name history)
  server_number  INTEGER NOT NULL DEFAULT 8 REFERENCES dashboard_servers(id),
  alliance_id    TEXT,                                -- current CONFIRMED alliance; NULL=None, '__other__'=Other, else dashboard_alliances.id
  alliance_other TEXT,                                -- freeform when alliance_id = '__other__'
  rank           TEXT CHECK (rank IS NULL OR rank IN ('R1','R2','R3','R4','R5')),  -- alliance-scoped (scope = alliance_id)
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','dormant','orphaned')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE dashboard_accounts IS
  'In-game Account/Player. An account with NO member_account link is an OPPONENT (login-less). Game attrs + history key here.';
COMMENT ON COLUMN dashboard_accounts.rank IS
  'Alliance-scoped in-game rank (scope = alliance_id). 1a stores it; count constraints (exactly 1 R5/alliance, max 8 R4, unlimited R3) enforced in 1b with the roster-assignment flow.';
COMMENT ON COLUMN dashboard_accounts.status IS
  'active | dormant | orphaned — supports the later account inheritance/transfer model. Opponents are simply rows with no member_account link.';

DROP TRIGGER IF EXISTS trg_dashboard_accounts_touch ON dashboard_accounts;
CREATE TRIGGER trg_dashboard_accounts_touch
  BEFORE UPDATE ON dashboard_accounts
  FOR EACH ROW EXECUTE FUNCTION member_touch();

-- Guard: only a super_admin may change an account's server directly (column-level
-- gate RLS can't express). The set_member_server RPC is SECURITY DEFINER so it
-- bypasses this; a direct client UPDATE does not.
CREATE OR REPLACE FUNCTION dashboard_accounts_guard_server()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.server_number IS DISTINCT FROM OLD.server_number
     AND NOT public.is_dashboard_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only a super_admin may change an account''s server'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dashboard_accounts_guard_server ON dashboard_accounts;
CREATE TRIGGER trg_dashboard_accounts_guard_server
  BEFORE UPDATE ON dashboard_accounts
  FOR EACH ROW EXECUTE FUNCTION dashboard_accounts_guard_server();

-- ============================================================================
-- member_account — the M:N link (owner | pilot)
-- ============================================================================
CREATE TABLE IF NOT EXISTS member_account (
  member_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id     UUID NOT NULL REFERENCES dashboard_accounts(id) ON DELETE CASCADE,
  role           TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner','pilot')),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (member_user_id, account_id)
);

COMMENT ON TABLE member_account IS
  'M:N member(login)↔account. role=owner is the human responsible; pilot is a co-driver. Account inheritance (reassigning owner) is a later phase; the link + dashboard_accounts.status already accept it.';

-- Exactly one owner per account.
CREATE UNIQUE INDEX IF NOT EXISTS uq_member_account_owner
  ON member_account (account_id) WHERE role = 'owner';
CREATE INDEX IF NOT EXISTS idx_member_account_account ON member_account (account_id);
CREATE INDEX IF NOT EXISTS idx_member_account_member ON member_account (member_user_id);

DROP TRIGGER IF EXISTS trg_member_account_touch ON member_account;
CREATE TRIGGER trg_member_account_touch
  BEFORE UPDATE ON member_account
  FOR EACH ROW EXECUTE FUNCTION member_touch();

-- ── ownership helpers (SECURITY DEFINER; avoid RLS recursion through the link) ─
-- Same locked-down pattern as is_dashboard_developer (01-dashboard-access.sql:60).
CREATE OR REPLACE FUNCTION is_account_owner(p_uid UUID, p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.member_account
    WHERE account_id = p_account_id AND member_user_id = p_uid AND role = 'owner'
  );
$$;
REVOKE ALL ON FUNCTION is_account_owner(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_account_owner(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION is_account_linked(p_uid UUID, p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.member_account
    WHERE account_id = p_account_id AND member_user_id = p_uid
  );
$$;
REVOKE ALL ON FUNCTION is_account_linked(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_account_linked(UUID, UUID) TO authenticated;

ALTER TABLE dashboard_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "signed-in users read accounts" ON dashboard_accounts;
CREATE POLICY "signed-in users read accounts"
  ON dashboard_accounts FOR SELECT TO authenticated USING (true);

-- Creation goes through the DEFINER init RPC or a super_admin (no raw self-insert).
DROP POLICY IF EXISTS "super_admin creates accounts" ON dashboard_accounts;
CREATE POLICY "super_admin creates accounts"
  ON dashboard_accounts FOR INSERT TO authenticated
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

DROP POLICY IF EXISTS "owner or super_admin updates account" ON dashboard_accounts;
CREATE POLICY "owner or super_admin updates account"
  ON dashboard_accounts FOR UPDATE TO authenticated
  USING (is_account_owner(auth.uid(), id) OR is_dashboard_super_admin(auth.uid()))
  WITH CHECK (is_account_owner(auth.uid(), id) OR is_dashboard_super_admin(auth.uid()));

DROP POLICY IF EXISTS "super_admin deletes accounts" ON dashboard_accounts;
CREATE POLICY "super_admin deletes accounts"
  ON dashboard_accounts FOR DELETE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()));

ALTER TABLE member_account ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "signed-in users read member_account" ON member_account;
CREATE POLICY "signed-in users read member_account"
  ON member_account FOR SELECT TO authenticated USING (true);

-- Writes via the DEFINER init RPC (first owner) or super_admin. No raw self-insert
-- (would let a user link themselves to someone else's account).
DROP POLICY IF EXISTS "super_admin writes member_account (insert)" ON member_account;
CREATE POLICY "super_admin writes member_account (insert)"
  ON member_account FOR INSERT TO authenticated
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

DROP POLICY IF EXISTS "super_admin writes member_account (update)" ON member_account;
CREATE POLICY "super_admin writes member_account (update)"
  ON member_account FOR UPDATE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()))
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

DROP POLICY IF EXISTS "super_admin writes member_account (delete)" ON member_account;
CREATE POLICY "super_admin writes member_account (delete)"
  ON member_account FOR DELETE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()));

-- ============================================================================
-- member_name_history — nickname audit (account-keyed; 1hr lock + 25 cap)
-- ============================================================================
CREATE TABLE IF NOT EXISTS member_name_history (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id   UUID NOT NULL REFERENCES dashboard_accounts(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  locked_until TIMESTAMPTZ NOT NULL,         -- now()+1h at create; edits within window overwrite THIS row
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_member_name_history_account
  ON member_name_history (account_id, created_at DESC);

COMMENT ON TABLE member_name_history IS
  'Lifetime nickname log per ACCOUNT. Writes ONLY via change_member_name() RPC; clients have SELECT only.';

ALTER TABLE member_name_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read linked name history or super_admin" ON member_name_history;
CREATE POLICY "read linked name history or super_admin"
  ON member_name_history FOR SELECT TO authenticated
  USING (is_account_linked(auth.uid(), account_id) OR is_dashboard_super_admin(auth.uid()));

-- ============================================================================
-- member_server_history + member_alliance_history — interval change-logs
-- ============================================================================
-- One open row (ended_at IS NULL) at a time per account per table. A CONFIRMED
-- change closes the open row and opens a new one. An alliance PENDING row is a
-- request (does not close the confirmed row); approval (later phase) closes it.
CREATE TABLE IF NOT EXISTS member_server_history (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id     UUID NOT NULL REFERENCES dashboard_accounts(id) ON DELETE CASCADE,
  value          TEXT NOT NULL,                -- e.g. 'Era 8'
  status         TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending','confirmed','denied','superseded')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at       TIMESTAMPTZ,                  -- NULL = currently open
  note           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_member_server_history_account
  ON member_server_history (account_id, effective_from DESC);

CREATE TABLE IF NOT EXISTS member_alliance_history (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id     UUID NOT NULL REFERENCES dashboard_accounts(id) ON DELETE CASCADE,
  value          TEXT,                         -- alliance_id, NULL=None, '__other__'=Other
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','denied','superseded')),
  effective_from TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at       TIMESTAMPTZ,
  note           TEXT,                         -- freeform for 'Other'
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_member_alliance_history_account
  ON member_alliance_history (account_id, effective_from DESC);

ALTER TABLE member_server_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_alliance_history ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read linked server history or super_admin" ON member_server_history;
CREATE POLICY "read linked server history or super_admin"
  ON member_server_history FOR SELECT TO authenticated
  USING (is_account_linked(auth.uid(), account_id) OR is_dashboard_super_admin(auth.uid()));

DROP POLICY IF EXISTS "read linked alliance history or super_admin" ON member_alliance_history;
CREATE POLICY "read linked alliance history or super_admin"
  ON member_alliance_history FOR SELECT TO authenticated
  USING (is_account_linked(auth.uid(), account_id) OR is_dashboard_super_admin(auth.uid()));

-- Alliance INSERT: an account OWNER may file their own request, ONLY as 'pending'.
-- The entire Phase-1a alliance write path (no RPC). Status transitions are 1b.
DROP POLICY IF EXISTS "owner requests alliance (pending only)" ON member_alliance_history;
CREATE POLICY "owner requests alliance (pending only)"
  ON member_alliance_history FOR INSERT TO authenticated
  WITH CHECK (is_account_owner(auth.uid(), account_id) AND status = 'pending');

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

-- init_member_profile(): first-visit seed. Ensures the member (human) row + that
-- the caller OWNS at least one account (creating the account, the owner link, and
-- the opening confirmed server-history row if they have none). Idempotent.
-- Returns the primary owned account id.
CREATE OR REPLACE FUNCTION init_member_profile()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid        UUID := auth.uid();
  v_account  UUID;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.member_profiles (user_id)
  VALUES (uid)
  ON CONFLICT (user_id) DO NOTHING;

  -- Does the caller already own an account?
  SELECT account_id INTO v_account
  FROM public.member_account
  WHERE member_user_id = uid AND role = 'owner'
  ORDER BY created_at ASC
  LIMIT 1;

  IF v_account IS NULL THEN
    INSERT INTO public.dashboard_accounts (server_number) VALUES (8)
    RETURNING id INTO v_account;

    INSERT INTO public.member_account (member_user_id, account_id, role)
    VALUES (uid, v_account, 'owner');

    INSERT INTO public.member_server_history (account_id, value, status)
    VALUES (v_account, 'Era 8', 'confirmed');
  END IF;

  RETURN jsonb_build_object('account_id', v_account);
END;
$$;

REVOKE ALL ON FUNCTION init_member_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION init_member_profile() TO authenticated;

-- change_member_name(p_account_id, p_name): authoritative name-change path for an
-- account the caller OWNS. 1hr-lock overwrite / 5-new-names-per-day / 25-cap rules.
CREATE OR REPLACE FUNCTION change_member_name(p_account_id UUID, p_name TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  uid      UUID := auth.uid();
  v_name   TEXT := btrim(coalesce(p_name, ''));
  v_recent INTEGER;
  v_newest public.member_name_history%ROWTYPE;
  v_locked TIMESTAMPTZ;
  v_count  INTEGER;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF NOT public.is_account_owner(uid, p_account_id) THEN
    RAISE EXCEPTION 'Not the owner of this account' USING ERRCODE = '42501';
  END IF;
  IF length(v_name) < 1 OR length(v_name) > 32 THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  SELECT * INTO v_newest
  FROM public.member_name_history
  WHERE account_id = p_account_id
  ORDER BY created_at DESC
  LIMIT 1;

  -- Within the lock window → overwrite the newest row (typo fix). No rate charge.
  IF v_newest.id IS NOT NULL AND v_newest.locked_until > now() THEN
    UPDATE public.member_name_history
      SET name = v_name, updated_at = now()
    WHERE id = v_newest.id;
    v_locked := v_newest.locked_until;
  ELSE
    -- Genuine new name → rate-limit on new names created in the last 24h.
    SELECT count(*) INTO v_recent
    FROM public.member_name_history
    WHERE account_id = p_account_id AND created_at >= now() - interval '1 day';

    IF v_recent >= 5 THEN
      RETURN jsonb_build_object('error', 'rate_limited');
    END IF;

    v_locked := now() + interval '1 hour';
    INSERT INTO public.member_name_history (account_id, name, locked_until)
    VALUES (p_account_id, v_name, v_locked);

    -- Prune oldest beyond 25 rows.
    SELECT count(*) INTO v_count FROM public.member_name_history WHERE account_id = p_account_id;
    IF v_count > 25 THEN
      DELETE FROM public.member_name_history
      WHERE id IN (
        SELECT id FROM public.member_name_history
        WHERE account_id = p_account_id
        ORDER BY created_at ASC
        LIMIT (v_count - 25)
      );
    END IF;
  END IF;

  UPDATE public.dashboard_accounts
    SET in_game_name = v_name, updated_at = now()
  WHERE id = p_account_id;

  SELECT count(*) INTO v_recent
  FROM public.member_name_history
  WHERE account_id = p_account_id AND created_at >= now() - interval '1 day';

  RETURN jsonb_build_object(
    'success', true,
    'name', v_name,
    'locked_until', v_locked,
    'remaining_today', greatest(0, 5 - v_recent)
  );
END;
$$;

REVOKE ALL ON FUNCTION change_member_name(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION change_member_name(UUID, TEXT) TO authenticated;

-- set_member_server(p_account_id, p_number): super_admin-only. Closes the open
-- server-history row, opens a new CONFIRMED one, updates the account. DEFINER so
-- it bypasses the server-guard trigger; the internal check is the real gate.
CREATE OR REPLACE FUNCTION set_member_server(p_account_id UUID, p_number INTEGER)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_prefix TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_dashboard_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only a super_admin may set an account''s server' USING ERRCODE = '42501';
  END IF;
  IF p_number IS NULL OR p_number <= 0 THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  -- Ensure the server entity exists (self-heal for a new server number).
  INSERT INTO public.dashboard_servers (id, prefix, name)
  VALUES (p_number, 'Era', 'Era #' || lpad(p_number::text, 3, '0'))
  ON CONFLICT (id) DO NOTHING;
  SELECT prefix INTO v_prefix FROM public.dashboard_servers WHERE id = p_number;

  UPDATE public.member_server_history
    SET ended_at = now(), status = 'superseded'
  WHERE account_id = p_account_id AND ended_at IS NULL;

  INSERT INTO public.member_server_history (account_id, value, status)
  VALUES (p_account_id, coalesce(v_prefix, 'Era') || ' ' || p_number, 'confirmed');

  UPDATE public.dashboard_accounts
    SET server_number = p_number, updated_at = now()
  WHERE id = p_account_id;

  RETURN jsonb_build_object('success', true, 'server_number', p_number);
END;
$$;

REVOKE ALL ON FUNCTION set_member_server(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_member_server(UUID, INTEGER) TO authenticated;

-- ── record this migration in the ledger ──────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('20-member-profiles.sql', 'entity model: dashboard_servers/alliances/accounts + member_profiles + member_account (M:N owner/pilot) + account-keyed name/server/alliance history + RPCs')
ON CONFLICT (filename) DO NOTHING;
