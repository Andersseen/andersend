import { ChangeDetectionStrategy, Component } from "@angular/core";
import { buttonVariants } from "@voltui/components";
import { MoveInViewDirective } from "angular-movement";
import { LmnBookOpenIcon } from "lumen-icons/book-open";
import { LmnGithubIcon } from "lumen-icons/github";
import { AppCodePanel } from "../shared/code-panel";
import { ONBOARDING_URL, REPO_URL } from "../shared/links";

const QUICKSTART = `git clone https://github.com/Andersseen/andersend.git
cd andersend
pnpm setup:local   # install, migrate and seed local D1
pnpm dev           # API :8787 · dashboard :5173 · this page :4200

# mint a local key for your app (printed once)
pnpm api-key:create --name my-app-local`;

@Component({
  selector: "app-final-cta",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective, AppCodePanel, LmnGithubIcon, LmnBookOpenIcon],
  template: `
    <section aria-labelledby="cta-title" class="mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <div
        moveInView="fade-up"
        class="grid gap-10 rounded-2xl border border-border bg-surface p-6 sm:p-10 lg:grid-cols-2 lg:items-center"
      >
        <div>
          <h2 id="cta-title" class="text-3xl font-bold tracking-tight text-balance sm:text-4xl">
            Run the whole stack locally.
          </h2>
          <p class="mt-4 max-w-md leading-relaxed text-muted-foreground">
            A mock provider, a seeded database and the dashboard, with no Cloudflare account.
            Sending to fail&#64;example.com exercises the failure path.
          </p>
          <div class="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <a [class]="primaryCta" [href]="repoUrl" target="_blank" rel="noopener noreferrer">
              <lmn-github [size]="16" />
              Clone the repository
              <span class="sr-only">(opens in a new tab)</span>
            </a>
            <a
              [class]="secondaryCta"
              [href]="onboardingUrl"
              target="_blank"
              rel="noopener noreferrer"
            >
              <lmn-book-open [size]="16" />
              Onboard an application
              <span class="sr-only">(opens in a new tab)</span>
            </a>
          </div>
        </div>

        <div class="min-w-0">
          <app-code-panel
            filename="terminal"
            language="Shell"
            label="Local quick start commands"
            [code]="quickstart"
          />
        </div>
      </div>
    </section>
  `,
})
export class AppFinalCta {
  protected readonly repoUrl = REPO_URL;
  protected readonly onboardingUrl = ONBOARDING_URL;
  protected readonly quickstart = QUICKSTART;
  protected readonly primaryCta = buttonVariants({ variant: "solid" });
  protected readonly secondaryCta = buttonVariants({ variant: "outline" });
}
