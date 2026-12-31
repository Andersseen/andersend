import { ChangeDetectionStrategy, Component } from "@angular/core";
import { MoveInViewDirective, MoveStaggerDirective } from "angular-movement";
import { AppSectionHeading } from "../shared/section-heading";

/** Keep in step with STATE.md, the only document that says what is true today. */
const GROUPS: readonly { readonly title: string; readonly items: readonly string[] }[] = [
  {
    title: "Works today",
    items: [
      "Real email in production, confirmed in an inbox with SPF, DKIM and DMARC passing",
      "Idempotent sends, safe retries, and messages that wait when the daily quota runs out",
      "Delivery and bounces: what each recipient's mail server did with the email",
      "Templates, made of blocks or in HTML, with a preview and a test email",
      "The SDK on npm, scoped keys, sending limits and sensitive messages",
      "The API, the dashboard and a mock provider on your laptop",
    ],
  },
  {
    title: "Not yet",
    items: [
      "A hosted dashboard for anyone but its owner",
      "Creating or revoking keys over HTTP: it takes a command",
    ],
  },
  {
    title: "Not planned",
    items: [
      "Billing, plans or public sign-up",
      "Teams, organisations, multi-tenancy",
      "Exactly-once delivery (the provider has no idempotency)",
    ],
  },
];

@Component({
  selector: "app-status",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective, MoveStaggerDirective, AppSectionHeading],
  template: `
    <section id="status" aria-labelledby="status-title" class="border-y border-border bg-muted/40">
      <div class="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8 lg:py-32">
        <app-section-heading index="05" eyebrow="Status" headingId="status-title">
          <span slot="title"
            >Built in the open, <em class="text-signal">honest about the gaps.</em></span
          >
          <p>
            A personal project with no customers. This is what works, what does not yet and what
            will not be built.
          </p>
        </app-section-heading>

        <div class="mt-16 grid gap-10 lg:grid-cols-3" [moveStagger]="70">
          @for (group of groups; track group.title) {
            <div moveInView="fade-up">
              <h3 class="font-display text-2xl">{{ group.title }}</h3>
              <ul class="mt-4 divide-y divide-border border-y border-border">
                @for (item of group.items; track item) {
                  <li class="py-3 text-[15px]">{{ item }}</li>
                }
              </ul>
            </div>
          }
        </div>
      </div>
    </section>
  `,
})
export class AppStatus {
  protected readonly groups = GROUPS;
}
