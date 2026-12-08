import { describe, it, expect } from 'vitest';
import { formatZodError, compact, parseList, parseIntOrUndef } from './catherine-form.util';
import { EventRecordSchema } from './catherine.schema';

describe('formatZodError', () => {
  it('summarizes zod issues as field.path: message lines', () => {
    const r = EventRecordSchema.safeParse({ id: 'x', guild_id: 'g', name: 'n', scope: 's', schedule: { type: 'once' } });
    expect(r.success).toBe(false);
    const msg = formatZodError(r.error);
    expect(msg).toContain('schedule.datetime');
    expect(msg.startsWith('Validation failed —')).toBe(true);
  });

  it('caps the list and notes how many more issues there are', () => {
    const r = EventRecordSchema.safeParse({});
    expect(r.success).toBe(false);
    const msg = formatZodError(r.error);
    // many missing required fields → should be truncated with "+N more"
    if (r.error && r.error.issues.length > 4) expect(msg).toMatch(/\(\+\d+ more\)/);
  });

  it('passes a plain Error message through unchanged', () => {
    expect(formatZodError(new Error('boom'))).toBe('boom');
  });

  it('falls back for non-error throwables', () => {
    expect(formatZodError('nope', 'fallback msg')).toBe('fallback msg');
  });
});

describe('form util basics', () => {
  it('parseList trims and drops empties across commas/newlines', () => {
    expect(parseList('a, b\n, ,c ')).toEqual(['a', 'b', 'c']);
  });
  it('parseIntOrUndef returns undefined for blank/NaN', () => {
    expect(parseIntOrUndef('')).toBeUndefined();
    expect(parseIntOrUndef('x')).toBeUndefined();
    expect(parseIntOrUndef('7')).toBe(7);
  });
  it('compact drops empty strings/arrays/objects/undefined', () => {
    expect(compact({ a: '', b: [], c: {}, d: undefined, e: 'keep', f: 0 })).toEqual({ e: 'keep', f: 0 });
  });
});
