# Shared UI layer

Admin/table pages compose from a small set of **global** primitives so we stop
re-styling buttons/tables/pagers per page. Don't hand-roll these — use the classes.

- **Styles:** `src/styles/_ui.scss` (imported by `src/styles.scss`, so the `ui-*`
  classes are available everywhere — no `styleUrls` needed). Token-based
  (`src/styles/_kvk-tokens.scss`): all color/size comes from the CSS vars.
- **Pager:** `src/app/shared/components/pager/pager.component.ts` (`<app-pager>`)
  + `src/app/shared/utils/paginate.ts` (`paginate()`).

## Classes (`ui-*`)

| Class | Use |
|-------|-----|
| `.ui-btn` + `--sm` `--ghost` `--primary` `--danger` `--ok` `--on` | buttons (also `<a>` / `<label>`) |
| `.ui-input` + `--sm`, `.ui-search` | text / search inputs |
| `.ui-select` | native `<select>` (normalized chevron + dark options) |
| `.ui-table`, `.ui-num`, `.ui-th-sort` | table, right-align numeric cell, sortable header |
| `.ui-card`, `.ui-panel` | card / lighter inset panel |
| `.ui-chip`, `.ui-badge`, `.ui-dot` | solid colored tag / outlined pill / status dot (set color inline) |
| `.ui-msg` + `.ui-msg--err` | success / error flash line |
| `.ui-h3`, `.ui-toolbar`, `.ui-actions`, `.ui-muted` | section heading / toolbar row / button group / muted text |

Semantic colors (status, tier, rank, kind) stay **inline** via `[style.background]`
/ `[style.color]` or `[attr.data-*]` + a tiny page-specific rule — the shared
classes only carry the shape.

## New admin page recipe

```
<header class="kvk-header" data-kvk="generic"> … </header>
<main class="…">
  @if (msg()) { <p class="ui-msg" [class.ui-msg--err]="err()">{{ msg() }}</p> }

  <div class="ui-toolbar">
    <input class="ui-search" … />
    <select class="ui-select" …>…</select>
    <button class="ui-btn ui-btn--sm">…</button>
  </div>

  <table class="ui-table">
    <thead><tr>
      <th class="ui-th-sort" (click)="sortBy('x')">X{{ sortArrow('x') }}</th>
      <th class="ui-num ui-th-sort" …>Power</th>
    </tr></thead>
    <tbody>@for (r of pager.paged(); track r.id) { <tr>…</tr> }</tbody>
  </table>

  <app-pager
    [(page)]="pager.page" [(pageSize)]="pager.pageSize"
    [pageCount]="pager.pageCount()" [total]="rows().length"
    [shown]="pager.paged().length" [sizes]="[10,50,100,0]" />
</main>
```

Component:
```ts
protected readonly pager = paginate(this.rows, 10); // this.rows is a Signal<T[]>
```
`pager.paged()` is the current slice; `page`/`pageSize` are writable signals the
`<app-pager>` two-way binds. Size `0` = "All". Default sizes are `[10,50,100,0]`.

## Reference implementations
`pages/admin/governors/admin-governors.page.ts` (full: search + sort + pager +
inline edit) and `pages/admin/migration/migration-detail.page.ts` (tables + many
buttons, with page-specific visuals kept inline).
