/**
 * Fuzzy same-player detection for the Governor Database reconcile surface.
 *
 * Exact (server#, lower(name)) collisions are folded by the upsert and never
 * reach here. This catches the NEAR-misses a server_admin should eyeball:
 * renames ("PlayerA" → "PlayerB") and styled-glyph variants (the ʀ★ᴡ / superscript
 * names — see reference_ingame_superscript_names). Pure + unit-tested; it only
 * SURFACES candidate pairs, never auto-merges.
 */

/** A minimal row shape — the governor fields this comparison needs. */
export interface NameRow {
  id: string;
  name: string;
  serverNumber: number;
}

export interface DuplicatePair {
  a: NameRow;
  b: NameRow;
  reason: 'contains' | 'edit-distance' | 'same-skeleton';
  score: number; // 0..1, higher = more confident
}

/**
 * Fold a display name to a comparable base-latin skeleton: lower-case, map the
 * common Unicode styled/superscript letter ranges back to ASCII, then strip
 * everything that isn't a-z0-9. Two names with the same skeleton are very likely
 * the same account rendered with different glyphs.
 */
export function nameSkeleton(name: string): string {
  const lowered = name.normalize('NFKD').toLocaleLowerCase();
  let out = '';
  for (const ch of lowered) {
    const mapped = GLYPH_MAP[ch];
    if (mapped) {
      out += mapped;
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) out += ch;
  }
  return out;
}

/** Levenshtein edit distance (iterative, two-row). */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[b.length];
}

/**
 * Flag likely same-player pairs WITHIN each server. O(n²) per server — fine for
 * the roster sizes we deal with (hundreds, not millions). Each unordered pair is
 * reported at most once, best reason first.
 */
export function fuzzyDuplicatePairs(rows: readonly NameRow[]): DuplicatePair[] {
  const byServer = new Map<number, NameRow[]>();
  for (const r of rows) {
    const list = byServer.get(r.serverNumber);
    if (list) list.push(r);
    else byServer.set(r.serverNumber, [r]);
  }

  const pairs: DuplicatePair[] = [];
  for (const list of byServer.values()) {
    const skels = list.map(r => nameSkeleton(r.name));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const si = skels[i];
        const sj = skels[j];
        if (!si || !sj) continue;
        if (si === sj) {
          pairs.push({ a: list[i], b: list[j], reason: 'same-skeleton', score: 0.95 });
          continue;
        }
        if ((si.length >= 3 && sj.includes(si)) || (sj.length >= 3 && si.includes(sj))) {
          pairs.push({ a: list[i], b: list[j], reason: 'contains', score: 0.8 });
          continue;
        }
        const dist = editDistance(si, sj);
        const maxLen = Math.max(si.length, sj.length);
        // only consider reasonably-long names, and a small relative edit
        if (maxLen >= 4 && dist > 0 && dist <= Math.max(1, Math.floor(maxLen * 0.25))) {
          pairs.push({ a: list[i], b: list[j], reason: 'edit-distance', score: 1 - dist / maxLen });
        }
      }
    }
  }
  return pairs.sort((x, y) => y.score - x.score);
}

/** A stable key for a pair (sorted ids) — for dedup / dismissal tracking. */
export function pairKey(p: DuplicatePair): string {
  return [p.a.id, p.b.id].sort().join('|');
}

/**
 * Common styled/superscript glyph → ASCII letter map (the subset AoEM players
 * actually use in names). Extend as new glyph styles show up.
 */
const GLYPH_MAP: Record<string, string> = {
  // superscript letters
  'ᵃ': 'a', 'ᵇ': 'b', 'ᶜ': 'c', 'ᵈ': 'd', 'ᵉ': 'e', 'ᶠ': 'f', 'ᵍ': 'g', 'ʰ': 'h',
  'ⁱ': 'i', 'ʲ': 'j', 'ᵏ': 'k', 'ˡ': 'l', 'ᵐ': 'm', 'ⁿ': 'n', 'ᵒ': 'o', 'ᵖ': 'p',
  'ʳ': 'r', 'ˢ': 's', 'ᵗ': 't', 'ᵘ': 'u', 'ᵛ': 'v', 'ʷ': 'w', 'ˣ': 'x', 'ʸ': 'y', 'ᶻ': 'z',
  // small-caps letters
  'ᴀ': 'a', 'ʙ': 'b', 'ᴄ': 'c', 'ᴅ': 'd', 'ᴇ': 'e', 'ꜰ': 'f', 'ɢ': 'g', 'ʜ': 'h',
  'ɪ': 'i', 'ᴊ': 'j', 'ᴋ': 'k', 'ʟ': 'l', 'ᴍ': 'm', 'ɴ': 'n', 'ᴏ': 'o', 'ᴘ': 'p',
  'ʀ': 'r', 'ꜱ': 's', 'ᴛ': 't', 'ᴜ': 'u', 'ᴠ': 'v', 'ᴡ': 'w', 'ʏ': 'y', 'ᴢ': 'z',
};
