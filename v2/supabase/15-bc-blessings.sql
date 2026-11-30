-- ============================================================================
-- 15-bc-blessings.sql — restore Behemoth Bloodline Blessings owned-node state
-- ============================================================================
-- Per-side owned blessing nodes (v1.0 BLESS_OWNED), harvested from each BC’s
-- final committed behemoth_conquest.html. Drives the data-driven blessings
-- table (owned=colour / open=gold pulse / locked=grey). Surgical per-key merge
-- (sets doc.blessings only). Paste + Run after 07–14. Idempotent.
-- ============================================================================

BEGIN;

-- behemoth · 2026-07-27  (blessings: us 8 / them 5 nodes)
UPDATE event_data SET doc = doc || '{"blessings":{"us":["dmg1","atk1","def1","hp1","ratk","rdef","wrally","hoof1"],"them":["dmg1","atk1","def1","hp1","ratk"]}}'::jsonb
WHERE event_id = (SELECT id FROM events WHERE type_slug = 'behemoth' AND start_date = '2026-07-27');

-- behemoth · 2026-08-31  (blessings: us 7 / them 9 nodes)
UPDATE event_data SET doc = doc || '{"blessings":{"us":["dmg1","atk1","def1","hp1","ratk","rdef","wrally"],"them":["dmg1","atk1","def1","hp1","ratk","rdef","wrally","hoof1","fort1"]}}'::jsonb
WHERE event_id = (SELECT id FROM events WHERE type_slug = 'behemoth' AND start_date = '2026-08-31');

-- behemoth · 2026-10-26  (blessings: us 6 / them 6 nodes)
UPDATE event_data SET doc = doc || '{"blessings":{"us":["dmg1","atk1","def1","hp1","ratk","rdef"],"them":["dmg1","atk1","def1","hp1","ratk","rdef"]}}'::jsonb
WHERE event_id = (SELECT id FROM events WHERE type_slug = 'behemoth' AND start_date = '2026-10-26');

INSERT INTO schema_migrations (filename, note) VALUES
  ('15-bc-blessings.sql', 'restore Behemoth Bloodline Blessings owned-node state from v1.0 HTML')
  ON CONFLICT (filename) DO NOTHING;

COMMIT;
