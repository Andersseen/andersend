import { ChangeDetectionStrategy, Component } from "@angular/core";
import { buttonVariants } from "@voltui/components";
import { MoveInViewDirective } from "angular-movement";
import { LmnGithubIcon } from "lumen-icons/github";
import { AppCodePanel } from "../shared/code-panel";
import { ONBOARDING_URL, REPO_URL } from "../shared/links";

interface Step {
  readonly title: string;
  readonly filename: string;
  readonly code: string;
}

/** Tried in a clean clone; the last one answers 202 and the email shows up in the dashboard. */
const STEPS: readonly Step[] = [
  {
    title: "Start everything",
    filename: "Terminal 1",
    code: `git clone https://github.com/Andersseen/andersend.git
cd andersend
pnpm setup:local   # install, create and fill the local database
pnpm dev           # API :8787 · dashboard :5173`,
  },
  {
    title: "Create a key for your app",
    filename: "Terminal 2, in andersend",
    code: `pnpm api-key:create --name my-app-local   # shown once`,
  },
  {
    title: "Send an email with that key",
    filename: "Terminal 2",
    code: `ANDERSEND_API_KEY="paste-the-key-here"
curl http://localhost:8787/v1/emails \\
  -H "Authorization: Bearer $ANDERSEND_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"to":["you@example.com"],"subject":"Hello","text":"It works."}'`,
  },
];

@Component({
  selector: "app-final-cta",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective, AppCodePanel, LmnGithubIcon],
  template: `
    <section
      id="start"
      aria-labelledby="cta-title"
      class="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8 lg:py-32"
    >
      <div class="grid gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div moveInView="fade-up" class="lg:sticky lg:top-28 lg:self-start">
          <h2
            id="cta-title"
            class="font-display text-5xl leading-[0.98] tracking-[-0.015em] text-balance sm:text-7xl"
          >
            Run the whole stack <em class="text-signal">on your laptop.</em>
          </h2>
          <p class="mt-6 max-w-md text-lg leading-relaxed text-muted-foreground">
            A mock provider, a seeded database and the dashboard, with no Cloudflare account. You
            need Git, Node.js 22 or newer and pnpm.
          </p>
          <div class="mt-9 flex flex-col gap-3 sm:flex-row">
            <a [class]="primaryCta" [href]="repoUrl" target="_blank" rel="noopener noreferrer">
              <lmn-github [size]="16" />
              See the repository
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
        <ol class="flex min-w-0 flex-col gap-10">
          @for (step of steps; track step.title) {
            <li moveInView="fade-up" class="min-w-0">
              <h3 class="mb-3 flex items-baseline gap-3 text-base font-medium">
                <span class="font-mono text-xs text-signal" aria-hidden="true">{{
                  $index + 1
                }}</span>
                {{ step.title }}
              </h3>
              <app-code-panel
                [filename]="step.filename"
                language="shell"
                [label]="step.title"
                [code]="step.code"
              />
            </li>
          }
          <li moveInView="fade-up" class="min-w-0">
            <h3 class="mb-3 flex items-baseline gap-3 text-base font-medium">
              <span class="font-mono text-xs text-signal" aria-hidden="true">4</span>
              See what happened
            </h3>
            <p class="text-[15px] leading-relaxed text-muted-foreground">
              Open
              <a href="http://localhost:5173/emails" [class]="linkClass">localhost:5173/emails</a>:
              your email is there, with its timeline. Nothing leaves your laptop, so the local
              provider marks it as delivered. Send to
              <code class="font-mono text-[13px] text-foreground">fail&#64;example.com</code> to see
              a failure.
            </p>
          </li>
        </ol>
      </div>
    </section>
  `,
})
export class AppFinalCta {
  protected readonly repoUrl = REPO_URL;
  protected readonly onboardingUrl = ONBOARDING_URL;
  protected readonly steps = STEPS;
  protected readonly linkClass =
    "rounded-sm text-foreground underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
  protected readonly primaryCta = buttonVariants({ variant: "solid", size: "lg" });
  protected readonly secondaryCta = buttonVariants({ variant: "outline", size: "lg" });
}
