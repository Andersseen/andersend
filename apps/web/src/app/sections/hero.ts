import { ChangeDetectionStrategy, Component } from "@angular/core";
import { buttonVariants } from "@voltui/components";
import { MoveEnterDirective, MoveStaggerDirective } from "angular-movement";
import { LmnArrowRightIcon } from "lumen-icons/arrow-right";
import { LmnGithubIcon } from "lumen-icons/github";
import { REPO_URL } from "../shared/links";
import { AppSendTrace } from "../shared/send-trace";

@Component({
  selector: "app-hero",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    MoveEnterDirective,
    MoveStaggerDirective,
    AppSendTrace,
    LmnGithubIcon,
    LmnArrowRightIcon,
  ],
  template: `
    <section id="top" aria-labelledby="hero-title" class="relative isolate overflow-hidden">
      <div aria-hidden="true" class="bg-dot-grid absolute inset-0 -z-10"></div>

      <div
        class="mx-auto grid max-w-7xl gap-14 px-4 pt-14 pb-20 sm:px-6 sm:pt-20 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-center lg:gap-16 lg:px-8 lg:pt-24 lg:pb-28"
      >
        <div [moveStagger]="90">
          <p
            moveEnter="fade-up"
            class="inline-flex items-center gap-2 rounded-full border border-border bg-surface/70 px-3 py-1 font-mono text-xs text-muted-foreground backdrop-blur"
          >
            <span class="h-1.5 w-1.5 rounded-full bg-signal" aria-hidden="true"></span>
            Transactional email · Cloudflare Workers
          </p>

          <h1
            id="hero-title"
            moveEnter="fade-up"
            class="mt-6 font-display text-[3.4rem] leading-[0.95] tracking-[-0.02em] text-balance sm:text-7xl lg:text-[5.6rem]"
          >
            Send it once.
            <em class="block text-signal">Know what happened.</em>
          </h1>

          <p
            moveEnter="fade-up"
            class="mt-7 max-w-lg text-lg leading-relaxed text-pretty text-muted-foreground"
          >
            Andersend is an email API built for my own applications, with a typed SDK. Every send is
            idempotent, every acceptance is durable, every key is scoped and every allowance is
            strict. Every outcome is recorded, including the ones nobody can be sure of.
          </p>

          <div moveEnter="fade-up" class="mt-9 flex flex-col gap-3 sm:flex-row">
            <a [class]="primaryCta" href="#sdk">
              Send your first email
              <lmn-arrow-right [size]="16" />
            </a>
            <a [class]="secondaryCta" [href]="repoUrl" target="_blank" rel="noopener noreferrer">
              <lmn-github [size]="16" />
              Read the source
              <span class="sr-only">(opens in a new tab)</span>
            </a>
          </div>

          <p moveEnter="fade-up" class="mt-6 font-mono text-xs text-muted-foreground">
            &#64;andersseen/andersend 0.1.0 · not on npm yet
          </p>
        </div>

        <div moveEnter="fade-up" class="min-w-0">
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
