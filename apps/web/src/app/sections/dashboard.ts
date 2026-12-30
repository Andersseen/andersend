import { ChangeDetectionStrategy, Component } from "@angular/core";
import { MoveInViewDirective } from "angular-movement";
import { AppSectionHeading } from "../shared/section-heading";

/** Taken with `apps/web/scripts/capture-dashboard.mjs`; the sizes are those of the files. */
const PICTURES = [
  { scheme: "light", visibility: "dark:hidden" },
  { scheme: "dark", visibility: "hidden dark:block" },
] as const;

@Component({
  selector: "app-dashboard-preview",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective, AppSectionHeading],
  template: `
    <section
      id="dashboard"
      aria-labelledby="dashboard-title"
      class="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-24 lg:px-8 lg:py-32"
    >
      <app-section-heading index="02" eyebrow="Dashboard" headingId="dashboard-title">
        <span slot="title">Open an email, <em class="text-signal">read its story.</em></span>
        <p>
          Each email keeps its timeline and a preview of what was sent. Sent means that Cloudflare
          accepted it, not that it reached the inbox.
        </p>
      </app-section-heading>

      <figure moveInView="fade-up" class="mt-12 max-w-[916px] lg:mx-auto lg:mt-16">
        <!-- The page's theme is a class, so each theme has its picture; the hidden one never loads. -->
        @for (picture of pictures; track picture.scheme) {
          <picture [class]="picture.visibility">
            <source
              media="(max-width: 639px)"
              [attr.srcset]="'/dashboard/email-narrow-' + picture.scheme + '.webp'"
              width="784"
              height="528"
            />
            <img
              [attr.src]="'/dashboard/email-wide-' + picture.scheme + '.webp'"
              width="1832"
              height="1972"
              loading="lazy"
              decoding="async"
              alt="Dashboard page of the email “Verify your email for Acme”. Its event timeline reads: queued, processing, sent. On wide screens it also shows the rendered message and its metadata."
              class="h-auto w-full rounded-2xl border border-border shadow-[0_40px_120px_-60px_rgb(0_0_0/0.45)]"
            />
          </picture>
        }
        <figcaption class="mt-4 font-mono text-xs text-muted-foreground">
          The real dashboard, with made-up data
        </figcaption>
      </figure>
    </section>
  `,
})
export class AppDashboardPreview {
  protected readonly pictures = PICTURES;
}
