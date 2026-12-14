import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';

/**
 * Shared table pager — renders "N–M of T · ‹Prev Page x/y Next› · Show [sizes]".
 * Pair with the paginate() helper: bind its page/pageSize signals here via
 * [(page)] / [(pageSize)] and pass total + pageCount + the shown count. Size 0
 * means "All". Replaces the pager markup + signal block copy-pasted across pages.
 */
@Component({
  selector: 'app-pager',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ui-pager">
      <span class="ui-pager__count">
        @if (pageSize() > 0 && total() > 0) {
          {{ page() * pageSize() + 1 }}–{{ page() * pageSize() + shown() }} of {{ total() }}
        } @else {
          {{ total() }} of {{ total() }}
        }
      </span>
      @if (pageSize() > 0 && pageCount() > 1) {
        <button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" (click)="prev()" [disabled]="page() === 0">‹ Prev</button>
        <span class="ui-pager__pos">Page {{ page() + 1 }} / {{ pageCount() }}</span>
        <button type="button" class="ui-btn ui-btn--sm ui-btn--ghost" (click)="next()" [disabled]="page() >= pageCount() - 1">Next ›</button>
      }
      <label class="ui-pager__size">
        Show
        <select class="ui-select" [value]="pageSize()" (change)="pickSize($event)">
          @for (s of sizes(); track s) {
            <option [value]="s">{{ s === 0 ? 'All' : s }}</option>
          }
        </select>
      </label>
    </div>
  `,
  styles: [
    `
      :host { display: block; }
      .ui-pager__size select { margin-left: 4px; }
    `,
  ],
})
export class PagerComponent {
  /** Two-way bound to the paginate() signals. */
  readonly page = model.required<number>();
  readonly pageSize = model.required<number>();
  /** Derived from paginate(); passed in so this component stays dumb. */
  readonly pageCount = input.required<number>();
  /** Total row count (pre-paging) + how many are shown on this page. */
  readonly total = input.required<number>();
  readonly shown = input.required<number>();
  /** Selectable page sizes (0 = All). */
  readonly sizes = input<readonly number[]>([10, 50, 100, 0]);

  protected prev(): void {
    this.page.set(Math.max(0, this.page() - 1));
  }
  protected next(): void {
    this.page.set(Math.min(this.pageCount() - 1, this.page() + 1));
  }
  protected pickSize(e: Event): void {
    this.pageSize.set(+(e.target as HTMLSelectElement).value);
    this.page.set(0);
  }
}
