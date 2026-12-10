-- ============================================================================
-- 32-recruit-import-upsert.sql — migration import overwrites same-name rows
-- ============================================================================
-- The import was insert-only, so re-importing an updated sheet duplicated rows.
-- Now it UPSERTS by name within the migration: a recruit whose name already
-- exists (case-insensitive) is UPDATED; new names are inserted. COALESCE keeps
-- existing data when a CSV cell is blank (so re-import doesn't wipe curated
-- group/projected/note), and status changes only when the CSV gives a valid one
-- — re-importing a bare sheet won't reset everyone to 'hopeful'. The batch is
-- de-duplicated by lower(name) first (last occurrence wins) so a single sheet
-- with a repeated name can't error.
--
-- Supersedes migration_recruits_import from 31. Depends on 29, 31. Run after 31.
-- Next file is 33.
-- ============================================================================

CREATE OR REPLACE FUNCTION migration_recruits_import(p_migration_id UUID, p_rows JSONB)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); v_updated INTEGER; v_inserted INTEGER;
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.migrations WHERE id = p_migration_id) THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' THEN RETURN jsonb_build_object('error', 'invalid'); END IF;

  CREATE TEMP TABLE _incoming ON COMMIT DROP AS
  WITH rows AS (
    SELECT r, ord
    FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS t(r, ord)
    WHERE length(btrim(coalesce(r->>'name',''))) > 0
  ),
  parsed AS (
    SELECT
      ord,
      btrim(r->>'name')                                   AS name,
      nullif(btrim(coalesce(r->>'alliance','')),'')       AS alliance,
      nullif(r->>'server_number','')::integer             AS server_number,
      nullif(r->>'power','')::bigint                       AS power,
      nullif(r->>'merit','')::bigint                       AS merit,
      nullif(btrim(coalesce(r->>'projected_alliance','')),'') AS projected_alliance,
      nullif(btrim(coalesce(r->>'group_name','')),'')     AS group_name,
      nullif(btrim(coalesce(r->>'group_color','')),'')    AS group_color,
      CASE WHEN coalesce(r->>'status','') IN ('declined','doubtful','hopeful','confirmed','invited','migrated')
           THEN r->>'status' ELSE NULL END                AS status,
      nullif(btrim(coalesce(r->>'note','')),'')           AS note
    FROM rows
  )
  -- de-dup the batch: last occurrence of each name wins
  SELECT DISTINCT ON (lower(name)) *
  FROM parsed
  ORDER BY lower(name), ord DESC;

  -- update existing same-name recruits (COALESCE keeps existing when blank)
  UPDATE public.migration_recruits m SET
    name               = i.name,
    alliance           = COALESCE(i.alliance, m.alliance),
    server_number      = COALESCE(i.server_number, m.server_number),
    power              = COALESCE(i.power, m.power),
    merit              = COALESCE(i.merit, m.merit),
    projected_alliance = COALESCE(i.projected_alliance, m.projected_alliance),
    group_name         = COALESCE(i.group_name, m.group_name),
    group_color        = COALESCE(i.group_color, m.group_color),
    status             = COALESCE(i.status, m.status),
    note               = COALESCE(i.note, m.note),
    updated_at         = now()
  FROM _incoming i
  WHERE m.migration_id = p_migration_id AND lower(m.name) = lower(i.name);
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- insert the names that didn't already exist in this migration
  INSERT INTO public.migration_recruits
    (migration_id, name, alliance, server_number, power, merit, projected_alliance, group_name, group_color, status, note)
  SELECT
    p_migration_id, i.name, i.alliance, i.server_number, i.power, i.merit,
    i.projected_alliance, i.group_name, i.group_color, COALESCE(i.status, 'hopeful'), i.note
  FROM _incoming i
  WHERE NOT EXISTS (
    SELECT 1 FROM public.migration_recruits m
    WHERE m.migration_id = p_migration_id AND lower(m.name) = lower(i.name)
  );
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  RETURN jsonb_build_object('success', true, 'inserted', v_inserted, 'updated', v_updated);
END;
$$;
REVOKE ALL ON FUNCTION migration_recruits_import(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION migration_recruits_import(UUID, JSONB) TO authenticated;

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('32-recruit-import-upsert.sql', 'migration_recruits_import now upserts by (migration_id, lower(name)): updates same-name rows with COALESCE (blank cells keep existing; status only changes when provided), inserts new names; batch de-duped by name')
ON CONFLICT (filename) DO NOTHING;
