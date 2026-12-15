-- ============================================================================
-- 35-map-state-dedup.sql — heal duplicate event_map_state rows (CONFLICT fix)
-- ============================================================================
-- Saving a planned map in the editor was failing with a CONFLICT (Postgres
-- 42P10: "no unique or exclusion constraint matching the ON CONFLICT
-- specification"). Root cause: the app used PostgREST `.upsert({onConflict})`,
-- but the unique keys here are PARTIAL indexes:
--     event_map_state_event_key  UNIQUE (event_id, kind) WHERE event_id IS NOT NULL
--     event_map_state_legacy_key UNIQUE (slug, kind)     WHERE event_id IS NULL
-- PostgREST's ON CONFLICT can't carry the index predicate, so Postgres can't
-- match the partial index and rejects the upsert. The app fix (map-state.store
-- save()) now does an explicit select-then-update/insert and no longer relies
-- on ON CONFLICT at all.
--
-- This migration is the DATA side: if earlier failed/partial writes left more
-- than one row for the same (event_id,kind) or (slug,kind), collapse them to a
-- single newest row so the partial unique indexes are satisfiable and the app's
-- "update matched by natural key" path touches exactly one row.
--
-- Safe + idempotent. Paste + Run. Depends on 05.
-- ============================================================================

-- Add a tiebreaker if the table has no updated_at; we fall back to ctid order.
-- (No schema change — we only use ctid, a built-in physical row id.)

-- 1) De-dupe OCCURRENCE rows: keep one row per (event_id, kind), drop the rest.
DELETE FROM event_map_state a
USING event_map_state b
WHERE a.event_id IS NOT NULL
  AND b.event_id IS NOT NULL
  AND a.event_id = b.event_id
  AND a.kind = b.kind
  AND a.ctid < b.ctid;   -- keep the physically-last (newest) row

-- 2) De-dupe LEGACY rows: keep one row per (slug, kind) where event_id IS NULL.
DELETE FROM event_map_state a
USING event_map_state b
WHERE a.event_id IS NULL
  AND b.event_id IS NULL
  AND a.slug = b.slug
  AND a.kind = b.kind
  AND a.ctid < b.ctid;

-- 3) Re-assert the partial unique indexes (idempotent) so they're definitely
--    present after the cleanup.
CREATE UNIQUE INDEX IF NOT EXISTS event_map_state_legacy_key
  ON event_map_state (slug, kind)
  WHERE event_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS event_map_state_event_key
  ON event_map_state (event_id, kind)
  WHERE event_id IS NOT NULL;
