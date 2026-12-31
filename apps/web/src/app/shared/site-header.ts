import { ChangeDetectionStrategy, Component, computed, input } from "@angular/core";
import { buttonVariants } from "@voltui/components";
import { LmnGithubIcon } from "lumen-icons/github";
import { REPO_URL } from "./links";
import { AppThemeSwitcher } from "./theme-switcher";

interface NavLink {
  readonly href: string;
  readonly label: string;
}

const NAV_LINKS: readonly NavLink[] = [
  { href: "#sdk", label: "SDK" },
  { href: "#dashboard", label: "Dashboard" },
  { href: "#guarantees", label: "Guarantees" },
  { href: "#limits", label: "Limits" },
  { href: "#status", label: "Status" },
  { href: "/docs", label: "Docs" },
];

@Component({
  selector: "app-site-header",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AppThemeSwitcher, LmnGithubIcon],
  template: `
    <a
      href="#main"
      class="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:shadow-lg focus:outline-2 focus:outline-ring"
    >
      Skip to content
    </a>
    <header
      class="sticky top-0 z-40 border-b border-border bg-background/95 backdrop-blur-md supports-[backdrop-filter]:bg-background/90"
    >
      <div
        class="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8"
      >
        <a
          [href]="home() + '#top'"
          class="flex items-center gap-2 rounded-md text-base font-semibold tracking-tight focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
        >
          <span
            aria-hidden="true"
            class="flex h-7 w-7 items-center justify-center rounded-lg bg-foreground font-display text-lg text-background"
            >a</span
          >
          <span class="text-[15px]">Andersend</span>
        </a>

        <nav aria-label="Primary" class="hidden md:block">
          <ul class="flex items-center gap-6 text-sm font-medium text-muted-foreground">
            @for (link of links(); track link.href) {
              <li>
                <a [href]="link.href" [class]="navLinkClass">{{ link.label }}</a>
              </li>
            }
          </ul>
        </nav>

        <div class="flex items-center gap-2">
          <app-theme-switcher />
          <a
            [href]="repoUrl"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Source code on GitHub (opens in a new tab)"
            [class]="sourceButtonClass"
          >
            <lmn-github [size]="16" />
            <span class="hidden sm:inline">GitHub</span>
          </a>
        </div>
      </div>

      <!-- Narrow screens: the same links as a horizontally scrollable row instead of a menu. -->
      <nav aria-label="Sections" class="border-t border-border md:hidden">
        <ul
          class="mx-auto flex max-w-7xl gap-5 overflow-x-auto px-4 py-2 text-sm font-medium whitespace-nowrap text-muted-foreground sm:px-6"
        >
          @for (link of links(); track link.href) {
            <li>
              <a [href]="link.href" [class]="navLinkClass">{{ link.label }}</a>
            </li>
          }
        </ul>
      </nav>
    </header>
  `,
})
export class AppSiteHeader {
  /** Where the landing page's sections are: "" on the page itself, "/" from any other. */
  readonly home = input("");

  protected readonly links = computed(() =>
    NAV_LINKS.map(({ href, label }) => ({
      label,
      href: href.startsWith("#") ? this.home() + href : href,
    })),
  );
  protected readonly repoUrl = REPO_URL;
  protected readonly sourceButtonClass = buttonVariants({ variant: "outline", size: "sm" });
  protected readonly navLinkClass =
    "inline-block rounded-sm py-1 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
}
