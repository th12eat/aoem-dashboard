-- ============================================================================
-- 28-relationship-redesign.sql — copilot/transfer redesign; drop swap + claims
-- ============================================================================
-- Simplifies the account-relationship surface (it touches ~5% of members):
--   • SWAP is removed — a swap is just two transfers, not worth a bespoke flow.
--   • Member ORPHAN SELF-CLAIM (27) is removed — orphans are admin-handled now.
--   • Copilot + Transfer collapse into ONE request shape driven by a new
--     `beneficiary` column: initiator A asks counterparty B, and `beneficiary`
--     (A or B) is whoever GAINS the role. The OWNER (= the non-beneficiary party)
--     must currently own the account; B always accepts/declines (they're either
--     taking something on or giving something up). Copilot accept → beneficiary
--     becomes a pilot (no admin). Gift → beneficiary becomes owner after B accepts
--     AND a server_admin+ approves.
--   • Admins get DIRECT (no-handshake) copilot-add + owner-set (server_admin+);
--     owner-set also absorbs the old super_admin orphan-assign.
--
-- ALTERs the LIVE schema (27 already ran). Depends on 20,21,22,24,27.
-- Run after 21(+reseed),22,23,24,25,26,27. Next file is 29.
-- ============================================================================

-- ── 1. reshape account_transfers (add beneficiary; undo 27's swap bits) ──────
ALTER TABLE account_transfers
  ADD COLUMN IF NOT EXISTS beneficiary UUID REFERENCES auth.users(id) ON DELETE CASCADE;

-- backfill: old copilot/gift semantics = the counterparty was always the gainer
UPDATE account_transfers SET beneficiary = counterparty WHERE beneficiary IS NULL;
ALTER TABLE account_transfers ALTER COLUMN beneficiary SET NOT NULL;

-- void any still-open swap rows, then drop the swap column + restore the kind set
UPDATE account_transfers
   SET status = 'cancelled', resolved_at = now()
 WHERE kind = 'swap' AND status IN ('pending_counterparty','pending_admin');
DROP INDEX IF EXISTS idx_account_transfers_counter_account;
ALTER TABLE account_transfers DROP COLUMN IF EXISTS counter_account_id;
ALTER TABLE account_transfers DROP CONSTRAINT IF EXISTS account_transfers_kind_check;
ALTER TABLE account_transfers
  ADD CONSTRAINT account_transfers_kind_check CHECK (kind IN ('copilot','gift'));

-- guard by account_id only again (no counter account anymore)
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

DROP FUNCTION IF EXISTS request_swap(UUID, UUID);

-- ── 2. remove member orphan self-claim (27) ──────────────────────────────────
DROP FUNCTION IF EXISTS request_orphan_claim(UUID, TEXT);
DROP FUNCTION IF EXISTS resolve_orphan_claim(BIGINT, BOOLEAN);
DROP TABLE IF EXISTS orphan_claims;   -- drops its trigger + policies

-- ── 3. request_relationship — the unified copilot/gift request ───────────────
-- A = caller (initiator), B = p_other (counterparty, always accepts/declines).
-- beneficiary = A if p_caller_is_beneficiary else B; owner = the other party and
-- must currently own the account. Replaces invite_copilot + request_transfer.
CREATE OR REPLACE FUNCTION request_relationship(
  p_account_id            UUID,
  p_kind                  TEXT,
  p_other                 UUID,
  p_caller_is_beneficiary BOOLEAN
)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid         UUID := auth.uid();
  v_benef     UUID;
  v_owner     UUID;
  v_req       BIGINT;
BEGIN
  IF uid IS NULL THEN RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501'; END IF;
  IF p_kind NOT IN ('copilot','gift') THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
  IF p_other IS NULL OR p_other = uid THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_other) THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  v_benef := CASE WHEN p_caller_is_beneficiary THEN uid ELSE p_other END;
  v_owner := CASE WHEN p_caller_is_beneficiary THEN p_other ELSE uid END;

  -- the party giving up / lending the account must actually own it right now
  IF NOT public.is_account_owner(v_owner, p_account_id) THEN
    RETURN jsonb_build_object('error', 'not_owner');
  END IF;
  IF public.account_has_open_transfer(p_account_id) THEN
    RETURN jsonb_build_object('error', 'transfer_pending');
  END IF;
  IF p_kind = 'copilot' AND public.is_account_linked(v_benef, p_account_id) THEN
    RETURN jsonb_build_object('error', 'already_linked');
  END IF;

  INSERT INTO public.account_transfers (kind, account_id, initiator, counterparty, beneficiary, status)
  VALUES (p_kind, p_account_id, uid, p_other, v_benef, 'pending_counterparty')
  RETURNING id INTO v_req;
  RETURN jsonb_build_object('success', true, 'request_id', v_req);
END;
$$;
REVOKE ALL ON FUNCTION request_relationship(UUID, TEXT, UUID, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION request_relationship(UUID, TEXT, UUID, BOOLEAN) TO authenticated;

DROP FUNCTION IF EXISTS invite_copilot(UUID, UUID);
DROP FUNCTION IF EXISTS request_transfer(UUID, UUID);

-- ── 4. respond_transfer — counterparty B accepts/declines (beneficiary-based) ─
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
    -- co-driver link needs no admin; the BENEFICIARY becomes the pilot
    PERFORM set_config('app.bypass_account_guard', 'on', true);
    INSERT INTO public.member_account (member_user_id, account_id, role)
    VALUES (r.beneficiary, r.account_id, 'pilot')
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

-- ── 5. resolve_transfer — server_admin+ gift gate (repoint to beneficiary) ───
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

  -- approve a gift: repoint ownership to the BENEFICIARY, detaching the old owner.
  PERFORM set_config('app.bypass_account_guard', 'on', true);
  DELETE FROM public.member_account WHERE account_id = r.account_id AND role = 'owner';
  -- clear any existing link the beneficiary already holds on this account (e.g. pilot)
  DELETE FROM public.member_account WHERE account_id = r.account_id AND member_user_id = r.beneficiary;
  INSERT INTO public.member_account (member_user_id, account_id, role)
  VALUES (r.beneficiary, r.account_id, 'owner');
  UPDATE public.dashboard_accounts SET status = 'active', updated_at = now() WHERE id = r.account_id;

  UPDATE public.account_transfers
     SET status = 'approved', resolved_by = uid, resolved_at = now()
   WHERE id = p_request_id;
  RETURN jsonb_build_object('success', true, 'approved', true);
END;
$$;
REVOKE ALL ON FUNCTION resolve_transfer(BIGINT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION resolve_transfer(BIGINT, BOOLEAN) TO authenticated;

-- ── 6. admin direct actions (server_admin+, no handshake) ────────────────────
-- Direct owner-set — also absorbs the old super_admin orphan-assign (works for
-- status='orphaned' accounts, which have no owner link).
CREATE OR REPLACE FUNCTION admin_set_account_owner(p_account_id UUID, p_member UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid();
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_member IS NULL THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dashboard_accounts WHERE id = p_account_id) THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;

  PERFORM set_config('app.bypass_account_guard', 'on', true);
  DELETE FROM public.member_account WHERE account_id = p_account_id AND role = 'owner';
  DELETE FROM public.member_account WHERE account_id = p_account_id AND member_user_id = p_member;
  INSERT INTO public.member_account (member_user_id, account_id, role)
  VALUES (p_member, p_account_id, 'owner');
  UPDATE public.dashboard_accounts SET status = 'active', updated_at = now() WHERE id = p_account_id;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION admin_set_account_owner(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_set_account_owner(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION admin_add_copilot(p_account_id UUID, p_member UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid();
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_member IS NULL THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dashboard_accounts WHERE id = p_account_id) THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;
  IF EXISTS (SELECT 1 FROM public.member_account
              WHERE account_id = p_account_id AND member_user_id = p_member AND role = 'owner') THEN
    RETURN jsonb_build_object('error', 'is_owner');
  END IF;

  PERFORM set_config('app.bypass_account_guard', 'on', true);
  INSERT INTO public.member_account (member_user_id, account_id, role)
  VALUES (p_member, p_account_id, 'pilot')
  ON CONFLICT (member_user_id, account_id) DO NOTHING;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION admin_add_copilot(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION admin_add_copilot(UUID, UUID) TO authenticated;

DROP FUNCTION IF EXISTS assign_orphan(UUID, UUID);

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('28-relationship-redesign.sql', 'copilot/transfer redesign: account_transfers.beneficiary (owner=non-beneficiary party); drop swap (counter_account_id/request_swap) + orphan_claims/claim RPCs; request_relationship replaces invite_copilot/request_transfer; respond/resolve_transfer beneficiary-based; admin_set_account_owner (absorbs assign_orphan) + admin_add_copilot (server_admin+)')
ON CONFLICT (filename) DO NOTHING;
