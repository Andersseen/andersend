import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import type { EmailStatus } from "@andersseen/contracts";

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
        [class.text-warning]="status() === 'delivery_unknown'"
      ></span>
      {{ label() }}
    </span>
  `,
})
export class AppStatusBadge {
  readonly status = input<EmailStatus>("queued");

  protected readonly colorClasses = computed(() => STATUS_CLASSES[this.status()]);
  protected readonly label = computed(() => STATUS_LABELS[this.status()]);
}
