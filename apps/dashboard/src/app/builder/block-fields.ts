import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
} from "@angular/core";
import type { ContentBlock } from "@andersseen/contracts";
import {
  VoltButton,
  VoltError,
  VoltFormField,
  VoltHint,
  VoltInput,
  VoltLabel,
  VoltNativeSelect,
  VoltTextarea,
} from "@voltui/components";
import { LmnBoldIcon } from "lumen-icons/bold";
import { LmnItalicIcon } from "lumen-icons/italic";
import { LmnLinkIcon } from "lumen-icons/link";
import { LmnListBulletIcon } from "lumen-icons/list-bullet";
import { applyMark, contentProblems, type Mark } from "./design-blocks";

/** The fields of one block. It never changes the block: it says what the new one is. */
@Component({
  selector: "app-block-fields",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "flex min-w-0 flex-col gap-4" },
  imports: [
    VoltButton,
    VoltFormField,
    VoltLabel,
    VoltHint,
    VoltError,
    VoltInput,
    VoltNativeSelect,
    VoltTextarea,
    LmnBoldIcon,
    LmnItalicIcon,
    LmnLinkIcon,
    LmnListBulletIcon,
  ],
  template: `
    @let current = block();
    @switch (current.type) {
      @case ("heading") {
        <volt-form-field>
          <volt-label [htmlFor]="id('text')">Heading text</volt-label>
          <volt-input
            [id]="id('text')"
            [value]="current.text"
            (valueChange)="patch({ text: $event })"
          />
          @if (problem("text"); as message) {
            <volt-error>{{ message }}.</volt-error>
          }
        </volt-form-field>
        <volt-form-field>
          <volt-label [htmlFor]="id('level')">Size</volt-label>
          <select
            voltNativeSelect
            [id]="id('level')"
            (change)="patch({ level: +$any($event.target).value })"
          >
            <option value="1" [selected]="current.level === 1">Large</option>
            <option value="2" [selected]="current.level === 2">Medium</option>
            <option value="3" [selected]="current.level === 3">Small</option>
          </select>
        </volt-form-field>
      }
      @case ("text") {
        <volt-form-field>
          <volt-label [htmlFor]="id('text')">Text</volt-label>
          <div class="flex flex-wrap gap-1" role="group" aria-label="Text format">
            <volt-button variant="outline" size="icon" aria-label="Bold" (click)="mark('bold')">
              <lmn-bold [size]="16" />
            </volt-button>
            <volt-button variant="outline" size="icon" aria-label="Italic" (click)="mark('italic')">
              <lmn-italic [size]="16" />
            </volt-button>
            <volt-button variant="outline" size="icon" aria-label="Link" (click)="mark('link')">
              <lmn-link [size]="16" />
            </volt-button>
            <volt-button variant="outline" size="icon" aria-label="List" (click)="mark('list')">
              <lmn-list-bullet [size]="16" />
            </volt-button>
          </div>
          <volt-textarea
            [id]="id('text')"
            [rows]="6"
            [value]="current.text"
            (valueChange)="patch({ text: $event })"
          />
          @if (problem("text"); as message) {
            <volt-error>{{ message }}.</volt-error>
          } @else {
            <volt-hint>Leave an empty line to start a new paragraph.</volt-hint>
          }
        </volt-form-field>
      }
      @case ("button") {
        <volt-form-field>
          <volt-label [htmlFor]="id('label')">Button text</volt-label>
          <volt-input
            [id]="id('label')"
            [value]="current.label"
            (valueChange)="patch({ label: $event })"
          />
          @if (problem("label"); as message) {
            <volt-error>{{ message }}.</volt-error>
          }
        </volt-form-field>
        <volt-form-field>
          <volt-label [htmlFor]="id('url')">Link</volt-label>
          <volt-input
            [id]="id('url')"
            placeholder="https://"
            [value]="current.url"
            (valueChange)="patch({ url: $event.trim() })"
          />
          @if (problem("url"); as message) {
            <volt-error>{{ message }}.</volt-error>
          } @else {
            <volt-hint>A full address, or a variable such as {{ "{{actionUrl}}" }}.</volt-hint>
          }
        </volt-form-field>
        <volt-form-field>
          <volt-label [htmlFor]="id('color')">Button colour</volt-label>
          <div class="flex items-center gap-2">
            <volt-input
              type="color"
              class="h-10 w-16 p-1"
              [id]="id('color')"
              [value]="current.color ?? primary()"
              (valueChange)="patch({ color: $event })"
            />
            @if (current.color) {
              <volt-button variant="ghost" size="sm" (click)="patch({ color: undefined })"
                >Use the main colour</volt-button
              >
            }
          </div>
        </volt-form-field>
      }
      @case ("image") {
        <volt-form-field>
          <volt-label [htmlFor]="id('url')">Image address</volt-label>
          <volt-input
            [id]="id('url')"
            placeholder="https://"
            [value]="current.url"
            (valueChange)="patch({ url: $event.trim() })"
          />
          @if (problem("url"); as message) {
            <volt-error>{{ message }}.</volt-error>
          } @else {
            <volt-hint>An image that is already published, in PNG, JPG or GIF.</volt-hint>
          }
        </volt-form-field>
        <volt-form-field>
          <volt-label [htmlFor]="id('alt')">Description</volt-label>
          <volt-input
            [id]="id('alt')"
            [value]="current.alt"
            (valueChange)="patch({ alt: $event })"
          />
          @if (problem("alt"); as message) {
            <volt-error>{{ message }}.</volt-error>
          } @else {
            <volt-hint>
              Read aloud, and shown while the image is blocked. Leave it empty if it only decorates.
            </volt-hint>
          }
        </volt-form-field>
        <volt-form-field>
          <volt-label [htmlFor]="id('width')">Width in pixels</volt-label>
          <volt-input
            type="number"
            [id]="id('width')"
            [value]="'' + current.width"
            (valueChange)="patch({ width: +$event })"
          />
          @if (problem("width")) {
            <volt-error>Use a whole number from 16 to 600.</volt-error>
          }
        </volt-form-field>
      }
      @case ("divider") {
        <volt-form-field>
          <volt-label [htmlFor]="id('thickness')">Thickness in pixels</volt-label>
          <volt-input
            type="number"
            [id]="id('thickness')"
            [value]="'' + current.thickness"
            (valueChange)="patch({ thickness: +$event })"
          />
          @if (problem("thickness")) {
            <volt-error>Use a whole number from 1 to 8.</volt-error>
          }
        </volt-form-field>
      }
      @case ("spacer") {
        <volt-form-field>
          <volt-label [htmlFor]="id('height')">Height in pixels</volt-label>
          <volt-input
            type="number"
            [id]="id('height')"
            [value]="'' + current.height"
            (valueChange)="patch({ height: +$event })"
          />
          @if (problem("height")) {
            <volt-error>Use a whole number from 4 to 120.</volt-error>
          }
        </volt-form-field>
      }
    }
    @if ("align" in current) {
      <volt-form-field>
        <volt-label [htmlFor]="id('align')">Alignment</volt-label>
        <select
          voltNativeSelect
          [id]="id('align')"
          (change)="patch({ align: $any($event.target).value })"
        >
          <option value="left" [selected]="current.align === 'left'">Left</option>
          <option value="center" [selected]="current.align === 'center'">Centre</option>
          <option value="right" [selected]="current.align === 'right'">Right</option>
        </select>
      </volt-form-field>
    }
  `,
})
export class AppBlockFields {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly block = input.required<ContentBlock>();
  /** Starts the id of every field, so that two blocks never share one. */
  readonly prefix = input.required<string>();
  readonly primary = input.required<string>();
  /** Also names the fields that are still empty. */
  readonly strict = input(false);
  readonly blockChange = output<ContentBlock>();

  private readonly problems = computed(() => contentProblems(this.block()));

  protected id(field: string): string {
    return `${this.prefix()}-${field}`;
  }

  protected problem(field: string): string | undefined {
    const value = (this.block() as Record<string, unknown>)[field];
    return this.strict() || value !== "" ? this.problems()[field] : undefined;
  }

  protected patch(change: Record<string, unknown>): void {
    this.blockChange.emit({ ...this.block(), ...change } as ContentBlock);
  }

  protected mark(mark: Mark): void {
    const field = this.host.nativeElement.querySelector("textarea");
    if (!field) return;
    const { text, start, end } = applyMark(
      field.value,
      field.selectionStart,
      field.selectionEnd,
      mark,
    );
    this.patch({ text });
    afterNextRender(
      () => {
        field.focus();
        field.setSelectionRange(start, end);
      },
      { injector: this.injector },
    );
  }
}
