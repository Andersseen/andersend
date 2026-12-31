import type { RouteMeta } from "@analogjs/router";
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";
import type { EmailContentResponse, EmailEvent, EmailResponse } from "@andersseen/contracts";
import {
  VoltBadge,
  VoltCard,
  VoltCardContent,
  VoltCardDescription,
  VoltCardHeader,
  VoltCardTitle,
  VoltSkeleton,
  VoltTabs,
  VoltTabsContent,
  VoltTabsList,
  VoltTabsTrigger,
} from "@voltui/components";
import { LmnArrowLeftIcon } from "lumen-icons/arrow-left";
import { LmnCheckCircleIcon } from "lumen-icons/check-circle";
import { LmnClockIcon } from "lumen-icons/clock";
import { LmnArrowPathIcon } from "lumen-icons/arrow-path";
import { LmnXCircleIcon } from "lumen-icons/x-circle";
import { ApiClientService } from "../../core/api-client.service";
import { DashboardApiError } from "../../core/dashboard-api";
import { AppErrorState } from "../../shared/error-state";
import { formatDateTime } from "../../shared/format";
import { eventNote } from "../../shared/event-note";
import { emailSubjectLabel } from "../../shared/email-labels";
import { AppEmailPreview } from "../../shared/email-preview";
import { AppDeliveryCard } from "../../shared/delivery-card";
import { AppStatusBadge } from "../../shared/status-badge";

export const routeMeta: RouteMeta = { title: "Email details" };

@Component({
  selector: "app-email-details-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    VoltBadge,
    VoltCard,
    VoltCardHeader,
    VoltCardTitle,
    VoltCardDescription,
    VoltCardContent,
    VoltSkeleton,
    VoltTabs,
    VoltTabsList,
    VoltTabsTrigger,
    VoltTabsContent,
    AppDeliveryCard,
    AppEmailPreview,
    AppErrorState,
    AppStatusBadge,
    LmnArrowLeftIcon,
    LmnCheckCircleIcon,
    LmnClockIcon,
    LmnArrowPathIcon,
    LmnXCircleIcon,
  ],
  template: `
    <div class="flex flex-col gap-6">
      <a
        routerLink="/emails"
        class="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <lmn-arrow-left [size]="16" />
        Back to emails
      </a>

      @if (error()) {
        <app-error-state [message]="error()!" (retry)="load()" />
      } @else if (loading()) {
        <volt-skeleton height="12rem" />
        <volt-skeleton height="16rem" />
      } @else if (email(); as email) {
        <div class="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div class="min-w-0">
            <h1 class="font-display text-3xl wrap-anywhere">
              {{ subjectLabel(email) }}
            </h1>
            <p class="text-sm text-muted-foreground wrap-anywhere">{{ email.id }}</p>
          </div>
          <div class="flex items-center gap-2">
            @if (email.sensitive) {
              <volt-badge variant="outline">Sensitive</volt-badge>
            }
            <app-status-badge [status]="email.status" [delivery]="email.delivery" />
          </div>
        </div>

        @if (email.expiresAt) {
          <p class="text-sm text-muted-foreground">
            {{ expiryLabel(email) }}
          </p>
        }

        @if (email.status === "failed") {
          <div
            class="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive"
          >
            <p class="font-medium">{{ email.errorCode }}</p>
            <p>{{ email.errorMessage }}</p>
          </div>
        }

        @if (email.status === "delivery_unknown") {
          <div class="rounded-lg border border-warning/30 bg-warning/5 p-4 text-sm" role="status">
            <p class="font-medium">Delivery outcome unknown</p>
            <p>
              The provider call started but its result could not be confirmed. The message may or
              may not have been sent; Andersend will not resend it automatically. An operator can
              resolve it with <code>pnpm queue:recovery</code>.
            </p>
          </div>
        }

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <volt-card class="lg:col-span-2">
            <volt-card-header>
              <volt-card-title>Content</volt-card-title>
              <volt-card-description>Rendered preview of what was sent.</volt-card-description>
            </volt-card-header>
            <volt-card-content>
              @switch (contentView()) {
                @case ("sensitive") {
                  <div
                    class="rounded-lg border border-border bg-muted/40 p-4 text-sm"
                    role="status"
                  >
                    <p class="font-medium">Content protected</p>
                    <p class="text-muted-foreground">
                      This message was declared sensitive. Its content is never exposed through the
                      API or this dashboard, and is erased once delivery settles.
                    </p>
                  </div>
                }
                @case ("purged") {
                  <div
                    class="rounded-lg border border-border bg-muted/40 p-4 text-sm"
                    role="status"
                  >
                    <p class="font-medium">Content removed</p>
                    <p class="text-muted-foreground">
                      The stored content was erased by the retention policy. Status and history
                      remain available; the message cannot be reconstructed or resent.
                    </p>
                  </div>
                }
                @case ("restricted") {
                  <div
                    class="rounded-lg border border-border bg-muted/40 p-4 text-sm"
                    role="status"
                  >
                    <p class="font-medium">Preview unavailable</p>
                    <p class="text-muted-foreground">
                      The API key used by this dashboard is not allowed to read message content
                      (<code>emails:content</code>).
                    </p>
                  </div>
                }
                @case ("error") {
                  <p class="text-sm text-muted-foreground" role="status">
                    The content could not be loaded.
                  </p>
                }
                @case ("stored") {
                  <volt-tabs [value]="content()?.html ? 'html' : 'text'">
                    <volt-tabs-list>
                      @if (content()?.html) {
                        <volt-tabs-trigger value="html">HTML</volt-tabs-trigger>
                      }
                      @if (content()?.text || !content()?.html) {
                        <volt-tabs-trigger value="text">Plain text</volt-tabs-trigger>
                      }
                    </volt-tabs-list>
                    <volt-tabs-content value="html">
                      <app-email-preview [html]="content()?.html ?? ''" />
                    </volt-tabs-content>
                    <volt-tabs-content value="text">
                      <pre
                        class="whitespace-pre-wrap wrap-anywhere rounded-lg border border-border bg-background p-4 text-sm"
                        >{{ content()?.text }}</pre
                      >
                    </volt-tabs-content>
                  </volt-tabs>
                }
              }
            </volt-card-content>
          </volt-card>

          <volt-card>
            <volt-card-header>
              <volt-card-title>Metadata</volt-card-title>
            </volt-card-header>
            <volt-card-content class="flex flex-col gap-3 text-sm">
              <div class="flex justify-between gap-2">
                <span class="shrink-0 text-muted-foreground">From</span>
                <span class="min-w-0 truncate text-right">{{ email.from }}</span>
              </div>
              <div class="flex justify-between gap-2">
                <span class="shrink-0 text-muted-foreground">To</span>
                <span class="min-w-0 truncate text-right">{{ email.to.join(", ") }}</span>
              </div>
              @if (email.cc.length) {
                <div class="flex justify-between gap-2">
                  <span class="shrink-0 text-muted-foreground">Cc</span>
                  <span class="min-w-0 truncate text-right">{{ email.cc.join(", ") }}</span>
                </div>
              }
              <div class="flex justify-between gap-2">
                <span class="shrink-0 text-muted-foreground">Template</span>
                <span>{{ email.templateSlug ?? "—" }}</span>
              </div>
              <div class="flex justify-between gap-2">
                <span class="shrink-0 text-muted-foreground">Provider ID</span>
                <span class="min-w-0 truncate text-right font-mono text-xs">{{
                  email.providerMessageId ?? "—"
                }}</span>
              </div>
              <div class="flex justify-between gap-2">
                <span class="shrink-0 text-muted-foreground">Idempotency key</span>
                <span class="min-w-0 truncate text-right font-mono text-xs">{{
                  content()?.idempotencyKey ?? "—"
                }}</span>
              </div>
              <div class="flex justify-between gap-2">
                <span class="shrink-0 text-muted-foreground">Created</span>
                <span>{{ formatDateTime(email.createdAt) }}</span>
              </div>
            </volt-card-content>
          </volt-card>
        </div>

        @if (email.delivery !== undefined && email.status === "sent") {
          <app-delivery-card [email]="email" />
        }

        <volt-card>
          <volt-card-header>
            <volt-card-title>Event timeline</volt-card-title>
          </volt-card-header>
          <volt-card-content>
            <ol class="flex flex-col gap-4">
              @for (event of events(); track event.id) {
                <li class="flex items-start gap-3">
                  <span class="mt-0.5" [class]="eventIconClass(event.type)">
                    @switch (event.type) {
                      @case ("queued") {
                        <lmn-clock [size]="16" />
                      }
                      @case ("processing") {
                        <lmn-arrow-path [size]="16" />
                      }
                      @case ("failed") {
                        <lmn-x-circle [size]="16" />
                      }
                      @case ("retry_scheduled") {
                        <lmn-arrow-path [size]="16" />
                      }
                      @case ("delivery_unknown") {
                        <lmn-clock [size]="16" />
                      }
                      @default {
                        <lmn-check-circle [size]="16" />
                      }
                    }
                  </span>
                  <div>
                    <p class="text-sm font-medium capitalize">{{ eventLabel(event.type) }}</p>
                    <p class="text-xs text-muted-foreground">
                      {{ formatDateTime(event.createdAt) }}
                    </p>
                    @if (eventNote(event, email.expiresAt); as note) {
                      <p class="text-xs text-muted-foreground">{{ note }}</p>
                    }
                  </div>
                </li>
              }
            </ol>
          </volt-card-content>
        </volt-card>
      }
    </div>
  `,
})
export default class EmailDetailsPage {
  private readonly api = inject(ApiClientService);
  private readonly route = inject(ActivatedRoute);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly email = signal<EmailResponse | null>(null);
  protected readonly events = signal<EmailEvent[]>([]);
  protected readonly content = signal<EmailContentResponse | null>(null);
  protected readonly contentView = signal<
    "stored" | "sensitive" | "purged" | "restricted" | "error"
  >("restricted");
  protected readonly formatDateTime = formatDateTime;
  protected readonly subjectLabel = emailSubjectLabel;

  private pollTimeoutId: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    this.route.paramMap.subscribe(() => void this.load());
    inject(DestroyRef).onDestroy(() => clearTimeout(this.pollTimeoutId));
  }

  async load(): Promise<void> {
    const id = this.route.snapshot.paramMap.get("id");
    if (!id) return;

    clearTimeout(this.pollTimeoutId);
    this.loading.set(true);
    this.error.set(null);
    try {
      const [email, events] = await Promise.all([
        this.api.client.emails.get(id),
        this.api.client.emails.getEvents(id),
      ]);
      this.email.set(email);
      this.events.set(events);
      await this.loadContent(email);

      if (email.status === "queued" || email.status === "processing") {
        this.pollTimeoutId = setTimeout(() => void this.load(), 2000);
      }
    } catch {
      this.error.set("Could not load this email from the API.");
    } finally {
      this.loading.set(false);
    }
  }

  /** Content is a separate, separately authorized read; sensitive/purged states skip the request. */
  private async loadContent(email: EmailResponse): Promise<void> {
    this.content.set(null);
    if (email.contentState !== "stored") {
      this.contentView.set(email.contentState);
      return;
    }
    try {
      const content = await this.api.client.emails.getContent(email.id);
      this.content.set(content);
      this.contentView.set(content.contentState);
    } catch (error) {
      this.contentView.set(
        error instanceof DashboardApiError && error.status === 403 ? "restricted" : "error",
      );
    }
  }

  protected expiryLabel(email: EmailResponse): string {
    const when = formatDateTime(email.expiresAt!);
    return email.status === "queued" || email.status === "processing"
      ? `Must be sent before ${when}; it is never sent after that.`
      : `Expiry deadline: ${when}.`;
  }

  protected readonly eventNote = eventNote;

  protected eventLabel(type: EmailEvent["type"]): string {
    return type.replace(/_/g, " ");
  }

  protected eventIconClass(type: EmailEvent["type"]): string {
    if (type === "failed") return "text-destructive";
    if (type === "content_purged") return "text-muted-foreground";
    if (type === "delivery_unknown") return "text-warning";
    if (type === "queued" || type === "processing" || type === "retry_scheduled") {
      return "text-muted-foreground";
    }
    return "text-success";
  }
}
