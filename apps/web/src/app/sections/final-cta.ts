import { ChangeDetectionStrategy, Component } from "@angular/core";
import { buttonVariants } from "@voltui/components";
import { MoveInViewDirective } from "angular-movement";
import { LmnGithubIcon } from "lumen-icons/github";
import { AppCodePanel } from "../shared/code-panel";
import { ONBOARDING_URL, REPO_URL } from "../shared/links";

const QUICKSTART = `git clone https://github.com/Andersseen/andersend.git && cd andersend
pnpm setup:local   # install, migrate and seed local D1
pnpm dev           # API :8787 · dashboard :5173 · this page :4200

# a key for your app, printed once
pnpm api-key:create --name my-app-local`;

@Component({
  selector: "app-final-cta",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective, AppCodePanel, LmnGithubIcon],
  template: `
    <section
      id="start"
      aria-labelledby="cta-title"
      class="mx-auto max-w-7xl px-4 py-24 sm:px-6 lg:px-8 lg:py-32"
    >
      <div class="grid gap-12 lg:grid-cols-2 lg:items-center">
        <div moveInView="fade-up">
          <h2
            id="cta-title"
            class="font-display text-5xl leading-[0.98] tracking-[-0.015em] text-balance sm:text-7xl"
          >
            Run the whole stack <em class="text-signal">on your laptop.</em>
          </h2>
          <p class="mt-6 max-w-md text-lg leading-relaxed text-muted-foreground">
            A mock provider, a seeded database and the dashboard, with no Cloudflare account.
            Sending to fail&#64;example.com takes the failure path.
          </p>
          <div class="mt-9 flex flex-col gap-3 sm:flex-row">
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
              Onboard an application
              <span class="sr-only">(opens in a new tab)</span>
            </a>
          </div>
        </div>
        <div moveInView="fade-up" class="min-w-0">
          <app-code-panel
            filename="~/andersend"
            language="shell"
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
  protected readonly primaryCta = buttonVariants({ variant: "solid", size: "lg" });
  protected readonly secondaryCta = buttonVariants({ variant: "outline", size: "lg" });
}
