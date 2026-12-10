-- ============================================================================
-- 33-governors-upsert-numeric.sql — tolerate fractional power/merit on upsert
-- ============================================================================
-- governors_bulk_upsert cast (r->>'power')::bigint, which errors on a decimal
-- string ("invalid input syntax for type bigint: 263100000.00000003"). KvK-
-- normalized stats can carry float noise, so a single bad value aborted the whole
-- sync and left the Governor DB empty. Cast via ::numeric then round to bigint so
-- any decimal is accepted. (The app also rounds client-side now; this is the
-- backstop.) Only the two cast lines change vs 30.
--
-- Supersedes governors_bulk_upsert from 30. Depends on 29, 30. Run after 32.
-- Next file is 34.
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
      round(nullif(r->>'power','')::numeric)::bigint        AS power,
      round(nullif(r->>'merit','')::numeric)::bigint        AS merit,
      nullif(r->>'as_of','')::date                          AS as_of,
      nullif(btrim(coalesce(r->>'source','')),'')          AS source
    FROM jsonb_array_elements(p_rows) AS r
    WHERE length(btrim(coalesce(r->>'name',''))) > 0
      AND nullif(r->>'server_number','') IS NOT NULL
  ),
  deduped AS (
    SELECT DISTINCT ON (server_number, lower(name)) name, server_number, alliance, power, merit, as_of, source
    FROM incoming
    ORDER BY server_number, lower(name), COALESCE(as_of, CURRENT_DATE) DESC
  )
  INSERT INTO public.governors (name, server_number, alliance, power, merit, as_of, source)
  SELECT name, server_number, alliance, power, merit, as_of, source FROM deduped
  ON CONFLICT (server_number, lower(name)) DO UPDATE SET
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
  ('33-governors-upsert-numeric.sql', 'governors_bulk_upsert casts power/merit via round(::numeric)::bigint so fractional KvK-normalized values (e.g. 263100000.00000003) no longer abort the sync')
ON CONFLICT (filename) DO NOTHING;
