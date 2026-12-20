import { ChangeDetectionStrategy, Component } from "@angular/core";
import { VoltBadge, buttonVariants } from "@voltui/components";
import { MoveEnterDirective, MoveStaggerDirective } from "angular-movement";
import { LmnArrowRightIcon } from "lumen-icons/arrow-right";
import { LmnGithubIcon } from "lumen-icons/github";
import { AppCodePanel } from "../shared/code-panel";
import { REPO_URL } from "../shared/links";

const SEND_SNIPPET = `import { createAndersendClient } from "@andersseen/andersend";

const andersend = createAndersendClient({
  apiKey: env.ANDERSEND_API_KEY, // server-side sender key
  defaultFrom: "Acme <no-reply@example.com>",
});

const { id } = await andersend.send({
  to: "owner@example.com",
  subject: "New contact form message",
  text: message,
  idempotencyKey: \`contact:\${submissionId}\`,
});
// 202: durably accepted and queued, not yet delivered`;

@Component({
  selector: "app-hero",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    VoltBadge,
    MoveEnterDirective,
    MoveStaggerDirective,
    AppCodePanel,
    LmnGithubIcon,
    LmnArrowRightIcon,
  ],
  template: `
    <section id="top" aria-labelledby="hero-title" class="relative overflow-hidden">
      <div
        aria-hidden="true"
        class="pointer-events-none absolute inset-x-0 -top-40 -z-10 h-[32rem] bg-[radial-gradient(50%_50%_at_50%_0%,var(--color-primary)_0%,transparent_70%)] opacity-[0.10]"
      ></div>

      <div
        class="mx-auto grid max-w-6xl gap-12 px-4 pb-16 pt-14 sm:px-6 sm:pb-24 sm:pt-20 lg:grid-cols-[1.05fr_1fr] lg:items-center"
      >
        <div [moveStagger]="80">
          <volt-badge variant="outline" moveEnter="fade-up">
            Cloudflare Workers · TypeScript SDK
          </volt-badge>

          <h1
            id="hero-title"
            moveEnter="fade-up"
            class="mt-5 text-4xl font-bold tracking-tight text-balance sm:text-5xl lg:text-[3.4rem] lg:leading-[1.08]"
          >
            Transactional email that fails safely.
          </h1>

          <p
            moveEnter="fade-up"
            class="mt-6 max-w-xl text-lg leading-relaxed text-pretty text-muted-foreground"
          >
            Andersend is a transactional email API on Cloudflare Workers with a typed SDK,
            <code class="font-mono text-[0.9em] text-foreground">&#64;andersseen/andersend</code>.
            Every send is idempotent, accepted through a transactional outbox, authorised by a
            least-privilege key and held to a strict sending limit.
          </p>

          <div moveEnter="fade-up" class="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <a [class]="primaryCta" href="#sdk">
              Send your first email
              <lmn-arrow-right [size]="16" />
            </a>
            <a [class]="secondaryCta" [href]="repoUrl" target="_blank" rel="noopener noreferrer">
              <lmn-github [size]="16" />
              View source
              <span class="sr-only">(opens in a new tab)</span>
            </a>
          </div>

          <dl
            moveEnter="fade-up"
            class="mt-10 grid grid-cols-1 gap-4 border-t border-border pt-6 text-sm sm:grid-cols-3 sm:gap-6"
          >
            <div>
              <dt class="text-muted-foreground">Runtime</dt>
              <dd class="mt-0.5 font-semibold">Workers, D1 &amp; Queues</dd>
            </div>
            <div>
              <dt class="text-muted-foreground">Over the limit</dt>
              <dd class="mt-0.5 font-semibold">429 + Retry-After</dd>
            </div>
            <div>
              <dt class="text-muted-foreground">Built for</dt>
              <dd class="mt-0.5 font-semibold">One owner's apps</dd>
            </div>
          </dl>
        </div>

        <div moveEnter="fade-up" class="min-w-0">
          <app-code-panel
            filename="contact-form.server.ts"
            label="Example: sending an email with the Andersend SDK"
            [code]="snippet"
          />
        </div>
      </div>
    </section>
  `,
})
export class AppHero {
  protected readonly repoUrl = REPO_URL;
  protected readonly snippet = SEND_SNIPPET;
  protected readonly primaryCta = buttonVariants({ variant: "solid", size: "lg" });
  protected readonly secondaryCta = buttonVariants({ variant: "outline", size: "lg" });
}
