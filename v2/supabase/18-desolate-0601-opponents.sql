-- ============================================================================
-- 18-desolate-0601-opponents.sql — fill the 2026-06-01 Desolate opponent servers
-- ============================================================================
-- The 2026-06-01 Desolate Desert occurrence backfilled index-only: we have the
-- result (Win, 1st of 4) but the opponent SERVER identities were lost. We don't
-- have their power/merit rosters, but we do know the three opponent servers:
-- Era 2, Era 82, Era 51. This records them so History shows who we faced (the
-- top-4 totals stay empty — no roster data exists).
--
-- Matches the full-Desolate doc shape: four eventConfig.kingdoms (North = us,
-- plus West/East/South corners with their palette colours) and three
-- research.opponents entries keyed by server with empty rosters. Server labels
-- use the short "Era N" house style. Surgical jsonb merge — preserves result,
-- placement, and our-side fields. Idempotent. Paste + Run in the Supabase SQL
-- editor.
-- ============================================================================

BEGIN;

UPDATE event_data SET doc = doc
  || jsonb_build_object(
    'eventConfig',
    (doc->'eventConfig') || '{
      "kingdoms": [
        {"us":true,"server":"Era 8","display":"Era 8","corner":"North","color":"#5b8bc4","barColor":"#5b9bd8","rgb":"91,139,196"},
        {"server":"Era 2","display":"Era 2","corner":"West","color":"#d4934a","barColor":"#f5731f","rgb":"212,147,74"},
        {"server":"Era 82","display":"Era 82","corner":"East","color":"#9a6dd4","barColor":"#b18cff","rgb":"154,109,212"},
        {"server":"Era 51","display":"Era 51","corner":"South","color":"#5aa87a","barColor":"#4fc386","rgb":"90,168,122"}
      ]
    }'::jsonb
  )
  || jsonb_build_object(
    'research',
    (doc->'research') || '{
      "opponents": [
        {"server":"Era 2","alliances":[],"players":[]},
        {"server":"Era 82","alliances":[],"players":[]},
        {"server":"Era 51","alliances":[],"players":[]}
      ]
    }'::jsonb
  )
WHERE event_id = (
  SELECT id FROM events WHERE type_slug = 'desolate' AND start_date = '2026-06-01'
);

COMMIT;
