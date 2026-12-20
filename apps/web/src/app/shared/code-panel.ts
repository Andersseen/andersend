import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import { highlight } from "./highlight";

/**
 * A read-only, syntax-coloured code sample on an always-dark "ink" surface. The `<pre>` is a
 * focusable, labelled region so keyboard users can scroll it horizontally on narrow screens.
 */
@Component({
  selector: "app-code-panel",
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="overflow-hidden rounded-xl border border-ink-border bg-ink text-ink-foreground shadow-[0_30px_80px_-40px_rgb(0_0_0/0.6)]"
    >
      <div class="flex items-center justify-between gap-3 border-b border-ink-border px-4 py-2.5">
        <span class="font-mono text-xs text-ink-muted">{{ filename() }}</span>
        <span class="font-mono text-[11px] tracking-wider text-ink-muted uppercase">{{
          languageLabel()
        }}</span>
      </div>
      <pre
        tabindex="0"
        role="region"
        [attr.aria-label]="label()"
        class="overflow-x-auto p-5 font-mono text-[13px] leading-[1.7] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-signal-soft"
      ><code>@for (line of lines(); track $index) {<span class="block min-h-[1lh]">@for (token of line; track $index) {<span [class]="'tok-' + token.kind">{{ token.text }}</span>}</span>}</code></pre>
    </div>
  `,
})
export class AppCodePanel {
  readonly filename = input.required<string>();
  readonly code = input.required<string>();
  /** Accessible name of the scrollable code region. */
  readonly label = input.required<string>();
  readonly language = input<"ts" | "shell" | "http">("ts");

  protected readonly languageLabel = computed(
    () => ({ ts: "TypeScript", shell: "Shell", http: "HTTP" })[this.language()],
  );

  protected readonly lines = computed(() =>
    highlight(this.code(), this.language() === "ts" ? "ts" : "shell"),
  );
}
