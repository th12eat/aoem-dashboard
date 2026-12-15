-- ============================================================================
-- 36-landing-config.sql — public landing-page settings, admin-editable
-- ============================================================================
-- The public front door (/home) shows a Discord join + live count, a recruiter
-- contact for the "join us" ad, and a curated social-creator list. Those are
-- content a server_admin should manage IN-APP (no redeploy), so they live in a
-- single-row table the landing page reads anonymously and server_admin+ writes.
--
--   landing_config (id=1 singleton) → doc JSONB  (shape validated client-side by
--   the LandingConfig zod schema in landing.schema.ts)
--
-- Read: anon + authenticated (it's a public page). Write: server_admin+ via the
-- existing is_dashboard_server_admin() helper (21-roles-rank.sql). Idempotent.
-- Paste + Run in the Supabase SQL editor. Depends on 21.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS landing_config (
  id         SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),  -- singleton row
  doc        JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_by UUID REFERENCES auth.users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE landing_config IS
  'Singleton (id=1) JSONB of public landing-page settings: Discord guild/invite, recruiter contact, social creators. anon-readable; server_admin+ writes.';

-- Seed the singleton so reads always resolve a row (empty doc → app uses its
-- hardcoded defaults until an admin fills it in).
INSERT INTO landing_config (id, doc) VALUES (1, '{}'::jsonb)
ON CONFLICT (id) DO NOTHING;

-- ── RLS ──────────────────────────────────────────────────────────────────────
ALTER TABLE landing_config ENABLE ROW LEVEL SECURITY;

-- Public read (signed-out visitors hit the landing page with the anon key).
DROP POLICY IF EXISTS "anyone reads landing_config" ON landing_config;
CREATE POLICY "anyone reads landing_config"
  ON landing_config FOR SELECT TO anon, authenticated USING (true);

-- server_admin+ write (insert + update); the row is a fixed singleton so both
-- paths are gated the same way.
DROP POLICY IF EXISTS "server_admin writes landing_config (insert)" ON landing_config;
CREATE POLICY "server_admin writes landing_config (insert)"
  ON landing_config FOR INSERT TO authenticated
  WITH CHECK (is_dashboard_server_admin(auth.uid()));

DROP POLICY IF EXISTS "server_admin writes landing_config (update)" ON landing_config;
CREATE POLICY "server_admin writes landing_config (update)"
  ON landing_config FOR UPDATE TO authenticated
  USING (is_dashboard_server_admin(auth.uid()))
  WITH CHECK (is_dashboard_server_admin(auth.uid()));

-- Record the migration (matches the schema-migrations ledger convention).
INSERT INTO schema_migrations (filename, note) VALUES
  ('36-landing-config.sql', 'landing_config singleton (public read, server_admin write)')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
