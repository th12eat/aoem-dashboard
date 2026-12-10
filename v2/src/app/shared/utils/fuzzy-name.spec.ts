import { describe, expect, it } from 'vitest';
import { editDistance, fuzzyDuplicatePairs, nameSkeleton, pairKey, type NameRow } from './fuzzy-name';

describe('nameSkeleton', () => {
  it('folds case and strips non-alphanumerics', () => {
    expect(nameSkeleton('Player A!')).toBe('playera');
    expect(nameSkeleton('冰scorpio')).toBe('scorpio');
  });
  it('maps styled/superscript glyphs back to ascii', () => {
    expect(nameSkeleton('ᴡᴀʀʀɪᴏʀ')).toBe('warrior');
    expect(nameSkeleton('Tommyᵀ')).toBe('tommyt');
  });
});

describe('editDistance', () => {
  it('computes basic distances', () => {
    expect(editDistance('abc', 'abc')).toBe(0);
    expect(editDistance('abc', 'abd')).toBe(1);
    expect(editDistance('', 'abc')).toBe(3);
  });
});

describe('fuzzyDuplicatePairs', () => {
  const row = (id: string, name: string, serverNumber = 8): NameRow => ({ id, name, serverNumber });

  it('flags same-skeleton glyph variants on the same server', () => {
    const pairs = fuzzyDuplicatePairs([row('1', 'Warrior'), row('2', 'ᴡᴀʀʀɪᴏʀ')]);
    expect(pairs).toHaveLength(1);
    expect(pairs[0].reason).toBe('same-skeleton');
  });

  it('flags a near-miss rename by edit distance', () => {
    const pairs = fuzzyDuplicatePairs([row('1', 'PlayerAy'), row('2', 'PlayerAx')]);
    expect(pairs.some(p => p.reason === 'edit-distance')).toBe(true);
  });

  it('flags a containment (PlayerA vs PlayerA123)', () => {
    const pairs = fuzzyDuplicatePairs([row('1', 'PlayerA'), row('2', 'PlayerA123')]);
    expect(pairs[0].reason).toBe('contains');
  });

  it('does NOT pair across different servers', () => {
    expect(fuzzyDuplicatePairs([row('1', 'Warrior', 8), row('2', 'Warrior', 38)])).toHaveLength(0);
  });

  it('does not flag clearly different names', () => {
    expect(fuzzyDuplicatePairs([row('1', 'Alpha'), row('2', 'Zulu')])).toHaveLength(0);
  });

  it('pairKey is stable regardless of order', () => {
    const a = row('x', 'Foo');
    const b = row('y', 'Foot');
    const [p] = fuzzyDuplicatePairs([a, b]);
    expect(pairKey(p)).toBe('x|y');
  });
});
