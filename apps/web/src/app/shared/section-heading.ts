import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { MoveInViewDirective } from "angular-movement";

/** Mono kicker + serif h2 + lead, used at the top of every landing section. */
@Component({
  selector: "app-section-heading",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective],
  template: `
    <div moveInView="fade-up" class="max-w-3xl">
      <p
        class="flex items-center gap-3 font-mono text-xs tracking-wider text-muted-foreground uppercase"
      >
        <span class="text-signal">{{ index() }}</span>
        <span class="h-px w-8 bg-border" aria-hidden="true"></span>
        {{ eyebrow() }}
      </p>
      <h2
        [id]="headingId()"
        class="mt-5 font-display text-5xl leading-[1] tracking-[-0.015em] text-balance sm:text-6xl"
      >
        <ng-content select="[slot=title]" />
      </h2>
      <div class="mt-5 max-w-2xl text-lg leading-relaxed text-pretty text-muted-foreground">
        <ng-content />
      </div>
    </div>
  `,
})
export class AppSectionHeading {
  /** Two-digit section number, e.g. "01". */
  readonly index = input.required<string>();
  readonly eyebrow = input.required<string>();
  /** Referenced by the parent section's `aria-labelledby`. */
  readonly headingId = input.required<string>();
}
