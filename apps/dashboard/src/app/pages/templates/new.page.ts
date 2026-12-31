import type { RouteMeta } from "@analogjs/router";
import { ChangeDetectionStrategy, Component, computed, inject, signal } from "@angular/core";
import { Router, RouterLink } from "@angular/router";
import { slugSchema } from "@andersseen/contracts";
import {
  VoltButton,
  VoltError,
  VoltFormField,
  VoltHint,
  VoltInput,
  VoltLabel,
  VoltNativeSelect,
} from "@voltui/components";
import { LmnArrowLeftIcon } from "lumen-icons/arrow-left";
import { slugFrom, starterDesign } from "../../builder/design-blocks";
import { ApiClientService } from "../../core/api-client.service";
import { DashboardApiError } from "../../core/dashboard-api";

export const routeMeta: RouteMeta = { title: "New template" };

@Component({
  selector: "app-new-template-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    VoltButton,
    VoltError,
    VoltFormField,
    VoltHint,
    VoltInput,
    VoltLabel,
    VoltNativeSelect,
    LmnArrowLeftIcon,
  ],
  template: `
    <div class="flex max-w-xl flex-col gap-6">
      <a
        routerLink="/templates"
        class="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <lmn-arrow-left [size]="16" />
        Back to templates
      </a>
      <h1 class="font-display text-3xl">New template</h1>

      <form class="flex flex-col gap-5" novalidate (submit)="create($event)">
        <volt-form-field>
          <volt-label htmlFor="name">Name</volt-label>
          <volt-input id="name" [value]="name()" (valueChange)="name.set($event)" />
          @if (tried() && !name().trim()) {
            <volt-error>Write a name.</volt-error>
          }
        </volt-form-field>

        <volt-form-field>
          <volt-label htmlFor="slug">Slug</volt-label>
          <volt-input id="slug" [value]="slug()" (valueChange)="ownSlug.set($event)" />
          @if (tried() && !slugIsValid()) {
            <volt-error>Use lowercase letters, numbers and hyphens.</volt-error>
          } @else {
            <volt-hint>What your code uses to send it. It cannot change later.</volt-hint>
          }
        </volt-form-field>

        <volt-form-field>
          <volt-label htmlFor="format">Made with</volt-label>
          <select voltNativeSelect id="format" (change)="format.set($any($event.target).value)">
            <option value="blocks">Blocks</option>
            <option value="html">HTML that you write</option>
          </select>
          <volt-hint>Blocks can become HTML later, but not the other way round.</volt-hint>
        </volt-form-field>

        <p role="alert" class="text-sm text-destructive">{{ problem() }}</p>
        <volt-button type="submit" [disabled]="creating()">
          {{ creating() ? "Creating…" : "Create template" }}
        </volt-button>
      </form>
    </div>
  `,
})
export default class NewTemplatePage {
  private readonly api = inject(ApiClientService);
  private readonly router = inject(Router);

  protected readonly name = signal("");
  /** What somebody typed; until then the slug follows the name. */
  protected readonly ownSlug = signal<string | null>(null);
  protected readonly slug = computed(() => this.ownSlug() ?? slugFrom(this.name()));
  protected readonly slugIsValid = computed(() => slugSchema.safeParse(this.slug()).success);
  protected readonly format = signal<"blocks" | "html">("blocks");
  protected readonly tried = signal(false);
  protected readonly creating = signal(false);
  protected readonly problem = signal("");

  protected async create(event: Event): Promise<void> {
    event.preventDefault();
    this.tried.set(true);
    const name = this.name().trim();
    if (this.creating() || !name || !this.slugIsValid()) return;

    this.creating.set(true);
    this.problem.set("");
    try {
      const template = await this.api.client.templates.create({
        name,
        slug: this.slug(),
        subject: name,
        variables: { name: "Ana" },
        ...(this.format() === "blocks"
          ? { design: starterDesign() }
          : { html: "<p>Hi {{name}},</p>", text: "Hi {{name}}," }),
      });
      await this.router.navigate(["/templates", template.id]);
    } catch (error) {
      this.problem.set(
        error instanceof DashboardApiError ? error.message : "The template could not be created.",
      );
    } finally {
      this.creating.set(false);
    }
  }
}
