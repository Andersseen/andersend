import { ChangeDetectionStrategy, Component } from "@angular/core";
import { buttonVariants } from "@voltui/components";
import { LmnArrowRightIcon } from "lumen-icons/arrow-right";
import { LmnGithubIcon } from "lumen-icons/github";
import { REPO_URL } from "../shared/links";
import { AppSendTrace } from "../shared/send-trace";

@Component({
  selector: "app-hero",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AppSendTrace, LmnGithubIcon, LmnArrowRightIcon],
  template: `
    <section id="top" aria-labelledby="hero-title" class="relative isolate overflow-hidden">
      <div aria-hidden="true" class="bg-dot-grid absolute inset-0 -z-10"></div>

      <div
        class="mx-auto grid max-w-7xl gap-14 px-4 pt-14 pb-20 sm:px-6 sm:pt-20 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center lg:gap-16 lg:px-8 lg:pt-24 lg:pb-28"
      >
        <!-- CSS, not Angular Movement: this is on screen before any script runs. -->
        <div class="rise-in-group">
          <p
            class="rise-in inline-flex items-center gap-2 rounded-full border border-border bg-surface/70 px-3 py-1 font-mono text-xs text-muted-foreground backdrop-blur"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-signal" aria-hidden="true"></span>
            Transactional email · Cloudflare Workers
          </p>

          <h1
            id="hero-title"
            class="rise-in mt-6 font-display text-[3.4rem] leading-[0.95] tracking-[-0.02em] text-balance sm:text-7xl lg:text-[5.6rem]"
          >
            Send it once.
            <em class="block text-signal">Know what happened.</em>
          </h1>

          <p
            class="rise-in mt-7 max-w-lg text-lg leading-relaxed text-pretty text-muted-foreground"
          >
            A small email API you can run on your own Cloudflare account. I built it for my apps;
            the code is open. Every send is idempotent, every acceptance is durable, every key is
            scoped and every allowance is strict. You can see whether the provider accepted it,
            refused it or left it in doubt.
          </p>

          <div class="rise-in mt-9 flex flex-col gap-3 sm:flex-row">
            <a [class]="primaryCta" href="#start">
              Run it on your laptop
              <lmn-arrow-right [size]="16" />
            </a>
            <a [class]="secondaryCta" [href]="repoUrl" target="_blank" rel="noopener noreferrer">
              <lmn-github [size]="16" />
              Read the source
              <span class="sr-only">(opens in a new tab)</span>
            </a>
          </div>

          <p class="rise-in mt-6 font-mono text-xs text-muted-foreground">
            &#64;andersseen/andersend 0.1.0 · not on npm yet
          </p>
        </div>

        <div class="rise-in min-w-0">
          <app-send-trace />
        </div>
      </div>
    </section>
  `,
})
export class AppHero {
  protected readonly repoUrl = REPO_URL;
  protected readonly primaryCta = buttonVariants({ variant: "solid", size: "lg" });
  protected readonly secondaryCta =
    buttonVariants({ variant: "outline", size: "lg" }) + " bg-surface/70";
}
