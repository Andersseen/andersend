import { ChangeDetectionStrategy, Component } from "@angular/core";
import {
  VoltAlert,
  VoltAlertDescription,
  VoltAlertTitle,
  VoltBadge,
  VoltCard,
  VoltCardContent,
} from "@voltui/components";
import { MoveInViewDirective, MoveStaggerDirective } from "angular-movement";
import { LmnInformationCircleIcon } from "lumen-icons/information-circle";
import { AppSectionHeading } from "../shared/section-heading";

interface Step {
  readonly tag: string;
  readonly title: string;
  readonly description: string;
}

const STEPS: readonly Step[] = [
  {
    tag: "POST /v1/emails",
    title: "Authenticate and check",
    description:
      "The Bearer key resolves to a project and its scopes. The body is validated against the shared contract and the sender address against the allow-list.",
  },
  {
    tag: "One D1 batch",
    title: "Accept durably",
    description:
      "The email, a queued event, an outbox row and the sending allowance are written together. Either all of it lands or none of it does. The API answers 202.",
  },
  {
    tag: "Cloudflare Queues",
    title: "Claim, then send once",
    description:
      "The consumer takes an atomic, leased claim on the email and makes at most one provider call per claim. Duplicates and late messages are acknowledged as no-ops.",
  },
  {
    tag: "Status",
    title: "Settle and record",
    description:
      "Every outcome is a token-guarded write to an append-only event trail: sent, failed or, if the provider's answer is unknown, delivery_unknown for an operator to resolve.",
  },
];

@Component({
  selector: "app-how-it-works",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    VoltBadge,
    VoltCard,
    VoltCardContent,
    VoltAlert,
    VoltAlertTitle,
    VoltAlertDescription,
    MoveInViewDirective,
    MoveStaggerDirective,
    AppSectionHeading,
    LmnInformationCircleIcon,
  ],
  template: `
    <section
      id="how-it-works"
      aria-labelledby="how-title"
      class="border-y border-border bg-surface/50"
    >
      <div class="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <app-section-heading
          eyebrow="How it works"
          title="One Worker, from request to provider."
          headingId="how-title"
        >
          <p>
            A single Cloudflare Worker serves the HTTP API and consumes the queue. A cron trigger
            drains the outbox and reconciles claims that expired mid-send.
          </p>
        </app-section-heading>

        <ol class="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4" [moveStagger]="70">
          @for (step of steps; track step.title; let i = $index) {
            <li moveInView="fade-up">
              <volt-card class="h-full">
                <volt-card-content class="flex flex-col gap-3 p-6">
                  <div class="flex items-center justify-between gap-2">
                    <span
                      aria-hidden="true"
                      class="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-sm font-semibold text-primary-foreground"
                      >{{ i + 1 }}</span
                    >
                    <volt-badge variant="secondary" class="font-mono text-xs">{{
                      step.tag
                    }}</volt-badge>
                  </div>
                  <h3 class="text-lg font-semibold">
                    <span class="sr-only">Step {{ i + 1 }}: </span>{{ step.title }}
                  </h3>
                  <p class="text-sm leading-relaxed text-muted-foreground">
                    {{ step.description }}
                  </p>
                </volt-card-content>
              </volt-card>
            </li>
          }
        </ol>

        <div moveInView="fade-up" class="mt-8 max-w-3xl">
          <volt-alert variant="info">
            <lmn-information-circle slot="icon" [size]="16" />
            <volt-alert-title>202 means accepted for processing, not delivered.</volt-alert-title>
            <volt-alert-description>
              Andersend promises at most one provider call per claim, not exactly-once delivery: an
              ambiguous provider outcome is never resent automatically.
            </volt-alert-description>
          </volt-alert>
        </div>
      </div>
    </section>
  `,
})
export class AppHowItWorks {
  protected readonly steps = STEPS;
}
