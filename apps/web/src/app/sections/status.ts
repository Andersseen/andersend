import { ChangeDetectionStrategy, Component } from "@angular/core";
import { MoveInViewDirective, MoveStaggerDirective } from "angular-movement";
import { REPO_URL } from "../shared/links";
import { AppSectionHeading } from "../shared/section-heading";

interface Milestone {
  readonly date: string;
  readonly label: string;
  readonly title: string;
  readonly prs: readonly number[];
}

/** Merge dates from `git log --merges` on main. */
const MILESTONES: readonly Milestone[] = [
  { date: "2026-12-16", label: "Dec 16", title: "Typed send API in the SDK", prs: [6] },
  {
    date: "2026-12-18",
    label: "Dec 18",
    title: "Production readiness checks, queue reliability and the transactional outbox",
    prs: [7, 8],
  },
  {
    date: "2026-12-19",
    label: "Dec 19",
    title: "Scoped keys, sensitive messages, and the SDK packaged as 0.1.0",
    prs: [10, 11],
  },
  {
    date: "2026-12-20",
    label: "Dec 20",
    title: "Strict sending limits and a packed-SDK integration test",
    prs: [12],
  },
];

const NOT_YET: readonly string[] = [
  "The SDK is not published to npm",
  "Production delivery has not been verified end to end",
  "No delivery webhooks: emails stop at sent",
  "Keys are managed with owner tooling, not over HTTP",
];

const OUT_OF_SCOPE: readonly string[] = [
  "Billing, plans or public sign-up",
  "Teams, organisations, multi-tenancy",
  "Exactly-once delivery (the provider has no idempotency)",
];

@Component({
  selector: "app-status",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective, MoveStaggerDirective, AppSectionHeading],
  template: `
    <section id="status" aria-labelledby="status-title" class="border-y border-border bg-muted/40">
      <div class="mx-auto max-w-7xl px-4 py-24 sm:px-6 lg:px-8 lg:py-32">
        <app-section-heading index="04" eyebrow="Status" headingId="status-title">
          <span slot="title"
            >Built in the open, <em class="text-signal">honest about the gaps.</em></span
          >
          <p>
            A personal platform: one owner, a handful of applications, no customers. This is what
            has shipped and what has not.
          </p>
        </app-section-heading>

        <div class="mt-16 grid gap-14 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <ol class="relative border-l border-border pl-8" [moveStagger]="70">
            @for (item of milestones; track item.date) {
              <li moveInView="fade-up" class="relative pb-10 last:pb-0">
                <span
                  class="absolute top-1.5 -left-[37px] h-[9px] w-[9px] rounded-full border-2 border-background bg-signal ring-1 ring-signal"
                  aria-hidden="true"
                ></span>
                <time [attr.datetime]="item.date" class="font-mono text-xs text-muted-foreground">{{
                  item.label
                }}</time>
                <p class="mt-1 font-display text-2xl leading-snug sm:text-[1.7rem]">
                  {{ item.title }}
                </p>
                <p class="mt-2 flex flex-wrap gap-2">
                  @for (pr of item.prs; track pr) {
                    <a
                      [href]="repoUrl + '/pull/' + pr"
                      class="rounded-full border border-border bg-surface px-2.5 py-0.5 font-mono text-xs text-muted-foreground transition-colors hover:border-signal hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      >PR #{{ pr }}<span class="sr-only">: {{ item.title }}</span></a
                    >
                  }
                </p>
              </li>
            }
          </ol>

          <div class="flex flex-col gap-10">
            <div moveInView="fade-up">
              <h3 class="font-mono text-xs tracking-wider text-muted-foreground uppercase">
                Not yet
              </h3>
              <ul class="mt-4 divide-y divide-border border-y border-border">
                @for (item of notYet; track item) {
                  <li class="py-3 text-[15px]">{{ item }}</li>
                }
              </ul>
            </div>
            <div moveInView="fade-up">
              <h3 class="font-mono text-xs tracking-wider text-muted-foreground uppercase">
                Out of scope, on purpose
              </h3>
              <ul class="mt-4 divide-y divide-border border-y border-border">
                @for (item of outOfScope; track item) {
                  <li class="py-3 text-[15px] text-muted-foreground">{{ item }}</li>
                }
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  `,
})
export class AppStatus {
  protected readonly milestones = MILESTONES;
  protected readonly notYet = NOT_YET;
  protected readonly outOfScope = OUT_OF_SCOPE;
  protected readonly repoUrl = REPO_URL;
}
