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
import { MemberProfileStore, type MemberLite } from '@core/member/member-profile.store';

/**
 * A searchable member dropdown — type to filter the roster (display name → IGN
 * fallback) and pick one; emits the chosen userId. Used by the copilot-invite
 * and transfer forms so you pick a member by name, never a UUID. Optionally
 * excludes a set of userIds (e.g. the current user / already-linked members).
 */
@Component({
  selector: 'app-member-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="mp">
      <input
        class="mp-input"
        type="search"
        [value]="query()"
        (input)="query.set(val($event)); open.set(true)"
        (focus)="open.set(true)"
        (keydown.escape)="open.set(false)"
        [placeholder]="placeholder()"
      />
      @if (open() && filtered().length > 0) {
        <ul class="mp-list">
          @for (m of filtered(); track m.userId) {
            <li><button type="button" class="mp-opt" (click)="pick(m)">{{ m.name }}</button></li>
          }
        </ul>
      }
    </div>
  `,
  styles: [
    `
      .mp { position: relative; }
      .mp-input {
        width: 100%;
        background: var(--bg-input, rgba(0, 0, 0, 0.2));
        border: 1px solid var(--border);
        border-radius: 6px;
        color: var(--text-primary);
        font: inherit;
        padding: 8px 10px;
      }
      .mp-list {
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
      .mp-opt {
        width: 100%;
        text-align: left;
        background: none;
        border: 0;
        color: var(--text-primary);
        font: inherit;
        padding: 6px 8px;
        border-radius: 6px;
        cursor: pointer;
      }
      .mp-opt:hover {
        background: var(--bg-card2);
        color: var(--kvk-accent);
      }
    `,
  ],
})
export class MemberPickerComponent implements OnInit {
  private readonly store = inject(MemberProfileStore);
  private readonly host = inject(ElementRef<HTMLElement>);

  /** Close the list on any click outside this component. */
  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false);
  }

  readonly placeholder = input('Search members…');
  /** userIds to hide from the list (e.g. self, already-linked). */
  readonly exclude = input<readonly string[]>([]);
  readonly picked = output<MemberLite>();

  protected readonly query = signal('');
  protected readonly open = signal(false);
  private readonly members = signal<MemberLite[]>([]);

  protected readonly filtered = computed(() => {
    const q = this.query().trim().toLocaleLowerCase();
    const ex = new Set(this.exclude());
    return this.members()
      .filter(m => !ex.has(m.userId) && (q === '' || m.name.toLocaleLowerCase().includes(q)))
      .slice(0, 25);
  });

  ngOnInit(): void {
    void this.load();
  }

  protected val(e: Event): string {
    return (e.target as HTMLInputElement).value;
  }
  protected pick(m: MemberLite): void {
    this.picked.emit(m);
    this.query.set(m.name);
    this.open.set(false);
  }

  private async load(): Promise<void> {
    try {
      this.members.set(await this.store.listMembers());
    } catch {
      /* non-fatal; picker just stays empty */
    }
  }
}
