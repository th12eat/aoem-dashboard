import { describe, expect, it } from 'vitest';
import { parseStat } from './stat-input';

describe('parseStat — explicit units override assumptions', () => {
  it('honours B/M/K case-insensitively', () => {
    expect(parseStat('1.2B', 'power')).toBe(1_200_000_000);
    expect(parseStat('442M', 'power')).toBe(442_000_000);
    expect(parseStat('1k', 'merit')).toBe(1_000);
    expect(parseStat('0.001B', 'merit')).toBe(1_000_000); // explicit B on a tiny number
  });
});

describe('parseStat — literal (comma or ≥1000 whole number)', () => {
  it('treats commas as literal', () => {
    expect(parseStat('1,000,000', 'power')).toBe(1_000_000);
    expect(parseStat('278,136,398', 'merit')).toBe(278_136_398);
  });
  it('treats a bare whole number ≥1000 as literal', () => {
    expect(parseStat('1000000', 'power')).toBe(1_000_000);
    expect(parseStat('1000', 'merit')).toBe(1_000); // the thousands case
  });
});

describe('parseStat — power assumptions (no unit)', () => {
  it('1 digit (incl. decimal) = billions', () => {
    expect(parseStat('1', 'power')).toBe(1_000_000_000);
    expect(parseStat('1.2', 'power')).toBe(1_200_000_000);
  });
  it('2–3 digits (incl. decimal) = millions', () => {
    expect(parseStat('442', 'power')).toBe(442_000_000);
    expect(parseStat('100.2', 'power')).toBe(100_200_000);
    expect(parseStat('88', 'power')).toBe(88_000_000);
  });
});

describe('parseStat — merit assumptions (no unit)', () => {
  it('bare value = millions', () => {
    expect(parseStat('100', 'merit')).toBe(100_000_000);
    expect(parseStat('1.2', 'merit')).toBe(1_200_000); // presume millions, not billions
    expect(parseStat('442', 'merit')).toBe(442_000_000);
  });
});

describe('parseStat — blanks / junk', () => {
  it('returns null', () => {
    expect(parseStat('', 'power')).toBeNull();
    expect(parseStat('—', 'merit')).toBeNull();
    expect(parseStat(null, 'power')).toBeNull();
    expect(parseStat('abc', 'power')).toBeNull();
    expect(parseStat('1.2.3', 'power')).toBeNull();
  });
});
