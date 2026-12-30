import type { RouteMeta } from "@analogjs/router";
import { ChangeDetectionStrategy, Component, inject, signal } from "@angular/core";
import type { ApiKey } from "@andersseen/contracts";
import {
  VoltBadge,
  VoltCard,
  VoltCardContent,
  VoltCardDescription,
  VoltCardHeader,
  VoltCardTitle,
  VoltSkeleton,
} from "@voltui/components";
import { ApiClientService } from "../core/api-client.service";
import { AppEmptyState } from "../shared/empty-state";
import { AppErrorState } from "../shared/error-state";
import { formatDateTime } from "../shared/format";

const LIMIT_LABELS = [
  ["requestsPerMinute", "Requests / minute"],
  ["emailsPerHour", "Emails / hour"],
  ["emailsPerDay", "Emails / day"],
] as const;

export const routeMeta: RouteMeta = { title: "API keys" };

@Component({
  selector: "app-api-keys-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    VoltBadge,
    VoltCard,
    VoltCardHeader,
    VoltCardTitle,
    VoltCardDescription,
    VoltCardContent,
    VoltSkeleton,
    AppEmptyState,
    AppErrorState,
  ],
  template: `
    <div class="flex flex-col gap-6">
      <div>
        <h1 class="font-display text-3xl">API keys</h1>
        <p class="text-sm text-muted-foreground">
          Every key of this project. Read-only: keys are created and changed with the operator
          scripts.
        </p>
      </div>

      @if (error()) {
        <app-error-state [message]="error()!" (retry)="load()" />
      } @else if (loading()) {
        <div role="status">
          <span class="sr-only">Loading API keys…</span>
          <volt-skeleton height="10rem" />
        </div>
      } @else if (keys().length === 0) {
        <app-empty-state title="No API keys" description="This project has no API keys yet." />
      } @else {
        <ul class="flex flex-col gap-4">
          @for (key of keys(); track key.id) {
            <li>
              <volt-card>
                <volt-card-header class="flex flex-row items-start justify-between gap-3">
                  <div class="min-w-0">
                    <volt-card-title>{{ key.name }}</volt-card-title>
                    <volt-card-description>
                      <code class="font-mono">{{ key.prefix }}••••••••</code>
                    </volt-card-description>
                  </div>
                  <volt-badge [variant]="key.revokedAt ? 'destructive' : 'secondary'">
                    {{ key.revokedAt ? "Revoked" : "Active" }}
                  </volt-badge>
                </volt-card-header>
                <volt-card-content class="flex flex-col gap-4 text-sm">
                  <dl class="grid grid-cols-2 gap-4 sm:grid-cols-3">
                    <div>
                      <dt class="text-xs font-medium text-muted-foreground">Created</dt>
                      <dd>{{ formatDateTime(key.createdAt) }}</dd>
                    </div>
                    <div>
                      <dt class="text-xs font-medium text-muted-foreground">Last used</dt>
                      <dd>{{ key.lastUsedAt ? formatDateTime(key.lastUsedAt) : "Never" }}</dd>
                    </div>
                    @if (key.revokedAt) {
                      <div>
                        <dt class="text-xs font-medium text-muted-foreground">Revoked</dt>
                        <dd>{{ formatDateTime(key.revokedAt) }}</dd>
                      </div>
                    }
                    @if (key.sendLimits; as limits) {
                      @for (limit of limitLabels; track limit[0]) {
                        <div>
                          <dt class="text-xs font-medium text-muted-foreground">{{ limit[1] }}</dt>
                          <dd>
                            {{ limits[limit[0]].limit }}
                            <span class="text-xs text-muted-foreground">{{
                              limits[limit[0]].overridden ? "(key override)" : "(default)"
                            }}</span>
                          </dd>
                        </div>
                      }
                    } @else {
                      <div>
                        <dt class="text-xs font-medium text-muted-foreground">Sending limits</dt>
                        <dd>Not reported by this API version</dd>
                      </div>
                    }
                  </dl>
                  <div>
                    <p class="text-xs font-medium text-muted-foreground">Permissions</p>
                    <ul class="flex flex-wrap gap-1.5 pt-1" aria-label="Permissions">
                      @for (scope of key.scopes; track scope) {
                        <li>
                          <volt-badge variant="outline">{{ scope }}</volt-badge>
                        </li>
                      } @empty {
                        <li class="text-muted-foreground">None</li>
                      }
                    </ul>
                  </div>
                </volt-card-content>
              </volt-card>
            </li>
          }
        </ul>
      }
    </div>
  `,
})
export default class ApiKeysPage {
  private readonly api = inject(ApiClientService);

  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly keys = signal<ApiKey[]>([]);
  protected readonly formatDateTime = formatDateTime;
  protected readonly limitLabels = LIMIT_LABELS;

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.keys.set(await this.api.client.apiKeys.list());
    } catch {
      this.error.set("Could not load API keys from the API.");
    } finally {
      this.loading.set(false);
    }
  }
}
