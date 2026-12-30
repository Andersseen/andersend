import { ChangeDetectionStrategy, Component } from "@angular/core";
import { MoveInViewDirective, MoveStaggerDirective } from "angular-movement";
import { LIMITS_URL } from "../shared/links";
import { AppSectionHeading } from "../shared/section-heading";

interface Limit {
  readonly value: number;
  readonly unit: string;
  readonly srUnit: string;
  readonly what: string;
  readonly scope: string;
}

/** Mirrors the defaults table in docs/consumer-onboarding.md ("Sending limits"). */
const LIMITS: readonly Limit[] = [
  {
    value: 30,
    unit: "/ minute",
    srUnit: "per minute",
    what: "requests",
    scope: "per key, replays and invalid bodies included",
  },
  { value: 20, unit: "/ hour", srUnit: "per hour", what: "accepted emails", scope: "per key" },
  { value: 100, unit: "/ day", srUnit: "per day", what: "accepted emails", scope: "per key" },
  {
    value: 200,
    unit: "/ day",
    srUnit: "per day",
    what: "accepted emails",
    scope: "per project, all keys together",
  },
];

@Component({
  selector: "app-limits",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective, MoveStaggerDirective, AppSectionHeading],
  template: `
    <section
      id="limits"
      aria-labelledby="limits-title"
      class="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8 lg:py-32"
    >
      <app-section-heading index="04" eyebrow="Sending limits" headingId="limits-title">
        <span slot="title"
          >A leaked key can only spend <em class="text-signal">its own allowance.</em></span
        >
        <p>
          These defaults are an abuse brake, not billing: the owner can tighten them per key, and
          <a [href]="rulesUrl" target="_blank" rel="noopener noreferrer" [class]="linkClass"
            >the exact rules<span class="sr-only"> (opens in a new tab)</span></a
          >
          say how they are counted.
        </p>
      </app-section-heading>

      <dl
        class="mt-16 grid grid-cols-2 border-t border-l border-border lg:grid-cols-4"
        [moveStagger]="60"
      >
        @for (limit of limits; track $index) {
          <div moveInView="fade-up" class="border-r border-b border-border p-5 sm:p-7">
            <dt class="sr-only">{{ limit.what }} {{ limit.srUnit }}, {{ limit.scope }}</dt>
            <dd>
              <span class="flex items-baseline gap-1.5" aria-hidden="true">
                <span class="font-display text-6xl leading-none tracking-tight sm:text-7xl">{{
                  limit.value
                }}</span>
                <span class="font-mono text-xs text-muted-foreground">{{ limit.unit }}</span>
              </span>
              <span class="sr-only">{{ limit.value }}</span>
              <span class="mt-4 block text-sm font-medium" aria-hidden="true">{{
                limit.what
              }}</span>
              <span class="mt-1 block text-sm text-muted-foreground" aria-hidden="true">{{
                limit.scope
              }}</span>
            </dd>
          </div>
        }
      </dl>
    </section>
  `,
})
export class AppLimits {
  protected readonly limits = LIMITS;
  protected readonly rulesUrl = LIMITS_URL;
  protected readonly linkClass =
    "rounded-sm text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
}
