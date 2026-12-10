import { ChangeDetectionStrategy, Component, ElementRef, HostListener, inject, input, signal } from '@angular/core';

/** One importable column's spec — drives both the info popover and the template. */
export interface ImportColumn {
  /** Canonical header written into the downloaded template. */
  key: string;
  label?: string;
  required?: boolean;
  /** Other header spellings the importer also accepts. */
  aliases?: readonly string[];
  /** Example cell value (also used to build the template's sample row). */
  example?: string;
  /** One-line guidance (allowed values, format, etc.). */
  help?: string;
}

/**
 * A small "ℹ" affordance for CSV import flows. Hover OR click opens a popover
 * documenting the accepted columns (canonical name, required?, aliases, format);
 * a "Download template" button generates a CSV with the canonical headers + one
 * example row so the user always has a correct starting point. Reusable across
 * every importer (Migration, Governors, and future ones).
 */
@Component({
  selector: 'app-import-info',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="ii" (mouseenter)="open.set(true)" (mouseleave)="open.set(false)">
      <button type="button" class="ii-btn" (click)="toggle()" [attr.aria-expanded]="open()" aria-label="Import format help">i</button>
      @if (open()) {
        <div class="ii-pop" (mouseenter)="open.set(true)">
          <div class="ii-head">
            <strong>{{ title() }} — CSV columns</strong>
            <button type="button" class="ii-dl" (click)="download()">⬇ Template</button>
          </div>
          <p class="ii-sub">Headers match case/space-insensitively. Only required columns must be present.</p>
          <table class="ii-tbl">
            <thead><tr><th>Column</th><th></th><th>Also accepts</th><th>Notes</th></tr></thead>
            <tbody>
              @for (c of columns(); track c.key) {
                <tr>
                  <td class="ii-key">{{ c.key }}</td>
                  <td>@if (c.required) { <span class="ii-req">required</span> } @else { <span class="ii-opt">optional</span> }</td>
                  <td class="ii-alias">{{ (c.aliases || []).join(', ') || '—' }}</td>
                  <td class="ii-help">{{ c.help || '' }}{{ c.example ? (c.help ? ' · e.g. ' : 'e.g. ') + c.example : '' }}</td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </span>
  `,
  styles: [
    `
      .ii { position: relative; display: inline-flex; }
      .ii-btn {
        cursor: pointer; width: 18px; height: 18px; line-height: 1; padding: 0;
        border-radius: 999px; border: 1px solid var(--border); background: var(--bg-card2);
        color: var(--text-muted); font-style: italic; font-weight: 700; font-size: 12px;
      }
      .ii-btn:hover { color: var(--kvk-accent); border-color: var(--kvk-accent); }
      .ii-pop {
        position: absolute; z-index: 20; top: 24px; left: 0; width: min(520px, 86vw);
        background: var(--bg-card); border: 1px solid var(--border); border-radius: 10px;
        padding: 10px 12px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      }
      .ii-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
      .ii-dl {
        cursor: pointer; border: 1px solid var(--kvk-accent); border-radius: 6px;
        background: transparent; color: var(--kvk-accent); font: inherit; font-size: var(--fs-label); padding: 3px 9px;
      }
      .ii-sub { color: var(--text-muted); font-size: var(--fs-micro); margin: 4px 0 8px; }
      .ii-tbl { width: 100%; border-collapse: collapse; font-size: var(--fs-label); }
      .ii-tbl th { text-align: left; font-size: var(--fs-micro); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); padding: 3px 6px; border-bottom: 1px solid var(--border); }
      .ii-tbl td { padding: 3px 6px; border-bottom: 1px solid var(--border); vertical-align: top; }
      .ii-key { font-family: var(--font-mono, monospace); color: var(--text-primary); }
      .ii-req { color: #f5b942; font-size: var(--fs-micro); text-transform: uppercase; letter-spacing: 0.04em; }
      .ii-opt { color: var(--text-muted); font-size: var(--fs-micro); text-transform: uppercase; letter-spacing: 0.04em; }
      .ii-alias { color: var(--text-muted); font-family: var(--font-mono, monospace); }
      .ii-help { color: var(--text-secondary); }
    `,
  ],
})
export class ImportInfoComponent {
  private readonly host = inject(ElementRef<HTMLElement>);

  readonly title = input('Import');
  readonly columns = input.required<readonly ImportColumn[]>();
  /** Base filename for the downloaded template (no extension). */
  readonly templateName = input('import-template');

  protected readonly open = signal(false);

  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false);
  }

  protected toggle(): void {
    this.open.update(v => !v);
  }

  /** Build + download a CSV: canonical headers + one example row. */
  protected download(): void {
    if (typeof document === 'undefined') return;
    const cols = this.columns();
    const header = cols.map(c => c.key).join(',');
    const sample = cols.map(c => csvCell(c.example ?? '')).join(',');
    const blob = new Blob([`${header}\n${sample}\n`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${this.templateName()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
}

/** Quote a CSV cell if it contains a comma/quote/newline. */
function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
