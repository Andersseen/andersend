import { ChangeDetectionStrategy, Component } from "@angular/core";
import { MoveInViewDirective } from "angular-movement";
import { AppSectionHeading } from "../shared/section-heading";

interface FailureMode {
  readonly when: string;
  readonly answer: string;
  readonly mechanism: string;
}

const FAILURE_MODES: readonly FailureMode[] = [
  {
    when: "The client retries.",
    answer:
      "The same Idempotency-Key returns the email that was already accepted, even when the retries race each other. The same key with a different payload is a 409, never a silent second send.",
    mechanism: "Idempotency-Key",
  },
  {
    when: "The queue drops a message.",
    answer:
      "Acceptance writes the email, its first event and an outbox row in one D1 batch. A cron dispatcher re-publishes anything still pending and reconciles claims that expired mid-send.",
    mechanism: "Transactional outbox",
  },
  {
    when: "The provider times out.",
    answer:
      "The consumer makes at most one provider call per leased claim. When nobody can tell whether the message was accepted, it becomes delivery_unknown for an operator. It is never resent automatically and never marked failed by guesswork.",
    mechanism: "delivery_unknown",
  },
  {
    when: "A key leaks.",
    answer:
      "It can only do what its scopes allow: a sender key submits mail and reads a sanitized status. It spends only its own allowance, and revoking it breaks one application, not all of them.",
    mechanism: "Scopes · per-key limits",
  },
  {
    when: "The email is a login code.",
    answer:
      "Mark it sensitive. Its lifetime is bounded by the token's, no read endpoint ever returns its content, and the content is erased in the same transaction that settles delivery.",
    mechanism: "sensitive: true",
  },
];

@Component({
  selector: "app-failure-modes",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective, AppSectionHeading],
  template: `
    <section
      id="guarantees"
      aria-labelledby="guarantees-title"
      class="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8 lg:py-32"
    >
      <app-section-heading index="03" eyebrow="Guarantees" headingId="guarantees-title">
        <span slot="title">Designed around what <em class="text-signal">goes wrong.</em></span>
        <p>
          Sending one email is easy. Sending it exactly as intended when requests are retried,
          queues lose messages and keys leak is the actual job. Here is what Andersend does in each
          case.
        </p>
      </app-section-heading>

      <ol class="mt-16 border-b border-border">
        @for (mode of modes; track mode.when; let i = $index) {
          <li
            moveInView="fade-up"
            class="group grid gap-4 border-t border-border py-8 md:grid-cols-[4rem_minmax(0,5fr)_minmax(0,6fr)] md:gap-8 md:py-10"
          >
            <span class="font-mono text-sm text-muted-foreground tabular-nums md:pt-2"
              >0{{ i + 1 }}</span
            >
            <h3
              class="font-display text-3xl leading-tight tracking-[-0.01em] transition-colors group-hover:text-signal sm:text-4xl"
            >
              {{ mode.when }}
            </h3>
            <div class="md:pt-1.5">
              <p class="leading-relaxed text-muted-foreground">{{ mode.answer }}</p>
              <p
                class="mt-4 inline-flex rounded-full border border-border bg-surface px-3 py-1 font-mono text-xs text-foreground"
              >
                <span class="sr-only">Mechanism: </span>{{ mode.mechanism }}
              </p>
            </div>
          </li>
        }
      </ol>
    </section>
  `,
})
export class AppFailureModes {
  protected readonly modes = FAILURE_MODES;
}
