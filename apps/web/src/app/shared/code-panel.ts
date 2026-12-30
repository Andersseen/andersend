import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  signal,
} from "@angular/core";
import { LmnCheckIcon } from "lumen-icons/check";
import { LmnClipboardIcon } from "lumen-icons/clipboard";
import { copyable } from "./copyable";
import { highlight } from "./highlight";

/**
 * A read-only, syntax-coloured code sample on an always-dark "ink" surface. The `<pre>` is a
 * focusable, labelled region so keyboard users can scroll it horizontally on narrow screens. Shell
 * commands wrap instead: a cut command cannot be read, or trusted.
 */
@Component({
  selector: "app-code-panel",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LmnCheckIcon, LmnClipboardIcon],
  template: `
    <div
      class="overflow-hidden rounded-xl border border-ink-border bg-ink text-ink-foreground shadow-[0_30px_80px_-40px_rgb(0_0_0/0.6)]"
    >
      <div class="flex items-center justify-between gap-3 border-b border-ink-border px-4 py-2.5">
        <span class="font-mono text-xs text-ink-muted">{{ filename() }}</span>
        <span class="flex items-center gap-3">
          <span class="font-mono text-[11px] tracking-wider text-ink-muted uppercase">{{
            languageLabel()
          }}</span>
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1.5 rounded-md border border-ink-border px-2 font-mono text-[11px] text-ink-muted transition-colors hover:text-ink-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal-soft"
            [attr.aria-label]="'Copy: ' + label()"
            (click)="copy()"
          >
            @if (result() === "copied") {
              <lmn-check [size]="12" />
            } @else {
              <lmn-clipboard [size]="12" />
            }
            Copy
          </button>
        </span>
      </div>
      <pre
        tabindex="0"
        role="region"
        [attr.aria-label]="label()"
        [class.wrap-anywhere]="language() === 'shell'"
        [class.whitespace-pre-wrap]="language() === 'shell'"
        class="overflow-x-auto p-5 font-mono text-[13px] leading-[1.7] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-signal-soft"
      ><code>@for (line of lines(); track $index) {<span class="block min-h-[1lh]">@for (token of line; track $index) {<span [class]="'tok-' + token.kind">{{ token.text }}</span>}</span>}</code></pre>
      <p
        role="status"
        [class]="
          result() === 'failed' ? 'px-5 pb-4 font-mono text-xs text-ink-foreground' : 'sr-only'
        "
      >
        @switch (result()) {
          @case ("copied") {
            Copied
          }
          @case ("failed") {
            Could not copy. Select the text instead.
          }
        }
      </p>
    </div>
  `,
})
export class AppCodePanel {
  readonly filename = input.required<string>();
  readonly code = input.required<string>();
  /** Accessible name of the scrollable code region. */
  readonly label = input.required<string>();
  readonly language = input<"ts" | "shell" | "http">("ts");

  protected readonly result = signal<"copied" | "failed" | null>(null);
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.timer));
  }

  protected async copy(): Promise<void> {
    clearTimeout(this.timer);
    // Emptied first, so a second copy is announced too.
    this.result.set(null);
    try {
      await navigator.clipboard.writeText(copyable(this.code(), this.language()));
      this.result.set("copied");
    } catch {
      this.result.set("failed");
    }
    this.timer = setTimeout(() => this.result.set(null), 4000);
  }

  protected readonly languageLabel = computed(
    () => ({ ts: "TypeScript", shell: "Shell", http: "HTTP" })[this.language()],
  );

  protected readonly lines = computed(() =>
    highlight(this.code(), this.language() === "ts" ? "ts" : "shell"),
  );
}
