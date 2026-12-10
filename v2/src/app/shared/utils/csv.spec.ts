import { describe, expect, it } from 'vitest';
import { coerceNumber, parseServerLabel, pick } from './csv';

describe('coerceNumber', () => {
  it('parses commas and k/m/b/t suffixes', () => {
    expect(coerceNumber('278,136,398')).toBe(278136398);
    expect(coerceNumber('1.2B')).toBe(1200000000);
    expect(coerceNumber('450m')).toBe(450000000);
  });
  it('returns null for blanks/dashes', () => {
    expect(coerceNumber('')).toBeNull();
    expect(coerceNumber('—')).toBeNull();
    expect(coerceNumber(null)).toBeNull();
  });
});

describe('pick', () => {
  it('matches headers case/space-insensitively across aliases', () => {
    const row = { 'Power ': '100', Name: 'Tommy' };
    expect(pick(row, ['power'])).toBe('100');
    expect(pick(row, ['ign', 'name'])).toBe('Tommy');
    expect(pick(row, ['merit'])).toBe('');
  });
});

describe('parseServerLabel', () => {
  it('accepts Era / E prefixes with optional # and 1–3 digits', () => {
    for (const s of ['Era #8', 'Era#8', 'E#8', 'Era #008', 'Era #08', 'E8', 'era 8']) {
      expect(parseServerLabel(s)).toBe(8);
    }
    expect(parseServerLabel('Era #38')).toBe(38);
    expect(parseServerLabel('038')).toBe(38);
  });
  it('accepts the bare number forms', () => {
    expect(parseServerLabel('8')).toBe(8);
    expect(parseServerLabel('#8')).toBe(8);
    expect(parseServerLabel('#008')).toBe(8);
  });
  it('rejects 4+ digits, decimals, suffixes, and junk', () => {
    expect(parseServerLabel('Era #0004')).toBeNull();
    expect(parseServerLabel('1.2B')).toBeNull();
    expect(parseServerLabel('8.0')).toBeNull();
    expect(parseServerLabel('450m')).toBeNull();
    expect(parseServerLabel('Kingdom 8')).toBeNull();
    expect(parseServerLabel('')).toBeNull();
    expect(parseServerLabel(null)).toBeNull();
  });
});
