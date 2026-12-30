import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  viewChild,
} from "@angular/core";
import { RouterLink, RouterOutlet } from "@angular/router";
import {
  VoltAvatar,
  VoltAvatarFallback,
  VoltBadge,
  VoltDrawer,
  VoltDrawerContent,
  VoltDrawerOverlay,
  VoltDrawerTitle,
} from "@voltui/components";
import { LmnBars3Icon } from "lumen-icons/bars-3";
import { ApiClientService } from "../core/api-client.service";
import { SessionService } from "../core/session.service";
import { AppSessionGate } from "./session-gate";
import { AppApiStatusIndicator } from "./api-status-indicator";
import { AppProjectSwitcher } from "./project-switcher";
import { AppNavList } from "./nav-list";
import { AppThemeSwitcher } from "./theme-switcher";

@Component({
  selector: "app-shell",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    RouterOutlet,
    AppNavList,
    AppProjectSwitcher,
    AppThemeSwitcher,
    AppApiStatusIndicator,
    AppSessionGate,
    VoltAvatar,
    VoltAvatarFallback,
    VoltBadge,
    VoltDrawer,
    VoltDrawerOverlay,
    VoltDrawerContent,
    VoltDrawerTitle,
    LmnBars3Icon,
  ],
  template: `
    <div class="min-h-screen bg-background text-foreground">
      <a
        href="#main-content"
        (click)="skipToContent($event)"
        class="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        Skip to content
      </a>

      <div class="mx-auto flex min-h-screen w-full max-w-[1600px]">
        <aside
          class="sticky top-0 hidden h-screen w-64 shrink-0 flex-col gap-6 border-r border-border bg-surface p-4 md:flex"
        >
          <a
            routerLink="/"
            class="flex items-center gap-2 px-2 py-1 text-lg font-semibold tracking-tight"
          >
            <span
              aria-hidden="true"
              class="flex h-7 w-7 items-center justify-center rounded-lg bg-foreground font-display text-lg font-normal text-background"
              >a</span
            >
            Andersend
          </a>
          <app-nav-list class="flex-1" />
          <div class="border-t border-border pt-4">
            @if (ready()) {
              <app-api-status-indicator />
            }
          </div>
        </aside>

        <div class="flex min-h-screen min-w-0 flex-1 flex-col">
          <header
            class="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-border bg-background/95 px-4 py-3 backdrop-blur sm:px-6"
          >
            <div class="flex items-center gap-3 md:hidden">
              <button
                type="button"
                class="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label="Open navigation menu"
                [voltDrawer]="mobileNavTpl"
              >
                <lmn-bars-3 [size]="16" />
              </button>
              <span class="hidden text-sm font-semibold sm:inline">Andersend</span>
            </div>

            <div class="flex min-w-0 flex-1 items-center gap-2">
              <app-project-switcher />
              @if (sessions.session(); as session) {
                <volt-badge variant="outline" class="hidden md:inline-flex">{{
                  session.mode === "local" ? "Local" : "Production"
                }}</volt-badge>
              }
            </div>

            <div class="flex min-w-0 items-center gap-3">
              <app-theme-switcher />
              @if (sessions.session(); as session) {
                <div
                  class="flex min-w-0 items-center gap-2 rounded-lg border border-border px-2 py-1.5"
                >
                  <volt-avatar class="h-7 w-7">
                    <volt-avatar-fallback class="text-xs">{{ initial() }}</volt-avatar-fallback>
                  </volt-avatar>
                  <span class="hidden truncate text-sm font-medium sm:inline">{{
                    session.email ?? "Local development"
                  }}</span>
                </div>
                @if (session.mode === "access") {
                  <a
                    href="/cdn-cgi/access/logout"
                    class="whitespace-nowrap rounded-md text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    Sign out
                  </a>
                }
              }
            </div>
          </header>

          <main #main id="main-content" tabindex="-1" class="flex-1 outline-none p-4 sm:p-6 lg:p-8">
            @if (ready()) {
              <router-outlet />
            } @else {
              <app-session-gate (retry)="loadSession()" />
            }
          </main>
        </div>
      </div>
    </div>

    <ng-template #mobileNavTpl let-close="close">
      <div voltDrawerOverlay></div>
      <div voltDrawerContent side="left" class="flex flex-col gap-6 p-4">
        <h2 voltDrawerTitle class="px-2 text-lg font-semibold">Andersend</h2>
        <app-nav-list (linkActivated)="close()" />
      </div>
    </ng-template>
  `,
})
export class AppShell {
  protected readonly sessions = inject(SessionService);
  private readonly api = inject(ApiClientService);

  protected readonly ready = this.sessions.ready;
  protected readonly initial = computed(() =>
    (this.sessions.session()?.email ?? "L").charAt(0).toUpperCase(),
  );

  private readonly main = viewChild.required<ElementRef<HTMLElement>>("main");

  constructor() {
    this.loadSession();
  }

  /** The browser would resolve the link against `<base href="/">` and leave the page. */
  protected skipToContent(event: Event): void {
    event.preventDefault();
    this.main().nativeElement.focus();
  }

  protected loadSession(): void {
    void this.sessions.load(this.api.client);
  }
}
