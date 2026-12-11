-- ============================================================================
-- 34-recruit-import-server-key.sql — migration import keys on name + SERVER
-- ============================================================================
-- 32 matched/deduped recruits by lower(name) ONLY, so two genuinely different
-- players with the same name on different servers (e.g. one recruit bringing two
-- accounts "PlayerA" from Era #8 and Era #15) collided and overwrote each other,
-- and a later import of "PlayerA #16" would overwrite an earlier "PlayerA #8".
-- Now the key is (lower(name), server_number) — matching the Governor DB — so
-- same-name/different-server rows stay DISTINCT. A row with no server is its own
-- bucket (coalesce(server,-1)); it won't overwrite a server-bearing row.
--
-- Everything else from 32 is unchanged: COALESCE keeps existing values when a
-- cell is blank, status only changes when provided, new (name,server) pairs are
-- inserted. Supersedes migration_recruits_import from 32. Depends on 29,31,32.
-- Run after 33. Next file is 35.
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
  -- de-dup the batch by (name, server); last occurrence of each pair wins
  SELECT DISTINCT ON (lower(name), coalesce(server_number, -1)) *
  FROM parsed
  ORDER BY lower(name), coalesce(server_number, -1), ord DESC;

  -- update existing recruits matching BOTH name and server (null server = -1)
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
  WHERE m.migration_id = p_migration_id
    AND lower(m.name) = lower(i.name)
    AND coalesce(m.server_number, -1) = coalesce(i.server_number, -1);
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- insert the (name, server) pairs that didn't already exist in this migration
  INSERT INTO public.migration_recruits
    (migration_id, name, alliance, server_number, power, merit, projected_alliance, group_name, group_color, status, note)
  SELECT
    p_migration_id, i.name, i.alliance, i.server_number, i.power, i.merit,
    i.projected_alliance, i.group_name, i.group_color, COALESCE(i.status, 'hopeful'), i.note
  FROM _incoming i
  WHERE NOT EXISTS (
    SELECT 1 FROM public.migration_recruits m
    WHERE m.migration_id = p_migration_id
      AND lower(m.name) = lower(i.name)
      AND coalesce(m.server_number, -1) = coalesce(i.server_number, -1)
  );
  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  RETURN jsonb_build_object('success', true, 'inserted', v_inserted, 'updated', v_updated);
END;
$$;
REVOKE ALL ON FUNCTION migration_recruits_import(UUID, JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION migration_recruits_import(UUID, JSONB) TO authenticated;

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('34-recruit-import-server-key.sql', 'migration_recruits_import matches/dedupes on (lower(name), server_number) instead of name alone, so same-name/different-server recruits stay distinct (null server = own bucket)')
ON CONFLICT (filename) DO NOTHING;
