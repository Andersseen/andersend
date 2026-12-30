import type { RouteMeta } from "@analogjs/router";
import { ChangeDetectionStrategy, Component, computed, inject, signal } from "@angular/core";
import { ActivatedRoute, RouterLink } from "@angular/router";
import { placeholderProblem, type Template } from "@andersseen/contracts";
import { extractVariableNames, renderTemplate } from "@andersseen/email-core";
import {
  VoltButton,
  VoltCard,
  VoltCardContent,
  VoltCardDescription,
  VoltCardHeader,
  VoltCardTitle,
  VoltError,
  VoltFormField,
  VoltHint,
  VoltInput,
  VoltLabel,
  VoltSkeleton,
  VoltTabs,
  VoltTabsContent,
  VoltTabsList,
  VoltTabsTrigger,
  VoltTextarea,
} from "@voltui/components";
import { LmnArrowLeftIcon } from "lumen-icons/arrow-left";
import { ApiClientService } from "../../core/api-client.service";
import { ToastService } from "../../core/toast.service";
import { AppEmailPreview } from "../../shared/email-preview";
import { AppErrorState } from "../../shared/error-state";

const LEAVE_WARNING = "This template has unsaved changes. Leave without saving them?";

export const routeMeta: RouteMeta = {
  title: "Edit template",
  canDeactivate: [
    (page) => !(page as TemplateDetailsPage).hasUnsavedChanges() || window.confirm(LEAVE_WARNING),
  ],
};

@Component({
  selector: "app-template-details-page",
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Closing or reloading the tab does not go through the router.
  host: { "(window:beforeunload)": "warnBeforeUnload($event)" },
  imports: [
    RouterLink,
    VoltButton,
    VoltCard,
    VoltCardHeader,
    VoltCardTitle,
    VoltCardDescription,
    VoltCardContent,
    VoltFormField,
    VoltLabel,
    VoltHint,
    VoltError,
    VoltInput,
    VoltTextarea,
    VoltSkeleton,
    VoltTabs,
    VoltTabsList,
    VoltTabsTrigger,
    VoltTabsContent,
    AppEmailPreview,
    AppErrorState,
    LmnArrowLeftIcon,
  ],
  template: `
    <div class="flex flex-col gap-6">
      <a
        routerLink="/templates"
        class="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <lmn-arrow-left [size]="16" />
        Back to templates
      </a>

      @if (error()) {
        <app-error-state [message]="error()!" (retry)="load()" />
      } @else if (loading()) {
        <volt-skeleton height="20rem" />
      } @else if (template()) {
        <div class="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 class="font-display text-3xl">{{ name() }}</h1>
            <p class="text-sm text-muted-foreground">Slug: {{ template()!.slug }}</p>
          </div>
          <volt-button (click)="save()" [disabled]="saving()">
            {{ saving() ? "Saving…" : "Save changes" }}
          </volt-button>
        </div>

        <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div class="flex flex-col gap-5">
            <volt-form-field>
              <volt-label htmlFor="name">Name</volt-label>
              <volt-input id="name" [value]="name()" (valueChange)="name.set($event)" />
            </volt-form-field>

            <volt-form-field>
              <volt-label htmlFor="subject">Subject</volt-label>
              <volt-input id="subject" [value]="subject()" (valueChange)="subject.set($event)" />
              @if (problems().subject; as problem) {
                <volt-error>{{ problem }}.</volt-error>
              } @else {
                <volt-hint>Supports {{ '{{variableName}}' }} placeholders.</volt-hint>
              }
            </volt-form-field>

            <volt-form-field>
              <volt-label htmlFor="html">HTML body</volt-label>
              <volt-textarea
                id="html"
                [rows]="10"
                [value]="html()"
                (valueChange)="html.set($event)"
              />
              @if (problems().html; as problem) {
                <volt-error>{{ problem }}.</volt-error>
              }
            </volt-form-field>

            <volt-form-field>
              <volt-label htmlFor="text">Plain-text body</volt-label>
              <volt-textarea
                id="text"
                [rows]="6"
                [value]="text()"
                (valueChange)="text.set($event)"
              />
              @if (problems().text; as problem) {
                <volt-error>{{ problem }}.</volt-error>
              }
            </volt-form-field>

            @if (variableNames().length) {
              <fieldset class="flex min-w-0 flex-col gap-2" aria-describedby="examples-hint">
                <legend class="mb-2 text-sm font-medium leading-none">Example variables</legend>
                <div class="flex flex-col gap-3 rounded-lg border border-border p-3">
                  @for (name of variableNames(); track name) {
                    <volt-form-field>
                      <volt-label [htmlFor]="'var-' + name">{{ name }}</volt-label>
                      <volt-input
                        [id]="'var-' + name"
                        [value]="variableValues()[name] ?? ''"
                        (valueChange)="setVariable(name, $event)"
                      />
                    </volt-form-field>
                  }
                </div>
                <p id="examples-hint" class="text-sm text-muted-foreground">
                  Examples for this preview and the Send email form. They are never sent.
                </p>
              </fieldset>
            }
          </div>

          <volt-card class="h-fit">
            <volt-card-header>
              <volt-card-title>Preview</volt-card-title>
              <volt-card-description>{{ preview().subject }}</volt-card-description>
            </volt-card-header>
            <volt-card-content>
              <volt-tabs value="html">
                <volt-tabs-list>
                  <volt-tabs-trigger value="html">HTML</volt-tabs-trigger>
                  <volt-tabs-trigger value="text">Plain text</volt-tabs-trigger>
                </volt-tabs-list>
                <volt-tabs-content value="html">
                  <app-email-preview [html]="preview().html" />
                </volt-tabs-content>
                <volt-tabs-content value="text">
                  <pre
                    class="whitespace-pre-wrap wrap-anywhere rounded-lg border border-border bg-background p-4 text-sm"
                    >{{ preview().text }}</pre
                  >
                </volt-tabs-content>
              </volt-tabs>
              @if (preview().missingVariables.length) {
                <p class="mt-3 text-xs text-muted-foreground">
                  Variables without an example: {{ preview().missingVariables.join(", ") }}
                </p>
              }
            </volt-card-content>
          </volt-card>
        </div>
      }
    </div>
  `,
})
export default class TemplateDetailsPage {
  private readonly api = inject(ApiClientService);
  private readonly route = inject(ActivatedRoute);
  private readonly toast = inject(ToastService);

  protected readonly loading = signal(true);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly template = signal<Template | null>(null);

  protected readonly name = signal("");
  protected readonly subject = signal("");
  protected readonly html = signal("");
  protected readonly text = signal("");
  protected readonly variableValues = signal<Record<string, string>>({});
  /** One field per variable the content uses, whether or not it had an example before. */
  protected readonly variableNames = computed(() =>
    extractVariableNames(`${this.subject()}${this.html()}${this.text()}`),
  );
  /** Placeholders that would reach the recipient as they are. The API rejects them too. */
  protected readonly problems = computed(() => ({
    subject: placeholderProblem(this.subject()),
    html: placeholderProblem(this.html()),
    text: placeholderProblem(this.text()),
  }));
  /** What saving sends: an example is kept only while the content uses it and it is filled in. */
  private readonly draft = computed(() => ({
    name: this.name(),
    subject: this.subject(),
    html: this.html(),
    text: this.text(),
    variables: this.examples(),
  }));
  private readonly savedDraft = signal("");
  readonly hasUnsavedChanges = computed(
    () => this.template() !== null && JSON.stringify(this.draft()) !== this.savedDraft(),
  );

  protected readonly preview = computed(() =>
    renderTemplate(
      { subject: this.subject(), html: this.html(), text: this.text() },
      this.examples(),
    ),
  );

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    const id = this.route.snapshot.paramMap.get("id");
    if (!id) return;

    this.loading.set(true);
    this.error.set(null);
    try {
      const template = await this.api.client.templates.get(id);
      this.template.set(template);
      this.name.set(template.name);
      this.subject.set(template.subject);
      this.html.set(template.html);
      this.text.set(template.text);
      this.variableValues.set(
        Object.fromEntries(
          Object.entries(template.variables).map(([key, value]) => [key, String(value)]),
        ),
      );
      this.savedDraft.set(JSON.stringify(this.draft()));
    } catch {
      this.error.set("Could not load this template from the API.");
    } finally {
      this.loading.set(false);
    }
  }

  private examples(): Record<string, string> {
    const values = this.variableValues();
    return Object.fromEntries(
      this.variableNames()
        .filter((name) => Object.hasOwn(values, name) && values[name] !== "")
        .map((name) => [name, values[name]!]),
    );
  }

  protected warnBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.hasUnsavedChanges()) event.preventDefault();
  }

  protected setVariable(name: string, value: string): void {
    this.variableValues.update((current) => ({ ...current, [name]: value }));
  }

  async save(): Promise<void> {
    const template = this.template();
    if (!template) return;
    if (Object.values(this.problems()).some(Boolean)) {
      this.toast.error("Fix the unsupported placeholders before saving.");
      return;
    }

    this.saving.set(true);
    const draft = this.draft();
    try {
      const updated = await this.api.client.templates.update(template.id, draft);
      this.template.set(updated);
      this.savedDraft.set(JSON.stringify(draft));
      this.toast.success("Template saved.", "Saved");
    } catch {
      this.toast.error("Failed to save the template.");
    } finally {
      this.saving.set(false);
    }
  }
}
