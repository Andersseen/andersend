import { ChangeDetectionStrategy, Component } from "@angular/core";
import { VoltCard, VoltCardContent } from "@voltui/components";
import { MoveInViewDirective, MoveStaggerDirective } from "angular-movement";
import { LmnCheckIcon } from "lumen-icons/check";
import { LmnClockIcon } from "lumen-icons/clock";
import { LmnNoSymbolIcon } from "lumen-icons/no-symbol";
import { AppSectionHeading } from "../shared/section-heading";

const BUILT: readonly string[] = [
  "Send API with idempotency, transactional outbox and queue consumer",
  "Scoped API keys with sender, reader and admin presets",
  "Sensitive messages with bounded lifetime and content erasure",
  "Strict per-key and per-project sending limits",
  "Typed SDK, tested from a packed tarball against a real local API",
  "Dashboard for emails, events, templates and keys",
];

const NOT_YET: readonly string[] = [
  "The SDK is not published to npm yet",
  "Production delivery has not been verified end to end",
  "Emails stop at sent: there are no delivery webhooks",
  "Keys are created, rotated and revoked with owner tooling, not over HTTP",
];

const NOT_PLANNED: readonly string[] = [
  "Billing, plans or public sign-up",
  "Teams, organisations or multi-tenancy",
  "Exactly-once delivery: the provider offers no idempotency",
];

@Component({
  selector: "app-status",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    VoltCard,
    VoltCardContent,
    MoveInViewDirective,
    MoveStaggerDirective,
    AppSectionHeading,
    LmnCheckIcon,
    LmnClockIcon,
    LmnNoSymbolIcon,
  ],
  template: `
    <section
      id="status"
      aria-labelledby="status-title"
      class="border-y border-border bg-surface/50"
    >
      <div class="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <app-section-heading
          eyebrow="Status"
          title="What works today, and what does not."
          headingId="status-title"
        >
          <p>
            Andersend is a personal platform: one owner, one set of applications, no customers. Here
            is where it stands.
          </p>
        </app-section-heading>

        <div class="mt-10 grid gap-4 lg:grid-cols-3" [moveStagger]="70">
          <volt-card moveInView="fade-up" class="h-full">
            <volt-card-content class="p-6">
              <h3 class="flex items-center gap-2 text-sm font-semibold">
                <lmn-check [size]="16" class="text-success" />
                Built and tested
              </h3>
              <ul class="mt-4 flex flex-col gap-3 text-sm">
                @for (item of built; track item) {
                  <li>{{ item }}</li>
                }
              </ul>
            </volt-card-content>
          </volt-card>

          <volt-card moveInView="fade-up" class="h-full">
            <volt-card-content class="p-6">
              <h3 class="flex items-center gap-2 text-sm font-semibold">
                <lmn-clock [size]="16" class="text-warning" />
                Not yet
              </h3>
              <ul class="mt-4 flex flex-col gap-3 text-sm">
                @for (item of notYet; track item) {
                  <li>{{ item }}</li>
                }
              </ul>
            </volt-card-content>
          </volt-card>

          <volt-card moveInView="fade-up" class="h-full">
            <volt-card-content class="p-6">
              <h3 class="flex items-center gap-2 text-sm font-semibold">
                <lmn-no-symbol [size]="16" class="text-muted-foreground" />
                Out of scope
              </h3>
              <ul class="mt-4 flex flex-col gap-3 text-sm text-muted-foreground">
                @for (item of notPlanned; track item) {
                  <li>{{ item }}</li>
                }
              </ul>
            </volt-card-content>
          </volt-card>
        </div>
      </div>
    </section>
  `,
})
export class AppStatus {
  protected readonly built = BUILT;
  protected readonly notYet = NOT_YET;
  protected readonly notPlanned = NOT_PLANNED;
}
