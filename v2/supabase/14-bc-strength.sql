-- ============================================================================
-- 14-bc-strength.sql — restore Behemoth 2026-10-26 Server Strength tables
-- ============================================================================
-- Power Tier Distribution + Roster Depth by Rank (the 1/10/50/100/200/300
-- table), harvested from the committed v1.0 behemoth_conquest.html (snapshot
-- aa4af5d) — the original backfill never captured them (HTML, not JSON).
-- Surgical per-key merge: sets serverTiers + serverDepth only. Idempotent.
-- Paste + Run in the Supabase SQL editor (after 07–13).
-- ============================================================================

BEGIN;

-- behemoth · 2026-10-26  (serverTiers + serverDepth)
UPDATE event_data SET doc = doc || '{"serverTiers":{"labels":["100M+","200M+","300M+","400M+","500M+","600M+"],"byServer":{"Era 8":[260,26,4,2,0,0],"Era 046":[260,36,3,2,1,1]}},"serverDepth":{"ranks":[1,10,50,100,200,300],"byServer":{"Era 8":{"power":[487,254,168,142,115,92],"merits":[372,161,43,23,8,4]},"Era 046":{"power":[806,275,180,142,112,89],"merits":[333,152,47,26,9,4]}}}}'::jsonb
WHERE event_id = (SELECT id FROM events WHERE type_slug = 'behemoth' AND start_date = '2026-10-26');

INSERT INTO schema_migrations (filename, note) VALUES
  ('14-bc-strength.sql', 'restore Behemoth 2026-10-26 power-tier + roster-depth tables')
  ON CONFLICT (filename) DO NOTHING;

COMMIT;
