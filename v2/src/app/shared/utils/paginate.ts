import { computed, signal, type Signal, type WritableSignal } from '@angular/core';

/**
 * One implementation of the 10/50/100/All pager logic that admin tables used to
 * hand-roll (pageSize/page/pageCount/paged signals). Pass the rows signal; get
 * back the paged slice + controls. Pair with <app-pager> for the UI.
 * `pageSize() === 0` means "All".
 *
 * Effect-free (safe to call anywhere, no injection context needed): the page is
 * CLAMPED on read, so a stale-high page (after rows/size shrink) still yields the
 * correct slice without a reset effect.
 */
export interface Paginator<T> {
  /** Requested page (0-based); may read beyond range — use `safePage` for display. */
  page: WritableSignal<number>;
  pageSize: WritableSignal<number>;
  pageCount: Signal<number>;
  /** The requested page clamped into [0, pageCount-1]. */
  safePage: Signal<number>;
  paged: Signal<T[]>;
  prev(): void;
  next(): void;
}

export function paginate<T>(rows: Signal<readonly T[]>, defaultSize = 10): Paginator<T> {
  const page = signal(0);
  const pageSize = signal(defaultSize);

  const pageCount = computed(() => {
    const size = pageSize();
    return size <= 0 ? 1 : Math.max(1, Math.ceil(rows().length / size));
  });
  const safePage = computed(() => Math.min(Math.max(0, page()), pageCount() - 1));

  const paged = computed<T[]>(() => {
    const all = rows();
    const size = pageSize();
    if (size <= 0) return [...all];
    const start = safePage() * size;
    return all.slice(start, start + size);
  });

  return {
    page,
    pageSize,
    pageCount,
    safePage,
    paged,
    prev: () => page.set(Math.max(0, safePage() - 1)),
    next: () => page.set(Math.min(pageCount() - 1, safePage() + 1)),
  };
}
