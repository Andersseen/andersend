import { ChangeDetectionStrategy, Component } from "@angular/core";
import { VoltCard, VoltCardContent, VoltCardDescription, VoltCardTitle } from "@voltui/components";
import { MoveInViewDirective, MoveStaggerDirective } from "angular-movement";
import { LmnArrowPathIcon } from "lumen-icons/arrow-path";
import { LmnClockIcon } from "lumen-icons/clock";
import { LmnCodeBracketIcon } from "lumen-icons/code-bracket";
import { LmnEyeSlashIcon } from "lumen-icons/eye-slash";
import { LmnInboxStackIcon } from "lumen-icons/inbox-stack";
import { LmnKeyIcon } from "lumen-icons/key";
import { AppSectionHeading } from "../shared/section-heading";

type GuaranteeIcon = "idempotency" | "outbox" | "keys" | "sensitive" | "limits" | "typed";

interface Guarantee {
  readonly icon: GuaranteeIcon;
  readonly title: string;
  readonly description: string;
}

const GUARANTEES: readonly Guarantee[] = [
  {
    icon: "idempotency",
    title: "Idempotent sends",
    description:
      "Send an Idempotency-Key and a retry returns the email that was already accepted instead of creating a second one. Reusing a key with a different payload is a 409, not a silent overwrite.",
  },
  {
    icon: "outbox",
    title: "Transactional outbox",
    description:
      "The email, its first event and a dispatch row are written in one D1 batch before anything is queued. A cron dispatcher drains the outbox, so a lost queue publish is retried rather than lost.",
  },
  {
    icon: "keys",
    title: "Least-privilege keys",
    description:
      "Every route checks a scope. The sender preset can only submit mail and read a sanitized status, never bodies or other keys. Keys are stored as a prefix and a SHA-256 hash.",
  },
  {
    icon: "sensitive",
    title: "Sensitive messages erased",
    description:
      "Mark login codes and reset links as sensitive: they get a bounded lifetime, are never exposed through the API, and their content is erased in the same transaction that settles delivery.",
  },
  {
    icon: "limits",
    title: "Strict sending limits",
    description:
      "Per-key and per-project allowances are consumed atomically with acceptance. Over the limit you get 429 with Retry-After; if the counters cannot be read, the API refuses with 503 instead of sending unlimited.",
  },
  {
    icon: "typed",
    title: "Typed end to end",
    description:
      "One set of Zod contracts validates every request and response in the API, the dashboard and the SDK, and the SDK turns failures into typed errors with a retryable flag.",
  },
];

@Component({
  selector: "app-guarantees",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    VoltCard,
    VoltCardContent,
    VoltCardTitle,
    VoltCardDescription,
    MoveInViewDirective,
    MoveStaggerDirective,
    AppSectionHeading,
    LmnArrowPathIcon,
    LmnInboxStackIcon,
    LmnKeyIcon,
    LmnEyeSlashIcon,
    LmnClockIcon,
    LmnCodeBracketIcon,
  ],
  template: `
    <section
      id="guarantees"
      aria-labelledby="guarantees-title"
      class="mx-auto max-w-6xl px-4 py-20 sm:px-6"
    >
      <app-section-heading
        eyebrow="Guarantees"
        title="Built for the failures, not the demo."
        headingId="guarantees-title"
      >
        <p>
          A send can be retried, a queue message can be lost and a key can leak. Each of these has a
          documented, tested answer.
        </p>
      </app-section-heading>

      <ul class="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3" [moveStagger]="60">
        @for (item of guarantees; track item.title) {
          <li moveInView="fade-up">
            <volt-card class="h-full">
              <volt-card-content class="flex flex-col gap-3 p-6">
                <div
                  aria-hidden="true"
                  class="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary"
                >
                  @switch (item.icon) {
                    @case ("idempotency") {
                      <lmn-arrow-path [size]="20" />
                    }
                    @case ("outbox") {
                      <lmn-inbox-stack [size]="20" />
                    }
                    @case ("keys") {
                      <lmn-key [size]="20" />
                    }
                    @case ("sensitive") {
                      <lmn-eye-slash [size]="20" />
                    }
                    @case ("limits") {
                      <lmn-clock [size]="20" />
                    }
                    @case ("typed") {
                      <lmn-code-bracket [size]="20" />
                    }
                  }
                </div>
                <h3>
                  <volt-card-title class="text-base">{{ item.title }}</volt-card-title>
                </h3>
                <volt-card-description class="leading-relaxed">{{
                  item.description
                }}</volt-card-description>
              </volt-card-content>
            </volt-card>
          </li>
        }
      </ul>
    </section>
  `,
})
export class AppGuarantees {
  protected readonly guarantees = GUARANTEES;
}
