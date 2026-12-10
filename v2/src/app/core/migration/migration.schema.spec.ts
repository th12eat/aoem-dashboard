import { describe, expect, it } from 'vitest';
import { orderedTiers, tierForPower, type Tier } from './migration.schema';

const TIERS: Tier[] = [
  { key: 'vanguard', label: 'Vanguard', color: '#a855f7', ceiling: 150_000_000, slots: 8 },
  { key: 'elite', label: 'Elite', color: '#22c55e', ceiling: 250_000_000, slots: 8 },
  { key: 'master', label: 'Master', color: '#5b8def', ceiling: 350_000_000, slots: 6 },
  { key: 'mythic', label: 'Mythic', color: '#ef4444', ceiling: null, slots: 2 },
];

describe('orderedTiers', () => {
  it('sorts ascending by ceiling with ∞ (null) last regardless of input order', () => {
    const shuffled = [TIERS[3], TIERS[1], TIERS[0], TIERS[2]];
    expect(orderedTiers(shuffled).map(t => t.key)).toEqual(['vanguard', 'elite', 'master', 'mythic']);
  });
});

describe('tierForPower', () => {
  it('places a power in the first tier whose ceiling it does not exceed', () => {
    expect(tierForPower(100_000_000, TIERS)).toBe('vanguard');
    expect(tierForPower(150_000_000, TIERS)).toBe('vanguard'); // boundary = inclusive ceiling
    expect(tierForPower(150_000_001, TIERS)).toBe('elite');
    expect(tierForPower(300_000_000, TIERS)).toBe('master');
  });
  it('puts anything above the last finite ceiling in the ∞ tier', () => {
    expect(tierForPower(900_000_000, TIERS)).toBe('mythic');
  });
  it('returns null for missing power or no tiers', () => {
    expect(tierForPower(null, TIERS)).toBeNull();
    expect(tierForPower(100, [])).toBeNull();
  });
});
