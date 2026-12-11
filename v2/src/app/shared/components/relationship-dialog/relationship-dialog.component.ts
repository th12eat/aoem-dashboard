import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { DashboardAuthService } from '@core/services/dashboard-auth.service';
import { MemberProfileStore, type MemberLite } from '@core/member/member-profile.store';
import { type Account } from '@core/member/member-profile.schema';
import { MemberPickerComponent } from '@shared/components/member-picker/member-picker.component';

/** What the dialog emits once the member confirms a copilot/gift request. */
export interface RelationshipSubmit {
  accountId: string;
  kind: 'copilot' | 'gift';
  /** true = "I want to…" (caller gains the role); false = "I want you to…". */
  callerIsBeneficiary: boolean;
  /** The other party B (the counterparty who accepts/declines). */
  otherUserId: string;
}

/**
 * The one small dialog behind the Copilot + Transfer pills. A = the signed-in
 * caller, B = the other member. Flow: pick a DIRECTION ("I want to…" vs "I want
 * you to…") then an ACCOUNT from whichever side currently owns it, confirm. When
 * `fixedOther` is set (viewing B's profile) B is fixed; otherwise a member-picker
 * chooses B (own-profile / general use). Emits a RelationshipSubmit; the parent
 * calls the store. No bespoke swap — a swap is just two of these.
 */
@Component({
  selector: 'app-relationship-dialog',
  imports: [MemberPickerComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="rd">
      <div class="rd-head">
        <strong class="rd-title">{{ kind() === 'copilot' ? 'Co-pilot' : 'Transfer ownership' }}</strong>
        <button type="button" class="rd-x" (click)="cancelled.emit()" aria-label="Close">×</button>
      </div>

      <!-- Who is B (only when not fixed to a viewed profile) -->
      @if (!fixedOther()) {
        <div class="rd-field">
          <span>With which member?</span>
          <app-member-picker placeholder="Search members…" [exclude]="selfExclude()" (picked)="pickOther($event)" />
        </div>
      }

      @if (otherId()) {
        <!-- Direction -->
        <div class="rd-dir">
          <label class="rd-radio">
            <input type="radio" name="dir" [checked]="iAm()" (change)="setIAm(true)" />
            <span>{{ verbIWant() }}</span>
          </label>
          <label class="rd-radio">
            <input type="radio" name="dir" [checked]="!iAm()" (change)="setIAm(false)" />
            <span>{{ verbYouTo() }}</span>
          </label>
        </div>

        <!-- Account from the owning side -->
        <div class="rd-field">
          <span>{{ iAm() ? otherName() + '’s account' : 'Your account' }}</span>
          @if (accounts().length === 0) {
            <p class="rd-note">{{ loadingAccts() ? 'Loading…' : 'No eligible accounts.' }}</p>
          } @else {
            <select [value]="accountId()" (change)="accountId.set(val($event))">
              <option value="">— choose an account</option>
              @for (a of accounts(); track a.id) {
                <option [value]="a.id">{{ a.in_game_name || '(unnamed)' }} · #{{ pad(a.server_number) }}</option>
              }
            </select>
          }
        </div>

        <p class="rd-warn">{{ warning() }}</p>
        <div class="rd-actions">
          <button type="button" class="rd-btn primary" (click)="submit()" [disabled]="!accountId() || busy()">
            {{ busy() ? 'Sending…' : 'Send request' }}
          </button>
          <button type="button" class="rd-btn ghost" (click)="cancelled.emit()">Cancel</button>
        </div>
      }
    </div>
  `,
  styles: [
    `
      .rd {
        border: 1px solid var(--border);
        border-radius: 10px;
        background: var(--bg-card2);
        padding: 12px 14px;
        margin-top: 8px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .rd-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .rd-title {
        color: var(--kvk-accent);
      }
      .rd-x {
        background: none;
        border: 0;
        color: var(--text-muted);
        font-size: 18px;
        line-height: 1;
        cursor: pointer;
      }
      .rd-field {
        display: flex;
        flex-direction: column;
        gap: 4px;
        font-size: var(--fs-label);
      }
      .rd-field > span {
        color: var(--text-muted);
      }
      .rd-field select {
        appearance: none;
        -webkit-appearance: none;
        background-color: var(--bg-card2);
        background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'><path d='M1 1l4 4 4-4' fill='none' stroke='%23888' stroke-width='1.5'/></svg>");
        background-repeat: no-repeat;
        background-position: right 8px center;
        border: 1px solid var(--border);
        border-radius: 6px;
        color: var(--text-primary);
        font: inherit;
        padding: 8px 24px 8px 10px;
      }
      .rd-field select option {
        background: var(--bg-card2);
        color: var(--text-primary);
      }
      .rd-dir {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .rd-radio {
        display: flex;
        align-items: center;
        gap: 8px;
        cursor: pointer;
        font-size: var(--fs-label);
      }
      .rd-note {
        color: var(--text-muted);
        margin: 2px 0;
        font-size: var(--fs-micro);
      }
      .rd-warn {
        color: var(--text-muted);
        font-size: var(--fs-micro);
        margin: 0;
        line-height: 1.45;
      }
      .rd-actions {
        display: flex;
        gap: 8px;
      }
      .rd-btn {
        cursor: pointer;
        border-radius: 6px;
        border: 1px solid var(--border);
        background: var(--bg-card);
        color: var(--text-primary);
        font: inherit;
        padding: 6px 12px;
      }
      .rd-btn.primary {
        border-color: var(--kvk-accent);
        color: var(--kvk-accent);
      }
      .rd-btn.ghost {
        background: transparent;
        color: var(--text-muted);
      }
      .rd-btn:disabled {
        opacity: 0.5;
        cursor: default;
      }
    `,
  ],
})
export class RelationshipDialogComponent {
  private readonly auth = inject(DashboardAuthService);
  private readonly store = inject(MemberProfileStore);

  readonly kind = input.required<'copilot' | 'gift'>();
  /** When set, B is fixed (viewing B's profile); otherwise a picker chooses B. */
  readonly fixedOther = input<{ userId: string; name: string } | null>(null);
  readonly busy = input(false);

  readonly submitted = output<RelationshipSubmit>();
  readonly cancelled = output<void>();

  /** B (the other party). From fixedOther, or the member-picker. */
  private readonly pickedOther = signal<MemberLite | null>(null);
  protected readonly otherId = computed(() => this.fixedOther()?.userId ?? this.pickedOther()?.userId ?? null);
  protected readonly otherName = computed(() => this.fixedOther()?.name ?? this.pickedOther()?.name ?? 'them');

  /** Direction: true = "I want to…" (caller is beneficiary). */
  protected readonly iAm = signal(true);
  protected readonly accountId = signal('');
  protected readonly accounts = signal<Account[]>([]);
  protected readonly loadingAccts = signal(false);

  protected readonly selfExclude = computed(() => {
    const me = this.auth.getUserId();
    return me ? [me] : [];
  });

  /** Verb labels differ by kind. */
  protected readonly verbIWant = computed(() =>
    this.kind() === 'copilot' ? `I want to co-pilot one of ${this.otherName()}’s accounts` : `I want to take over one of ${this.otherName()}’s accounts`,
  );
  protected readonly verbYouTo = computed(() =>
    this.kind() === 'copilot' ? `I want ${this.otherName()} to co-pilot one of my accounts` : `I want to give one of my accounts to ${this.otherName()}`,
  );

  protected readonly warning = computed(() => {
    const other = this.otherName();
    if (this.kind() === 'copilot') {
      return this.iAm()
        ? `${other} must accept. You’ll co-drive the account (view access, no ownership).`
        : `${other} must accept. They’ll co-drive your account (view access, no ownership).`;
    }
    return this.iAm()
      ? `${other} must accept and an admin must approve. Ownership moves to you; ${other} is detached.`
      : `${other} must accept and an admin must approve. Ownership moves to ${other}; you’re detached.`;
  });

  constructor() {
    // (re)load the owning side's accounts whenever direction or B changes
    effect(() => {
      const iAm = this.iAm();
      const otherId = this.otherId();
      const me = this.auth.getUserId();
      // owner = me when "I want you to…" (iAm=false); owner = B when "I want to…"
      const ownerId = iAm ? otherId : me;
      void this.loadAccounts(ownerId);
    });
  }

  protected val(e: Event): string {
    return (e.target as HTMLSelectElement).value;
  }
  protected pad(n: number | null | undefined): string {
    return String(n ?? 0).padStart(3, '0');
  }
  protected pickOther(m: MemberLite): void {
    this.pickedOther.set(m);
    this.accountId.set('');
  }
  protected setIAm(v: boolean): void {
    this.iAm.set(v);
    this.accountId.set('');
  }

  private async loadAccounts(ownerId: string | null): Promise<void> {
    if (!ownerId) {
      this.accounts.set([]);
      return;
    }
    this.loadingAccts.set(true);
    try {
      this.accounts.set(await this.store.loadOwnedAccounts(ownerId));
    } catch {
      this.accounts.set([]);
    } finally {
      this.loadingAccts.set(false);
    }
  }

  protected submit(): void {
    const otherUserId = this.otherId();
    if (!otherUserId || !this.accountId()) return;
    this.submitted.emit({
      accountId: this.accountId(),
      kind: this.kind(),
      callerIsBeneficiary: this.iAm(),
      otherUserId,
    });
  }
}
