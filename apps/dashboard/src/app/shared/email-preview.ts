import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from "@angular/core";
import { DomSanitizer } from "@angular/platform-browser";
import { buildPreviewDocument } from "./safe-preview";

const HEIGHT = 576;

/** Shows an email's HTML as a mail client would: with its inline styles, and nothing else of the page's. */
@Component({
  selector: "app-email-preview",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "block", "[class.overflow-hidden]": "width()", "[style.height]": "height()" },
  template: `
    <!-- Untrusted HTML: sandboxed (no scripts/navigation) + CSP that blocks every request. -->
    <iframe
      sandbox=""
      referrerpolicy="no-referrer"
      title="Email HTML preview"
      class="mx-auto block h-96 w-full max-w-none origin-top-left rounded-lg border border-border bg-white"
      [style.width.px]="width()"
      [style.height.px]="frameHeight()"
      [style.transform]="scale() < 1 ? 'scale(' + scale() + ')' : null"
      [srcdoc]="document()"
    ></iframe>
  `,
})
export class AppEmailPreview {
  private readonly sanitizer = inject(DomSanitizer);

  readonly html = input("");
  /** Loads the images. Only for a design that the person looking at it is writing. */
  readonly images = input(false);
  /** The width of the screen to imitate, made smaller when it does not fit. */
  readonly width = input<number | null>(null);

  private readonly available = signal(0);
  protected readonly height = computed(() => (this.width() ? `${HEIGHT}px` : null));
  protected readonly frameHeight = computed(() => (this.width() ? HEIGHT / this.scale() : null));
  protected readonly scale = computed(() => {
    const width = this.width();
    return width && this.available() ? Math.min(1, this.available() / width) : 1;
  });

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === "undefined") return;
      const observer = new ResizeObserver(() => this.available.set(host.clientWidth));
      observer.observe(host);
      destroyed.onDestroy(() => observer.disconnect());
    });
  }

  // The iframe is sandboxed and its document carries a CSP (see safe-preview.ts), so trusting this
  // string as HTML for `srcdoc` cannot run script, or reach the network for more than an image.
  protected readonly document = computed(() =>
    this.sanitizer.bypassSecurityTrustHtml(buildPreviewDocument(this.html(), this.images())),
  );
}
