import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import type { DeliverySummary, EmailDelivery, EmailStatus } from "@andersseen/contracts";

const STATUS_CLASSES: Record<EmailStatus, string> = {
  queued: "border-border bg-muted text-muted-foreground",
  processing: "border-info/40 bg-info/5 text-info",
  sent: "border-info/40 bg-info/5 text-info",
  delivered: "border-success/40 bg-success/5 text-success",
  failed: "border-destructive/40 bg-destructive/5 text-destructive",
  // Warning yellow is unreadable as text on a light background: only the border and dot carry it.
  delivery_unknown: "border-warning/60 bg-warning/5 text-foreground",
};

const STATUS_LABELS: Record<EmailStatus, string> = {
  queued: "Queued",
  processing: "Processing",
  sent: "Sent",
  delivered: "Delivered",
  failed: "Failed",
  delivery_unknown: "Delivery unknown",
};

/**
 * What the recipients' servers said, for an email the provider accepted. `pending` keeps "Sent":
 * nothing has been decided yet.
 */
const DELIVERY_BADGES: Partial<Record<DeliverySummary, { label: string; classes: string }>> = {
  delivered: { label: "Delivered", classes: STATUS_CLASSES.delivered },
  not_delivered: { label: "Not delivered", classes: STATUS_CLASSES.failed },
  partial: { label: "Partly delivered", classes: STATUS_CLASSES.delivery_unknown },
  complained: { label: "Marked as spam", classes: STATUS_CLASSES.failed },
};

@Component({
  selector: "app-status-badge",
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span
      class="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium"
      [class]="colorClasses()"
    >
      <span
        class="h-1.5 w-1.5 shrink-0 rounded-full bg-current"
        [class.text-warning]="warns()"
      ></span>
      {{ label() }}
    </span>
  `,
})
export class AppStatusBadge {
  readonly status = input<EmailStatus>("queued");
  readonly delivery = input<EmailDelivery | null>();

  private readonly deliveryBadge = computed(() => {
    const delivery = this.delivery();
    return this.status() === "sent" && delivery ? DELIVERY_BADGES[delivery.summary] : undefined;
  });

  protected readonly colorClasses = computed(
    () => this.deliveryBadge()?.classes ?? STATUS_CLASSES[this.status()],
  );
  protected readonly warns = computed(
    () => this.colorClasses() === STATUS_CLASSES.delivery_unknown,
  );
  protected readonly label = computed(
    () => this.deliveryBadge()?.label ?? STATUS_LABELS[this.status()],
  );
}
