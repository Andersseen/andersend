import { ChangeDetectionStrategy, Component } from "@angular/core";
import {
  VoltCard,
  VoltCardContent,
  VoltTable,
  VoltTableBody,
  VoltTableCaption,
  VoltTableCell,
  VoltTableHead,
  VoltTableHeader,
  VoltTableRow,
} from "@voltui/components";
import { MoveInViewDirective, MoveStaggerDirective } from "angular-movement";
import { AppSectionHeading } from "../shared/section-heading";

interface Limit {
  readonly name: string;
  readonly scope: string;
  readonly window: string;
  readonly defaultValue: number;
  readonly counts: string;
}

/** Mirrors the defaults table in docs/consumer-onboarding.md ("Sending limits"). */
const LIMITS: readonly Limit[] = [
  {
    name: "Requests per minute",
    scope: "Key",
    window: "Minute",
    defaultValue: 30,
    counts: "Every authenticated POST /v1/emails, including replays and invalid bodies",
  },
  {
    name: "Emails per hour",
    scope: "Key",
    window: "Hour",
    defaultValue: 20,
    counts: "Newly accepted emails",
  },
  {
    name: "Emails per day",
    scope: "Key",
    window: "Day",
    defaultValue: 100,
    counts: "Newly accepted emails",
  },
  {
    name: "Project emails per day",
    scope: "Project",
    window: "Day",
    defaultValue: 200,
    counts: "Newly accepted emails across all of the project's keys",
  },
];

interface Rule {
  readonly title: string;
  readonly description: string;
}

const RULES: readonly Rule[] = [
  {
    title: "Strict, not approximate",
    description:
      "Counters live in D1 behind a CHECK constraint and are consumed in the same batch that accepts the email, so parallel requests cannot overshoot.",
  },
  {
    title: "Replays are free",
    description:
      "Retrying an already accepted Idempotency-Key never consumes the email allowance a second time.",
  },
  {
    title: "Fails closed",
    description:
      "Over the limit: 429, code rate_limited, and Retry-After set to the seconds left in the window. Counter store down: 503, never unlimited.",
  },
];

@Component({
  selector: "app-limits",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    VoltCard,
    VoltCardContent,
    VoltTable,
    VoltTableHeader,
    VoltTableBody,
    VoltTableRow,
    VoltTableHead,
    VoltTableCell,
    VoltTableCaption,
    MoveInViewDirective,
    MoveStaggerDirective,
    AppSectionHeading,
  ],
  template: `
    <section
      id="limits"
      aria-labelledby="limits-title"
      class="border-y border-border bg-surface/50"
    >
      <div class="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <app-section-heading
          eyebrow="Sending limits"
          title="A leaked key can only spend its own allowance."
          headingId="limits-title"
        >
          <p>
            Every key has its own allowance and every project an aggregate one. They are an abuse
            brake, not billing. The owner can tighten them per key.
          </p>
        </app-section-heading>

        <div
          moveInView="fade-up"
          role="region"
          aria-label="Default sending limits"
          tabindex="0"
          class="mt-10 overflow-x-auto rounded-xl border border-border bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <volt-table class="min-w-[40rem]">
            <volt-table-caption class="sr-only">
              Windows are fixed and aligned to UTC.
            </volt-table-caption>
            <volt-table-header>
              <volt-table-row>
                <volt-table-head>Limit</volt-table-head>
                <volt-table-head>Scope</volt-table-head>
                <volt-table-head>Window</volt-table-head>
                <volt-table-head class="text-right">Default</volt-table-head>
                <volt-table-head>What counts</volt-table-head>
              </volt-table-row>
            </volt-table-header>
            <volt-table-body>
              @for (limit of limits; track limit.name) {
                <volt-table-row>
                  <volt-table-cell class="font-medium">{{ limit.name }}</volt-table-cell>
                  <volt-table-cell>{{ limit.scope }}</volt-table-cell>
                  <volt-table-cell>{{ limit.window }}</volt-table-cell>
                  <volt-table-cell class="text-right font-mono tabular-nums">{{
                    limit.defaultValue
                  }}</volt-table-cell>
                  <volt-table-cell class="text-muted-foreground">{{
                    limit.counts
                  }}</volt-table-cell>
                </volt-table-row>
              }
            </volt-table-body>
          </volt-table>
        </div>
        <p class="mt-3 text-xs text-muted-foreground">
          Windows are fixed and aligned to UTC, so up to twice a limit can be used across a window
          boundary. Unauthenticated traffic is not covered; put a WAF rule in front for that.
        </p>

        <ul class="mt-10 grid gap-4 md:grid-cols-3" [moveStagger]="60">
          @for (rule of rules; track rule.title) {
            <li moveInView="fade-up">
              <volt-card class="h-full">
                <volt-card-content class="p-5">
                  <h3 class="text-sm font-semibold">{{ rule.title }}</h3>
                  <p class="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {{ rule.description }}
                  </p>
                </volt-card-content>
              </volt-card>
            </li>
          }
        </ul>
      </div>
    </section>
  `,
})
export class AppLimits {
  protected readonly limits = LIMITS;
  protected readonly rules = RULES;
}
