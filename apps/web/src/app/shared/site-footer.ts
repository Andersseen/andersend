import { ChangeDetectionStrategy, Component } from "@angular/core";
import { LmnGithubIcon } from "lumen-icons/github";
import { ARCHITECTURE_URL, ONBOARDING_URL, REPO_URL, SDK_README_URL } from "./links";

@Component({
  selector: "app-site-footer",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LmnGithubIcon],
  template: `
    <footer class="border-t border-border">
      <div
        class="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between"
      >
        <div class="max-w-sm">
          <p class="flex items-center gap-2 text-sm font-semibold">
            <span
              aria-hidden="true"
              class="flex h-6 w-6 items-center justify-center rounded-md bg-primary text-xs font-bold text-primary-foreground"
              >A</span
            >
            Andersend
          </p>
          <p class="mt-2 text-sm text-muted-foreground">
            Transactional email API on Cloudflare Workers, built and run by one developer for their
            own applications.
          </p>
        </div>

        <nav aria-label="Documentation">
          <ul class="grid gap-2 text-sm sm:grid-cols-2 sm:gap-x-10">
            <li><a [href]="sdkUrl" [class]="linkClass">SDK guide</a></li>
            <li><a [href]="onboardingUrl" [class]="linkClass">Consumer onboarding</a></li>
            <li><a [href]="architectureUrl" [class]="linkClass">Architecture</a></li>
            <li>
              <a [href]="repoUrl" [class]="linkClass + ' inline-flex items-center gap-1.5'">
                <lmn-github [size]="14" />
                Source on GitHub
              </a>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  `,
})
export class AppSiteFooter {
  protected readonly repoUrl = REPO_URL;
  protected readonly sdkUrl = SDK_README_URL;
  protected readonly onboardingUrl = ONBOARDING_URL;
  protected readonly architectureUrl = ARCHITECTURE_URL;
  protected readonly linkClass =
    "rounded-sm text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
}
