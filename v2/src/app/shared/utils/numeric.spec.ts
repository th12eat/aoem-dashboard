import { describe, it, expect } from 'vitest';
import { toNumericValue, formatCompact, parseGameNumber } from './numeric';

describe('parseGameNumber', () => {
  it('parses every human format to an absolute number', () => {
    expect(parseGameNumber('300100000')).toBe(300100000);
    expect(parseGameNumber('300,100,000')).toBe(300100000);
    expect(parseGameNumber('300.1M')).toBeCloseTo(300100000);
    expect(parseGameNumber('0.3B')).toBeCloseTo(300000000);
    expect(parseGameNumber('35B')).toBe(35000000000);
    expect(parseGameNumber('63.9B')).toBeCloseTo(63900000000);
    expect(parseGameNumber('2.5K')).toBe(2500);
    expect(parseGameNumber('~32B')).toBe(32000000000);
    expect(parseGameNumber(42)).toBe(42);
  });
  it('returns NaN for placeholders / junk', () => {
    expect(Number.isNaN(parseGameNumber('—'))).toBe(true);
    expect(Number.isNaN(parseGameNumber('TBD'))).toBe(true);
    expect(Number.isNaN(parseGameNumber(''))).toBe(true);
  });
});

describe('toNumericValue', () => {
  it('parses a grouped display string, preserving the original text', () => {
    const r = toNumericValue('50,200,000,000');
    expect(r.value).toBe(50200000000);
    expect(r.display).toBe('50,200,000,000');
  });

  it('parses shorthand with a magnitude suffix', () => {
    expect(toNumericValue('300.1M').value).toBeCloseTo(300100000);
    expect(toNumericValue('0.3B').value).toBeCloseTo(300000000);
  });

  it('passes a raw number through and derives a compact display', () => {
    const r = toNumericValue(76600000000);
    expect(r.value).toBe(76600000000);
    expect(r.display).toBe('76.6B');
  });

  it('treats the em-dash placeholder as NaN but keeps the dash for display', () => {
    const r = toNumericValue('—');
    expect(Number.isNaN(r.value)).toBe(true);
    expect(r.display).toBe('—');
  });

  it('handles null/undefined/objects gracefully', () => {
    expect(Number.isNaN(toNumericValue(null).value)).toBe(true);
    expect(toNumericValue(undefined).display).toBe('—');
    expect(Number.isNaN(toNumericValue({}).value)).toBe(true);
  });
});

describe('formatCompact', () => {
  it('scales into T/B/M/K with one decimal, dropping trailing .0', () => {
    expect(formatCompact(50200000000)).toBe('50.2B');
    expect(formatCompact(1000000000)).toBe('1B');
    expect(formatCompact(1500000)).toBe('1.5M');
    expect(formatCompact(2500)).toBe('2.5K');
    expect(formatCompact(999)).toBe('999');
  });

  it('returns a dash for non-finite input', () => {
    expect(formatCompact(NaN)).toBe('—');
  });
});
