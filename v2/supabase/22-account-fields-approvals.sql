-- ============================================================================
-- 22-account-fields-approvals.sql — per-account stats, avatars, server pending
-- flow, approvals surface, orphan/create, backfill (Phase 1d)
-- ============================================================================
-- Builds on 20 (entity model) + 21 (roles/rank + tx log). Additive. Run AFTER
-- 21 (and 21's reseed line). The tx-log capture on dashboard_accounts/
-- member_profiles already serializes new columns via to_jsonb(NEW).
--
-- What this adds:
--   • New per-account game columns (governor_id, power, merit, tc_level).
--   • Member-level profile picture (avatar_key) + secondary-language free text.
--   • A COLUMN GUARD: an account owner may directly edit only the "soft" columns
--     (stats); the protected columns (name/server/rank/alliance/status) change
--     ONLY via the trusted SECURITY DEFINER RPCs. This closes a hole where the
--     owner-UPDATE RLS let an owner self-write rank/alliance, bypassing the
--     assign_account_rank authority + the alliance approval flow.
--   • A server pending-request flow mirroring the alliance one, with a shared
--     cross-guard (no new request while one is already pending on the account).
--   • An approvals RPC (admin+ alliance, server_admin+ server) + orphan + create.
--   • A one-time backfill: a member row + one owned account for every existing
--     user_profiles row that has none.
--
-- Trusted-write mechanism: the guard trigger allows a protected-column change
-- only when the transaction-local GUC app.bypass_account_guard='on'. Each trusted
-- RPC sets it at the top (SECURITY DEFINER runs as owner but auth.uid() is still
-- the caller, so the GUC — not the uid — marks a vetted write).
--
-- Depends on 20, 21. Next file after this is 23. Paste + run in Supabase.
-- ============================================================================

-- ── 1. new columns ───────────────────────────────────────────────────────────
ALTER TABLE dashboard_accounts ADD COLUMN IF NOT EXISTS governor_id TEXT;
ALTER TABLE dashboard_accounts ADD COLUMN IF NOT EXISTS power BIGINT;
ALTER TABLE dashboard_accounts ADD COLUMN IF NOT EXISTS merit BIGINT;
ALTER TABLE dashboard_accounts ADD COLUMN IF NOT EXISTS tc_level INTEGER
  CHECK (tc_level IS NULL OR (tc_level BETWEEN 1 AND 40));
COMMENT ON COLUMN dashboard_accounts.governor_id IS 'In-game governor id (stable). Owner-editable; dedup/resolution is a later phase.';
COMMENT ON COLUMN dashboard_accounts.power IS 'Latest self-reported power. Owner-editable; big-jump approval gate deferred.';
COMMENT ON COLUMN dashboard_accounts.merit IS 'Latest self-reported merit. Owner-editable; big-jump approval gate deferred.';
COMMENT ON COLUMN dashboard_accounts.tc_level IS 'Town Center level 1-40.';

ALTER TABLE member_profiles ADD COLUMN IF NOT EXISTS avatar_key TEXT;
ALTER TABLE member_profiles ADD COLUMN IF NOT EXISTS primary_lang_other TEXT;
ALTER TABLE member_profiles ADD COLUMN IF NOT EXISTS secondary_lang_other TEXT;
COMMENT ON COLUMN member_profiles.avatar_key IS 'Profile picture: ''preset:a1''..''preset:a8'' now; ''url:<storage-url>'' once uploads land. NULL = default preset.';
COMMENT ON COLUMN member_profiles.primary_lang_other IS 'Free-text language when primary_lang is unset/''other''.';

-- ── 2. consolidated column guard (replaces the server-only guard from 20) ─────
-- Protected columns change ONLY through a trusted RPC (which sets the GUC).
CREATE OR REPLACE FUNCTION dashboard_accounts_guard()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  -- Trusted RPC path: bypass when the transaction-local GUC is set.
  IF current_setting('app.bypass_account_guard', true) = 'on' THEN
    RETURN NEW;
  END IF;
  IF NEW.server_number  IS DISTINCT FROM OLD.server_number
     OR NEW.rank          IS DISTINCT FROM OLD.rank
     OR NEW.alliance_id   IS DISTINCT FROM OLD.alliance_id
     OR NEW.alliance_other IS DISTINCT FROM OLD.alliance_other
     OR NEW.in_game_name  IS DISTINCT FROM OLD.in_game_name
     OR NEW.status        IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'This account field can only be changed through its request/admin action'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- retire the old server-only guard + trigger; install the consolidated one
DROP TRIGGER IF EXISTS trg_dashboard_accounts_guard_server ON dashboard_accounts;
DROP TRIGGER IF EXISTS trg_dashboard_accounts_guard ON dashboard_accounts;
CREATE TRIGGER trg_dashboard_accounts_guard
  BEFORE UPDATE ON dashboard_accounts
  FOR EACH ROW EXECUTE FUNCTION dashboard_accounts_guard();

-- ── 3. CREATE OR REPLACE existing trusted RPCs to set the bypass GUC ──────────
-- Each legitimately writes a protected column, so each must mark itself trusted.

CREATE OR REPLACE FUNCTION change_member_name(p_account_id UUID, p_name TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid      UUID := auth.uid();
  v_name   TEXT := btrim(coalesce(p_name, ''));
  v_recent INTEGER;
  v_newest public.member_name_history%ROWTYPE;
  v_locked TIMESTAMPTZ;
  v_count  INTEGER;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF NOT public.is_account_owner(uid, p_account_id) THEN
    RAISE EXCEPTION 'Not the owner of this account' USING ERRCODE = '42501';
  END IF;
  IF length(v_name) < 1 OR length(v_name) > 32 THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
  PERFORM set_config('app.bypass_account_guard', 'on', true);

  SELECT * INTO v_newest FROM public.member_name_history
   WHERE account_id = p_account_id ORDER BY created_at DESC LIMIT 1;

  IF v_newest.id IS NOT NULL AND v_newest.locked_until > now() THEN
    UPDATE public.member_name_history SET name = v_name, updated_at = now() WHERE id = v_newest.id;
    v_locked := v_newest.locked_until;
  ELSE
    SELECT count(*) INTO v_recent FROM public.member_name_history
     WHERE account_id = p_account_id AND created_at >= now() - interval '1 day';
    IF v_recent >= 5 THEN RETURN jsonb_build_object('error', 'rate_limited'); END IF;
    v_locked := now() + interval '1 hour';
    INSERT INTO public.member_name_history (account_id, name, locked_until)
    VALUES (p_account_id, v_name, v_locked);
    SELECT count(*) INTO v_count FROM public.member_name_history WHERE account_id = p_account_id;
    IF v_count > 25 THEN
      DELETE FROM public.member_name_history WHERE id IN (
        SELECT id FROM public.member_name_history WHERE account_id = p_account_id
        ORDER BY created_at ASC LIMIT (v_count - 25));
    END IF;
  END IF;

  UPDATE public.dashboard_accounts SET in_game_name = v_name, updated_at = now() WHERE id = p_account_id;

  SELECT count(*) INTO v_recent FROM public.member_name_history
   WHERE account_id = p_account_id AND created_at >= now() - interval '1 day';
  RETURN jsonb_build_object('success', true, 'name', v_name, 'locked_until', v_locked,
                            'remaining_today', greatest(0, 5 - v_recent));
END;
$$;

CREATE OR REPLACE FUNCTION set_member_server(p_account_id UUID, p_number INTEGER)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE v_prefix TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_dashboard_super_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Only a super_admin may set an account''s server' USING ERRCODE = '42501';
  END IF;
  IF p_number IS NULL OR p_number <= 0 THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
  PERFORM set_config('app.bypass_account_guard', 'on', true);

  INSERT INTO public.dashboard_servers (id, prefix, name)
  VALUES (p_number, 'Era', 'Era #' || lpad(p_number::text, 3, '0')) ON CONFLICT (id) DO NOTHING;
  SELECT prefix INTO v_prefix FROM public.dashboard_servers WHERE id = p_number;

  UPDATE public.member_server_history SET ended_at = now(), status = 'superseded'
   WHERE account_id = p_account_id AND ended_at IS NULL;
  INSERT INTO public.member_server_history (account_id, value, status)
  VALUES (p_account_id, coalesce(v_prefix, 'Era') || ' ' || p_number, 'confirmed');
  UPDATE public.dashboard_accounts SET server_number = p_number, updated_at = now() WHERE id = p_account_id;
  RETURN jsonb_build_object('success', true, 'server_number', p_number);
END;
$$;

CREATE OR REPLACE FUNCTION assign_account_rank(p_account_id UUID, p_rank TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid        UUID := auth.uid();
  v_alliance TEXT;
  v_count    INTEGER;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_rank IS NOT NULL AND p_rank NOT IN ('R1','R2','R3','R4','R5') THEN
    RETURN jsonb_build_object('error', 'invalid'); END IF;
  SELECT alliance_id INTO v_alliance FROM public.dashboard_accounts WHERE id = p_account_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF NOT public.is_dashboard_admin(uid) THEN RETURN jsonb_build_object('error', 'forbidden'); END IF;
  IF p_rank IN ('R4','R5') AND NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', CASE p_rank WHEN 'R4' THEN 'forbidden_r4' ELSE 'forbidden_r5' END);
  END IF;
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
  PERFORM set_config('app.bypass_account_guard', 'on', true);
  BEGIN
    UPDATE public.dashboard_accounts SET rank = p_rank, updated_at = now() WHERE id = p_account_id;
  EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('error', 'r5_exists'); END;
  RETURN jsonb_build_object('success', true, 'account_id', p_account_id, 'rank', p_rank);
END;
$$;

-- ── 4. shared helper: does the account have an OPEN pending request (either kind)?
CREATE OR REPLACE FUNCTION account_has_open_request(p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE
AS $$
  SELECT EXISTS (SELECT 1 FROM public.member_alliance_history
                  WHERE account_id = p_account_id AND status = 'pending' AND ended_at IS NULL)
      OR EXISTS (SELECT 1 FROM public.member_server_history
                  WHERE account_id = p_account_id AND status = 'pending' AND ended_at IS NULL);
$$;
REVOKE ALL ON FUNCTION account_has_open_request(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION account_has_open_request(UUID) TO authenticated;

-- ── 5. server pending flow ────────────────────────────────────────────────────
DROP POLICY IF EXISTS "owner requests server (pending only)" ON member_server_history;
CREATE POLICY "owner requests server (pending only)"
  ON member_server_history FOR INSERT TO authenticated
  WITH CHECK (is_account_owner(auth.uid(), account_id) AND status = 'pending');

DROP POLICY IF EXISTS "super_admin updates server history" ON member_server_history;
CREATE POLICY "super_admin updates server history"
  ON member_server_history FOR UPDATE TO authenticated
  USING (is_dashboard_super_admin(auth.uid()))
  WITH CHECK (is_dashboard_super_admin(auth.uid()));

-- request_account_server: owner files a pending server change, OR auto-applies
-- when no server_admin exists yet. Cross-guarded against an existing open request.
CREATE OR REPLACE FUNCTION request_account_server(p_account_id UUID, p_number INTEGER)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid       UUID := auth.uid();
  v_prefix  TEXT;
  v_has_sa  BOOLEAN;
BEGIN
  IF uid IS NULL OR NOT public.is_account_owner(uid, p_account_id) THEN
    RAISE EXCEPTION 'Not the owner of this account' USING ERRCODE = '42501';
  END IF;
  IF p_number IS NULL OR p_number <= 0 THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
  IF public.account_has_open_request(p_account_id) THEN RETURN jsonb_build_object('error', 'req_pending'); END IF;

  v_has_sa := EXISTS (SELECT 1 FROM public.dashboard_access WHERE role IN ('server_admin','super_admin'));

  IF v_has_sa THEN
    INSERT INTO public.member_server_history (account_id, value, status)
    VALUES (p_account_id, 'Era ' || p_number, 'pending');
    RETURN jsonb_build_object('success', true, 'pending', true);
  END IF;

  -- auto-apply (no server_admin to approve)
  PERFORM set_config('app.bypass_account_guard', 'on', true);
  INSERT INTO public.dashboard_servers (id, prefix, name)
  VALUES (p_number, 'Era', 'Era #' || lpad(p_number::text, 3, '0')) ON CONFLICT (id) DO NOTHING;
  SELECT prefix INTO v_prefix FROM public.dashboard_servers WHERE id = p_number;
  UPDATE public.member_server_history SET ended_at = now(), status = 'superseded'
   WHERE account_id = p_account_id AND ended_at IS NULL AND status = 'confirmed';
  INSERT INTO public.member_server_history (account_id, value, status)
  VALUES (p_account_id, coalesce(v_prefix, 'Era') || ' ' || p_number, 'confirmed');
  UPDATE public.dashboard_accounts SET server_number = p_number, updated_at = now() WHERE id = p_account_id;
  RETURN jsonb_build_object('success', true, 'pending', false);
END;
$$;
REVOKE ALL ON FUNCTION request_account_server(UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION request_account_server(UUID, INTEGER) TO authenticated;

-- ── 6. alliance request as an RPC (shares the cross-guard) ────────────────────
CREATE OR REPLACE FUNCTION request_account_alliance(p_account_id UUID, p_value TEXT, p_note TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid      UUID := auth.uid();
  v_has_ad BOOLEAN;
BEGIN
  IF uid IS NULL OR NOT public.is_account_owner(uid, p_account_id) THEN
    RAISE EXCEPTION 'Not the owner of this account' USING ERRCODE = '42501';
  END IF;
  IF public.account_has_open_request(p_account_id) THEN RETURN jsonb_build_object('error', 'req_pending'); END IF;

  v_has_ad := EXISTS (SELECT 1 FROM public.dashboard_access WHERE role IN ('admin','server_admin','super_admin'));

  IF v_has_ad THEN
    INSERT INTO public.member_alliance_history (account_id, value, status, note)
    VALUES (p_account_id, p_value, 'pending', nullif(btrim(coalesce(p_note,'')), ''));
    RETURN jsonb_build_object('success', true, 'pending', true);
  END IF;

  -- auto-apply (no admin to approve)
  PERFORM set_config('app.bypass_account_guard', 'on', true);
  UPDATE public.member_alliance_history SET ended_at = now(), status = 'superseded'
   WHERE account_id = p_account_id AND ended_at IS NULL AND status = 'confirmed';
  INSERT INTO public.member_alliance_history (account_id, value, status, note)
  VALUES (p_account_id, p_value, 'confirmed', nullif(btrim(coalesce(p_note,'')), ''));
  UPDATE public.dashboard_accounts
     SET alliance_id = p_value,
         alliance_other = CASE WHEN p_value = '__other__' THEN nullif(btrim(coalesce(p_note,'')),'') ELSE NULL END,
         updated_at = now()
   WHERE id = p_account_id;
  RETURN jsonb_build_object('success', true, 'pending', false);
END;
$$;
REVOKE ALL ON FUNCTION request_account_alliance(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION request_account_alliance(UUID, TEXT, TEXT) TO authenticated;

-- ── 7. approvals ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION resolve_request(p_history_id BIGINT, p_kind TEXT, p_approve BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid        UUID := auth.uid();
  v_account  UUID;
  v_value    TEXT;
  v_note     TEXT;
  v_status   TEXT;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('server','alliance') THEN RETURN jsonb_build_object('error', 'invalid'); END IF;

  -- authority: server → server_admin+; alliance → admin+
  IF p_kind = 'server' AND NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden'); END IF;
  IF p_kind = 'alliance' AND NOT public.is_dashboard_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden'); END IF;

  IF p_kind = 'server' THEN
    SELECT account_id, value, note, status INTO v_account, v_value, v_note, v_status
      FROM public.member_server_history WHERE id = p_history_id;
  ELSE
    SELECT account_id, value, note, status INTO v_account, v_value, v_note, v_status
      FROM public.member_alliance_history WHERE id = p_history_id;
  END IF;
  IF v_account IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF v_status <> 'pending' THEN RETURN jsonb_build_object('error', 'not_pending'); END IF;

  PERFORM set_config('app.bypass_account_guard', 'on', true);

  IF NOT p_approve THEN
    IF p_kind = 'server' THEN
      UPDATE public.member_server_history SET status = 'denied', ended_at = now() WHERE id = p_history_id;
    ELSE
      UPDATE public.member_alliance_history SET status = 'denied', ended_at = now() WHERE id = p_history_id;
    END IF;
    RETURN jsonb_build_object('success', true, 'approved', false);
  END IF;

  -- approve: close the open confirmed row, confirm this one, update the account
  IF p_kind = 'server' THEN
    UPDATE public.member_server_history SET ended_at = now(), status = 'superseded'
     WHERE account_id = v_account AND ended_at IS NULL AND status = 'confirmed';
    UPDATE public.member_server_history SET status = 'confirmed' WHERE id = p_history_id;
    UPDATE public.dashboard_accounts
       SET server_number = split_part(v_value, ' ', 2)::integer, updated_at = now()
     WHERE id = v_account;
    INSERT INTO public.dashboard_servers (id, prefix, name)
    VALUES (split_part(v_value,' ',2)::integer, 'Era', v_value) ON CONFLICT (id) DO NOTHING;
  ELSE
    UPDATE public.member_alliance_history SET ended_at = now(), status = 'superseded'
     WHERE account_id = v_account AND ended_at IS NULL AND status = 'confirmed';
    UPDATE public.member_alliance_history SET status = 'confirmed' WHERE id = p_history_id;
    UPDATE public.dashboard_accounts
       SET alliance_id = v_value,
           alliance_other = CASE WHEN v_value = '__other__' THEN v_note ELSE NULL END,
           updated_at = now()
     WHERE id = v_account;
  END IF;
  RETURN jsonb_build_object('success', true, 'approved', true);
END;
$$;
REVOKE ALL ON FUNCTION resolve_request(BIGINT, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION resolve_request(BIGINT, TEXT, BOOLEAN) TO authenticated;

-- ── 8. orphan + create account ────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION orphan_account(p_account_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid();
BEGIN
  IF uid IS NULL OR NOT public.is_account_owner(uid, p_account_id) THEN
    RAISE EXCEPTION 'Not the owner of this account' USING ERRCODE = '42501';
  END IF;
  PERFORM set_config('app.bypass_account_guard', 'on', true);
  UPDATE public.dashboard_accounts SET status = 'orphaned', updated_at = now() WHERE id = p_account_id;
  DELETE FROM public.member_account WHERE account_id = p_account_id;   -- detach ALL links; history preserved
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION orphan_account(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION orphan_account(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION create_owned_account(p_in_game_name TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid       UUID := auth.uid();
  v_account UUID;
  v_name    TEXT := nullif(btrim(coalesce(p_in_game_name,'')), '');
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.dashboard_accounts (server_number, in_game_name) VALUES (8, v_name)
  RETURNING id INTO v_account;
  INSERT INTO public.member_account (member_user_id, account_id, role) VALUES (uid, v_account, 'owner');
  INSERT INTO public.member_server_history (account_id, value, status) VALUES (v_account, 'Era 8', 'confirmed');
  IF v_name IS NOT NULL THEN
    INSERT INTO public.member_name_history (account_id, name, locked_until)
    VALUES (v_account, v_name, now() + interval '1 hour');
  END IF;
  RETURN jsonb_build_object('success', true, 'account_id', v_account);
END;
$$;
REVOKE ALL ON FUNCTION create_owned_account(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION create_owned_account(TEXT) TO authenticated;

-- ── 9. one-time backfill: a member + one owned account per existing user ──────
-- Idempotent: only touches users with NO owner link. IGN = display_name|username.
DO $$
DECLARE u RECORD; v_account UUID;
BEGIN
  PERFORM set_config('app.bypass_account_guard', 'on', true);
  FOR u IN
    SELECT up.id AS user_id, coalesce(nullif(btrim(up.display_name), ''), up.username) AS ign
    FROM public.user_profiles up
    WHERE NOT EXISTS (
      SELECT 1 FROM public.member_account ma WHERE ma.member_user_id = up.id AND ma.role = 'owner')
  LOOP
    INSERT INTO public.member_profiles (user_id) VALUES (u.user_id) ON CONFLICT (user_id) DO NOTHING;
    INSERT INTO public.dashboard_accounts (server_number, in_game_name) VALUES (8, u.ign)
    RETURNING id INTO v_account;
    INSERT INTO public.member_account (member_user_id, account_id, role) VALUES (u.user_id, v_account, 'owner');
    INSERT INTO public.member_server_history (account_id, value, status) VALUES (v_account, 'Era 8', 'confirmed');
  END LOOP;
END $$;

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('22-account-fields-approvals.sql', 'account stats (governor/power/merit/tc) + avatar_key + lang_other; consolidated column guard (GUC bypass); server pending flow + request/approval RPCs; orphan/create; backfill members')
ON CONFLICT (filename) DO NOTHING;
