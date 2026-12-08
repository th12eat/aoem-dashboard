-- ============================================================================
-- 23-account-requests.sql — account-creation approval gate + a recompute fix
-- ============================================================================
-- Guards against account-ballooning: creating an ADDITIONAL account is now a
-- REVIEWED request requiring name + governor_id + power + merit + a verification
-- screenshot. A server_admin+ approves it on the Approvals page; approval creates
-- the real account (owner link + opening history + stats). Server defaults to 8;
-- alliance is a normal follow-up request after approval. A member's FIRST account
-- still auto-seeds (init_member_profile / backfill) — 1-per-user, not a balloon.
--
-- Screenshots live in a PUBLIC `account-proofs` Storage bucket (mirrors
-- event-images/16). They are TRANSIENT: the app deletes the file on resolve
-- (approve OR deny), so steady-state storage ≈ only currently-pending requests.
-- Guards against surprise storage cost: per-file ~5MB + image-MIME (app-side),
-- and a 100MB hard app cap checked via account_proofs_bytes() before upload
-- (free tier is 1GB and CANNOT bill — this is the comfort tripwire).
--
-- ALSO (hardening): recompute_member_role no longer DEMOTES a pre-existing
-- elevated grant that has no rank/floor basis — the migration-22 backfill (which
-- gives every user an owner link → fires recompute) wrongly reset privileged
-- users with no rank/floor to 'member'. Now recompute only lowers a role when
-- there's a rank-or-floor basis for the lower value; otherwise it preserves the
-- existing role. (The clean path forward is to always carry an entrusted_floor;
-- this guard prevents an accidental silent demotion in the meantime.)
--
-- Depends on 20, 21, 22. Next file after this is 24. Paste + run in Supabase
-- (after 21+reseed and 22).
-- ============================================================================

-- ── 1. recompute hardening ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION recompute_member_role(p_uid UUID)
RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_rank_role TEXT := 'member';
  v_floor     TEXT;
  v_basis     TEXT;      -- the role justified by rank OR floor (the MAX of the two)
  v_current   TEXT;      -- the member's existing dashboard_access.role, if any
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

  SELECT entrusted_floor, role INTO v_floor, v_current
    FROM public.dashboard_access WHERE user_id = p_uid;

  -- the role justified by a concrete basis (rank-derived, floored by entrustment)
  v_basis := CASE
    WHEN v_floor IS NOT NULL
         AND public.dashboard_role_rank(v_floor) > public.dashboard_role_rank(v_rank_role)
    THEN v_floor ELSE v_rank_role END;

  -- No existing row: only create one if there's a basis above plain member
  -- (keeps members invisible-by-default).
  IF v_current IS NULL THEN
    IF v_basis = 'member' THEN RETURN; END IF;
    INSERT INTO public.dashboard_access (user_id, role) VALUES (p_uid, v_basis)
    ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role;
    RETURN;
  END IF;

  -- Existing row: never DEMOTE below an already-granted role unless the basis
  -- justifies it. I.e. take the HIGHER of the current role and the basis. This
  -- preserves a manually-granted role (e.g. an owner whose backfilled account has
  -- no rank yet) while still letting rank/floor PROMOTE. (To truly lower someone,
  -- set their entrusted_floor/rank down — the basis then permits it; or clear the
  -- row explicitly.)
  IF public.dashboard_role_rank(v_basis) >= public.dashboard_role_rank(v_current) THEN
    UPDATE public.dashboard_access SET role = v_basis WHERE user_id = p_uid;
  END IF;
  -- else: basis is lower than the current explicit grant → leave role untouched.
END;
$$;

-- ── 2. account_requests table ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS account_requests (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  requester       UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  in_game_name    TEXT NOT NULL,
  governor_id     TEXT NOT NULL,
  power           BIGINT NOT NULL,
  merit           BIGINT NOT NULL,
  server_number   INTEGER NOT NULL DEFAULT 8,
  screenshot_path TEXT,                                  -- object path in account-proofs bucket
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
  resolved_by     UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_account_requests_pending ON account_requests (status, created_at);

COMMENT ON TABLE account_requests IS
  'Pending additional-account creation requests (name/gov-id/power/merit + screenshot). server_admin+ resolves; approval creates the real account. Screenshots are transient (deleted app-side on resolve).';

ALTER TABLE account_requests ENABLE ROW LEVEL SECURITY;

-- requester may file their OWN pending request
DROP POLICY IF EXISTS "requester files own account request" ON account_requests;
CREATE POLICY "requester files own account request"
  ON account_requests FOR INSERT TO authenticated
  WITH CHECK (requester = auth.uid() AND status = 'pending');

-- requester reads their own; server_admin+ reads all
DROP POLICY IF EXISTS "read own or server_admin account requests" ON account_requests;
CREATE POLICY "read own or server_admin account requests"
  ON account_requests FOR SELECT TO authenticated
  USING (requester = auth.uid() OR is_dashboard_server_admin(auth.uid()));

-- status transitions happen through the RPC (DEFINER); also allow server_admin direct update
DROP POLICY IF EXISTS "server_admin updates account requests" ON account_requests;
CREATE POLICY "server_admin updates account requests"
  ON account_requests FOR UPDATE TO authenticated
  USING (is_dashboard_server_admin(auth.uid()))
  WITH CHECK (is_dashboard_server_admin(auth.uid()));

-- audit: capture mutations (reuse 22's generic capture trigger)
DROP TRIGGER IF EXISTS trg_txlog_account_requests ON account_requests;
CREATE TRIGGER trg_txlog_account_requests
  AFTER INSERT OR UPDATE OR DELETE ON account_requests
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('id');

-- ── 3. account-proofs Storage bucket (public read; mirrors 16-event-images) ──
INSERT INTO storage.buckets (id, name, public)
VALUES ('account-proofs', 'account-proofs', true)
ON CONFLICT (id) DO UPDATE SET public = true;

DROP POLICY IF EXISTS "account-proofs public read" ON storage.objects;
CREATE POLICY "account-proofs public read"
  ON storage.objects FOR SELECT TO anon, authenticated
  USING (bucket_id = 'account-proofs');

DROP POLICY IF EXISTS "account-proofs auth insert" ON storage.objects;
CREATE POLICY "account-proofs auth insert"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'account-proofs');

DROP POLICY IF EXISTS "account-proofs auth update" ON storage.objects;
CREATE POLICY "account-proofs auth update"
  ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'account-proofs')
  WITH CHECK (bucket_id = 'account-proofs');

DROP POLICY IF EXISTS "account-proofs auth delete" ON storage.objects;
CREATE POLICY "account-proofs auth delete"
  ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'account-proofs');

-- ── 4. storage-size helper (the 100MB cap tripwire) ──────────────────────────
CREATE OR REPLACE FUNCTION account_proofs_bytes()
RETURNS BIGINT
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE
AS $$
  SELECT COALESCE(sum((metadata->>'size')::bigint), 0)
  FROM storage.objects WHERE bucket_id = 'account-proofs';
$$;
REVOKE ALL ON FUNCTION account_proofs_bytes() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION account_proofs_bytes() TO authenticated;

-- ── 5. request_account_creation ──────────────────────────────────────────────
-- Files a pending request when a server_admin+ exists; auto-creates otherwise.
CREATE OR REPLACE FUNCTION request_account_creation(
  p_in_game_name  TEXT,
  p_governor_id   TEXT,
  p_power         BIGINT,
  p_merit         BIGINT,
  p_screenshot_path TEXT,
  p_server        INTEGER DEFAULT 8
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid       UUID := auth.uid();
  v_name    TEXT := btrim(coalesce(p_in_game_name, ''));
  v_gov     TEXT := btrim(coalesce(p_governor_id, ''));
  v_server  INTEGER := coalesce(p_server, 8);
  v_has_sa  BOOLEAN;
  v_req     BIGINT;
  v_account UUID;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF length(v_name) < 1 OR length(v_gov) < 1
     OR p_power IS NULL OR p_power < 0 OR p_merit IS NULL OR p_merit < 0
     OR v_server <= 0 THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  v_has_sa := EXISTS (SELECT 1 FROM public.dashboard_access WHERE role IN ('server_admin','super_admin'));

  IF v_has_sa THEN
    INSERT INTO public.account_requests
      (requester, in_game_name, governor_id, power, merit, server_number, screenshot_path)
    VALUES (uid, v_name, v_gov, p_power, p_merit, v_server, p_screenshot_path)
    RETURNING id INTO v_req;
    RETURN jsonb_build_object('success', true, 'pending', true, 'request_id', v_req);
  END IF;

  -- No reviewer exists → auto-create the account from the submitted fields.
  PERFORM set_config('app.bypass_account_guard', 'on', true);
  INSERT INTO public.dashboard_servers (id, prefix, name)
  VALUES (v_server, 'Era', 'Era #' || lpad(v_server::text, 3, '0')) ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.dashboard_accounts (server_number, in_game_name, governor_id, power, merit)
  VALUES (v_server, v_name, v_gov, p_power, p_merit)
  RETURNING id INTO v_account;
  INSERT INTO public.member_account (member_user_id, account_id, role) VALUES (uid, v_account, 'owner');
  INSERT INTO public.member_server_history (account_id, value, status)
  VALUES (v_account, 'Era ' || v_server, 'confirmed');
  INSERT INTO public.member_name_history (account_id, name, locked_until)
  VALUES (v_account, v_name, now() + interval '1 hour');
  RETURN jsonb_build_object('success', true, 'pending', false, 'account_id', v_account);
END;
$$;
REVOKE ALL ON FUNCTION request_account_creation(TEXT, TEXT, BIGINT, BIGINT, TEXT, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION request_account_creation(TEXT, TEXT, BIGINT, BIGINT, TEXT, INTEGER) TO authenticated;

-- ── 6. resolve_account_request (server_admin+) ───────────────────────────────
CREATE OR REPLACE FUNCTION resolve_account_request(p_request_id BIGINT, p_approve BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid      UUID := auth.uid();
  r        public.account_requests%ROWTYPE;
  v_account UUID;
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  SELECT * INTO r FROM public.account_requests WHERE id = p_request_id;
  IF r.id IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF r.status <> 'pending' THEN RETURN jsonb_build_object('error', 'not_pending'); END IF;

  IF NOT p_approve THEN
    UPDATE public.account_requests
       SET status = 'denied', resolved_by = uid, resolved_at = now()
     WHERE id = p_request_id;
    RETURN jsonb_build_object('success', true, 'approved', false, 'screenshot_path', r.screenshot_path);
  END IF;

  -- approve → create the real account from the submitted fields
  PERFORM set_config('app.bypass_account_guard', 'on', true);
  INSERT INTO public.dashboard_servers (id, prefix, name)
  VALUES (r.server_number, 'Era', 'Era #' || lpad(r.server_number::text, 3, '0')) ON CONFLICT (id) DO NOTHING;
  INSERT INTO public.dashboard_accounts (server_number, in_game_name, governor_id, power, merit)
  VALUES (r.server_number, r.in_game_name, r.governor_id, r.power, r.merit)
  RETURNING id INTO v_account;
  INSERT INTO public.member_account (member_user_id, account_id, role) VALUES (r.requester, v_account, 'owner');
  INSERT INTO public.member_server_history (account_id, value, status)
  VALUES (v_account, 'Era ' || r.server_number, 'confirmed');
  INSERT INTO public.member_name_history (account_id, name, locked_until)
  VALUES (v_account, r.in_game_name, now() + interval '1 hour');

  UPDATE public.account_requests
     SET status = 'approved', resolved_by = uid, resolved_at = now()
   WHERE id = p_request_id;

  RETURN jsonb_build_object('success', true, 'approved', true,
                            'account_id', v_account, 'screenshot_path', r.screenshot_path);
END;
$$;
REVOKE ALL ON FUNCTION resolve_account_request(BIGINT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION resolve_account_request(BIGINT, BOOLEAN) TO authenticated;

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('23-account-requests.sql', 'account-creation approval gate: account_requests + account-proofs bucket + request/resolve RPCs + 100MB-cap size helper; recompute_member_role no-demote hardening')
ON CONFLICT (filename) DO NOTHING;
