import { ChangeDetectionStrategy, Component, inject, input, signal } from "@angular/core";
import { RouterLink } from "@angular/router";
import { VoltButton, VoltFormField, VoltHint, VoltInput, VoltLabel } from "@voltui/components";
import { ApiClientService } from "../core/api-client.service";
import { DashboardApiError } from "../core/dashboard-api";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  missingVariables: string[];
}

/** Sends what the preview shows, saved or not, to one address. A real email in production. */
@Component({
  selector: "app-test-email",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "block" },
  imports: [RouterLink, VoltButton, VoltFormField, VoltHint, VoltInput, VoltLabel],
  template: `
    <form class="flex flex-col gap-3" novalidate (submit)="send($event)">
      <volt-form-field>
        <volt-label htmlFor="test-to">Send a test to</volt-label>
        <volt-input
          id="test-to"
          type="email"
          autocomplete="email"
          [value]="to()"
          (valueChange)="to.set($event)"
        />
        <volt-hint>
          Sends this preview, with its example values and your unsaved changes. It counts towards
          the sending limits.
        </volt-hint>
      </volt-form-field>
      <volt-button type="submit" variant="outline" [disabled]="sending()">
        {{ sending() ? "Sending…" : "Send test" }}
      </volt-button>
      <p role="status" class="text-sm">
        @if (sentId(); as id) {
          Test queued. <a class="underline" [routerLink]="['/emails', id]">See how it goes</a>
        }
      </p>
      <p role="alert" class="text-sm text-destructive">{{ problem() }}</p>
    </form>
  `,
})
export class AppTestEmail {
  private readonly api = inject(ApiClientService);

  readonly email = input.required<RenderedEmail>();
  /** Why the content cannot be sent yet, if it cannot. */
  readonly blocked = input<string | null>(null);

  protected readonly to = signal("");
  protected readonly sending = signal(false);
  protected readonly sentId = signal<string | null>(null);
  protected readonly problem = signal("");

  protected async send(event: Event): Promise<void> {
    event.preventDefault();
    if (this.sending()) return;
    this.sentId.set(null);
    const { subject, html, text, missingVariables } = this.email();
    const to = this.to().trim();
    const problem =
      this.blocked() ??
      (missingVariables.length
        ? `Write an example for ${missingVariables.join(", ")} first.`
        : to
          ? ""
          : "Write the address that receives it.");
    this.problem.set(problem);
    if (problem) return;

    this.sending.set(true);
    try {
      const { id } = await this.api.client.emails.send({
        to: [to],
        subject: `[Test] ${subject}`.slice(0, 998),
        html,
        text,
      });
      this.sentId.set(id);
    } catch (error) {
      this.problem.set(
        error instanceof DashboardApiError ? error.message : "The test could not be sent.",
      );
    } finally {
      this.sending.set(false);
    }
  }
}
