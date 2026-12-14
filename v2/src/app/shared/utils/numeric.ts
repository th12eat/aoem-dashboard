import type { NumericValue } from '@shared/models/event-data.model';

/** Parse a #rrggbb hex to [r,g,b], or null. */
function hexRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Blend a base hex toward a target hex by amt (0..1). */
export function mixHex(base: string, target: string, amt: number): string {
  const a = hexRgb(base);
  const b = hexRgb(target);
  if (!a || !b) return base;
  const to = (x: number, y: number) => Math.round(x + (y - x) * amt).toString(16).padStart(2, '0');
  return '#' + to(a[0], b[0]) + to(a[1], b[1]) + to(a[2], b[2]);
}

/** Darken a hex by factor f (0..1) — toward black (1.0 dimHex). */
export function dimHex(hex: string, f: number): string {
  return mixHex(hex, '#000000', 1 - f);
}

/**
 * Derive a spread of n distinct in-family shades from one base colour, so a
 * server's alliances are individually legible on the map. Deterministic by
 * index: base, lighter, palest, darker, … (matches the v1.0 shade families
 * closely enough to tell the four apart).
 */
export function shadeSpread(base: string, n: number): string[] {
  const steps = [
    [0, ''],
    [0.32, '#ffffff'],
    [0.6, '#ffffff'],
    [0.32, '#000000'],
    [0.16, '#ffffff'],
    [0.5, '#000000'],
  ] as const;
  return Array.from({ length: n }, (_, i) => {
    const [amt, target] = steps[i % steps.length];
    return amt && target ? mixHex(base, target, amt) : base;
  });
}

/** Multiplier for a K/M/B/T magnitude suffix (case-insensitive). */
const UNIT_MULT: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, t: 1e12 };

/**
 * Parse a game-display number string into a raw numeric value, accepting every
 * format a human might paste: bare digits ("300100000"), grouped
 * ("300,100,000"), or shorthand with a magnitude suffix ("300.1M", "0.3B",
 * "35B", "~32B", "2.5 K"). Returns NaN for placeholders ("—", "TBD", "").
 */
export function parseGameNumber(input: unknown): number {
  if (typeof input === 'number') return input;
  if (typeof input !== 'string') return NaN;
  // drop commas, spaces, and a leading approx marker (~ / ≈)
  const s = input.trim().replace(/[,\s]/g, '').replace(/^[~≈]/, '');
  if (!s) return NaN;
  const m = s.match(/^(-?\d+(?:\.\d+)?)([kmbtKMBT])?$/);
  if (!m) return NaN;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return NaN;
  return m[2] ? n * UNIT_MULT[m[2].toLowerCase()] : n;
}

/**
 * Parse a game-display number into a {@link NumericValue}.
 *
 * The 1.0 data mixes raw numbers (50200000000) and human strings
 * ("50,200,000,000", "21,613,610,877", "—"), plus admin-pasted shorthand
 * ("300.1M", "0.3B"). We derive a sortable, suffix-aware `value` and a COMPACT
 * `display` ("1.4B") regardless of how the source was written, so a flat
 * "1,400,000,000" and a "1.4B" render identically. Non-numeric placeholders
 * like "—"/"TBD" yield value NaN (sorts last) and keep their original text.
 */
export function toNumericValue(input: unknown): NumericValue {
  if (typeof input === 'number') {
    return { value: input, display: formatCompact(input) };
  }
  if (typeof input === 'string') {
    const raw = input.trim();
    const value = parseGameNumber(raw);
    return { value, display: Number.isFinite(value) ? formatCompact(value) : raw || '—' };
  }
  return { value: NaN, display: '—' };
}

/**
 * Normalise any human-entered game figure to a chosen DISPLAY UNIT (the amount
 * one unit represents in raw points — 1e6 for "millions", 1e9 for "billions").
 * This is the one shared rule every points editor uses, so the accepted formats
 * are identical across KvK editors:
 *   • bare value already in the unit  — "300.15"        → 300.15
 *   • magnitude shorthand (absolute)  — "300.15M"/"1.2B" → scaled into the unit
 *   • grouped full raw number         — "300,150,000"   → scaled into the unit
 *   • bare full raw number            — "300150000"     → scaled into the unit
 * A magnitude suffix is always absolute (÷unit). With no suffix, a value ≥ 1e5
 * is treated as a full raw number (÷unit) while a smaller one is taken as already
 * in the unit — the two ranges never overlap for real figures (a value entered
 * "in units" is tiny, a raw point count is ≥ 1e6). NaN for blanks/placeholders. */
export function parseToUnit(input: unknown, unit: number): number {
  if (typeof input === 'number') return Number.isFinite(input) ? (input >= 1e5 ? input / unit : input) : NaN;
  if (typeof input !== 'string') return NaN;
  const s = input.trim().replace(/[,\s]/g, '').replace(/^[~≈]/, '');
  if (!s) return NaN;
  const m = s.match(/^(-?\d+(?:\.\d+)?)([kmbtKMBT])?$/);
  if (!m) return NaN;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return NaN;
  if (m[2]) return (n * UNIT_MULT[m[2].toLowerCase()]) / unit;
  return n >= 1e5 ? n / unit : n;
}

/** {@link parseToUnit} fixed to the "value in millions" unit (Server Depth). */
export function parseToMillions(input: unknown): number {
  return parseToUnit(input, 1e6);
}

/** {@link parseToUnit} fixed to the "value in billions" unit (prep stage points,
 * Behemoth score — anything stored/displayed in billions). */
export function parseToBillions(input: unknown): number {
  return parseToUnit(input, 1e9);
}

/** Display a "value in millions" figure as "###.##M" (≤2 decimals, trailing
 * zeros dropped): 487 → "487M", 300.15 → "300.15M", 300.1 → "300.1M". NaN → "—". */
export function formatMillions(valueInMillions: number): string {
  if (!Number.isFinite(valueInMillions)) return '—';
  return `${Number(valueInMillions.toFixed(2))}M`;
}

/**
 * Compact display for a raw number: 50_200_000_000 → "50.2B".
 * Used when the source gave us a bare number and we need a display string.
 */
export function formatCompact(n: number): string {
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  const units: [number, string][] = [
    [1e12, 'T'],
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ];
  for (const [factor, suffix] of units) {
    if (abs >= factor) {
      const scaled = n / factor;
      // one decimal, but drop a trailing .0
      const s = scaled.toFixed(1).replace(/\.0$/, '');
      return `${s}${suffix}`;
    }
  }
  return String(n);
}

/**
 * Roster-table shorthand (1.0 `rfmt`): billions with TWO decimals ("26.19B"),
 * millions with ONE ("246.4M"), smaller values as-is. Keeps scouting cells
 * compact so rows don't run over. NaN → "—".
 */
export function formatRoster(n: number): string {
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  return String(Math.round(n));
}
