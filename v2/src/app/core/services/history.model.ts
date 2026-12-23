import { toNumericValue } from '@shared/utils/numeric';
import { fmtServer } from '@shared/utils/corners';

/** Normalize an opponent label to the short "Era N" house style. Handles a
 * single server ("Era #068" → "Era 68") or a pre-joined list ("Era #051 /
 * #082 / #002" → "Era 51 / Era 82 / Era 2"). Non-server text is left as-is. */
export function normServerLabel(s: string): string {
  if (!s) return s;
  return s
    .split('/')
    .map(part => {
      const t = part.trim();
      return /\d/.test(t) ? fmtServer(t, 'spaced') : t;
    })
    .join(' / ');
}

/** A top-4 roster entry: [tag, power, merits]. */
export type RosterEntry = [string, number, number];

/** Raw legacy event from data/history.json (two shapes merged). */
export interface RawHistoryEvent {
  event: string;
  date: string;
  opp: string;
  result: string; // Win | Loss | TBD | Live
  // 1v1
  ours?: RosterEntry[];
  oppA?: RosterEntry[];
  // multi-server
  multi?: boolean;
  ourRoster?: RosterEntry[];
  oppRosters?: Record<string, RosterEntry[]>;
  placement?: number | null;
  kingdomFinal?: Record<string, string | number>;
  star?: boolean;
  note?: string;
  basis?: string;
  season?: string;
}

/** A side's combined top-4 power + merits. */
export interface SideTotals {
  power: number;
  merits: number;
}

/** Normalized history row the ledger + charts read. */
export interface HistoryEvent {
  type: string; // display name ("Desolate Desert")
  typeSlug: string; // resolved slug ("desolate") or '' if unknown
  kvkTheme: string; // accent theme key
  date: string;
  opp: string;
  result: string;
  placement: number | null;
  star: boolean;
  note?: string;
  multi: boolean;
  ours: SideTotals;
  opp_: SideTotals; // opponent combined (avg across servers for multi)
  oppServers?: { server: string; totals: SideTotals; rank: number | null }[];
  /** Deep-link to a full DB dashboard for this occurrence, when one exists. */
  occurrenceSlug?: string;
  occurrenceDate?: string;
}

/** Canonical full display name per slug — the one place event names live, so
 * History (and anywhere else) label them consistently. */
export const EVENT_DISPLAY_NAME: Record<string, string> = {
  stormlands: 'Stormlands',
  desolate: 'Desolate Desert',
  primordial: 'Primordial Conflict',
  behemoth: 'Behemoth Conquest',
  tme: 'The Mightiest Empire',
  'chaos-rift': 'Chaos Rift',
};

/** Full event name for a slug (falls back to the raw slug, uppercased, when
 * unknown — so a stray type still reads sensibly). */
export function displayName(slug: string): string {
  return EVENT_DISPLAY_NAME[slug] ?? (slug ? slug.toUpperCase() : 'Unknown');
}

/** 4-kingdom (multi-server) event types — the ones with a per-server breakdown
 * worth an expandable row. The rest (TME, Behemoth) are 1v1: a single row, no
 * per-server rank/dropdown. */
const FOUR_KINGDOM = new Set(['stormlands', 'desolate', 'primordial']);
export function isFourKingdom(slug: string): boolean {
  return FOUR_KINGDOM.has(slug);
}

/** Map a legacy event display name → (slug, theme, full name). Handles the
 * "Primordial" / "Primordial Conflict" drift. Unknown → ('', 'generic'). */
export function typeInfo(name: string): { slug: string; theme: string; name: string } {
  const n = name.toLowerCase();
  const of = (slug: string, theme: string) => ({ slug, theme, name: displayName(slug) });
  if (n.includes('storm')) return of('stormlands', 'stormlands');
  if (n.includes('desolate')) return of('desolate', 'desolate');
  if (n.includes('primordial')) return of('primordial', 'primordial');
  if (n.includes('behemoth')) return of('behemoth', 'behemoth');
  if (n === 'tme' || n.includes('mightiest empire')) return of('tme', 'tme');
  return { slug: '', theme: 'generic', name };
}

/** Sum the top-4 power+merits of a roster. */
export function topSum(rows: RosterEntry[] | undefined): SideTotals {
  if (!rows?.length) return { power: 0, merits: 0 };
  return rows.reduce((a, r) => ({ power: a.power + (r[1] || 0), merits: a.merits + (r[2] || 0) }), {
    power: 0,
    merits: 0,
  });
}

/** Merit-to-power ratio as a percentage (0 when power is 0). */
export function mpPct(t: SideTotals): number {
  return t.power > 0 ? (t.merits / t.power) * 100 : 0;
}

/** M:P colour bucket: ≥8 high (combat-active), 4–8 mid, <4 low. */
export function mpClass(pct: number): 'mp-hi' | 'mp-mid' | 'mp-lo' {
  return pct >= 8 ? 'mp-hi' : pct >= 4 ? 'mp-mid' : 'mp-lo';
}

/** Format a raw number as "17.24B". */
export function fmtB(n: number): string {
  return `${(n / 1e9).toFixed(2)}B`;
}

/** Our server's placement for an event:
 *   kingdomFinal rank of "Era 8" → explicit `placement` → Win=1 / Loss=4 → null. */
export function placementOf(e: RawHistoryEvent, ourServer = 'Era 8'): number | null {
  if (e.result === 'Live' || e.result === 'TBD') return null;
  // An explicit v1.0 placement is the SOURCE OF TRUTH — prefer it over anything
  // derived from scores (which can be partial/mis-keyed).
  if (typeof e.placement === 'number') return e.placement;
  if (e.kingdomFinal) {
    // Compare servers by their bare number, so "Era 008"/"E#008"/"Era 8" all
    // match (adapter normalization once wrote leading zeros that broke this).
    const numOf = (s: string) => s.replace(/\D/g, '').replace(/^0+/, '') || s;
    const ours = numOf(ourServer);
    const ranked = Object.entries(e.kingdomFinal)
      .map(([server, pts]) => ({ server, v: toNumericValue(pts).value }))
      .sort((a, b) => (Number.isFinite(b.v) ? b.v : -Infinity) - (Number.isFinite(a.v) ? a.v : -Infinity));
    const idx = ranked.findIndex(r => numOf(r.server) === ours);
    if (idx >= 0) return idx + 1;
  }
  if (e.result === 'Win') return 1;
  if (e.result === 'Loss') return 4;
  return null;
}

/** Normalize a raw legacy event into a HistoryEvent. */
export function normalizeLegacy(e: RawHistoryEvent): HistoryEvent {
  const info = typeInfo(e.event);
  // Multi = a true 4-kingdom type (driven by the event type, NOT by whether an
  // opponent roster happens to exist — a 1v1 TME has one opponent but is not
  // "multi" and gets no per-server dropdown). Unknown legacy types fall back to
  // the old heuristic so stray entries still expand if they carry oppRosters.
  const multi = info.slug ? isFourKingdom(info.slug) : e.multi === true || !!e.oppRosters;
  const ours = topSum(e.ours ?? e.ourRoster);
  let opp_: SideTotals;
  let oppServers: HistoryEvent['oppServers'];
  if (multi && e.oppRosters) {
    const entries = Object.entries(e.oppRosters);
    const kf = e.kingdomFinal ?? {};
    const ranked = Object.entries(kf)
      .map(([s, p]) => ({ s, v: toNumericValue(p).value }))
      .sort((a, b) => (Number.isFinite(b.v) ? b.v : -Infinity) - (Number.isFinite(a.v) ? a.v : -Infinity));
    const rankOf = (server: string): number | null => {
      const i = ranked.findIndex(r => r.s === server);
      return i >= 0 ? i + 1 : null;
    };
    oppServers = entries.map(([server, rows]) => ({
      server: normServerLabel(server),
      totals: topSum(rows),
      rank: rankOf(server),
    }));
    // combined opponent = average across servers (v1.0 collapsed view)
    const n = entries.length || 1;
    opp_ = {
      power: oppServers.reduce((a, s) => a + s.totals.power, 0) / n,
      merits: oppServers.reduce((a, s) => a + s.totals.merits, 0) / n,
    };
  } else if (e.oppRosters) {
    // 1v1 with an opponent roster (e.g. a DB TME/Behemoth): still compute the
    // opponent's top-4 totals for the row, just no per-server breakdown.
    const all = Object.values(e.oppRosters).flat();
    opp_ = topSum(all);
  } else {
    opp_ = topSum(e.oppA);
  }
  return {
    // Full canonical name when we recognise the type; else the raw event label.
    type: info.slug ? info.name : e.event,
    typeSlug: info.slug,
    kvkTheme: info.theme,
    date: e.date,
    opp: normServerLabel(e.opp),
    result: e.result,
    placement: placementOf(e),
    star: e.star === true,
    note: e.note,
    multi,
    ours,
    opp_,
    oppServers,
  };
}

/** Does an event carry enough roster data to chart? */
export function hasFigures(e: HistoryEvent): boolean {
  return e.ours.power > 0 && e.opp_.power > 0;
}
