import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import type { WidgetConfig } from '@shared/models/event-dashboard-config.model';

interface BulletItem {
  /** Optional bold lead-in rendered before the body (v1.0's "<strong>…</strong> —"). */
  lead?: string;
  /** The bullet body text. */
  text: string;
}

interface BulletListOptions {
  /** Optional verbatim intro paragraph above the list. */
  intro?: string;
  items?: BulletItem[];
}

/**
 * A plain titled bullet list — the v1.0 "<h4> + <ul><li>" reference style, with
 * an optional bold lead-in per bullet. Deliberately emoji-free and text-first
 * (the Attack-Defense guidance reads as prose, not icon cards). Content is
 * authored VERBATIM in config.options. Pairs with a section title via titleKey.
 */
@Component({
  selector: 'app-bullet-list',
  imports: [TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (title()) {
      <h3 class="widget-title">{{ title()! | translate }}</h3>
    }
    @if (intro()) {
      <p class="bl-intro">{{ intro() }}</p>
    }
    <ul class="bl-list">
      @for (item of items(); track $index) {
        <li>
          @if (item.lead) {
            <strong>{{ item.lead }}</strong>
          }
          {{ item.text }}
        </li>
      }
    </ul>
  `,
  styles: [
    `
      :host {
        display: block;
      }
      .bl-intro {
        color: var(--text-secondary);
        line-height: 1.55;
        margin: 0 0 10px;
      }
      .bl-list {
        margin: 0;
        padding-left: 20px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .bl-list li {
        color: var(--text-secondary);
        line-height: 1.5;
        font-size: var(--fs-body);
      }
      .bl-list li strong {
        color: var(--text-primary);
      }
    `,
  ],
})
export class BulletListComponent {
  readonly config = input.required<WidgetConfig>();
  readonly data = input.required<unknown>();

  private readonly opts = computed<BulletListOptions>(() => (this.config().options as BulletListOptions) ?? {});
  readonly title = computed(() => this.config().titleKey);
  readonly intro = computed(() => this.opts().intro);
  readonly items = computed<BulletItem[]>(() => this.opts().items ?? []);
}
