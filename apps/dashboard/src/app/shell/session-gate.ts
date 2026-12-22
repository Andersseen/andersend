import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  output,
  viewChild,
} from "@angular/core";
import { VoltButton, VoltSkeleton } from "@voltui/components";
import { SessionService } from "../core/session.service";

interface Notice {
  title: string;
  detail: string;
  action: "reload" | "retry";
  actionLabel: string;
}

/** Shown instead of the routed page whenever the dashboard cannot or must not show data. */
@Component({
  selector: "app-session-gate",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [VoltButton, VoltSkeleton],
  host: { class: "block" },
  template: `
    @if (notice(); as notice) {
      <section
        #panel
        tabindex="-1"
        role="alert"
        class="mx-auto flex max-w-lg flex-col items-start gap-3 rounded-xl border border-border bg-surface p-6 outline-none"
      >
        <h1 class="text-xl font-semibold tracking-tight">{{ notice.title }}</h1>
        <p class="text-sm text-muted-foreground">{{ notice.detail }}</p>
        <div class="flex flex-wrap items-center gap-4">
          <volt-button (click)="act(notice.action)">{{ notice.actionLabel }}</volt-button>
          @if (showLogout()) {
            <a class="text-sm font-medium text-primary hover:underline" [href]="logoutUrl">
              Sign out
            </a>
          }
        </div>
      </section>
    } @else {
      <div role="status" class="flex flex-col gap-4">
        <span class="sr-only">Checking your session…</span>
        <volt-skeleton height="4rem" />
        <volt-skeleton height="16rem" />
      </div>
    }
  `,
})
export class AppSessionGate {
  private readonly sessions = inject(SessionService);
  private readonly panel = viewChild<ElementRef<HTMLElement>>("panel");

  readonly retry = output<void>();
  protected readonly logoutUrl = "/cdn-cgi/access/logout";
  protected readonly showLogout = computed(() => this.sessions.state().kind === "forbidden");

  protected readonly notice = computed<Notice | null>(() => {
    const state = this.sessions.state();
    switch (state.kind) {
      case "unauthenticated":
        return {
          title: "Sign-in required",
          detail: "Your session is missing or has expired. Reload to sign in again.",
          action: "reload",
          actionLabel: "Sign in again",
        };
      case "forbidden":
        return {
          title: "Access denied",
          detail: "This account is not allowed to use the dashboard.",
          action: "reload",
          actionLabel: "Reload",
        };
      case "unavailable":
        return {
          title: "Dashboard unavailable",
          detail: state.message,
          action: "retry",
          actionLabel: "Try again",
        };
      case "ready":
        return state.session.apiConfigured
          ? null
          : {
              title: "API connection not configured",
              detail: `The dashboard server is missing or has an invalid value for: ${state.session.missingConfig.join(", ")}.`,
              action: "retry",
              actionLabel: "Check again",
            };
      default:
        return null;
    }
  });

  constructor() {
    // Move focus to the notice when it replaces a page the user was interacting with.
    effect(() => this.panel()?.nativeElement.focus());
  }

  protected act(action: Notice["action"]): void {
    if (action === "reload") window.location.reload();
    else this.retry.emit();
  }
}
