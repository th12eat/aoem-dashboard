import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  HostListener,
  inject,
  input,
  OnInit,
  output,
  signal,
} from '@angular/core';
import { MemberProfileStore, type AdminAccountRow } from '@core/member/member-profile.store';

/**
 * A searchable dropdown over ALL accounts (including orphans) — type to filter by
 * in-game name or owner name and pick one; emits the chosen account. Used by the
 * admin Members tool for the no-handshake copilot/transfer source picker, so an
 * orphaned account can be the source. Orphans are tagged. Mirrors member-picker
 * (close-on-outside-click + Escape).
 */
@Component({
  selector: 'app-account-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ap">
      <input
        class="ap-input"
        type="search"
        [value]="query()"
        (input)="query.set(val($event)); open.set(true)"
        (focus)="open.set(true)"
        (keydown.escape)="open.set(false)"
        [placeholder]="placeholder()"
      />
      @if (open() && filtered().length > 0) {
        <ul class="ap-list">
          @for (a of filtered(); track a.id) {
            <li>
              <button type="button" class="ap-opt" (click)="pick(a)">
                <span class="ap-ign">{{ a.inGameName ?? '(unnamed)' }}</span>
                @if (a.orphaned) {
                  <span class="ap-orphan">· orphan</span>
                } @else {
                  <span class="ap-owner">· {{ a.ownerName ?? 'unknown' }}</span>
                }
              </button>
            </li>
          }
        </ul>
      }
    </div>
  `,
  styles: [
    `
      .ap { position: relative; }
      .ap-input {
        width: 100%;
        background: var(--bg-input, rgba(0, 0, 0, 0.2));
        border: 1px solid var(--border);
        border-radius: 6px;
        color: var(--text-primary);
        font: inherit;
        padding: 8px 10px;
      }
      .ap-list {
        position: absolute;
        z-index: 5;
        left: 0;
        right: 0;
        margin: 2px 0 0;
        padding: 4px;
        list-style: none;
        max-height: 220px;
        overflow: auto;
        background: var(--bg-card);
        border: 1px solid var(--border);
        border-radius: 8px;
      }
      .ap-opt {
        width: 100%;
        text-align: left;
        background: none;
        border: 0;
        color: var(--text-primary);
        font: inherit;
        padding: 6px 8px;
        border-radius: 6px;
        cursor: pointer;
        display: flex;
        gap: 6px;
        align-items: baseline;
      }
      .ap-opt:hover {
        background: var(--bg-card2);
        color: var(--kvk-accent);
      }
      .ap-owner {
        font-size: var(--fs-label);
        color: var(--text-muted);
      }
      .ap-orphan {
        font-size: var(--fs-label);
        color: var(--kvk-accent);
      }
    `,
  ],
})
export class AccountPickerComponent implements OnInit {
  private readonly store = inject(MemberProfileStore);
  private readonly host = inject(ElementRef<HTMLElement>);

  /** Close the list on any click outside this component. */
  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false);
  }

  readonly placeholder = input('Search accounts…');
  /** When true, only orphaned accounts are shown (orphan lookup). */
  readonly orphansOnly = input(false);
  /** accountIds to hide from the list. */
  readonly exclude = input<readonly string[]>([]);
  readonly picked = output<AdminAccountRow>();

  protected readonly query = signal('');
  protected readonly open = signal(false);
  private readonly accounts = signal<AdminAccountRow[]>([]);

  protected readonly filtered = computed(() => {
    const q = this.query().trim().toLocaleLowerCase();
    const ex = new Set(this.exclude());
    const orphansOnly = this.orphansOnly();
    return this.accounts()
      .filter(a => !ex.has(a.id))
      .filter(a => !orphansOnly || a.orphaned)
      .filter(a => {
        if (q === '') return true;
        return (
          (a.inGameName ?? '').toLocaleLowerCase().includes(q) ||
          (a.ownerName ?? '').toLocaleLowerCase().includes(q)
        );
      })
      .slice(0, 25);
  });

  ngOnInit(): void {
    void this.load();
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }
  protected pick(a: AdminAccountRow): void {
    this.picked.emit(a);
    this.query.set(`${a.inGameName ?? '(unnamed)'}${a.orphaned ? ' · orphan' : ' · ' + (a.ownerName ?? 'unknown')}`);
    this.open.set(false);
  }

  private async load(): Promise<void> {
    try {
      this.accounts.set(await this.store.listAllAccountsForAdmin());
    } catch {
      /* non-fatal; picker just stays empty */
    }
  }
}
