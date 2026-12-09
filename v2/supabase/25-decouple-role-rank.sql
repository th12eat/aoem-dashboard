-- ============================================================================
-- 25-decouple-role-rank.sql — fully uncouple in-game RANK from tool ROLE
-- ============================================================================
-- The 1b model derived a member's dashboard role from their accounts' ranks
-- (recompute_member_role = MAX(rank-derived, entrusted_floor)). That's too rigid:
-- real cases need an R3-with-admin (trusted) and an R4-without-admin (no site
-- work). The user decided to FULLY DECOUPLE — rank and role are two independent,
-- directly-set fields. Setting a rank grants/changes NO role, and vice-versa.
--
-- This migration:
--   • Drops the recompute triggers + functions + entrusted_floor (fold any floor
--     value up into role first so nobody is silently demoted).
--   • `dashboard_access.role` becomes a plain, directly-set tool-capability tier.
--   • New set_member_role RPC (replaces set_entrusted_floor): super_admin sets any
--     tier, server_admin up to admin; self-lockout guard. No recompute.
--   • New set_account_alliance RPC — admin override for the members list (closes
--     the open confirmed alliance interval + sets it directly; admin acting IS the
--     approval). The member's self-service path still uses request_account_alliance.
--
-- rank (dashboard_accounts.rank) is now purely the in-game designation (drives
-- the alliance hierarchy page only). assign_account_rank stays but no longer
-- triggers a role recompute. dashboard_role_rank stays (sort/authority compares).
--
-- Trade-off: setting a rank no longer auto-creates a role — an admin sets role
-- explicitly; brand-new members stay 'member' until granted.
--
-- Depends on 21 (role ladder, dashboard_role_rank, is_dashboard_* helpers),
-- 22 (GUC bypass), 23 (recompute hardening — superseded here). Run after 21–24.
-- ============================================================================

-- ── 1. drop the derivation machinery (triggers FIRST, then functions) ────────
DROP TRIGGER IF EXISTS trg_dashboard_accounts_recompute ON dashboard_accounts;
DROP TRIGGER IF EXISTS trg_member_account_recompute ON member_account;
DROP FUNCTION IF EXISTS recompute_member_role(UUID);
DROP FUNCTION IF EXISTS trg_recompute_on_rank();
DROP FUNCTION IF EXISTS trg_recompute_on_link();
DROP FUNCTION IF EXISTS rank_to_role(TEXT);

-- ── 2. retire entrusted_floor (fold up into role, then drop) ─────────────────
-- Preserve anyone whose floor granted a higher tier than their stored role, so
-- the decoupling never demotes an existing privileged member.
UPDATE dashboard_access
   SET role = entrusted_floor
 WHERE entrusted_floor IS NOT NULL
   AND dashboard_role_rank(entrusted_floor) > dashboard_role_rank(role);

ALTER TABLE dashboard_access DROP COLUMN IF EXISTS entrusted_floor;

DROP FUNCTION IF EXISTS set_entrusted_floor(UUID, TEXT);

-- ── 3. set_member_role — direct role grant (replaces the floor RPC) ──────────
CREATE OR REPLACE FUNCTION set_member_role(p_target_uid UUID, p_role TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  uid UUID := auth.uid();
BEGIN
  IF uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '42501';
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('member','strategist','admin','server_admin','super_admin') THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;

  -- authority: super_admin may set any tier; server_admin may set up to admin.
  IF public.is_dashboard_super_admin(uid) THEN
    NULL;
  ELSIF public.is_dashboard_server_admin(uid) THEN
    IF p_role IN ('server_admin','super_admin') THEN
      RETURN jsonb_build_object('error', 'forbidden_tier');
    END IF;
  ELSE
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;

  -- self-lockout guard: the last super_admin can't drop their own super_admin.
  IF p_target_uid = uid AND p_role <> 'super_admin'
     AND EXISTS (SELECT 1 FROM public.dashboard_access WHERE user_id = uid AND role = 'super_admin') THEN
    RETURN jsonb_build_object('error', 'self_lockout');
  END IF;

  INSERT INTO public.dashboard_access (user_id, role)
  VALUES (p_target_uid, p_role)
  ON CONFLICT (user_id) DO UPDATE SET role = EXCLUDED.role;

  RETURN jsonb_build_object('success', true, 'role', p_role);
END;
$$;
REVOKE ALL ON FUNCTION set_member_role(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_member_role(UUID, TEXT) TO authenticated;

-- ── 4. set_account_alliance — admin override (members-list direct set) ───────
-- Admin acting IS the approval: close the open confirmed alliance interval, open
-- a new confirmed one, set the account. NULL = None, '__other__' = Other (+note).
CREATE OR REPLACE FUNCTION set_account_alliance(p_account_id UUID, p_alliance TEXT, p_other TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid();
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.dashboard_accounts WHERE id = p_account_id) THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;

  PERFORM set_config('app.bypass_account_guard', 'on', true);

  UPDATE public.member_alliance_history SET ended_at = now(), status = 'superseded'
   WHERE account_id = p_account_id AND ended_at IS NULL AND status = 'confirmed';
  INSERT INTO public.member_alliance_history (account_id, value, status, note)
  VALUES (p_account_id, p_alliance, 'confirmed',
          CASE WHEN p_alliance = '__other__' THEN nullif(btrim(coalesce(p_other,'')), '') ELSE NULL END);

  UPDATE public.dashboard_accounts
     SET alliance_id = p_alliance,
         alliance_other = CASE WHEN p_alliance = '__other__' THEN nullif(btrim(coalesce(p_other,'')), '') ELSE NULL END,
         updated_at = now()
   WHERE id = p_account_id;

  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION set_account_alliance(UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION set_account_alliance(UUID, TEXT, TEXT) TO authenticated;

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('25-decouple-role-rank.sql', 'fully decouple rank/role: drop recompute triggers+fns+rank_to_role, fold entrusted_floor into role + drop column, set_member_role (direct grant) + set_account_alliance (admin override) RPCs')
ON CONFLICT (filename) DO NOTHING;
