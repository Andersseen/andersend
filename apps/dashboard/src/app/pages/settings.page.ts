import type { RouteMeta } from "@analogjs/router";
import { ChangeDetectionStrategy, Component, inject, signal } from "@angular/core";
import type { HealthResponse } from "@andersseen/contracts";
import {
  VoltBadge,
  VoltCard,
  VoltCardContent,
  VoltCardHeader,
  VoltCardTitle,
  VoltSkeleton,
} from "@voltui/components";
import { ApiClientService } from "../core/api-client.service";
import { CURRENT_PROJECT } from "../core/project";
import { ThemeService, type ThemePreference } from "../core/theme.service";
import { AppErrorState } from "../shared/error-state";

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "System" },
];

export const routeMeta: RouteMeta = { title: "Settings" };

@Component({
  selector: "app-settings-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    VoltBadge,
    VoltCard,
    VoltCardHeader,
    VoltCardTitle,
    VoltCardContent,
    VoltSkeleton,
    AppErrorState,
  ],
  template: `
    <div class="flex flex-col gap-6">
      <div>
        <h1 class="font-display text-3xl">Settings</h1>
        <p class="text-sm text-muted-foreground">How this dashboard is connected.</p>
      </div>

      <volt-card>
        <volt-card-header>
          <volt-card-title>Project</volt-card-title>
        </volt-card-header>
        <volt-card-content class="flex flex-col gap-3 text-sm">
          <div class="flex items-center justify-between gap-3">
            <span class="text-muted-foreground">{{ project ? "Name" : "Scope" }}</span>
            <span class="text-right">{{
              project ?? "The single project of the dashboard's API key"
            }}</span>
          </div>
          <div class="flex items-center justify-between gap-3">
            <span class="text-muted-foreground">Dashboard address</span>
            <span class="font-mono text-xs">{{ host }}</span>
          </div>
        </volt-card-content>
      </volt-card>

      @if (error()) {
        <app-error-state [message]="error()!" (retry)="load()" />
      } @else if (loading()) {
        <volt-skeleton height="10rem" />
      } @else if (health(); as health) {
        <volt-card>
          <volt-card-header>
            <volt-card-title>Environment</volt-card-title>
          </volt-card-header>
          <volt-card-content class="flex flex-col gap-3 text-sm">
            <div class="flex items-center justify-between">
              <span class="text-muted-foreground">Environment</span>
              <volt-badge variant="outline">{{ health.environment }}</volt-badge>
            </div>
            <div class="flex items-center justify-between">
              <span class="text-muted-foreground">Active email provider</span>
              <volt-badge variant="secondary">{{
                health.provider === "cloudflare"
                  ? "Cloudflare Email Service"
                  : health.provider === "invalid"
                    ? "Misconfigured (see API health)"
                    : "Mock provider"
              }}</volt-badge>
            </div>
            <div class="flex items-center justify-between">
              <span class="text-muted-foreground">Database connectivity</span>
              <volt-badge [variant]="health.database === 'connected' ? 'secondary' : 'destructive'">
                {{ health.database }}
              </volt-badge>
            </div>
          </volt-card-content>
        </volt-card>
      }

      <volt-card>
        <volt-card-header>
          <volt-card-title>Appearance</volt-card-title>
        </volt-card-header>
        <volt-card-content>
          <div class="flex gap-2" role="radiogroup" aria-label="Theme preference">
            @for (option of themeOptions; track option.value) {
              <button
                type="button"
                role="radio"
                [attr.aria-checked]="theme.preference() === option.value"
                class="rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors"
                [class]="
                  theme.preference() === option.value
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border bg-background text-foreground hover:bg-muted'
                "
                (click)="theme.setPreference(option.value)"
              >
                {{ option.label }}
              </button>
            }
          </div>
        </volt-card-content>
      </volt-card>
    </div>
  `,
})
export default class SettingsPage {
  private readonly api = inject(ApiClientService);
  protected readonly project = inject(CURRENT_PROJECT);
  protected readonly theme = inject(ThemeService);

  protected readonly themeOptions = THEME_OPTIONS;
  protected readonly host = window.location.host;
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  protected readonly health = signal<HealthResponse | null>(null);

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      this.health.set(await this.api.client.health.get());
    } catch {
      this.error.set("Could not load environment information from the API.");
    } finally {
      this.loading.set(false);
    }
  }
}
