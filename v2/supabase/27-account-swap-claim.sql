-- ============================================================================
-- 27-account-swap-claim.sql — 2-way account SWAP + member ORPHAN-CLAIM
-- ============================================================================
-- Two post-1e lifecycle flows the gift/orphan work left open:
--   • SWAP — owner A offers to trade their account X for owner B's account Y.
--     B accepts → server_admin+ approves → BOTH owner links repoint atomically
--     (X → B, Y → A). This is a symmetric gift; it reuses the account_transfers
--     two-party(+admin) state machine, adding kind='swap' and a second account
--     column (counter_account_id = the counterparty's account).
--   • ORPHAN-CLAIM — a member asserts "that orphaned account is mine" by filing a
--     claim (optional note, no screenshot — admin judgment). A server_admin+
--     approves → owner link + status active. super_admin direct-assign
--     (assign_orphan, 24) stays as the fast path.
--
-- Explicitly NOT here: merge-two-accounts-as-same-player (resolution engine).
--
-- Depends on 20 (member_account, dashboard_accounts, is_account_owner, guard),
-- 21 (is_dashboard_server_admin, admin_tx_capture), 22 (GUC bypass),
-- 24 (account_transfers + respond/cancel/resolve). Next file is 28.
-- Run after 21(+reseed),22,23,24,25,26.
-- ============================================================================

-- ── 1. extend account_transfers for SWAP ─────────────────────────────────────
-- Widen the kind check (drop+add; CHECK constraints have a stable auto name).
ALTER TABLE account_transfers DROP CONSTRAINT IF EXISTS account_transfers_kind_check;
ALTER TABLE account_transfers
  ADD CONSTRAINT account_transfers_kind_check CHECK (kind IN ('copilot','gift','swap'));

-- the counterparty's account in a swap (null for copilot/gift)
ALTER TABLE account_transfers
  ADD COLUMN IF NOT EXISTS counter_account_id UUID REFERENCES dashboard_accounts(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_account_transfers_counter_account
  ON account_transfers (counter_account_id, status);

-- ── 2. account_has_open_transfer — guard BOTH sides of a swap ─────────────────
-- An account is "busy" if it is either side (account_id OR counter_account_id)
-- of any still-open transfer.
CREATE OR REPLACE FUNCTION account_has_open_transfer(p_account_id UUID)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.account_transfers
    WHERE (account_id = p_account_id OR counter_account_id = p_account_id)
      AND status IN ('pending_counterparty','pending_admin')
  );
$$;
REVOKE ALL ON FUNCTION account_has_open_transfer(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION account_has_open_transfer(UUID) TO authenticated;

-- ── 3. request_swap(my_account, their_account) — owner A offers a trade ───────
CREATE OR REPLACE FUNCTION request_swap(p_my_account UUID, p_their_account UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); v_their_owner UUID; v_req BIGINT;
BEGIN
  IF uid IS NULL OR NOT public.is_account_owner(uid, p_my_account) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_their_account IS NULL OR p_their_account = p_my_account THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  -- the other account must be owned by SOMEONE ELSE (not orphaned, not mine)
  SELECT member_user_id INTO v_their_owner
    FROM public.member_account
   WHERE account_id = p_their_account AND role = 'owner'
   LIMIT 1;
  IF v_their_owner IS NULL THEN RETURN jsonb_build_object('error', 'no_owner'); END IF;
  IF v_their_owner = uid THEN RETURN jsonb_build_object('error', 'same_owner'); END IF;

  -- both accounts must be free of any open transfer
  IF public.account_has_open_transfer(p_my_account)
     OR public.account_has_open_transfer(p_their_account) THEN
    RETURN jsonb_build_object('error', 'transfer_pending');
  END IF;

  INSERT INTO public.account_transfers
    (kind, account_id, counter_account_id, initiator, counterparty, status)
  VALUES ('swap', p_my_account, p_their_account, uid, v_their_owner, 'pending_counterparty')
  RETURNING id INTO v_req;
  RETURN jsonb_build_object('success', true, 'request_id', v_req);
END;
$$;
REVOKE ALL ON FUNCTION request_swap(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION request_swap(UUID, UUID) TO authenticated;

-- ── 4. respond_transfer — handle kind='swap' (accept → pending_admin) ─────────
-- Re-declared in full (supersedes 24): copilot still auto-links on accept; gift
-- and swap both advance to the admin gate on accept.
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

  -- gift OR swap → await the admin gate
  UPDATE public.account_transfers
     SET status = 'pending_admin', counterparty_accepted_at = now()
   WHERE id = p_request_id;
  RETURN jsonb_build_object('success', true, 'accepted', true, 'pending_admin', true);
END;
$$;
REVOKE ALL ON FUNCTION respond_transfer(BIGINT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION respond_transfer(BIGINT, BOOLEAN) TO authenticated;

-- ── 5. resolve_transfer — handle kind='swap' approve (atomic double-repoint) ──
-- Re-declared in full (supersedes 24). Gift repoints one account to the
-- counterparty; swap repoints BOTH (account_id → counterparty, counter_account_id
-- → initiator) in one transaction, after re-verifying the expected owners still
-- hold (guards a mid-flight ownership change → 'stale').
CREATE OR REPLACE FUNCTION resolve_transfer(p_request_id BIGINT, p_approve BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid UUID := auth.uid();
  r   public.account_transfers%ROWTYPE;
  v_a_owner UUID;   -- current owner of account_id
  v_b_owner UUID;   -- current owner of counter_account_id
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

  PERFORM set_config('app.bypass_account_guard', 'on', true);

  IF r.kind = 'swap' THEN
    -- re-verify both accounts still have the owners we recorded at request time
    SELECT member_user_id INTO v_a_owner FROM public.member_account
      WHERE account_id = r.account_id AND role = 'owner' LIMIT 1;
    SELECT member_user_id INTO v_b_owner FROM public.member_account
      WHERE account_id = r.counter_account_id AND role = 'owner' LIMIT 1;
    IF v_a_owner IS DISTINCT FROM r.initiator OR v_b_owner IS DISTINCT FROM r.counterparty THEN
      RETURN jsonb_build_object('error', 'stale');
    END IF;

    -- atomic cross-repoint: drop both owner rows + any link the incoming owner
    -- already has on the account they're receiving, then insert the two owners.
    DELETE FROM public.member_account WHERE account_id = r.account_id AND role = 'owner';
    DELETE FROM public.member_account WHERE account_id = r.counter_account_id AND role = 'owner';
    DELETE FROM public.member_account WHERE account_id = r.account_id AND member_user_id = r.counterparty;
    DELETE FROM public.member_account WHERE account_id = r.counter_account_id AND member_user_id = r.initiator;
    INSERT INTO public.member_account (member_user_id, account_id, role)
    VALUES (r.counterparty, r.account_id, 'owner'),
           (r.initiator, r.counter_account_id, 'owner');
    UPDATE public.dashboard_accounts SET status = 'active', updated_at = now()
      WHERE id IN (r.account_id, r.counter_account_id);

    UPDATE public.account_transfers
       SET status = 'approved', resolved_by = uid, resolved_at = now()
     WHERE id = p_request_id;
    RETURN jsonb_build_object('success', true, 'approved', true, 'kind', 'swap');
  END IF;

  -- approve a gift: repoint ownership to the counterparty, fully detaching the initiator.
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

-- ── 6. orphan_claims table (member self-claim of an orphaned account) ─────────
CREATE TABLE IF NOT EXISTS orphan_claims (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  claimant    UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id  UUID NOT NULL REFERENCES dashboard_accounts(id) ON DELETE CASCADE,
  note        TEXT,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','denied')),
  resolved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_orphan_claims_pending ON orphan_claims (status, created_at);
CREATE INDEX IF NOT EXISTS idx_orphan_claims_account ON orphan_claims (account_id, status);

COMMENT ON TABLE orphan_claims IS
  'A member''s self-claim of an orphaned account (optional note, no screenshot). server_admin+ resolves; approval creates the owner link + sets status active. super_admin direct-assign (assign_orphan) stays as the fast path.';

ALTER TABLE orphan_claims ENABLE ROW LEVEL SECURITY;

-- claimant files their OWN pending claim
DROP POLICY IF EXISTS "claimant files own orphan claim" ON orphan_claims;
CREATE POLICY "claimant files own orphan claim"
  ON orphan_claims FOR INSERT TO authenticated
  WITH CHECK (claimant = auth.uid() AND status = 'pending');

-- claimant reads own; server_admin+ reads all
DROP POLICY IF EXISTS "read own or server_admin orphan claims" ON orphan_claims;
CREATE POLICY "read own or server_admin orphan claims"
  ON orphan_claims FOR SELECT TO authenticated
  USING (claimant = auth.uid() OR is_dashboard_server_admin(auth.uid()));

-- server_admin+ may update (resolution also goes through the DEFINER RPC)
DROP POLICY IF EXISTS "server_admin updates orphan claims" ON orphan_claims;
CREATE POLICY "server_admin updates orphan claims"
  ON orphan_claims FOR UPDATE TO authenticated
  USING (is_dashboard_server_admin(auth.uid()))
  WITH CHECK (is_dashboard_server_admin(auth.uid()));

-- audit
DROP TRIGGER IF EXISTS trg_txlog_orphan_claims ON orphan_claims;
CREATE TRIGGER trg_txlog_orphan_claims
  AFTER INSERT OR UPDATE OR DELETE ON orphan_claims
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('id');

-- ── 7. request_orphan_claim(account, note) — member asserts ownership ─────────
CREATE OR REPLACE FUNCTION request_orphan_claim(p_account_id UUID, p_note TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); v_status TEXT; v_claim BIGINT;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  SELECT status INTO v_status FROM public.dashboard_accounts WHERE id = p_account_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF v_status <> 'orphaned' THEN RETURN jsonb_build_object('error', 'not_orphaned'); END IF;
  IF EXISTS (SELECT 1 FROM public.member_account WHERE account_id = p_account_id AND role = 'owner') THEN
    RETURN jsonb_build_object('error', 'has_owner');
  END IF;
  IF EXISTS (SELECT 1 FROM public.orphan_claims
              WHERE account_id = p_account_id AND claimant = uid AND status = 'pending') THEN
    RETURN jsonb_build_object('error', 'already_claimed');
  END IF;

  INSERT INTO public.orphan_claims (claimant, account_id, note)
  VALUES (uid, p_account_id, nullif(btrim(coalesce(p_note, '')), ''))
  RETURNING id INTO v_claim;
  RETURN jsonb_build_object('success', true, 'claim_id', v_claim);
END;
$$;
REVOKE ALL ON FUNCTION request_orphan_claim(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION request_orphan_claim(UUID, TEXT) TO authenticated;

-- ── 8. resolve_orphan_claim(claim, approve) — server_admin+ final gate ────────
-- Approve → owner link to the claimant + status active + auto-deny any OTHER open
-- claims on the same account. Deny → just that claim.
CREATE OR REPLACE FUNCTION resolve_orphan_claim(p_claim_id BIGINT, p_approve BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); r public.orphan_claims%ROWTYPE; v_status TEXT;
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  SELECT * INTO r FROM public.orphan_claims WHERE id = p_claim_id;
  IF r.id IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF r.status <> 'pending' THEN RETURN jsonb_build_object('error', 'not_pending'); END IF;

  IF NOT p_approve THEN
    UPDATE public.orphan_claims
       SET status = 'denied', resolved_by = uid, resolved_at = now()
     WHERE id = p_claim_id;
    RETURN jsonb_build_object('success', true, 'approved', false);
  END IF;

  -- approve: the account must still be orphaned + owner-free
  SELECT status INTO v_status FROM public.dashboard_accounts WHERE id = r.account_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF v_status <> 'orphaned'
     OR EXISTS (SELECT 1 FROM public.member_account WHERE account_id = r.account_id AND role = 'owner') THEN
    RETURN jsonb_build_object('error', 'stale');
  END IF;

  PERFORM set_config('app.bypass_account_guard', 'on', true);
  INSERT INTO public.member_account (member_user_id, account_id, role)
  VALUES (r.claimant, r.account_id, 'owner')
  ON CONFLICT (member_user_id, account_id) DO UPDATE SET role = 'owner';
  UPDATE public.dashboard_accounts SET status = 'active', updated_at = now() WHERE id = r.account_id;

  UPDATE public.orphan_claims
     SET status = 'approved', resolved_by = uid, resolved_at = now()
   WHERE id = p_claim_id;
  -- auto-deny every other still-open claim on the now-owned account
  UPDATE public.orphan_claims
     SET status = 'denied', resolved_by = uid, resolved_at = now()
   WHERE account_id = r.account_id AND status = 'pending' AND id <> p_claim_id;

  RETURN jsonb_build_object('success', true, 'approved', true, 'account_id', r.account_id);
END;
$$;
REVOKE ALL ON FUNCTION resolve_orphan_claim(BIGINT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION resolve_orphan_claim(BIGINT, BOOLEAN) TO authenticated;

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('27-account-swap-claim.sql', '2-way account SWAP (kind=swap + counter_account_id; request_swap + respond/resolve extended w/ atomic double-repoint + stale guard) + member ORPHAN-CLAIM (orphan_claims table + request/resolve_orphan_claim, auto-deny siblings)')
ON CONFLICT (filename) DO NOTHING;
