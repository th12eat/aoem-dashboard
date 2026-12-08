-- ============================================================================
-- 24-account-transfers.sql — copilot links + ownership transfer (gift) + orphan
-- pickup. The two-party (+admin for gifts) account-relationship state machine.
-- ============================================================================
-- Accounts are transient (traded when players quit/swap) and can be co-driven
-- (piloting). This adds:
--   • Copilot — owner invites a member; the member ACCEPTS → a 'pilot' link.
--     No admin (a pilot has no ownership, just co-driver visibility). Owner can
--     remove a copilot immediately.
--   • Gift / transfer — owner A offers ownership to member B; B ACCEPTS; THEN a
--     server_admin+ APPROVES. On approval the owner link repoints to B and A is
--     fully detached. Account stays active; history preserved under the same id.
--   • Pick up an orphan — super_admin DIRECTLY assigns an orphaned account to a
--     member (no request; status → active).
--
-- Deferred (own later phase): inherit-with-history-selection (dormant the old +
-- carry history forward + select which past history applies).
--
-- All transitions go through SECURITY DEFINER RPCs (the GUC bypass lets them
-- write the guarded dashboard_accounts.status; member_account writes are already
-- super_admin-only via RLS, so the DEFINER RPCs are the sanctioned writers).
--
-- Depends on 20 (member_account, dashboard_accounts, is_account_owner,
-- is_account_linked, guard), 21 (is_dashboard_server_admin/super_admin,
-- admin_tx_capture), 22 (GUC bypass). Next file is 25. Run after 21(+reseed),22,23.
-- ============================================================================

-- ── account_transfers: the request/state machine (copilot + gift) ────────────
CREATE TABLE IF NOT EXISTS account_transfers (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('copilot','gift')),
  account_id    UUID NOT NULL REFERENCES dashboard_accounts(id) ON DELETE CASCADE,
  initiator     UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  counterparty  UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status        TEXT NOT NULL DEFAULT 'pending_counterparty'
                  CHECK (status IN ('pending_counterparty','pending_admin','approved','denied','cancelled','declined')),
  counterparty_accepted_at TIMESTAMPTZ,
  resolved_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at   TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_account_transfers_counterparty ON account_transfers (counterparty, status);
CREATE INDEX IF NOT EXISTS idx_account_transfers_account ON account_transfers (account_id, status);
CREATE INDEX IF NOT EXISTS idx_account_transfers_admin ON account_transfers (status) WHERE status = 'pending_admin';

COMMENT ON TABLE account_transfers IS
  'Two-party (+admin for gifts) account-relationship flow. kind=copilot (owner→invitee accept → pilot link) or gift (owner→recipient accept → admin approve → owner repointed). Transitions only via the SECURITY DEFINER RPCs.';

ALTER TABLE account_transfers ENABLE ROW LEVEL SECURITY;

-- parties + server_admin can read; no raw client writes (RPCs only)
DROP POLICY IF EXISTS "parties or server_admin read transfers" ON account_transfers;
CREATE POLICY "parties or server_admin read transfers"
  ON account_transfers FOR SELECT TO authenticated
  USING (initiator = auth.uid() OR counterparty = auth.uid() OR is_dashboard_server_admin(auth.uid()));

-- audit
DROP TRIGGER IF EXISTS trg_txlog_account_transfers ON account_transfers;
CREATE TRIGGER trg_txlog_account_transfers
  AFTER INSERT OR UPDATE OR DELETE ON account_transfers
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('id');

-- ── helper: is there an OPEN (unresolved) transfer/copilot on this account? ──
CREATE OR REPLACE FUNCTION account_has_open_transfer(p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.account_transfers
    WHERE account_id = p_account_id AND status IN ('pending_counterparty','pending_admin')
  );
$$;
REVOKE ALL ON FUNCTION account_has_open_transfer(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION account_has_open_transfer(UUID) TO authenticated;

-- ── invite_copilot(account, member) — owner invites; invitee must accept ─────
CREATE OR REPLACE FUNCTION invite_copilot(p_account_id UUID, p_member UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); v_req BIGINT;
BEGIN
  IF uid IS NULL OR NOT public.is_account_owner(uid, p_account_id) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_member IS NULL OR p_member = uid THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
  IF public.is_account_linked(p_member, p_account_id) THEN RETURN jsonb_build_object('error', 'already_linked'); END IF;
  IF EXISTS (SELECT 1 FROM public.account_transfers
              WHERE account_id = p_account_id AND counterparty = p_member
                AND kind = 'copilot' AND status = 'pending_counterparty') THEN
    RETURN jsonb_build_object('error', 'already_invited');
  END IF;

  INSERT INTO public.account_transfers (kind, account_id, initiator, counterparty, status)
  VALUES ('copilot', p_account_id, uid, p_member, 'pending_counterparty')
  RETURNING id INTO v_req;
  RETURN jsonb_build_object('success', true, 'request_id', v_req);
END;
$$;
REVOKE ALL ON FUNCTION invite_copilot(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION invite_copilot(UUID, UUID) TO authenticated;

-- ── request_transfer(account, member) — owner offers ownership to member ─────
CREATE OR REPLACE FUNCTION request_transfer(p_account_id UUID, p_member UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); v_req BIGINT;
BEGIN
  IF uid IS NULL OR NOT public.is_account_owner(uid, p_account_id) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_member IS NULL OR p_member = uid THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
  IF public.account_has_open_transfer(p_account_id) THEN RETURN jsonb_build_object('error', 'transfer_pending'); END IF;

  INSERT INTO public.account_transfers (kind, account_id, initiator, counterparty, status)
  VALUES ('gift', p_account_id, uid, p_member, 'pending_counterparty')
  RETURNING id INTO v_req;
  RETURN jsonb_build_object('success', true, 'request_id', v_req);
END;
$$;
REVOKE ALL ON FUNCTION request_transfer(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION request_transfer(UUID, UUID) TO authenticated;

-- ── respond_transfer(request, accept) — the COUNTERPARTY accepts/declines ────
CREATE OR REPLACE FUNCTION respond_transfer(p_request_id BIGINT, p_accept BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); r public.account_transfers%ROWTYPE;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.account_transfers WHERE id = p_request_id;
  IF r.id IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF r.counterparty <> uid THEN RETURN jsonb_build_object('error', 'forbidden'); END IF;
  IF r.status <> 'pending_counterparty' THEN RETURN jsonb_build_object('error', 'not_pending'); END IF;

  IF NOT p_accept THEN
    UPDATE public.account_transfers SET status = 'declined', resolved_at = now() WHERE id = p_request_id;
    RETURN jsonb_build_object('success', true, 'accepted', false);
  END IF;

  IF r.kind = 'copilot' THEN
    -- co-driver link needs no admin; create it now (idempotent guard)
    PERFORM set_config('app.bypass_account_guard', 'on', true);
    INSERT INTO public.member_account (member_user_id, account_id, role)
    VALUES (r.counterparty, r.account_id, 'pilot')
    ON CONFLICT (member_user_id, account_id) DO NOTHING;
    UPDATE public.account_transfers
       SET status = 'approved', counterparty_accepted_at = now(), resolved_at = now()
     WHERE id = p_request_id;
    RETURN jsonb_build_object('success', true, 'accepted', true, 'pending_admin', false);
  END IF;

  -- gift → await the admin gate
  UPDATE public.account_transfers
     SET status = 'pending_admin', counterparty_accepted_at = now()
   WHERE id = p_request_id;
  RETURN jsonb_build_object('success', true, 'accepted', true, 'pending_admin', true);
END;
$$;
REVOKE ALL ON FUNCTION respond_transfer(BIGINT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION respond_transfer(BIGINT, BOOLEAN) TO authenticated;

-- ── cancel_transfer(request) — the INITIATOR cancels while still pending ─────
CREATE OR REPLACE FUNCTION cancel_transfer(p_request_id BIGINT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); r public.account_transfers%ROWTYPE;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  SELECT * INTO r FROM public.account_transfers WHERE id = p_request_id;
  IF r.id IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF r.initiator <> uid THEN RETURN jsonb_build_object('error', 'forbidden'); END IF;
  IF r.status NOT IN ('pending_counterparty','pending_admin') THEN RETURN jsonb_build_object('error', 'not_pending'); END IF;

  UPDATE public.account_transfers SET status = 'cancelled', resolved_at = now() WHERE id = p_request_id;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION cancel_transfer(BIGINT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION cancel_transfer(BIGINT) TO authenticated;

-- ── resolve_transfer(request, approve) — server_admin+ final gate (gifts) ────
CREATE OR REPLACE FUNCTION resolve_transfer(p_request_id BIGINT, p_approve BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); r public.account_transfers%ROWTYPE;
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  SELECT * INTO r FROM public.account_transfers WHERE id = p_request_id;
  IF r.id IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF r.status <> 'pending_admin' THEN RETURN jsonb_build_object('error', 'not_pending'); END IF;

  IF NOT p_approve THEN
    UPDATE public.account_transfers
       SET status = 'denied', resolved_by = uid, resolved_at = now()
     WHERE id = p_request_id;
    RETURN jsonb_build_object('success', true, 'approved', false);
  END IF;

  -- approve a gift: repoint ownership to the counterparty, fully detaching the initiator.
  PERFORM set_config('app.bypass_account_guard', 'on', true);
  DELETE FROM public.member_account WHERE account_id = r.account_id AND role = 'owner';
  -- if the recipient was a pilot of this account, promote that link; else insert owner
  DELETE FROM public.member_account WHERE account_id = r.account_id AND member_user_id = r.counterparty;
  INSERT INTO public.member_account (member_user_id, account_id, role)
  VALUES (r.counterparty, r.account_id, 'owner');
  UPDATE public.dashboard_accounts SET status = 'active', updated_at = now() WHERE id = r.account_id;

  UPDATE public.account_transfers
     SET status = 'approved', resolved_by = uid, resolved_at = now()
   WHERE id = p_request_id;
  RETURN jsonb_build_object('success', true, 'approved', true);
END;
$$;
REVOKE ALL ON FUNCTION resolve_transfer(BIGINT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION resolve_transfer(BIGINT, BOOLEAN) TO authenticated;

-- ── remove_copilot(account, member) — owner removes a pilot link immediately ─
CREATE OR REPLACE FUNCTION remove_copilot(p_account_id UUID, p_member UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid();
BEGIN
  IF uid IS NULL OR NOT public.is_account_owner(uid, p_account_id) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  DELETE FROM public.member_account
   WHERE account_id = p_account_id AND member_user_id = p_member AND role = 'pilot';
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION remove_copilot(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION remove_copilot(UUID, UUID) TO authenticated;

-- ── assign_orphan(account, member) — super_admin reattaches an orphaned acct ─
CREATE OR REPLACE FUNCTION assign_orphan(p_account_id UUID, p_member UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); v_status TEXT;
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_super_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  SELECT status INTO v_status FROM public.dashboard_accounts WHERE id = p_account_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF v_status <> 'orphaned' THEN RETURN jsonb_build_object('error', 'not_orphaned'); END IF;
  IF EXISTS (SELECT 1 FROM public.member_account WHERE account_id = p_account_id AND role = 'owner') THEN
    RETURN jsonb_build_object('error', 'has_owner');
  END IF;

  PERFORM set_config('app.bypass_account_guard', 'on', true);
  INSERT INTO public.member_account (member_user_id, account_id, role)
  VALUES (p_member, p_account_id, 'owner')
  ON CONFLICT (member_user_id, account_id) DO UPDATE SET role = 'owner';
  UPDATE public.dashboard_accounts SET status = 'active', updated_at = now() WHERE id = p_account_id;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION assign_orphan(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION assign_orphan(UUID, UUID) TO authenticated;

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('24-account-transfers.sql', 'account_transfers state machine (copilot + gift two-party/+admin) + invite/request/respond/cancel/resolve/remove_copilot RPCs + assign_orphan (super_admin)')
ON CONFLICT (filename) DO NOTHING;
