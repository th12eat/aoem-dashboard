import { describe, expect, it } from 'vitest';
import { signal } from '@angular/core';
import { paginate } from './paginate';

describe('paginate', () => {
  it('slices the current page and reports pageCount', () => {
    const rows = signal(Array.from({ length: 23 }, (_, i) => i));
    const p = paginate(rows, 10);
    expect(p.pageCount()).toBe(3);
    expect(p.paged()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    p.next();
    expect(p.page()).toBe(1);
    expect(p.paged()).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    p.next();
    expect(p.paged()).toEqual([20, 21, 22]);
  });

  it('next/prev clamp at the ends', () => {
    const rows = signal([1, 2, 3]);
    const p = paginate(rows, 10);
    p.prev();
    expect(p.safePage()).toBe(0);
    p.next();
    expect(p.safePage()).toBe(0); // only one page
  });

  it('pageSize 0 = All (one page, everything)', () => {
    const rows = signal([1, 2, 3, 4, 5]);
    const p = paginate(rows, 10);
    p.pageSize.set(0);
    expect(p.pageCount()).toBe(1);
    expect(p.paged()).toEqual([1, 2, 3, 4, 5]);
  });

  it('clamps the page when the row set shrinks under it', () => {
    const rows = signal(Array.from({ length: 30 }, (_, i) => i));
    const p = paginate(rows, 10);
    p.next();
    p.next();
    expect(p.safePage()).toBe(2);
    rows.set([1, 2]); // now only one page
    expect(p.pageCount()).toBe(1);
    expect(p.safePage()).toBe(0); // clamped on read, no stale slice
    expect(p.paged()).toEqual([1, 2]);
  });
});
