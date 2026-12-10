/**
 * Smart power/merit input parsing for data entry (CSV import + manual edit).
 *
 * People type AoEM stats shorthand and omit the unit: "442" means 442M, "1.2"
 * means 1.2B (power) or 1.2M (merit). An explicit B/M/K suffix ALWAYS overrides
 * the assumption; a comma or a large whole number is taken literally.
 *
 * Rules (no explicit unit):
 *   • A comma, or a whole number ≥ 1000 → LITERAL ("1,000,000" / "1000000" = 1M;
 *     "1000" merit = 1,000 — the thousands case nobody writes as "1K").
 *   • POWER, bare 1 digit (incl. decimal, "1.2") → billions; 2–3 digits
 *     ("100", "100.2") → millions. (Nobody enters "1000" to mean 1B.)
 *   • MERIT, bare value → millions (sub-million is written "1000"/"1,000", caught
 *     by the literal rule above). Billions merit is rare enough that we presume
 *     millions and let an editor make it explicit with "B".
 * Explicit units are limited to B/M/K (no full words); "0.001B" = 1M.
 *
 * FUTURE: these assumptions are a candidate for a super_admin-editable setting;
 * kept hard-coded + centralized here so there's one place to lift them later.
 */
export type StatKind = 'power' | 'merit';

export function parseStat(input: string | null | undefined, kind: StatKind): number | null {
  if (input == null) return null;
  const raw = String(input).trim();
  if (raw === '' || raw === '—' || raw === '-') return null;

  const hadComma = raw.includes(',');
  const cleaned = raw.replace(/[, ]/g, '');

  // Explicit B/M/K suffix — overrides every assumption. ("0.001B" = 1,000,000)
  const unit = /^([0-9]*\.?[0-9]+)([kmb])$/i.exec(cleaned);
  if (unit) {
    const base = Number(unit[1]);
    if (!Number.isFinite(base)) return null;
    const mult: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };
    return Math.round(base * mult[unit[2].toLowerCase()]);
  }

  // Plain number, no unit.
  if (!/^[0-9]*\.?[0-9]+$/.test(cleaned)) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n)) return null;

  const hasDecimal = cleaned.includes('.');
  // Comma present, or a whole number ≥ 1000 → literal value.
  if (hadComma || (!hasDecimal && n >= 1000)) return Math.round(n);

  const intDigits = cleaned.split('.')[0].replace(/^0+(?=\d)/, '').length;

  if (kind === 'power') {
    // 1 digit → billions, 2–3 digits → millions.
    return Math.round(n * (intDigits <= 1 ? 1e9 : 1e6));
  }
  // merit → millions (sub-million is the literal "1000" case handled above).
  return Math.round(n * 1e6);
}
