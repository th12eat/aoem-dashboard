-- ============================================================================
-- 26-alliance-color.sql — per-alliance display color (members-list tag cue)
-- ============================================================================
-- The members list needs visual breakup for alliance tags (and ranks, handled
-- app-side). Alliances get a super_admin-settable color so each alliance's tag
-- renders in its own hue. Reuses the existing super_admin write RLS on
-- dashboard_alliances (16/20) — no new policy needed; the app updates the column
-- directly. Seed sensible defaults for the four Era-8 alliances.
--
-- Depends on 20 (dashboard_alliances). Run after 20–25 (order-independent of
-- 21–25, but keep the numeric sequence). Paste + run in Supabase.
-- ============================================================================

ALTER TABLE dashboard_alliances ADD COLUMN IF NOT EXISTS color TEXT;
COMMENT ON COLUMN dashboard_alliances.color IS
  'Hex display color for the alliance tag (e.g. #d4a843). super_admin-set (reuses the table''s super_admin write RLS). NULL = app default.';

-- seed defaults for the four (only if still null — never clobber a chosen color)
UPDATE dashboard_alliances SET color = '#d94f4f' WHERE id = 'ragewarriors' AND color IS NULL;  -- warriors: red
UPDATE dashboard_alliances SET color = '#f5b942' WHERE id = 'rageofgods'   AND color IS NULL;  -- gods: gold
UPDATE dashboard_alliances SET color = '#9a6dd4' WHERE id = 'mythic'       AND color IS NULL;  -- mythic: purple
UPDATE dashboard_alliances SET color = '#4fa3d9' WHERE id = 'rageunion'    AND color IS NULL;  -- union: blue

INSERT INTO schema_migrations (filename, note) VALUES
  ('26-alliance-color.sql', 'dashboard_alliances.color (super_admin-set tag color) + seed the 4')
ON CONFLICT (filename) DO NOTHING;
