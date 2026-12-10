-- ============================================================================
-- 30-governors-upsert-dedup.sql — fix governors_bulk_upsert batch collisions
-- ============================================================================
-- The 29 version fed jsonb rows straight into INSERT … ON CONFLICT. KvK history
-- yields the SAME player in many events' top-15 (plus our roster), so a single
-- batch contained multiple rows for one (server_number, lower(name)) key →
-- Postgres aborts with "ON CONFLICT DO UPDATE command cannot affect row a second
-- time" and NOTHING is written (why the Governor DB looked empty after a sync).
--
-- Fix: pre-aggregate the incoming batch to ONE row per key, keeping the NEWEST
-- snapshot (by as_of; a null as_of — CSV / our roster — counts as "today", so
-- manual/current data beats old KvK dates). The on-conflict branch applies the
-- same "newest wins" rule against the existing row instead of blind COALESCE, so
-- re-syncing older history can't clobber fresher stats.
--
-- Supersedes governors_bulk_upsert from 29. Depends on 29. Run after 29.
-- Next file is 31.
-- ============================================================================

CREATE OR REPLACE FUNCTION governors_bulk_upsert(p_rows JSONB)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); v_count INTEGER;
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF jsonb_typeof(p_rows) <> 'array' THEN RETURN jsonb_build_object('error', 'invalid'); END IF;

  WITH incoming AS (
    SELECT
      btrim(r->>'name')                                    AS name,
      (r->>'server_number')::integer                       AS server_number,
      nullif(btrim(coalesce(r->>'alliance','')),'')        AS alliance,
      nullif(r->>'power','')::bigint                        AS power,
      nullif(r->>'merit','')::bigint                        AS merit,
      nullif(r->>'as_of','')::date                          AS as_of,
      nullif(btrim(coalesce(r->>'source','')),'')          AS source
    FROM jsonb_array_elements(p_rows) AS r
    WHERE length(btrim(coalesce(r->>'name',''))) > 0
      AND nullif(r->>'server_number','') IS NOT NULL
  ),
  -- collapse the batch to the newest snapshot per (server, case-insensitive name)
  deduped AS (
    SELECT DISTINCT ON (server_number, lower(name)) name, server_number, alliance, power, merit, as_of, source
    FROM incoming
    ORDER BY server_number, lower(name), COALESCE(as_of, CURRENT_DATE) DESC
  )
  INSERT INTO public.governors (name, server_number, alliance, power, merit, as_of, source)
  SELECT name, server_number, alliance, power, merit, as_of, source FROM deduped
  ON CONFLICT (server_number, lower(name)) DO UPDATE SET
    -- "newest wins": overwrite only when the incoming snapshot is at least as
    -- recent as the stored one (null as_of = today). Otherwise keep what's there.
    alliance = CASE WHEN COALESCE(EXCLUDED.as_of, CURRENT_DATE) >= COALESCE(public.governors.as_of, CURRENT_DATE)
                    THEN COALESCE(EXCLUDED.alliance, public.governors.alliance) ELSE public.governors.alliance END,
    power    = CASE WHEN COALESCE(EXCLUDED.as_of, CURRENT_DATE) >= COALESCE(public.governors.as_of, CURRENT_DATE)
                    THEN COALESCE(EXCLUDED.power, public.governors.power) ELSE public.governors.power END,
    merit    = CASE WHEN COALESCE(EXCLUDED.as_of, CURRENT_DATE) >= COALESCE(public.governors.as_of, CURRENT_DATE)
                    THEN COALESCE(EXCLUDED.merit, public.governors.merit) ELSE public.governors.merit END,
    as_of    = CASE WHEN COALESCE(EXCLUDED.as_of, CURRENT_DATE) >= COALESCE(public.governors.as_of, CURRENT_DATE)
                    THEN COALESCE(EXCLUDED.as_of, public.governors.as_of) ELSE public.governors.as_of END,
    source   = CASE WHEN COALESCE(EXCLUDED.as_of, CURRENT_DATE) >= COALESCE(public.governors.as_of, CURRENT_DATE)
                    THEN COALESCE(EXCLUDED.source, public.governors.source) ELSE public.governors.source END,
    updated_at = now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN jsonb_build_object('success', true, 'affected', v_count);
END;
$$;
REVOKE ALL ON FUNCTION governors_bulk_upsert(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION governors_bulk_upsert(JSONB) TO authenticated;

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('30-governors-upsert-dedup.sql', 'governors_bulk_upsert: pre-aggregate batch to one row per (server,lower(name)) keeping newest snapshot (null as_of = today) + newest-wins on-conflict; fixes "ON CONFLICT cannot affect row a second time" that left the Governor DB empty after KvK sync')
ON CONFLICT (filename) DO NOTHING;
