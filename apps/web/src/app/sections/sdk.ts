import { ChangeDetectionStrategy, Component } from "@angular/core";
import {
  VoltTabs,
  VoltTabsContent,
  VoltTabsList,
  VoltTabsTrigger,
  buttonVariants,
} from "@voltui/components";
import { MoveInViewDirective, MoveStaggerDirective } from "angular-movement";
import { LmnArrowTopRightOnSquareIcon } from "lumen-icons/arrow-top-right-on-square";
import { AppCodePanel } from "../shared/code-panel";
import { SDK_README_URL } from "../shared/links";
import { AppSectionHeading } from "../shared/section-heading";

interface Example {
  readonly value: string;
  readonly label: string;
  readonly filename: string;
  readonly summary: string;
  readonly code: string;
}

const EXAMPLES: readonly Example[] = [
  {
    value: "send",
    label: "Send",
    filename: "welcome.server.ts",
    summary: "One logical message, one idempotency key. A retry with the same key is a replay.",
    code: `import { createAndersendClient } from "@andersseen/andersend";

const andersend = createAndersendClient({
  apiKey: process.env.ANDERSEND_API_KEY!,
  defaultFrom: "Acme <no-reply@example.com>",
});

const { id } = await andersend.send({
  to: user.email,
  subject: "Welcome to Acme",
  text: "Thanks for signing up.",
  idempotencyKey: \`welcome:\${user.id}\`,
});

// 202 means accepted and queued; ask for the outcome later.
const { status } = await andersend.emails.getStatus(id);`,
  },
  {
    value: "sensitive",
    label: "Login code",
    filename: "login-code.server.ts",
    summary: "Codes and reset links expire with their token and are erased once delivery settles.",
    code: `await andersend.send({
  to: user.email,
  subject: "Your sign-in code",
  text: \`Your code is \${code}. It expires in 10 minutes.\`,
  sensitive: true,
  expiresInSeconds: 600, // never longer than the code itself
  idempotencyKey: \`login-code:\${challengeId}\`,
});`,
  },
  {
    value: "limits",
    label: "Handle 429",
    filename: "send-with-retry.server.ts",
    summary:
      "A rejected send creates no email, so retrying the same key after Retry-After is safe.",
    code: `import { AndersendRateLimitError } from "@andersseen/andersend";

try {
  await andersend.send(message);
} catch (error) {
  if (error instanceof AndersendRateLimitError) {
    // HTTP 429: wait for the window to end, then retry
    // with the same idempotencyKey.
    await scheduleRetry(message, error.retryAfterSeconds ?? 60);
    return;
  }
  throw error;
}`,
  },
];

const FACTS: readonly { readonly title: string; readonly body: string }[] = [
  {
    title: "Runs anywhere fetch does",
    body: "Node.js 22+, Cloudflare Workers and Analog server routes. ESM only.",
  },
  {
    title: "Validated both ways",
    body: "Requests and responses are checked against the API's own Zod contracts.",
  },
  {
    title: "Errors you can switch on",
    body: "Typed classes with a retryable flag. No hidden retries.",
  },
  {
    title: "Safe to log",
    body: "Error messages never contain the key, recipients, subject or body.",
  },
];

@Component({
  selector: "app-sdk",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    VoltTabs,
    VoltTabsList,
    VoltTabsTrigger,
    VoltTabsContent,
    MoveInViewDirective,
    MoveStaggerDirective,
    AppCodePanel,
    AppSectionHeading,
    LmnArrowTopRightOnSquareIcon,
  ],
  template: `
    <section
      id="sdk"
      aria-labelledby="sdk-title"
      class="scope-ink relative isolate overflow-hidden"
    >
      <div
        aria-hidden="true"
        class="absolute -top-40 right-[-10%] -z-10 h-[36rem] w-[36rem] rounded-full bg-signal-soft/10 blur-3xl"
      ></div>
      <div class="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8 lg:py-32">
        <div class="grid gap-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
          <div>
            <app-section-heading index="01" eyebrow="TypeScript SDK" headingId="sdk-title">
              <span slot="title"
                >Typed from the request <em class="text-signal-soft">to the error.</em></span
              >
              <p>
                <code class="font-mono text-[0.85em] text-ink-foreground"
                  >&#64;andersseen/andersend</code
                >
                is a small fetch-based client. Version 0.1.0 is packaged and tested from its
                tarball, but not on npm yet.
              </p>
            </app-section-heading>

            <dl class="mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-2" [moveStagger]="60">
              @for (fact of facts; track fact.title) {
                <div moveInView="fade-up" class="border-t border-ink-border pt-4">
                  <dt class="text-sm font-medium text-ink-foreground">{{ fact.title }}</dt>
                  <dd class="mt-1 text-sm leading-relaxed text-ink-muted">{{ fact.body }}</dd>
                </div>
              }
            </dl>

            <a
              moveInView="fade-up"
              [class]="docsButtonClass"
              [href]="sdkUrl"
              target="_blank"
              rel="noopener noreferrer"
            >
              Read the SDK guide
              <lmn-arrow-top-right-on-square [size]="14" />
              <span class="sr-only">(opens in a new tab)</span>
            </a>
          </div>

          <div moveInView="fade-up" class="min-w-0 lg:pt-10">
            <volt-tabs value="send">
              <volt-tabs-list aria-label="SDK examples">
                @for (example of examples; track example.value) {
                  <volt-tabs-trigger [value]="example.value">{{ example.label }}</volt-tabs-trigger>
                }
              </volt-tabs-list>
              @for (example of examples; track example.value) {
                <volt-tabs-content [value]="example.value" class="mt-5">
                  <p class="mb-4 text-sm text-ink-muted">{{ example.summary }}</p>
                  <app-code-panel
                    [filename]="example.filename"
                    [label]="'Code example: ' + example.label"
                    [code]="example.code"
                  />
                </volt-tabs-content>
              }
            </volt-tabs>
          </div>
        </div>
      </div>
    </section>
  `,
})
export class AppSdk {
  protected readonly examples = EXAMPLES;
  protected readonly facts = FACTS;
  protected readonly sdkUrl = SDK_README_URL;
  protected readonly docsButtonClass = buttonVariants({ variant: "outline" }) + " mt-10";
}
