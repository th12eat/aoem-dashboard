import { describe, it, expect } from 'vitest';
import { toNumericValue, formatCompact, parseGameNumber, parseToMillions, parseToBillions, formatMillions } from './numeric';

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
  it('parses a grouped display string and compacts its display', () => {
    const r = toNumericValue('50,200,000,000');
    expect(r.value).toBe(50200000000);
    expect(r.display).toBe('50.2B'); // flat input renders compact
  });

  it('is idempotent for already-compact shorthand', () => {
    expect(toNumericValue('1.4B').display).toBe('1.4B');
    expect(toNumericValue('1,400,000,000').display).toBe('1.4B');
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

describe('parseToMillions', () => {
  it('accepts every format and normalises to a value-in-millions', () => {
    // 300.15M expressed four ways → all 300.15
    expect(parseToMillions('300.15')).toBeCloseTo(300.15); // already millions
    expect(parseToMillions('300.15M')).toBeCloseTo(300.15); // shorthand
    expect(parseToMillions('300,150,000')).toBeCloseTo(300.15); // grouped full
    expect(parseToMillions('300150000')).toBeCloseTo(300.15); // bare full
    // whole-number millions round-trip cleanly
    expect(parseToMillions('487')).toBe(487);
    expect(parseToMillions('487M')).toBe(487);
    expect(parseToMillions('487,000,000')).toBe(487);
    expect(parseToMillions('487000000')).toBe(487);
    // billions shorthand → thousands of millions
    expect(parseToMillions('1.2B')).toBeCloseTo(1200);
    // raw number input (≥1e5 → full number; small → already millions)
    expect(parseToMillions(487000000)).toBe(487);
    expect(parseToMillions(487)).toBe(487);
  });
  it('returns NaN for blanks / junk', () => {
    expect(Number.isNaN(parseToMillions(''))).toBe(true);
    expect(Number.isNaN(parseToMillions('—'))).toBe(true);
    expect(Number.isNaN(parseToMillions('TBD'))).toBe(true);
  });
});

describe('parseToBillions', () => {
  it('accepts full digits and K/M/B shorthand → value-in-billions', () => {
    // 3.98B expressed several ways → 3.98
    expect(parseToBillions('3.98')).toBeCloseTo(3.98); // already billions
    expect(parseToBillions('3.98B')).toBeCloseTo(3.98); // shorthand
    expect(parseToBillions('3,980,000,000')).toBeCloseTo(3.98); // grouped full
    expect(parseToBillions('3980000000')).toBeCloseTo(3.98); // bare full
    // M shorthand scales down into billions
    expect(parseToBillions('500M')).toBeCloseTo(0.5);
    // raw number input
    expect(parseToBillions(3980000000)).toBeCloseTo(3.98);
    expect(parseToBillions(3.98)).toBeCloseTo(3.98);
  });
  it('returns NaN for blanks / junk', () => {
    expect(Number.isNaN(parseToBillions(''))).toBe(true);
    expect(Number.isNaN(parseToBillions('TBD'))).toBe(true);
  });
});

describe('formatMillions', () => {
  it('renders a value-in-millions as ###.##M, trimming trailing zeros', () => {
    expect(formatMillions(487)).toBe('487M');
    expect(formatMillions(300.15)).toBe('300.15M');
    expect(formatMillions(300.1)).toBe('300.1M');
    expect(formatMillions(300)).toBe('300M');
  });
  it('returns a dash for non-finite input', () => {
    expect(formatMillions(NaN)).toBe('—');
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
