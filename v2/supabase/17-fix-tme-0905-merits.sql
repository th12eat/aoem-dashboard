-- ============================================================================
-- 17-fix-tme-0905-merits.sql — correct TME 2026-09-05 (vs #023) top-4 merits
-- ============================================================================
-- The KvK History "% Growth" chart showed a spurious second merit spike at
-- 2026-09-05: it plunged correctly on 08-31 (we lost high-merit players), then
-- LEAPT back up on 09-05 before dropping again. Root cause: the backfill
-- harvested this occurrence's merits from the LIVE scouting snapshot
-- (data/live/tme.json, captured early in the cycle — eRa 2.58B) rather than the
-- authoritative data/history.json roster that v1.0's own chart read (eRa 2.10B).
-- Power matched between snapshots; only merits diverged, so only merits moved.
--
-- This surgically rewrites ONLY the four top-4 alliance `merits` in
-- research.ours.alliances to the history.json figures, leaving names, power,
-- players, and everything else untouched. Idempotent (sets absolute values).
-- Paste + Run in the Supabase SQL editor.
--
--   history.json TME 2026-09-05 ours:
--     eRa  power 23,655,582,897  merits 2,101,426,455
--     REU  power 14,724,343,193  merits   303,248,680
--     Myt  power  9,560,087,946  merits   630,248,944
--     FUN  power  3,577,684,687  merits    23,993,806
-- ============================================================================

BEGIN;

UPDATE event_data SET doc = jsonb_set(
  doc,
  '{research,ours,alliances}',
  '[
    {"tag":"eRa","name":"WorldClass","power":"23,655,582,897","merits":"2,101,426,455"},
    {"tag":"REU","name":"CourtOfGods","power":"14,724,343,193","merits":"303,248,680"},
    {"tag":"Myt","name":"Mythic","power":"9,560,087,946","merits":"630,248,944"},
    {"tag":"FUN","name":"FunUnited","power":"3,577,684,687","merits":"23,993,806"}
  ]'::jsonb,
  false
)
WHERE event_id = (
  SELECT id FROM events WHERE type_slug = 'tme' AND start_date = '2026-09-05'
);

COMMIT;
