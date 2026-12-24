import { ChangeDetectionStrategy, Component, computed, inject } from "@angular/core";
import { VoltBadge, VoltNativeSelect } from "@voltui/components";
import { projectBase } from "../core/project";
import { SessionService } from "../core/session.service";

/** Always says which project the page belongs to; with several, it also changes it. */
@Component({
  selector: "app-project-switcher",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [VoltBadge, VoltNativeSelect],
  host: { class: "min-w-0" },
  template: `
    @if (sessions.ready() && sessions.project; as project) {
      @if (projects().length > 1) {
        <select
          voltNativeSelect
          aria-label="Project"
          class="h-9 max-w-32 sm:max-w-56"
          (change)="change($any($event.target))"
        >
          @for (name of projects(); track name) {
            <option [value]="name" [selected]="name === project">{{ name }}</option>
          }
        </select>
      } @else {
        <volt-badge variant="outline"
          ><span class="sr-only">Project: </span>{{ project }}</volt-badge
        >
      }
    }
  `,
})
export class AppProjectSwitcher {
  protected readonly sessions = inject(SessionService);
  protected readonly projects = computed(() => this.sessions.session()?.projects ?? []);

  protected change(select: HTMLSelectElement): void {
    const next = select.value;
    // If unsaved changes keep the owner here, the control must still name this project.
    select.value = this.sessions.project!;
    window.location.assign(projectBase(next));
  }
}
