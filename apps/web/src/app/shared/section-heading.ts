import { ChangeDetectionStrategy, Component, input } from "@angular/core";
import { MoveInViewDirective } from "angular-movement";

/** Eyebrow + h2 + lead paragraph used at the top of every landing section. */
@Component({
  selector: "app-section-heading",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveInViewDirective],
  template: `
    <div moveInView="fade-up" class="max-w-2xl">
      <p class="text-sm font-semibold uppercase tracking-wider text-primary">{{ eyebrow() }}</p>
      <h2
        [id]="headingId()"
        class="mt-2 text-3xl font-bold tracking-tight text-balance sm:text-4xl"
      >
        {{ title() }}
      </h2>
      <div class="mt-4 text-base leading-relaxed text-muted-foreground sm:text-lg">
        <ng-content />
      </div>
    </div>
  `,
})
export class AppSectionHeading {
  readonly eyebrow = input.required<string>();
  readonly title = input.required<string>();
  /** Referenced by the parent section's `aria-labelledby`. */
  readonly headingId = input.required<string>();
}
