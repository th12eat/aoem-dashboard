#!/usr/bin/env node
/**
 * gen-bc-strength.mjs — backfill the Behemoth 2026-10-26 "Server Strength"
 * tables (Power Tier Distribution + Roster Depth by Rank) that the original
 * harvest missed.
 *
 * Like the player scouting, these tables were embedded in the committed v1.0
 * behemoth_conquest.html (final snapshot aa4af5d), not the JSON pipeline — so
 * the backfilled 10-26 occurrence had no serverTiers / serverDepth. The tables
 * were parsed out to /tmp/claude-1000/bc-strength-2026-10-26.json; this folds
 * them in as a surgical per-key merge (serverTiers + serverDepth only).
 *
 * Only 2026-10-26 had these tables in its snapshot (the earlier BC windows
 * predate the Server Strength section). Output: supabase/14-bc-strength.sql.
 * Idempotent. Run after 07–13.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const V2 = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = process.env.TMPDIR || '/tmp/claude-1000';
const q = s => `'${String(s).replace(/'/g, "''")}'`;

const strength = JSON.parse(readFileSync(resolve(TMP, 'bc-strength-2026-10-26.json'), 'utf8'));
const patch = JSON.stringify({ serverTiers: strength.serverTiers, serverDepth: strength.serverDepth });

const lines = [
  '-- ============================================================================',
  '-- 14-bc-strength.sql — restore Behemoth 2026-10-26 Server Strength tables',
  '-- ============================================================================',
  '-- Power Tier Distribution + Roster Depth by Rank (the 1/10/50/100/200/300',
  '-- table), harvested from the committed v1.0 behemoth_conquest.html (snapshot',
  '-- aa4af5d) — the original backfill never captured them (HTML, not JSON).',
  '-- Surgical per-key merge: sets serverTiers + serverDepth only. Idempotent.',
  '-- Paste + Run in the Supabase SQL editor (after 07–13).',
  '-- ============================================================================',
  '',
  'BEGIN;',
  '',
  '-- behemoth · 2026-10-26  (serverTiers + serverDepth)',
  'UPDATE event_data SET doc = doc || ' + q(patch) + '::jsonb',
  "WHERE event_id = (SELECT id FROM events WHERE type_slug = 'behemoth' AND start_date = '2026-10-26');",
  '',
  "INSERT INTO schema_migrations (filename, note) VALUES",
  "  ('14-bc-strength.sql', 'restore Behemoth 2026-10-26 power-tier + roster-depth tables')",
  '  ON CONFLICT (filename) DO NOTHING;',
  '',
  'COMMIT;',
  '',
];
writeFileSync(resolve(V2, 'supabase/14-bc-strength.sql'), lines.join('\n'));
console.log('Wrote supabase/14-bc-strength.sql');
console.log('  tiers:', strength.serverTiers.labels.join(','));
console.log('  depth ranks:', strength.serverDepth.ranks.join(','));
