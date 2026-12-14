import Papa from 'papaparse';
import { pick } from './csv';
import { fmtServer, serverNumber } from './corners';

/**
 * Scouting-only CSV import for the event data editor. One CSV carries both the
 * per-server alliance table (top 4) and player table (top 15) via a `type`
 * column. Merge semantics mirror the migration import: a BLANK cell keeps the
 * existing value (COALESCE), and an entity already present but ABSENT from the
 * CSV is left untouched. Players match by name, alliances by tag, within a
 * server. New entries fill the next empty slot (≤15 players / ≤4 alliances);
 * overflow is dropped + warned. A player whose `alliance` isn't one of that
 * server's known tags imports with a BLANK alliance cell + a warning.
 *
 * Power/merits are kept as the raw trimmed strings the admin would type (the
 * read-time roster normalizer handles B/M/K + commas) — we don't coerce here.
 *
 * Expected columns (header row, case/space-insensitive, aliases tolerated):
 *   type (alliance|player), server, name, alliance, power, merits
 * For `alliance` rows: name = alliance name, alliance = tag.
 * For `player`   rows: name = player name,   alliance = their tag.
 */

type Doc = Record<string, unknown>;
type Row = Record<string, string>;

/** A server the editor knows about (from Event Setup), with its valid tags. */
export interface ScoutServer {
  num: number;
  /** 'ours' or 'n<num>' — the research roster key. */
  key: string;
  /** Valid alliance tags for this server (the player dropdown options). */
  tags: readonly string[];
}

export interface ScoutImportResult {
  doc: Doc;
  warnings: string[];
  alliancesTouched: number;
  playersTouched: number;
}

const MAX_ALLIANCES = 4;
const MAX_PLAYERS = 15;

function obj(v: unknown): Doc {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Doc) : {};
}
function arr(v: unknown): Doc[] {
  return Array.isArray(v) ? (v as Doc[]) : [];
}
/** COALESCE: a non-blank incoming cell overwrites; blank keeps the existing. */
function keep(incoming: string, existing: unknown): string {
  const t = incoming.trim();
  return t !== '' ? t : String(existing ?? '');
}

/** Parse a header-keyed CSV string (sibling of csv.ts parseCsv which takes a File). */
function parseCsvText(text: string): Row[] {
  const res = Papa.parse<Row>(text, {
    header: true,
    skipEmptyLines: true,
    transformHeader: h => h.trim(),
  });
  return res.data ?? [];
}

export function mergeScoutingCsv(doc: Doc, csvText: string, servers: readonly ScoutServer[]): ScoutImportResult {
  const warnings: string[] = [];
  const rows = parseCsvText(csvText);
  const byNum = new Map(servers.map(s => [s.num, s]));

  // Working copy of research + each roster's current rows, keyed by server num.
  const research: Doc = { ...obj(doc['research']) };
  const rosterCache = new Map<number, { alliances: Doc[]; players: Doc[] }>();

  const rosterFor = (num: number, s: ScoutServer) => {
    let cached = rosterCache.get(num);
    if (cached) return cached;
    let src: Doc;
    if (s.key === 'ours') src = obj(research['ours']);
    else src = obj(arr(research['opponents']).find(o => serverNumber(String(o['server'] ?? '')) === num));
    cached = { alliances: arr(src['alliances']).map(a => ({ ...a })), players: arr(src['players']).map(p => ({ ...p })) };
    rosterCache.set(num, cached);
    return cached;
  };

  let alliancesTouched = 0;
  let playersTouched = 0;

  rows.forEach((r, i) => {
    const line = i + 2; // 1-based + header row, for warnings
    const kind = pick(r, ['type', 'kind']).trim().toLocaleLowerCase();
    if (kind !== 'alliance' && kind !== 'player') {
      warnings.push(`Row ${line}: unknown type "${pick(r, ['type', 'kind'])}" (expected alliance or player) — skipped.`);
      return;
    }
    const name = pick(r, ['name', 'player', 'ign']).trim();
    if (!name) {
      warnings.push(`Row ${line}: no name — skipped.`);
      return;
    }
    const num = serverNumber(pick(r, ['server', 'server_number', 'kingdom']));
    const s = Number.isFinite(num) ? byNum.get(num) : undefined;
    if (!s) {
      warnings.push(`Row ${line} ("${name}"): server "${pick(r, ['server', 'server_number', 'kingdom'])}" isn't in Event Setup — skipped.`);
      return;
    }
    const roster = rosterFor(num, s);
    const power = pick(r, ['power', 'pwr']);
    const merits = pick(r, ['merits', 'merit', 'kp']);
    const allianceCell = pick(r, ['alliance', 'tag']);

    if (kind === 'alliance') {
      const tag = allianceCell.trim();
      const matchKey = tag || name; // match by tag; fall back to name
      const existing = roster.alliances.find(a =>
        (tag && String(a['tag'] ?? '').trim() === tag) || (!tag && String(a['name'] ?? '').trim() === name),
      );
      if (existing) {
        existing['tag'] = keep(tag, existing['tag']);
        existing['name'] = keep(name, existing['name']);
        existing['power'] = keep(power, existing['power']);
        existing['merits'] = keep(merits, existing['merits']);
        alliancesTouched++;
      } else {
        const slot = roster.alliances.find(a => !String(a['tag'] ?? '').trim() && !String(a['name'] ?? '').trim());
        const next: Doc = { tag, name, power: power.trim(), merits: merits.trim() };
        if (slot) Object.assign(slot, next);
        else if (roster.alliances.length < MAX_ALLIANCES) roster.alliances.push(next);
        else {
          warnings.push(`${fmt(num)} alliance "${matchKey}": over the top-${MAX_ALLIANCES} cap — dropped.`);
          return;
        }
        alliancesTouched++;
      }
    } else {
      // player
      const tag = allianceCell.trim();
      let resolvedTag = '';
      if (tag) {
        const known = s.tags.some(t => t.trim() === tag);
        if (known) resolvedTag = tag;
        else warnings.push(`${fmt(num)} · ${name}: alliance "${tag}" isn't a known tag — left blank.`);
      }
      const existing = roster.players.find(p => String(p['name'] ?? '').trim() === name);
      if (existing) {
        existing['name'] = name;
        // only overwrite alliance when the CSV supplied a VALID tag
        if (resolvedTag) existing['alliance'] = resolvedTag;
        existing['power'] = keep(power, existing['power']);
        existing['merits'] = keep(merits, existing['merits']);
        playersTouched++;
      } else {
        const slot = roster.players.find(p => !String(p['name'] ?? '').trim());
        const next: Doc = { name, alliance: resolvedTag, power: power.trim(), merits: merits.trim() };
        if (slot) Object.assign(slot, next);
        else if (roster.players.length < MAX_PLAYERS) roster.players.push(next);
        else {
          warnings.push(`${fmt(num)} player "${name}": over the top-${MAX_PLAYERS} cap — dropped.`);
          return;
        }
        playersTouched++;
      }
    }
  });

  // Write the touched rosters back into research.
  for (const [num, cached] of rosterCache) {
    const s = byNum.get(num)!;
    if (s.key === 'ours') {
      research['ours'] = { ...obj(research['ours']), alliances: cached.alliances, players: cached.players };
    } else {
      const opps = arr(research['opponents']).map(o => ({ ...o }));
      let idx = opps.findIndex(o => serverNumber(String(o['server'] ?? '')) === num);
      if (idx < 0) {
        opps.push({ server: fmt(num) });
        idx = opps.length - 1;
      }
      opps[idx] = { ...opps[idx], server: fmt(num), alliances: cached.alliances, players: cached.players };
      research['opponents'] = opps;
    }
  }

  return { doc: { ...doc, research }, warnings, alliancesTouched, playersTouched };
}

/** Spaced "Era 38" label (matches fmtServer(num,'spaced') / how rosters store `server`). */
function fmt(num: number): string {
  return fmtServer(num, 'spaced');
}
