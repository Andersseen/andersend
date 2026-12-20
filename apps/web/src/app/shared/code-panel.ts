import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { VoltCard } from "@voltui/components";

/**
 * A read-only code sample. The `<pre>` is focusable and labelled so keyboard users can scroll it
 * horizontally on narrow screens (WCAG 2.1.1 / axe `scrollable-region-focusable`).
 */
@Component({
  selector: "app-code-panel",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [VoltCard],
  template: `
    <volt-card class="overflow-hidden p-0">
      <div class="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        <span class="font-mono text-xs text-muted-foreground">{{ filename() }}</span>
        <span class="text-xs font-medium text-muted-foreground">{{ language() }}</span>
      </div>
      <pre
        tabindex="0"
        role="region"
        [attr.aria-label]="label()"
        class="overflow-x-auto p-5 font-mono text-[13px] leading-relaxed focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      ><code>{{ code() }}</code></pre>
    </volt-card>
  `,
})
export class AppCodePanel {
  readonly filename = input.required<string>();
  readonly code = input.required<string>();
  /** Accessible name of the scrollable code region. */
  readonly label = input.required<string>();
  readonly language = input("TypeScript");
}
