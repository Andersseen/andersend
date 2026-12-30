import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import type { DeliveryResult, EmailResponse } from "@andersseen/contracts";
import {
  VoltCard,
  VoltCardContent,
  VoltCardDescription,
  VoltCardHeader,
  VoltCardTitle,
} from "@voltui/components";
import { formatDateTime } from "./format";

const RESULTS: Record<DeliveryResult, { label: string; note: string; bad?: boolean }> = {
  deferred: {
    label: "Waiting",
    note: "The recipient's server asked to wait. Cloudflare keeps trying.",
  },
  delivered: { label: "Delivered", note: "The recipient's server accepted it." },
  bounced: { label: "Bounced", note: "The recipient's server returned it.", bad: true },
  failed: { label: "Failed", note: "Cloudflare stopped trying.", bad: true },
  rejected: {
    label: "Rejected",
    note: "Cloudflare refused to send it to this address.",
    bad: true,
  },
  complained: { label: "Marked as spam", note: "The recipient reported it as spam.", bad: true },
};

type DeliveredEmail = Pick<EmailResponse, "to" | "cc" | "bcc" | "delivery">;

/** What each recipient's server did with an email that Cloudflare accepted. */
@Component({
  selector: "app-delivery-card",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [VoltCard, VoltCardHeader, VoltCardTitle, VoltCardDescription, VoltCardContent],
  template: `
    <volt-card>
      <volt-card-header>
        <volt-card-title>Delivery</volt-card-title>
        <volt-card-description>
          Delivered means the recipient's server accepted it. It can still be in the spam folder.
        </volt-card-description>
      </volt-card-header>
      <volt-card-content>
        @if (recipients().length) {
          <ul class="flex flex-col gap-4 text-sm">
            @for (recipient of recipients(); track recipient.key) {
              <li class="flex flex-col gap-0.5">
                <p class="wrap-anywhere">
                  <span class="font-medium" [class.text-destructive]="recipient.bad">{{
                    recipient.label
                  }}</span>
                  · {{ recipient.address }}
                </p>
                <p class="text-xs text-muted-foreground">
                  {{ recipient.note }}
                  @if (recipient.code) {
                    Code {{ recipient.code }}.
                  }
                  {{ formatDateTime(recipient.at) }}
                </p>
              </li>
            }
          </ul>
        } @else {
          <p class="text-sm text-muted-foreground">No news from the recipient's server yet.</p>
        }
      </volt-card-content>
    </volt-card>
  `,
})
export class AppDeliveryCard {
  readonly email = input.required<DeliveredEmail>();

  protected readonly recipients = computed(() => {
    const email = this.email();
    return (email.delivery?.recipients ?? []).map(({ field, position, result, code, at }) => ({
      ...RESULTS[result],
      key: `${field}-${position}`,
      // The addresses are erased after a while; the results stay.
      address: email[field][position] ?? `Recipient ${position + 1} in ${field}`,
      code,
      at,
    }));
  });
  protected readonly formatDateTime = formatDateTime;
}
