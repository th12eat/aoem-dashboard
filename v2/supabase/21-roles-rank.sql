-- ============================================================================
-- 21-roles-rank.sql — role ladder + rank→role derivation + admin tx log (Phase 1b)
-- ============================================================================
-- Builds the governance layer on top of the Phase-1a entity model (migration 20):
--   • The functional tool-role ladder, DERIVED from in-game rank.
--   • An admin transaction log (before/after snapshots) with revert, so broad
--     admin powers are attributable and reversible.
--
-- MODEL (confirmed):
--   • RANK (dashboard_accounts.rank, R1–R5) is the SOURCE OF TRUTH. A member's
--     dashboard_access.role is DERIVED (never hand-edited for rank-holders):
--       role = MAX( highest rank→role across the member's OWNED accounts,
--                   entrusted_floor )
--     Overlays (entrustment / server_admin / super_admin) are expressed as the
--     rank-independent `entrusted_floor` (they have no in-game rank). A floor is
--     never lowered by a rank recompute. Pilot links do NOT confer role (owner-only).
--   • rank→role: R1/R2→member, R3→strategist, R4→admin, R5→admin (R5 is cosmetically
--     above R4 but the same tool role; R5's extra RANK-assignment power lives in the
--     assign_account_rank RPC, not the role value).
--
-- LADDER (cumulative, top last): member < strategist < admin < server_admin < super_admin
-- `developer` DISSOLVES → migrated to `admin`. Power redistribution:
--   • map geometry edit     → strategist+   (was developer)
--   • event delete           → server_admin+ (was developer)
--   • roster/rank assignment → admin+
--   • alliance LIST edit      → super_admin only (unchanged)
--   • revert a logged change  → server_admin+
-- NOTE: manage-catherine stays super_admin for now (the catherine_* RLS lives in
-- the catherine repo; dropping it to server_admin is a deferred cross-repo change).
--
-- SCOPE: roles are GLOBAL in 1b (alliance-scoped enforcement deferred). The
-- assign RPC's authority + count checks already thread alliance via
-- dashboard_accounts.alliance_id, so scoping is an additive change later.
--
-- Depends on 01 (dashboard_access, is_dashboard_developer, can_edit_live_state via 02),
-- 19 (is_dashboard_super_admin), 20 (dashboard_accounts, member_account, is_account_*).
-- Paste into Supabase → SQL Editor and run. THEN run the re-seed line at the very
-- bottom to restore the owner to super_admin (the developer→admin migration demotes it).
-- ============================================================================

-- ── 1. role ladder migration ────────────────────────────────────────────────
ALTER TABLE dashboard_access DROP CONSTRAINT IF EXISTS dashboard_access_role_check;
-- migrate the dissolving tier BEFORE re-adding the narrower check
UPDATE dashboard_access SET role = 'admin' WHERE role = 'developer';
ALTER TABLE dashboard_access
  ADD CONSTRAINT dashboard_access_role_check
  CHECK (role IN ('member', 'strategist', 'admin', 'server_admin', 'super_admin'));

-- the rank-independent floor (entrustment + server_admin/super_admin, which have no rank)
ALTER TABLE dashboard_access ADD COLUMN IF NOT EXISTS entrusted_floor TEXT
  CHECK (entrusted_floor IS NULL OR entrusted_floor IN ('strategist', 'admin', 'server_admin', 'super_admin'));
COMMENT ON COLUMN dashboard_access.entrusted_floor IS
  'Rank-independent floor tier. effective role = MAX(rank-derived, entrusted_floor). A rank recompute never drops the role below this. server_admin/super_admin are expressed as a floor (no in-game rank).';
COMMENT ON COLUMN dashboard_access.role IS
  'COMPUTED effective tier (recompute_member_role writes it). Do not hand-edit for rank-holders; set rank via assign_account_rank or a floor via set_entrusted_floor.';

-- ── 2. role ordinal + ladder helpers ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION dashboard_role_rank(r TEXT)
RETURNS INTEGER
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE r
    WHEN 'super_admin' THEN 5
    WHEN 'server_admin' THEN 4
    WHEN 'admin' THEN 3
    WHEN 'strategist' THEN 2
    WHEN 'member' THEN 1
    ELSE 0
  END;
$$;

-- can_edit_live_state: REDEFINE for the new ladder (strategist+). Supersedes 02:50.
CREATE OR REPLACE FUNCTION can_edit_live_state(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.dashboard_access
    WHERE user_id = uid AND role IN ('strategist', 'admin', 'server_admin', 'super_admin')
  );
$$;
REVOKE ALL ON FUNCTION can_edit_live_state(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION can_edit_live_state(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION is_dashboard_admin(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.dashboard_access
    WHERE user_id = uid AND role IN ('admin', 'server_admin', 'super_admin')
  );
$$;
REVOKE ALL ON FUNCTION is_dashboard_admin(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_dashboard_admin(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION is_dashboard_server_admin(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.dashboard_access
    WHERE user_id = uid AND role IN ('server_admin', 'super_admin')
  );
$$;
REVOKE ALL ON FUNCTION is_dashboard_server_admin(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_dashboard_server_admin(UUID) TO authenticated;

-- is_dashboard_developer: REDEFINE as a DEPRECATION ALIAS = admin+. Untouched
-- policies (e.g. server_rosters/06) still call it; this keeps them valid. New
-- code uses the named helpers above. is_dashboard_super_admin (19) is unchanged.
CREATE OR REPLACE FUNCTION is_dashboard_developer(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.dashboard_access
    WHERE user_id = uid AND role IN ('admin', 'server_admin', 'super_admin')
  );
$$;

-- ── 3. re-gate event delete to server_admin+ (was developer) ──────────────────
-- events/event_data INSERT+UPDATE stay can_edit_live_state (strategist+); the
-- admin+ "historical edit" distinction is an in-editor concern (no RLS call site).
DROP POLICY IF EXISTS "developers delete events" ON events;
DROP POLICY IF EXISTS "server_admins delete events" ON events;
CREATE POLICY "server_admins delete events"
  ON events FOR DELETE TO authenticated
  USING (is_dashboard_server_admin(auth.uid()));

DROP POLICY IF EXISTS "developers delete event_data" ON event_data;
DROP POLICY IF EXISTS "server_admins delete event_data" ON event_data;
CREATE POLICY "server_admins delete event_data"
  ON event_data FOR DELETE TO authenticated
  USING (is_dashboard_server_admin(auth.uid()));

-- ── 4. rank → role recompute ──────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION rank_to_role(p_rank TEXT)
RETURNS TEXT
LANGUAGE sql IMMUTABLE
AS $$
  SELECT CASE p_rank
    WHEN 'R5' THEN 'admin'
    WHEN 'R4' THEN 'admin'
    WHEN 'R3' THEN 'strategist'
    WHEN 'R2' THEN 'member'
    WHEN 'R1' THEN 'member'
    ELSE 'member'
  END;
$$;

-- Recompute + persist ONE member's effective role = MAX(rank-derived over OWNED
-- accounts, entrusted_floor). Keeps the row even when it resolves to 'member'.
CREATE OR REPLACE FUNCTION recompute_member_role(p_uid UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_rank_role TEXT := 'member';
  v_floor     TEXT;
  v_effective TEXT;
BEGIN
  IF p_uid IS NULL THEN RETURN; END IF;

  -- highest rank→role across accounts this member OWNS (pilots excluded)
  SELECT COALESCE(
    (SELECT public.rank_to_role(a.rank)
       FROM public.member_account ma
       JOIN public.dashboard_accounts a ON a.id = ma.account_id
      WHERE ma.member_user_id = p_uid AND ma.role = 'owner'
      ORDER BY public.dashboard_role_rank(public.rank_to_role(a.rank)) DESC
      LIMIT 1),
    'member')
  INTO v_rank_role;

  SELECT entrusted_floor INTO v_floor FROM public.dashboard_access WHERE user_id = p_uid;

  v_effective := CASE
    WHEN v_floor IS NOT NULL
         AND public.dashboard_role_rank(v_floor) > public.dashboard_role_rank(v_rank_role)
    THEN v_floor ELSE v_rank_role END;

  -- Keep invisible-by-default: don't create a row for a plain member with no floor.
  IF v_effective = 'member' AND v_floor IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.dashboard_access WHERE user_id = p_uid) THEN
    RETURN;
  END IF;

  INSERT INTO public.dashboard_access (user_id, role)
  VALUES (p_uid, v_effective)
  ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role;
END;
$$;
REVOKE ALL ON FUNCTION recompute_member_role(UUID) FROM PUBLIC, anon;

-- trigger: an account's rank changed → recompute its owner(s)
CREATE OR REPLACE FUNCTION trg_recompute_on_rank()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT member_user_id FROM public.member_account
            WHERE account_id = NEW.id AND role = 'owner' LOOP
    PERFORM public.recompute_member_role(r.member_user_id);
  END LOOP;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dashboard_accounts_recompute ON dashboard_accounts;
CREATE TRIGGER trg_dashboard_accounts_recompute
  AFTER UPDATE OF rank ON dashboard_accounts
  FOR EACH ROW EXECUTE FUNCTION trg_recompute_on_rank();

-- trigger: an owner link changed → recompute the affected member(s)
CREATE OR REPLACE FUNCTION trg_recompute_on_link()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM public.recompute_member_role(NEW.member_user_id);
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM public.recompute_member_role(OLD.member_user_id);
  ELSE -- UPDATE
    PERFORM public.recompute_member_role(NEW.member_user_id);
    IF OLD.member_user_id IS DISTINCT FROM NEW.member_user_id THEN
      PERFORM public.recompute_member_role(OLD.member_user_id);
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_member_account_recompute ON member_account;
CREATE TRIGGER trg_member_account_recompute
  AFTER INSERT OR UPDATE OR DELETE ON member_account
  FOR EACH ROW EXECUTE FUNCTION trg_recompute_on_link();

-- backstop: at most one R5 per alliance (the RPC also checks + gives a friendly error)
CREATE UNIQUE INDEX IF NOT EXISTS uq_one_r5_per_alliance
  ON dashboard_accounts (alliance_id) WHERE rank = 'R5' AND alliance_id IS NOT NULL;

-- ── 5. RPC: assign_account_rank ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION assign_account_rank(p_account_id UUID, p_rank TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid        UUID := auth.uid();
  v_alliance TEXT;
  v_count    INTEGER;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_rank IS NOT NULL AND p_rank NOT IN ('R1','R2','R3','R4','R5') THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  SELECT alliance_id INTO v_alliance FROM public.dashboard_accounts WHERE id = p_account_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;

  -- Authority (GLOBAL roles for 1b): R1–R3 → admin+; R4/R5 → server_admin+ only.
  IF NOT public.is_dashboard_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_rank IN ('R4','R5') AND NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', CASE p_rank WHEN 'R4' THEN 'forbidden_r4' ELSE 'forbidden_r5' END);
  END IF;

  -- Count constraints, scoped by the account's alliance (skip None/Other sentinels).
  IF v_alliance IS NOT NULL AND v_alliance <> '__other__' THEN
    IF p_rank = 'R5' THEN
      SELECT count(*) INTO v_count FROM public.dashboard_accounts
        WHERE alliance_id = v_alliance AND rank = 'R5' AND id <> p_account_id;
      IF v_count >= 1 THEN RETURN jsonb_build_object('error', 'r5_exists'); END IF;
    ELSIF p_rank = 'R4' THEN
      SELECT count(*) INTO v_count FROM public.dashboard_accounts
        WHERE alliance_id = v_alliance AND rank = 'R4' AND id <> p_account_id;
      IF v_count >= 8 THEN RETURN jsonb_build_object('error', 'r4_full'); END IF;
    END IF;
  END IF;

  BEGIN
    UPDATE public.dashboard_accounts SET rank = p_rank, updated_at = now() WHERE id = p_account_id;
  EXCEPTION WHEN unique_violation THEN
    RETURN jsonb_build_object('error', 'r5_exists');   -- the partial unique index
  END;

  RETURN jsonb_build_object('success', true, 'account_id', p_account_id, 'rank', p_rank);
END;
$$;
REVOKE ALL ON FUNCTION assign_account_rank(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION assign_account_rank(UUID, TEXT) TO authenticated;

-- ── 6. RPC: set_entrusted_floor ───────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_entrusted_floor(p_target_uid UUID, p_floor TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid         UUID := auth.uid();
  v_effective TEXT;
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_floor IS NOT NULL AND p_floor NOT IN ('strategist','admin','server_admin','super_admin') THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  -- super_admin may set any floor; server_admin may set up to 'admin'; else forbidden.
  IF public.is_dashboard_super_admin(uid) THEN
    NULL;
  ELSIF public.is_dashboard_server_admin(uid) THEN
    IF p_floor IN ('server_admin','super_admin') THEN
      RETURN jsonb_build_object('error', 'forbidden_tier');
    END IF;
  ELSE
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  -- self-lockout guard: don't let someone drop their OWN super_admin floor.
  IF p_target_uid = uid AND p_floor IS DISTINCT FROM 'super_admin'
     AND EXISTS (SELECT 1 FROM public.dashboard_access
                  WHERE user_id = uid AND entrusted_floor = 'super_admin') THEN
    RETURN jsonb_build_object('error', 'self_lockout');
  END IF;

  INSERT INTO public.dashboard_access (user_id, entrusted_floor)
  VALUES (p_target_uid, p_floor)
  ON CONFLICT (user_id) DO UPDATE SET entrusted_floor = EXCLUDED.entrusted_floor;

  PERFORM public.recompute_member_role(p_target_uid);

  SELECT role INTO v_effective FROM public.dashboard_access WHERE user_id = p_target_uid;
  RETURN jsonb_build_object('success', true, 'effective_role', v_effective);
END;
$$;
REVOKE ALL ON FUNCTION set_entrusted_floor(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_entrusted_floor(UUID, TEXT) TO authenticated;

-- ── 7. admin_tx_log + generic capture ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS admin_tx_log (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor       UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  action      TEXT NOT NULL CHECK (action IN ('INSERT','UPDATE','DELETE','REVERT')),
  table_name  TEXT NOT NULL,
  row_pk      JSONB NOT NULL,              -- {pkcol: val} for revert targeting
  before_row  JSONB,                       -- OLD (null for INSERT)
  after_row   JSONB,                        -- NEW (null for DELETE)
  reverted_of BIGINT REFERENCES admin_tx_log(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_tx_log_created ON admin_tx_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_tx_log_table ON admin_tx_log (table_name, created_at DESC);

COMMENT ON TABLE admin_tx_log IS
  'Audit log of admin mutations (before/after snapshots). admin+ read; server_admin+ revert via revert_tx(). Retention: safe to prune, e.g. DELETE FROM admin_tx_log WHERE created_at < now() - interval ''1 year''.';

ALTER TABLE admin_tx_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "admins read tx log" ON admin_tx_log;
CREATE POLICY "admins read tx log"
  ON admin_tx_log FOR SELECT TO authenticated
  USING (is_dashboard_admin(auth.uid()));
-- no client write policy: writes come only from the DEFINER capture trigger + revert RPC.

-- Generic capture: PK column name(s) passed as trigger args (TG_ARGV). Skips
-- no-op UPDATEs and updated_at-only diffs so recompute/touch churn isn't logged.
CREATE OR REPLACE FUNCTION admin_tx_capture()
RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_before JSONB := CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE to_jsonb(OLD) END;
  v_after  JSONB := CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE to_jsonb(NEW) END;
  v_src    JSONB := COALESCE(v_after, v_before);
  v_pk     JSONB := '{}'::jsonb;
  k        TEXT;
BEGIN
  -- Skip churn-only UPDATEs (no change, or only updated_at changed).
  IF TG_OP = 'UPDATE' THEN
    IF (v_before - 'updated_at') = (v_after - 'updated_at') THEN
      RETURN NULL;
    END IF;
  END IF;

  FOREACH k IN ARRAY TG_ARGV LOOP
    v_pk := v_pk || jsonb_build_object(k, v_src -> k);
  END LOOP;

  INSERT INTO public.admin_tx_log (actor, action, table_name, row_pk, before_row, after_row)
  VALUES (auth.uid(), TG_OP, TG_TABLE_NAME, v_pk, v_before, v_after);
  RETURN NULL;
END;
$$;

-- attach to the sensitive tables (PK cols as args)
DROP TRIGGER IF EXISTS trg_txlog_events ON events;
CREATE TRIGGER trg_txlog_events AFTER INSERT OR UPDATE OR DELETE ON events
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('id');

DROP TRIGGER IF EXISTS trg_txlog_event_data ON event_data;
CREATE TRIGGER trg_txlog_event_data AFTER INSERT OR UPDATE OR DELETE ON event_data
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('event_id');

DROP TRIGGER IF EXISTS trg_txlog_accounts ON dashboard_accounts;
CREATE TRIGGER trg_txlog_accounts AFTER INSERT OR UPDATE OR DELETE ON dashboard_accounts
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('id');

DROP TRIGGER IF EXISTS trg_txlog_member_account ON member_account;
CREATE TRIGGER trg_txlog_member_account AFTER INSERT OR UPDATE OR DELETE ON member_account
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('member_user_id', 'account_id');

DROP TRIGGER IF EXISTS trg_txlog_alliances ON dashboard_alliances;
CREATE TRIGGER trg_txlog_alliances AFTER INSERT OR UPDATE OR DELETE ON dashboard_alliances
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('id');

DROP TRIGGER IF EXISTS trg_txlog_access ON dashboard_access;
CREATE TRIGGER trg_txlog_access AFTER INSERT OR UPDATE OR DELETE ON dashboard_access
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('user_id');

-- ── 8. RPC: revert_tx ─────────────────────────────────────────────────────────
-- server_admin+ only. Restores the logged row's `before` state. Dynamic SQL is
-- confined to a hardcoded table allowlist. The restore write is itself captured
-- by that table's trigger (desired); plus we write an explicit REVERT row.
CREATE OR REPLACE FUNCTION revert_tx(p_log_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid      UUID := auth.uid();
  v_log    public.admin_tx_log%ROWTYPE;
  v_where  TEXT;
  v_tbl    TEXT;
  k        TEXT;
  v_parts  TEXT[] := ARRAY[]::TEXT[];
  v_rows   INTEGER;
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  SELECT * INTO v_log FROM public.admin_tx_log WHERE id = p_log_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF v_log.action = 'REVERT' THEN RETURN jsonb_build_object('error', 'cannot_revert_a_revert'); END IF;

  -- allowlist the target table (no arbitrary writes)
  IF v_log.table_name NOT IN
     ('events','event_data','dashboard_accounts','member_account','dashboard_alliances','dashboard_access') THEN
    RETURN jsonb_build_object('error', 'table_not_revertible');
  END IF;
  v_tbl := format('public.%I', v_log.table_name);

  -- build the pk WHERE clause from row_pk
  FOR k IN SELECT jsonb_object_keys(v_log.row_pk) LOOP
    v_parts := v_parts || format('%I = %L', k, v_log.row_pk ->> k);
  END LOOP;
  v_where := array_to_string(v_parts, ' AND ');

  IF v_log.action = 'INSERT' THEN
    -- undo an insert → delete the row
    EXECUTE format('DELETE FROM %s WHERE %s', v_tbl, v_where);

  ELSIF v_log.action = 'DELETE' THEN
    -- undo a delete → re-insert the before snapshot
    BEGIN
      EXECUTE format('INSERT INTO %s SELECT * FROM jsonb_populate_record(NULL::%s, $1)', v_tbl, v_tbl)
        USING v_log.before_row;
    EXCEPTION WHEN unique_violation THEN
      RETURN jsonb_build_object('error', 'conflict');
    END;

  ELSE -- UPDATE: restore the before snapshot by pk (re-insert if the row is gone)
    EXECUTE format(
      'UPDATE %s t SET (%s) = (SELECT %s FROM jsonb_populate_record(NULL::%s, $1) r) WHERE %s',
      v_tbl,
      (SELECT string_agg(quote_ident(key), ', ') FROM jsonb_object_keys(v_log.before_row) AS key),
      (SELECT string_agg('r.' || quote_ident(key), ', ') FROM jsonb_object_keys(v_log.before_row) AS key),
      v_tbl, v_where
    ) USING v_log.before_row;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      BEGIN
        EXECUTE format('INSERT INTO %s SELECT * FROM jsonb_populate_record(NULL::%s, $1)', v_tbl, v_tbl)
          USING v_log.before_row;
      EXCEPTION WHEN unique_violation THEN
        RETURN jsonb_build_object('error', 'conflict');
      END;
    END IF;
  END IF;

  INSERT INTO public.admin_tx_log (actor, action, table_name, row_pk, before_row, after_row, reverted_of)
  VALUES (uid, 'REVERT', v_log.table_name, v_log.row_pk, v_log.after_row, v_log.before_row, p_log_id);

  RETURN jsonb_build_object('success', true, 'reverted', p_log_id);
END;
$$;
REVOKE ALL ON FUNCTION revert_tx(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION revert_tx(BIGINT) TO authenticated;

-- ── record this migration in the ledger ──────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('21-roles-rank.sql', 'role ladder (developer→admin) + entrusted_floor; rank→role recompute triggers; assign_account_rank/set_entrusted_floor RPCs; admin_tx_log + capture triggers + revert_tx')
ON CONFLICT (filename) DO NOTHING;

-- ============================================================================
-- RE-SEED — the developer→admin migration DEMOTES the owner. Restore to the top
-- tier (run from the SQL editor, which bypasses RLS/authority). Replace the uid.
--
--   UPDATE dashboard_access SET role = 'super_admin', entrusted_floor = 'super_admin'
--   WHERE user_id = '5ba113b4-1631-4da8-9d65-62b28c2fdb0f';  -- TommyTorpedo (owner)
--
-- Verify:  SELECT user_id, role, entrusted_floor FROM dashboard_access;
-- ============================================================================
