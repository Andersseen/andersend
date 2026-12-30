import { ChangeDetectionStrategy, Component } from "@angular/core";
import { LmnGithubIcon } from "lumen-icons/github";
import { ARCHITECTURE_URL, LICENSE_URL, ONBOARDING_URL, REPO_URL, SDK_README_URL } from "./links";

@Component({
  selector: "app-site-footer",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LmnGithubIcon],
  template: `
    <footer class="scope-ink overflow-hidden">
      <div class="mx-auto max-w-7xl px-4 pt-16 pb-8 sm:px-6 lg:px-8">
        <div class="flex flex-col gap-10 md:flex-row md:items-start md:justify-between">
          <p class="max-w-sm text-sm leading-relaxed text-ink-muted">
            Transactional email API on Cloudflare Workers, built and run by one developer for their
            own applications.
          </p>
          <nav aria-label="Documentation">
            <ul class="grid gap-x-12 gap-y-2 text-sm sm:grid-cols-2">
              <li><a [href]="sdkUrl" [class]="linkClass">SDK guide</a></li>
              <li><a [href]="onboardingUrl" [class]="linkClass">Consumer onboarding</a></li>
              <li><a [href]="architectureUrl" [class]="linkClass">Architecture</a></li>
              <li><a [href]="licenseUrl" [class]="linkClass">MIT license</a></li>
              <li>
                <a [href]="repoUrl" [class]="linkClass + ' inline-flex items-center gap-1.5'">
                  <lmn-github [size]="14" />
                  Source on GitHub
                </a>
              </li>
            </ul>
          </nav>
        </div>
        <!-- Decorative wordmark, drawn as SVG so it scales with the column. -->
        <svg
          aria-hidden="true"
          focusable="false"
          viewBox="0 0 1000 190"
          class="mt-16 block w-full text-ink-foreground/[0.07] select-none"
        >
          <text
            x="0"
            y="160"
            textLength="1000"
            lengthAdjust="spacingAndGlyphs"
            fill="currentColor"
            font-family="Instrument Serif, ui-serif, Georgia, serif"
            font-size="210"
          >
            Andersend
          </text>
        </svg>
      </div>
    </footer>
  `,
})
export class AppSiteFooter {
  protected readonly repoUrl = REPO_URL;
  protected readonly sdkUrl = SDK_README_URL;
  protected readonly onboardingUrl = ONBOARDING_URL;
  protected readonly architectureUrl = ARCHITECTURE_URL;
  protected readonly licenseUrl = LICENSE_URL;
  protected readonly linkClass =
    "rounded-sm text-ink-muted underline-offset-4 transition-colors hover:text-ink-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal-soft";
}
