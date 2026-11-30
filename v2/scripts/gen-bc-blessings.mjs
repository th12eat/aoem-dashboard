#!/usr/bin/env node
/**
 * gen-bc-blessings.mjs — backfill the Behemoth Bloodline Blessings owned-node
 * state (per side) that the original harvest missed.
 *
 * v1.0 tracked which blessing nodes each server unlocked in a `BLESS_OWNED`
 * JS object inside behemoth_conquest.html; the harvest never captured it, so
 * the backfilled BCs had no `blessings` key and the (new) data-driven blessings
 * table showed everything locked. The owned lists were read from each BC's
 * final git snapshot (BC#028 07-27 @9d10ca7, BC#057 08-31 @dcb561e, BC#046
 * 10-26 @aa4af5d) into /tmp/claude-1000/bc-blessings.json; this emits a
 * surgical per-key merge setting doc.blessings = {us, them}.
 *
 * Output: supabase/15-bc-blessings.sql — paste + Run (after 07–14). Idempotent.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const V2 = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TMP = process.env.TMPDIR || '/tmp/claude-1000';
const q = s => `'${String(s).replace(/'/g, "''")}'`;

const data = JSON.parse(readFileSync(resolve(TMP, 'bc-blessings.json'), 'utf8'));

const lines = [
  '-- ============================================================================',
  '-- 15-bc-blessings.sql — restore Behemoth Bloodline Blessings owned-node state',
  '-- ============================================================================',
  '-- Per-side owned blessing nodes (v1.0 BLESS_OWNED), harvested from each BC’s',
  '-- final committed behemoth_conquest.html. Drives the data-driven blessings',
  '-- table (owned=colour / open=gold pulse / locked=grey). Surgical per-key merge',
  '-- (sets doc.blessings only). Paste + Run after 07–14. Idempotent.',
  '-- ============================================================================',
  '',
  'BEGIN;',
  '',
];
const report = [];
for (const [date, b] of Object.entries(data)) {
  const patch = JSON.stringify({ blessings: { us: b.us, them: b.them } });
  lines.push(`-- behemoth · ${date}  (blessings: us ${b.us.length} / them ${b.them.length} nodes)`);
  lines.push('UPDATE event_data SET doc = doc || ' + q(patch) + '::jsonb');
  lines.push(`WHERE event_id = (SELECT id FROM events WHERE type_slug = 'behemoth' AND start_date = ${q(date)});`);
  lines.push('');
  report.push(`  ${date}: us ${b.us.length} / them ${b.them.length}`);
}
lines.push("INSERT INTO schema_migrations (filename, note) VALUES");
lines.push("  ('15-bc-blessings.sql', 'restore Behemoth Bloodline Blessings owned-node state from v1.0 HTML')");
lines.push('  ON CONFLICT (filename) DO NOTHING;');
lines.push('');
lines.push('COMMIT;');
lines.push('');

writeFileSync(resolve(V2, 'supabase/15-bc-blessings.sql'), lines.join('\n'));
console.log('Wrote supabase/15-bc-blessings.sql');
for (const r of report) console.log(r);
