import { describe, expect, it } from 'vitest';
import { stripLiveOnly } from './strip-live-only';

describe('stripLiveOnly', () => {
  it('drops atkDef spawn screenshots but keeps coord/date/time', () => {
    const doc = {
      atkDef: {
        attack: { coord: '512, 640', date: '2026-10-30', time: '19:00 UTC', screenshot: 'https://x/a.png' },
        defense: { coord: '100, 200', date: '2026-10-31', time: '20:00 UTC', screenshot: 'https://x/d.png' },
      },
    };
    const out = stripLiveOnly(doc);
    expect(out).not.toBe(doc);
    expect(out['atkDef']).toEqual({
      attack: { coord: '512, 640', date: '2026-10-30', time: '19:00 UTC' },
      defense: { coord: '100, 200', date: '2026-10-31', time: '20:00 UTC' },
    });
  });

  it('returns the same reference when there is nothing to strip', () => {
    const doc = { atkDef: { attack: { coord: '1, 2', date: '', time: '' } }, other: 1 };
    expect(stripLiveOnly(doc)).toBe(doc);
  });

  it('is a no-op when there is no atkDef', () => {
    const doc = { kingdomScoreboard: [] };
    expect(stripLiveOnly(doc)).toBe(doc);
  });
});
