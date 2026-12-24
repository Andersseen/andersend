import { ChangeDetectionStrategy, Component, computed, inject, input } from "@angular/core";
import { DomSanitizer } from "@angular/platform-browser";
import { buildPreviewDocument } from "./safe-preview";

/** Shows an email's HTML as a mail client would: with its inline styles, and nothing else of the page's. */
@Component({
  selector: "app-email-preview",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "block" },
  template: `
    <!-- Untrusted HTML: sandboxed (no scripts/navigation) + CSP that blocks every request. -->
    <iframe
      sandbox=""
      referrerpolicy="no-referrer"
      title="Email HTML preview"
      class="h-96 w-full rounded-lg border border-border bg-white"
      [srcdoc]="document()"
    ></iframe>
  `,
})
export class AppEmailPreview {
  private readonly sanitizer = inject(DomSanitizer);

  readonly html = input("");

  // The iframe is sandboxed and its document carries a CSP (see safe-preview.ts), so trusting this
  // string as HTML for `srcdoc` cannot run script or reach the network.
  protected readonly document = computed(() =>
    this.sanitizer.bypassSecurityTrustHtml(buildPreviewDocument(this.html())),
  );
}
