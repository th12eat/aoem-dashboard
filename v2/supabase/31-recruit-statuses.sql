-- ============================================================================
-- 31-recruit-statuses.sql — expand migration_recruits statuses to 6 states
-- ============================================================================
-- Adds two "action taken" states beyond the pipeline dots: 'invited' (invite
-- sent — yellow ✓) and 'migrated' (successfully migrated — green ✓), alongside
-- the existing declined/doubtful/hopeful/confirmed. The UI renders the four
-- pipeline states as coloured dots and the two action states as coloured checks.
--
-- Widens the status CHECK + re-creates migration_recruits_import so bulk CSV
-- import accepts the new values. Depends on 29. Run after 30. Next file is 32.
-- ============================================================================

-- ── widen the status CHECK (inline constraint auto-named *_status_check) ─────
ALTER TABLE migration_recruits DROP CONSTRAINT IF EXISTS migration_recruits_status_check;
ALTER TABLE migration_recruits
  ADD CONSTRAINT migration_recruits_status_check
  CHECK (status IN ('declined','doubtful','hopeful','confirmed','invited','migrated'));

-- ── re-create the import RPC with the new status allow-list ──────────────────
CREATE OR REPLACE FUNCTION migration_recruits_import(p_migration_id UUID, p_rows JSONB)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); v_count INTEGER;
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.migrations WHERE id = p_migration_id) THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' THEN RETURN jsonb_build_object('error', 'invalid'); END IF;

  INSERT INTO public.migration_recruits
    (migration_id, name, alliance, server_number, power, merit, projected_alliance, group_name, group_color, status, note)
  SELECT
    p_migration_id,
    btrim(coalesce(r->>'name','')),
    nullif(btrim(coalesce(r->>'alliance','')),''),
    nullif(r->>'server_number','')::integer,
    nullif(r->>'power','')::bigint,
    nullif(r->>'merit','')::bigint,
    nullif(btrim(coalesce(r->>'projected_alliance','')),''),
    nullif(btrim(coalesce(r->>'group_name','')),''),
    nullif(btrim(coalesce(r->>'group_color','')),''),
    CASE WHEN coalesce(r->>'status','') IN ('declined','doubtful','hopeful','confirmed','invited','migrated')
         THEN r->>'status' ELSE 'hopeful' END,
    nullif(btrim(coalesce(r->>'note','')),'')
  FROM jsonb_array_elements(p_rows) AS r
  WHERE length(btrim(coalesce(r->>'name',''))) > 0;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN jsonb_build_object('success', true, 'inserted', v_count);
END;
$$;
REVOKE ALL ON FUNCTION migration_recruits_import(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION migration_recruits_import(UUID, JSONB) TO authenticated;

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('31-recruit-statuses.sql', 'migration_recruits statuses expanded to 6 (declined/doubtful/hopeful/confirmed/invited/migrated); invited=yellow-check (invite sent), migrated=green-check; import RPC allow-list widened')
ON CONFLICT (filename) DO NOTHING;
