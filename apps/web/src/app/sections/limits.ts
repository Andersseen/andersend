import { ChangeDetectionStrategy, Component } from "@angular/core";
import { MoveInViewDirective, MoveStaggerDirective } from "angular-movement";
import { AppCodePanel } from "../shared/code-panel";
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

const RULES: readonly string[] = [
  "Counters live in D1 behind a CHECK constraint and are consumed in the same batch that accepts the email, so parallel requests cannot overshoot.",
  "Retrying an accepted Idempotency-Key is a replay and never spends the allowance twice.",
  "If the counters cannot be read the API answers 503. A broken limiter never means unlimited sending.",
  "Windows are fixed and aligned to UTC, so up to twice a limit can pass across a boundary. Unauthenticated traffic needs a WAF rule in front.",
];

const RESPONSE = `HTTP/1.1 429 Too Many Requests
Retry-After: 1260
Content-Type: application/json

{
  "error": {
    "code": "rate_limited",
    "message": "The sending allowance for this API key or project is exhausted; retry after the indicated delay",
    "requestId": "3b1f8a2e-…",
    "details": { "limit": "accepted_emails" }
  }
}`;

@Component({
  selector: "app-limits",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective, MoveStaggerDirective, AppSectionHeading, AppCodePanel],
  template: `
    <section
      id="limits"
      aria-labelledby="limits-title"
      class="mx-auto max-w-7xl px-4 py-24 sm:px-6 lg:px-8 lg:py-32"
    >
      <app-section-heading index="03" eyebrow="Sending limits" headingId="limits-title">
        <span slot="title"
          >A leaked key can only spend <em class="text-signal">its own allowance.</em></span
        >
        <p>
          Every key has an allowance and every project an aggregate one. They are an abuse brake,
          not billing, and the owner can tighten them per key. These are the defaults.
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

      <div class="mt-16 grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:items-start">
        <ul class="flex flex-col gap-5" [moveStagger]="60">
          @for (rule of rules; track $index) {
            <li
              moveInView="fade-up"
              class="flex gap-4 text-[15px] leading-relaxed text-muted-foreground"
            >
              <span
                class="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-signal"
                aria-hidden="true"
              ></span>
              <span>{{ rule }}</span>
            </li>
          }
        </ul>
        <div moveInView="fade-up" class="min-w-0">
          <p class="mb-3 font-mono text-xs text-muted-foreground">
            What a consumer sees over the limit
          </p>
          <app-code-panel
            filename="POST /v1/emails"
            language="http"
            label="Example HTTP 429 response"
            [code]="response"
          />
        </div>
      </div>
    </section>
  `,
})
export class AppLimits {
  protected readonly limits = LIMITS;
  protected readonly rules = RULES;
  protected readonly response = RESPONSE;
}
