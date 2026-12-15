-- ============================================================================
-- 37-social-feed-cache.sql — cached "latest posts" feed for the landing page
-- ============================================================================
-- The public landing page shows a scrollable feed of creators' latest content
-- (YouTube uploads + Twitch VODs/live). Browsers can't fetch those directly
-- (CORS + API keys), so a scheduled GitHub Action fetches them server-side and
-- writes the normalized items here; the app reads this table anonymously.
--
--   social_feed_cache — one row per content item, normalized across platforms:
--     id          text PK    — stable per item ("yt:<videoId>", "tw:<videoId>")
--     platform    text       — 'youtube' | 'twitch'
--     creator     text       — display name (from landing_config)
--     title       text
--     url         text       — watch/VOD link
--     thumb       text       — thumbnail URL
--     published_at timestamptz
--     region      text       — 'na' | 'sa' | 'global' (carried from the creator)
--     lang        text       — 'en' | 'es'
--     is_live     boolean    — Twitch: currently streaming
--     fetched_at  timestamptz
--
-- Read: anon + authenticated (public page). Write: ONLY the service role (the
-- Action uses the service key); no anon/auth client can write. RLS denies
-- client writes by having no write policy. Idempotent. Depends on 21/36.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS social_feed_cache (
  id           TEXT PRIMARY KEY,
  platform     TEXT NOT NULL CHECK (platform IN ('youtube', 'twitch')),
  creator      TEXT NOT NULL DEFAULT '',
  title        TEXT NOT NULL DEFAULT '',
  url          TEXT NOT NULL DEFAULT '',
  thumb        TEXT NOT NULL DEFAULT '',
  published_at TIMESTAMPTZ,
  region       TEXT NOT NULL DEFAULT 'global' CHECK (region IN ('na', 'sa', 'global')),
  lang         TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'es')),
  is_live      BOOLEAN NOT NULL DEFAULT false,
  fetched_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE social_feed_cache IS
  'Normalized latest-content feed (YouTube/Twitch) written by the social-aggregator GitHub Action (service role) and read anonymously by the landing page.';

CREATE INDEX IF NOT EXISTS social_feed_cache_published_idx
  ON social_feed_cache (published_at DESC);

-- ── RLS: public read, service-only write ────────────────────────────────────
ALTER TABLE social_feed_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anyone reads social_feed_cache" ON social_feed_cache;
CREATE POLICY "anyone reads social_feed_cache"
  ON social_feed_cache FOR SELECT TO anon, authenticated USING (true);

-- No INSERT/UPDATE/DELETE policies for anon/authenticated → clients cannot
-- write. The service role bypasses RLS, so only the Action (service key) writes.

INSERT INTO schema_migrations (filename, note) VALUES
  ('37-social-feed-cache.sql', 'social_feed_cache (public read, service-role write) for the landing feed')
ON CONFLICT (filename) DO NOTHING;

COMMIT;
