import { ChangeDetectionStrategy, Component } from "@angular/core";
import {
  VoltTabs,
  VoltTabsContent,
  VoltTabsList,
  VoltTabsTrigger,
  buttonVariants,
} from "@voltui/components";
import { MoveInViewDirective } from "angular-movement";
import { LmnBookOpenIcon } from "lumen-icons/book-open";
import { LmnCheckIcon } from "lumen-icons/check";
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
    filename: "welcome.ts",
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

const { status } = await andersend.emails.getStatus(id);`,
  },
  {
    value: "sensitive",
    label: "Sensitive",
    filename: "login-code.ts",
    summary: "Codes and reset links expire with the token and are erased once delivery settles.",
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
    filename: "send-with-retry.ts",
    summary:
      "A rejected send creates no email, so retrying the same key after Retry-After is safe.",
    code: `import { AndersendRateLimitError } from "@andersseen/andersend";

try {
  await andersend.send(message);
} catch (error) {
  if (error instanceof AndersendRateLimitError) {
    // HTTP 429: wait for the window to end, then retry
    // with the same idempotencyKey.
    const seconds = error.retryAfterSeconds ?? 60;
    await scheduleRetry(message, seconds);
    return;
  }
  throw error;
}`,
  },
];

const POINTS: readonly string[] = [
  "One ESM package for Node.js 22+, Cloudflare Workers and Analog server routes",
  "Runtime validation against the same contracts the API uses",
  "Typed errors with a retryable flag, and no automatic retries behind your back",
  "Messages that never contain the key, recipients, subject or body",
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
    AppCodePanel,
    AppSectionHeading,
    LmnCheckIcon,
    LmnBookOpenIcon,
  ],
  template: `
    <section id="sdk" aria-labelledby="sdk-title" class="mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <div class="grid gap-12 lg:grid-cols-[1fr_1.2fr] lg:items-start">
        <div>
          <app-section-heading
            eyebrow="TypeScript SDK"
            title="Send from any server-side TypeScript."
            headingId="sdk-title"
          >
            <p>
              <code class="font-mono text-[0.9em] text-foreground">&#64;andersseen/andersend</code>
              is a small, fetch-based client. Version 0.1.0 is not on npm yet; until it is, install
              it from a packed tarball.
            </p>
          </app-section-heading>

          <ul moveInView="fade-up" class="mt-8 flex flex-col gap-3 text-sm">
            @for (point of points; track point) {
              <li class="flex items-start gap-2.5">
                <lmn-check [size]="16" class="mt-0.5 shrink-0 text-success" />
                <span>{{ point }}</span>
              </li>
            }
          </ul>

          <a
            moveInView="fade-up"
            [class]="docsButtonClass + ' mt-8'"
            [href]="sdkUrl"
            target="_blank"
            rel="noopener noreferrer"
          >
            <lmn-book-open [size]="16" />
            Read the SDK guide
            <span class="sr-only">(opens in a new tab)</span>
          </a>
        </div>

        <div moveInView="fade-up" class="min-w-0">
          <volt-tabs value="send">
            <volt-tabs-list aria-label="SDK examples">
              @for (example of examples; track example.value) {
                <volt-tabs-trigger [value]="example.value">{{ example.label }}</volt-tabs-trigger>
              }
            </volt-tabs-list>
            @for (example of examples; track example.value) {
              <volt-tabs-content [value]="example.value" class="mt-4">
                <p class="mb-3 text-sm text-muted-foreground">{{ example.summary }}</p>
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
    </section>
  `,
})
export class AppSdk {
  protected readonly examples = EXAMPLES;
  protected readonly points = POINTS;
  protected readonly sdkUrl = SDK_README_URL;
  protected readonly docsButtonClass = buttonVariants({ variant: "outline" });
}
