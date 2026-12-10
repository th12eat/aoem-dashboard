import Papa from 'papaparse';

/**
 * Small CSV helpers for the admin import flows (Migration Recruitment + Governor
 * DB). Google Sheets / Excel both export a plain header-row CSV in one click, so
 * CSV is the single supported format. papaparse is only pulled into the lazy
 * admin chunks that import this file.
 */

/** Parse a CSV File into header-keyed string rows (header row required). */
export function parseCsv(file: File): Promise<Record<string, string>[]> {
  return new Promise((resolve, reject) => {
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: h => h.trim(),
      complete: result => resolve(result.data ?? []),
      error: (err: Error) => reject(err),
    });
  });
}

/**
 * Pick the first present value among a set of candidate header names from a row,
 * case/space-insensitively. Lets imports tolerate `Power`/`power`/`POWER`, etc.
 */
export function pick(row: Record<string, string>, candidates: readonly string[]): string {
  const norm = (s: string) => s.trim().toLocaleLowerCase();
  const map = new Map<string, string>();
  for (const [k, v] of Object.entries(row)) map.set(norm(k), v);
  for (const c of candidates) {
    const v = map.get(norm(c));
    if (v != null && String(v).trim() !== '') return String(v).trim();
  }
  return '';
}

/**
 * Coerce a free-text numeric cell to an integer: strips commas/spaces and
 * resolves k/m/b/t suffixes ("1.2B" → 1200000000, "278,136,398" → 278136398).
 * Mirrors the comma-string handling the event-data normalizer already relies on.
 * Returns null for blank/unparseable input.
 */
export function coerceNumber(input: string | null | undefined): number | null {
  if (input == null) return null;
  const raw = String(input).trim();
  if (raw === '' || raw === '—' || raw === '-') return null;
  const cleaned = raw.replace(/[, ]/g, '').toLocaleLowerCase();
  const m = /^([0-9]*\.?[0-9]+)([kmbt])?$/.exec(cleaned);
  if (!m) {
    const n = Number(cleaned);
    return Number.isFinite(n) ? Math.round(n) : null;
  }
  const base = Number(m[1]);
  if (!Number.isFinite(base)) return null;
  const mult: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 };
  const factor = m[2] ? mult[m[2]] : 1;
  return Math.round(base * factor);
}

/**
 * Parse a SERVER label into its number. Accepts the Era-server spellings only:
 * an optional `Era`/`E` prefix, optional space, an optional literal `#`, then
 * 1–3 digits (leading zeros allowed). So "Era #8", "Era #008", "E#8", "#008",
 * "8", "008" all → 8. Rejects anything else — no decimals, no k/m/b suffix, no
 * 4+ digit numbers ("Era #0004"), and no Kingdom/Empire-style labels (we never
 * take transfers from those). Returns null when it doesn't match.
 */
export function parseServerLabel(input: string | null | undefined): number | null {
  if (input == null) return null;
  const raw = String(input).trim();
  if (raw === '') return null;
  const m = /^(?:era|e)?\s*#?(\d{1,3})$/i.exec(raw);
  return m ? Number(m[1]) : null;
}
