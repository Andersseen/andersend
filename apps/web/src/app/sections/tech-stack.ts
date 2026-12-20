import { ChangeDetectionStrategy, Component } from "@angular/core";
import { MoveInViewDirective, MoveStaggerDirective } from "angular-movement";
import { AppSectionHeading } from "../shared/section-heading";

interface StackGroup {
  readonly title: string;
  readonly items: readonly { readonly name: string; readonly role: string }[];
}

const STACK: readonly StackGroup[] = [
  {
    title: "API",
    items: [
      { name: "Cloudflare Workers", role: "HTTP API, queue consumer and cron in one script" },
      { name: "Hono", role: "Routing and middleware" },
      { name: "Cloudflare D1", role: "Emails, events, outbox, keys and counters" },
      { name: "Cloudflare Queues", role: "Decouples acceptance from delivery" },
    ],
  },
  {
    title: "Contracts & SDK",
    items: [
      { name: "Zod", role: "One schema per API shape, shared everywhere" },
      { name: "TypeScript", role: "Strict mode across the monorepo" },
      { name: "@andersseen/andersend", role: "ESM client for Node, Workers and Analog" },
    ],
  },
  {
    title: "Dashboard & this page",
    items: [
      { name: "Analog + Angular 21", role: "Zoneless, signal-based static apps" },
      { name: "Volt UI", role: "Every styled control" },
      { name: "Angular Movement", role: "Entrance motion, off under reduced motion" },
      { name: "Lumen Icons", role: "The only icon set" },
    ],
  },
  {
    title: "Quality",
    items: [
      { name: "Vitest", role: "Unit and Workers integration tests" },
      { name: "Playwright", role: "End-to-end smoke test" },
      { name: "Turborepo + pnpm", role: "Monorepo tasks and workspaces" },
    ],
  },
];

@Component({
  selector: "app-tech-stack",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective, MoveStaggerDirective, AppSectionHeading],
  template: `
    <section id="stack" aria-labelledby="stack-title" class="mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <app-section-heading
        eyebrow="Stack"
        title="Boring technology, on purpose."
        headingId="stack-title"
      >
        <p>Everything runs locally under Wrangler, with no Cloudflare account needed to develop.</p>
      </app-section-heading>

      <div class="mt-10 grid gap-8 sm:grid-cols-2 lg:grid-cols-4" [moveStagger]="60">
        @for (group of stack; track group.title) {
          <div moveInView="fade-up">
            <h3 class="text-sm font-semibold text-foreground">{{ group.title }}</h3>
            <ul class="mt-3 flex flex-col gap-3 border-l border-border pl-4">
              @for (item of group.items; track item.name) {
                <li>
                  <span class="block text-sm font-medium">{{ item.name }}</span>
                  <span class="block text-sm text-muted-foreground">{{ item.role }}</span>
                </li>
              }
            </ul>
          </div>
        }
      </div>
    </section>
  `,
})
export class AppTechStack {
  protected readonly stack = STACK;
}
