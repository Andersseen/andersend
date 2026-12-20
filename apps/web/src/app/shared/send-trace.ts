import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  signal,
} from "@angular/core";
import { LmnPauseIcon } from "lumen-icons/pause";
import { LmnPlayIcon } from "lumen-icons/play";

interface Stage {
  readonly label: string;
  readonly detail: string;
}

interface TraceLine {
  readonly time: string;
  readonly mark: "→" | "✓" | "←";
  readonly event: string;
  readonly detail: string;
  /** Index into STAGES that this line advances the packet to. */
  readonly stage: number;
}

const STAGES: readonly Stage[] = [
  { label: "Request", detail: "POST /v1/emails" },
  { label: "Accept", detail: "one D1 batch" },
  { label: "Queue", detail: "EmailJob" },
  { label: "Claim", detail: "leased, once" },
  { label: "Provider", detail: "sent" },
];

const LINES: readonly TraceLine[] = [
  {
    time: "0.000",
    mark: "→",
    event: "POST /v1/emails",
    detail: "Idempotency-Key: contact:8f2c1d",
    stage: 0,
  },
  { time: "0.003", mark: "✓", event: "auth", detail: "sender key · scope emails:send", stage: 0 },
  {
    time: "0.005",
    mark: "✓",
    event: "limits",
    detail: "key 7/20 this hour · project 31/200 today",
    stage: 0,
  },
  {
    time: "0.011",
    mark: "✓",
    event: "d1.batch",
    detail: "email + event + outbox + allowance",
    stage: 1,
  },
  { time: "0.012", mark: "←", event: "202 Accepted", detail: 'status "queued"', stage: 1 },
  { time: "0.019", mark: "→", event: "queue.publish", detail: "EmailJob", stage: 2 },
  { time: "0.214", mark: "✓", event: "consumer.claim", detail: "queued → processing", stage: 3 },
  {
    time: "0.215",
    mark: "→",
    event: "provider.send",
    detail: "Cloudflare Email Service",
    stage: 4,
  },
  { time: "0.611", mark: "✓", event: "status", detail: "sent", stage: 4 },
];

const STEP_MS = 650;

/** True in a browser that has not asked for reduced motion (false while prerendering). */
function willAnimate(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}
const HOLD_MS = 2600;

/**
 * Hero visual: an illustrative trace of one send moving through the pipeline. Every line is in
 * the DOM (screen readers get the whole list); only its visual reveal is animated. The loop
 * pauses off-screen and in hidden tabs, has a pause control (WCAG 2.2.2), and never runs under
 * `prefers-reduced-motion: reduce`, where the finished trace is shown instead.
 */
@Component({
  selector: "app-send-trace",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LmnPauseIcon, LmnPlayIcon],
  template: `
    <div
      role="figure"
      aria-labelledby="send-trace-caption"
      class="relative overflow-hidden rounded-2xl border border-ink-border bg-ink text-ink-foreground shadow-[0_40px_120px_-50px_rgb(0_0_0/0.7)]"
    >
      <div class="flex items-center justify-between gap-3 border-b border-ink-border px-5 py-3">
        <p id="send-trace-caption" class="flex items-center gap-2 font-mono text-xs text-ink-muted">
          <span class="relative flex h-2 w-2" aria-hidden="true">
            @if (playing()) {
              <span
                class="absolute inline-flex h-full w-full animate-ping rounded-full bg-signal-soft opacity-60"
              ></span>
            }
            <span class="relative inline-flex h-2 w-2 rounded-full bg-signal-soft"></span>
          </span>
          Trace of one send <span>(illustrative)</span>
        </p>
        @if (canAnimate()) {
          <button
            type="button"
            class="inline-flex h-7 items-center gap-1.5 rounded-md border border-ink-border px-2 font-mono text-[11px] text-ink-muted transition-colors hover:text-ink-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-signal-soft"
            [attr.aria-pressed]="userPaused()"
            (click)="toggle()"
          >
            @if (userPaused()) {
              <lmn-play [size]="12" />
            } @else {
              <lmn-pause [size]="12" />
            }
            Pause<span class="sr-only"> the trace animation</span>
          </button>
        }
      </div>

      <!-- Pipeline: decorative, the list below carries the same information. -->
      <div class="px-5 pt-6 pb-4 sm:px-8" aria-hidden="true">
        <div class="relative">
          <div class="absolute top-[11px] right-[10%] left-[10%] h-px bg-ink-border"></div>
          <div
            class="absolute top-[11px] left-[10%] h-px bg-signal-soft transition-[width] duration-500 ease-out"
            [style.width.%]="progress() * 80"
          ></div>
          <ol class="relative grid grid-cols-5">
            @for (stage of stages; track stage.label; let i = $index) {
              <li class="flex flex-col items-center gap-2 text-center">
                <span
                  class="flex h-[23px] w-[23px] items-center justify-center rounded-full border transition-colors duration-300"
                  [class]="
                    i <= stage_()
                      ? 'border-signal-soft bg-signal-soft text-ink'
                      : 'border-ink-border bg-ink text-ink-muted'
                  "
                >
                  <span class="font-mono text-[10px] font-semibold">{{ i + 1 }}</span>
                </span>
                <span class="text-xs font-medium sm:text-sm">{{ stage.label }}</span>
                <span class="hidden font-mono text-[10px] text-ink-muted sm:block">{{
                  stage.detail
                }}</span>
              </li>
            }
          </ol>
        </div>
      </div>

      <ol
        class="border-t border-ink-border px-5 py-4 font-mono text-[12px] leading-6 sm:px-6 sm:text-[12.5px]"
      >
        @for (line of lines; track $index; let i = $index) {
          <li
            class="grid grid-cols-[3.25rem_1rem_minmax(0,1fr)] gap-x-2 transition-opacity duration-300 sm:grid-cols-[3.5rem_1rem_9.5rem_minmax(0,1fr)]"
            [class.opacity-0]="i >= shown()"
          >
            <span class="text-ink-muted tabular-nums">{{ line.time }}s</span>
            <span
              aria-hidden="true"
              [class]="line.mark === '✓' ? 'text-signal-soft' : 'text-ink-muted'"
              >{{ line.mark }}</span
            >
            <span class="break-words text-ink-foreground sm:truncate">{{ line.event }}</span>
            <span class="col-start-3 break-words text-ink-muted sm:col-start-auto sm:truncate">{{
              line.detail
            }}</span>
          </li>
        }
      </ol>
    </div>
  `,
})
export class AppSendTrace {
  protected readonly stages = STAGES;
  protected readonly lines = LINES;

  /** Number of trace lines revealed. Starts complete so the static (prerendered) page is whole. */
  protected readonly shown = signal(willAnimate() ? 0 : LINES.length);
  protected readonly canAnimate = signal(false);
  protected readonly userPaused = signal(false);
  private readonly visible = signal(true);

  protected readonly playing = computed(
    () => this.canAnimate() && !this.userPaused() && this.visible(),
  );
  protected readonly stage_ = computed(() => {
    const index = Math.min(this.shown(), LINES.length) - 1;
    return index < 0 ? -1 : LINES[index]!.stage;
  });
  protected readonly progress = computed(() => Math.max(0, this.stage_()) / (STAGES.length - 1));

  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly host = inject(ElementRef<HTMLElement>);

  constructor() {
    const destroyRef = inject(DestroyRef);

    afterNextRender(() => {
      const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
      const sync = () => {
        this.canAnimate.set(!reduced.matches);
        if (reduced.matches) {
          this.stop();
          this.shown.set(LINES.length);
        } else {
          this.schedule(0);
        }
      };
      reduced.addEventListener("change", sync);

      const observer = new IntersectionObserver(([entry]) => {
        this.visible.set(entry?.isIntersecting ?? true);
        this.schedule(0);
      });
      observer.observe(this.host.nativeElement);

      const onVisibility = () => {
        this.visible.set(document.visibilityState === "visible");
        this.schedule(0);
      };
      document.addEventListener("visibilitychange", onVisibility);

      sync();

      destroyRef.onDestroy(() => {
        this.stop();
        observer.disconnect();
        reduced.removeEventListener("change", sync);
        document.removeEventListener("visibilitychange", onVisibility);
      });
    });
  }

  protected toggle(): void {
    this.userPaused.update((paused) => !paused);
    // A paused trace is shown whole, like the reduced-motion presentation.
    if (this.userPaused()) this.shown.set(LINES.length);
    this.schedule(0);
  }

  private schedule(delay: number): void {
    this.stop();
    if (!this.playing()) return;
    this.timer = setTimeout(() => this.tick(), delay || STEP_MS);
  }

  private tick(): void {
    if (!this.playing()) return;
    if (this.shown() >= LINES.length) {
      this.shown.set(0);
      this.timer = setTimeout(() => this.tick(), STEP_MS);
      return;
    }
    this.shown.update((n) => n + 1);
    const done = this.shown() >= LINES.length;
    this.timer = setTimeout(() => this.tick(), done ? HOLD_MS : STEP_MS);
  }

  private stop(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }
}
