/**
 * Small serialization helpers shared by the Catherine editor forms. The forms
 * hold flat/array-of-entry "draft" shapes that are easy to bind to native inputs,
 * then convert to the record/tuple shapes the zod schemas expect on save. These
 * helpers do the list⇄text and entries⇄record conversions.
 */

import { ZodError } from 'zod';

/**
 * Turn a thrown save error into a human-readable message. A ZodError's raw
 * `.message` is a JSON dump; instead we surface up to the first few issues as
 * `field.path: message` lines so a bad form says
 * `schedule.datetime: Invalid input: expected string…` rather than the dump.
 * Non-zod errors pass through their message unchanged.
 */
export function formatZodError(e: unknown, fallback = 'Save failed.'): string {
  if (e instanceof ZodError) {
    const lines = e.issues.slice(0, 4).map(i => {
      const path = i.path.map(p => String(p)).join('.');
      return path ? `${path}: ${i.message}` : i.message;
    });
    const more = e.issues.length > 4 ? ` (+${e.issues.length - 4} more)` : '';
    return `Validation failed — ${lines.join('; ')}${more}`;
  }
  return e instanceof Error ? e.message : fallback;
}

/** Split a comma/newline-separated field into trimmed, non-empty tokens. */
export function parseList(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map(s => s.trim())
    .filter(s => s.length > 0);
}

/** Join a string array back to a comma-separated field for display. */
export function joinList(items: readonly string[] | undefined): string {
  return (items ?? []).join(', ');
}

/** Join a string array to a newline-separated textarea value. */
export function joinLines(items: readonly string[] | undefined): string {
  return (items ?? []).join('\n');
}

/** A single editable key/value row (used for the simple record fields). */
export interface KvEntry {
  key: string;
  value: string;
}

/** record<string,string> → editable entries (stable iteration order). */
export function recordToEntries(rec: Record<string, string> | undefined): KvEntry[] {
  return Object.entries(rec ?? {}).map(([key, value]) => ({ key, value: String(value) }));
}

/** editable entries → record<string,string>, dropping blank keys. */
export function entriesToRecord(entries: readonly KvEntry[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of entries) {
    const key = e.key.trim();
    if (key) out[key] = e.value.trim();
  }
  return out;
}

/** Parse an integer field; returns undefined for blank/NaN so optional ints
 * can be omitted rather than written as 0. */
export function parseIntOrUndef(text: string): number | undefined {
  const t = text.trim();
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? Math.trunc(n) : undefined;
}

/** Drop undefined/empty-string/empty-array/empty-object values from an object so
 * we persist a tidy doc (no `"x": ""` noise) that still validates as optional. */
export function compact<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    if (typeof v === 'string' && v.trim() === '') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    if (typeof v === 'object' && !Array.isArray(v) && Object.keys(v as object).length === 0) continue;
    out[k] = v;
  }
  return out as Partial<T>;
}
