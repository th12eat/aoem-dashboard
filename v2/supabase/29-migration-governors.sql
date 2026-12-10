-- ============================================================================
-- 29-migration-governors.sql — Migration Recruitment + Governor Database tools
-- ============================================================================
-- Two new leadership tools:
--   • MIGRATION RECRUITMENT — a live recruitment table per migration window
--     (~every 6mo). Each migration carries its OWN editable power-tier config
--     (Vanguard→Mythic, floor = previous ceiling) + per-tier slot counts;
--     recruits carry name/alliance/server/power/merit/projected-alliance/group/
--     status/note. server_admin+ create & edit the live one (at most ONE live);
--     'complete' archives it; admin+ may READ archived migrations.
--   • GOVERNOR DATABASE — a flat, KvK-agnostic master player list fed by CSV
--     import + a client-side "sync from KvK docs + our roster". Upsert key =
--     (server_number, lower(name)). strategist+ read; server_admin+ write +
--     reconcile (merge keeps newer, drops the other).
--
-- Pure data tables (no protected columns) → direct writes under RLS; the bulk/
-- lifecycle operations go through SECURITY DEFINER RPCs. Depends on 20,21.
-- Run after 28. Next file is 30.
-- ============================================================================

-- ── 0. strategist+ RLS helper (sibling of is_dashboard_admin/server_admin) ───
CREATE OR REPLACE FUNCTION is_dashboard_strategist(uid UUID)
RETURNS BOOLEAN
LANGUAGE sql SECURITY DEFINER SET search_path = '' STABLE
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.dashboard_access
    WHERE user_id = uid AND role IN ('strategist','admin','server_admin','super_admin')
  );
$$;
REVOKE ALL ON FUNCTION is_dashboard_strategist(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION is_dashboard_strategist(UUID) TO authenticated;

-- ============================================================================
-- MIGRATION RECRUITMENT
-- ============================================================================

-- ── migrations: one recruitment window; carries its own tier config ─────────
CREATE TABLE IF NOT EXISTS migrations (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name         TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'live' CHECK (status IN ('live','complete')),
  tier_config  JSONB NOT NULL,          -- [{key,label,color,ceiling,slots}] (ceiling null = ∞)
  created_by   UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- at most ONE live migration at a time
CREATE UNIQUE INDEX IF NOT EXISTS idx_migrations_one_live ON migrations (status) WHERE status = 'live';

COMMENT ON TABLE migrations IS
  'A migration recruitment window. tier_config holds the per-migration power tiers (floor = previous tier ceiling) + slot counts. At most one live at a time; complete = archived.';

-- ── migration_recruits: the recruitment rows ────────────────────────────────
CREATE TABLE IF NOT EXISTS migration_recruits (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  migration_id       UUID NOT NULL REFERENCES migrations(id) ON DELETE CASCADE,
  name               TEXT NOT NULL,
  alliance           TEXT,
  server_number      INTEGER,
  power              BIGINT,
  merit              BIGINT,
  projected_alliance TEXT,
  group_name         TEXT,
  group_color        TEXT,
  status             TEXT NOT NULL DEFAULT 'hopeful'
                       CHECK (status IN ('confirmed','hopeful','doubtful','declined')),
  note               TEXT,
  sort               INTEGER NOT NULL DEFAULT 0,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_migration_recruits_migration ON migration_recruits (migration_id);

COMMENT ON TABLE migration_recruits IS
  'Recruitment rows for a migration. status: confirmed(green)/hopeful(yellow)/doubtful(orange)/declined(red). group_name+group_color tie related incoming players together.';

ALTER TABLE migrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE migration_recruits ENABLE ROW LEVEL SECURITY;

-- read: server_admin+ always; admin+ only for COMPLETE (archived) migrations
DROP POLICY IF EXISTS "read migrations" ON migrations;
CREATE POLICY "read migrations"
  ON migrations FOR SELECT TO authenticated
  USING (is_dashboard_server_admin(auth.uid()) OR (is_dashboard_admin(auth.uid()) AND status = 'complete'));

DROP POLICY IF EXISTS "server_admin writes migrations (insert)" ON migrations;
CREATE POLICY "server_admin writes migrations (insert)"
  ON migrations FOR INSERT TO authenticated WITH CHECK (is_dashboard_server_admin(auth.uid()));
DROP POLICY IF EXISTS "server_admin writes migrations (update)" ON migrations;
CREATE POLICY "server_admin writes migrations (update)"
  ON migrations FOR UPDATE TO authenticated
  USING (is_dashboard_server_admin(auth.uid())) WITH CHECK (is_dashboard_server_admin(auth.uid()));
DROP POLICY IF EXISTS "server_admin writes migrations (delete)" ON migrations;
CREATE POLICY "server_admin writes migrations (delete)"
  ON migrations FOR DELETE TO authenticated USING (is_dashboard_server_admin(auth.uid()));

-- recruits: read gated by the PARENT migration's visibility; write server_admin+
DROP POLICY IF EXISTS "read migration_recruits" ON migration_recruits;
CREATE POLICY "read migration_recruits"
  ON migration_recruits FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.migrations m
    WHERE m.id = migration_id
      AND (public.is_dashboard_server_admin(auth.uid())
           OR (public.is_dashboard_admin(auth.uid()) AND m.status = 'complete'))
  ));
DROP POLICY IF EXISTS "server_admin writes recruits (insert)" ON migration_recruits;
CREATE POLICY "server_admin writes recruits (insert)"
  ON migration_recruits FOR INSERT TO authenticated WITH CHECK (is_dashboard_server_admin(auth.uid()));
DROP POLICY IF EXISTS "server_admin writes recruits (update)" ON migration_recruits;
CREATE POLICY "server_admin writes recruits (update)"
  ON migration_recruits FOR UPDATE TO authenticated
  USING (is_dashboard_server_admin(auth.uid())) WITH CHECK (is_dashboard_server_admin(auth.uid()));
DROP POLICY IF EXISTS "server_admin writes recruits (delete)" ON migration_recruits;
CREATE POLICY "server_admin writes recruits (delete)"
  ON migration_recruits FOR DELETE TO authenticated USING (is_dashboard_server_admin(auth.uid()));

-- touch updated_at (reuse the shared member_touch trigger fn from 20)
DROP TRIGGER IF EXISTS trg_migrations_touch ON migrations;
CREATE TRIGGER trg_migrations_touch BEFORE UPDATE ON migrations
  FOR EACH ROW EXECUTE FUNCTION member_touch();
DROP TRIGGER IF EXISTS trg_migration_recruits_touch ON migration_recruits;
CREATE TRIGGER trg_migration_recruits_touch BEFORE UPDATE ON migration_recruits
  FOR EACH ROW EXECUTE FUNCTION member_touch();

-- audit
DROP TRIGGER IF EXISTS trg_txlog_migrations ON migrations;
CREATE TRIGGER trg_txlog_migrations AFTER INSERT OR UPDATE OR DELETE ON migrations
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('id');
DROP TRIGGER IF EXISTS trg_txlog_migration_recruits ON migration_recruits;
CREATE TRIGGER trg_txlog_migration_recruits AFTER INSERT OR UPDATE OR DELETE ON migration_recruits
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('id');

-- ── default tier config (seeded on create) ──────────────────────────────────
-- floor of each tier = ceiling of the one above; Mythic ceiling null = ∞.
CREATE OR REPLACE FUNCTION default_migration_tier_config()
RETURNS JSONB
LANGUAGE sql IMMUTABLE
AS $$
  SELECT '[
    {"key":"vanguard","label":"Vanguard","color":"#a855f7","ceiling":150000000,"slots":8},
    {"key":"elite","label":"Elite","color":"#22c55e","ceiling":250000000,"slots":8},
    {"key":"master","label":"Master","color":"#5b8def","ceiling":350000000,"slots":6},
    {"key":"hero","label":"Hero","color":"#f9a8d4","ceiling":450000000,"slots":4},
    {"key":"legend","label":"Legend","color":"#f5b942","ceiling":600000000,"slots":3},
    {"key":"mythic","label":"Mythic","color":"#ef4444","ceiling":null,"slots":2}
  ]'::jsonb;
$$;

-- ── migration_create(name) — server_admin+; rejects a 2nd live ──────────────
CREATE OR REPLACE FUNCTION migration_create(p_name TEXT)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); v_name TEXT := btrim(coalesce(p_name, '')); v_id UUID;
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF length(v_name) < 1 THEN RETURN jsonb_build_object('error', 'invalid'); END IF;
  IF EXISTS (SELECT 1 FROM public.migrations WHERE status = 'live') THEN
    RETURN jsonb_build_object('error', 'live_exists');
  END IF;
  INSERT INTO public.migrations (name, status, tier_config, created_by)
  VALUES (v_name, 'live', public.default_migration_tier_config(), uid)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('success', true, 'id', v_id);
END;
$$;
REVOKE ALL ON FUNCTION migration_create(TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION migration_create(TEXT) TO authenticated;

-- ── migration_complete(id) — archive the live migration ─────────────────────
CREATE OR REPLACE FUNCTION migration_complete(p_id UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid(); v_status TEXT;
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  SELECT status INTO v_status FROM public.migrations WHERE id = p_id;
  IF v_status IS NULL THEN RETURN jsonb_build_object('error', 'not_found'); END IF;
  IF v_status <> 'live' THEN RETURN jsonb_build_object('error', 'not_live'); END IF;
  UPDATE public.migrations SET status = 'complete', completed_at = now(), updated_at = now() WHERE id = p_id;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION migration_complete(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION migration_complete(UUID) TO authenticated;

-- ── migration_recruits_import(migration, rows) — additive bulk insert ───────
-- p_rows: jsonb array of {name, alliance, server_number, power, merit,
-- projected_alliance, group_name, group_color, status, note}.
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
    CASE WHEN coalesce(r->>'status','') IN ('confirmed','hopeful','doubtful','declined')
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

-- ============================================================================
-- GOVERNOR DATABASE
-- ============================================================================

-- ── governors: flat, KvK-agnostic master player list ────────────────────────
CREATE TABLE IF NOT EXISTS governors (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  server_number INTEGER NOT NULL,
  alliance      TEXT,
  power         BIGINT,
  merit         BIGINT,
  as_of         DATE,
  source        TEXT,                 -- 'csv' | 'kvk' | 'roster' | 'manual'
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- upsert key: one row per (server, case-insensitive name)
CREATE UNIQUE INDEX IF NOT EXISTS idx_governors_server_name ON governors (server_number, lower(name));

COMMENT ON TABLE governors IS
  'Flat KvK-agnostic master player list (name/server/alliance/power/merit). Fed by CSV import + client-side sync from event_data KvK docs + our dashboard_accounts. Upsert key = (server_number, lower(name)).';

ALTER TABLE governors ENABLE ROW LEVEL SECURITY;

-- read: strategist+ ; write: server_admin+
DROP POLICY IF EXISTS "read governors" ON governors;
CREATE POLICY "read governors"
  ON governors FOR SELECT TO authenticated USING (is_dashboard_strategist(auth.uid()));
DROP POLICY IF EXISTS "server_admin writes governors (insert)" ON governors;
CREATE POLICY "server_admin writes governors (insert)"
  ON governors FOR INSERT TO authenticated WITH CHECK (is_dashboard_server_admin(auth.uid()));
DROP POLICY IF EXISTS "server_admin writes governors (update)" ON governors;
CREATE POLICY "server_admin writes governors (update)"
  ON governors FOR UPDATE TO authenticated
  USING (is_dashboard_server_admin(auth.uid())) WITH CHECK (is_dashboard_server_admin(auth.uid()));
DROP POLICY IF EXISTS "server_admin writes governors (delete)" ON governors;
CREATE POLICY "server_admin writes governors (delete)"
  ON governors FOR DELETE TO authenticated USING (is_dashboard_server_admin(auth.uid()));

DROP TRIGGER IF EXISTS trg_governors_touch ON governors;
CREATE TRIGGER trg_governors_touch BEFORE UPDATE ON governors
  FOR EACH ROW EXECUTE FUNCTION member_touch();
DROP TRIGGER IF EXISTS trg_txlog_governors ON governors;
CREATE TRIGGER trg_txlog_governors AFTER INSERT OR UPDATE OR DELETE ON governors
  FOR EACH ROW EXECUTE FUNCTION admin_tx_capture('id');

-- ── governors_bulk_upsert(rows) — additive; used by CSV import + KvK sync ───
-- Upsert on (server_number, lower(name)); a non-null incoming stat overwrites,
-- nulls keep the existing value. p_rows: jsonb array of
-- {name, server_number, alliance, power, merit, as_of, source}.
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

  INSERT INTO public.governors (name, server_number, alliance, power, merit, as_of, source)
  SELECT
    btrim(r->>'name'),
    (r->>'server_number')::integer,
    nullif(btrim(coalesce(r->>'alliance','')),''),
    nullif(r->>'power','')::bigint,
    nullif(r->>'merit','')::bigint,
    nullif(r->>'as_of','')::date,
    nullif(btrim(coalesce(r->>'source','')),'')
  FROM jsonb_array_elements(p_rows) AS r
  WHERE length(btrim(coalesce(r->>'name',''))) > 0
    AND nullif(r->>'server_number','') IS NOT NULL
  ON CONFLICT (server_number, lower(name)) DO UPDATE SET
    alliance = COALESCE(EXCLUDED.alliance, public.governors.alliance),
    power    = COALESCE(EXCLUDED.power, public.governors.power),
    merit    = COALESCE(EXCLUDED.merit, public.governors.merit),
    as_of    = COALESCE(EXCLUDED.as_of, public.governors.as_of),
    source   = COALESCE(EXCLUDED.source, public.governors.source),
    updated_at = now();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN jsonb_build_object('success', true, 'affected', v_count);
END;
$$;
REVOKE ALL ON FUNCTION governors_bulk_upsert(JSONB) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION governors_bulk_upsert(JSONB) TO authenticated;

-- ── governors_merge(keep, drop) — reconcile a rename/dup: keep wins ─────────
CREATE OR REPLACE FUNCTION governors_merge(p_keep UUID, p_drop UUID)
RETURNS JSONB
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE uid UUID := auth.uid();
BEGIN
  IF uid IS NULL OR NOT public.is_dashboard_server_admin(uid) THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_keep IS NULL OR p_drop IS NULL OR p_keep = p_drop THEN
    RETURN jsonb_build_object('error', 'invalid');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.governors WHERE id = p_keep)
     OR NOT EXISTS (SELECT 1 FROM public.governors WHERE id = p_drop) THEN
    RETURN jsonb_build_object('error', 'not_found');
  END IF;
  -- "keep" already holds the data we want (newer row); just drop the other.
  DELETE FROM public.governors WHERE id = p_drop;
  RETURN jsonb_build_object('success', true);
END;
$$;
REVOKE ALL ON FUNCTION governors_merge(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION governors_merge(UUID, UUID) TO authenticated;

-- ── ledger ────────────────────────────────────────────────────────────────────
INSERT INTO schema_migrations (filename, note) VALUES
  ('29-migration-governors.sql', 'Migration Recruitment (migrations + migration_recruits, per-migration tier_config, one-live, admin+ read archived) + Governor Database (flat governors table, upsert on server#+lower(name), strategist+ read / server_admin+ write) + is_dashboard_strategist helper + create/complete/import/bulk_upsert/merge RPCs')
ON CONFLICT (filename) DO NOTHING;
