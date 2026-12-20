import { ChangeDetectionStrategy, Component } from "@angular/core";

const STACK: readonly string[] = [
  "Cloudflare Workers",
  "D1",
  "Queues",
  "Hono",
  "Zod",
  "TypeScript",
  "Analog",
  "Angular 21",
  "Volt UI",
  "Angular Movement",
  "Lumen Icons",
  "Vitest",
  "Playwright",
];

/** A quiet "built with" row between the hero and the first section. */
@Component({
  selector: "app-stack-strip",
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="border-y border-border bg-surface/60">
      <div
        class="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-5 sm:px-6 md:flex-row md:items-center md:gap-8 lg:px-8"
      >
        <p class="shrink-0 font-mono text-xs tracking-wider text-muted-foreground uppercase">
          Built with
        </p>
        <ul class="flex flex-wrap gap-x-5 gap-y-1.5 text-sm text-muted-foreground">
          @for (item of stack; track item) {
            <li>{{ item }}</li>
          }
        </ul>
      </div>
    </div>
  `,
})
export class AppStackStrip {
  protected readonly stack = STACK;
}
