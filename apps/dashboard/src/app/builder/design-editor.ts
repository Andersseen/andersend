import { CdkDrag, CdkDragHandle, CdkDropList, type CdkDragDrop } from "@angular/cdk/drag-drop";
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  model,
  signal,
} from "@angular/core";
import { MAX_DESIGN_BLOCKS, type ContentBlock, type DesignTheme } from "@andersseen/contracts";
import {
  VoltButton,
  VoltFormField,
  VoltInput,
  VoltLabel,
  VoltNativeSelect,
} from "@voltui/components";
import { LmnArrowDownIcon } from "lumen-icons/arrow-down";
import { LmnArrowUpIcon } from "lumen-icons/arrow-up";
import { LmnArrowsUpDownIcon } from "lumen-icons/arrows-up-down";
import { LmnChevronDownIcon } from "lumen-icons/chevron-down";
import { LmnDocumentDuplicateIcon } from "lumen-icons/document-duplicate";
import { LmnPlusIcon } from "lumen-icons/plus";
import { LmnTrashIcon } from "lumen-icons/trash";
import { AppBlockFields } from "./block-fields";
import {
  BLOCK_NAMES,
  BLOCK_TYPES,
  CONTENT_TYPES,
  changeType,
  editable,
  hasProblems,
  move,
  newBlock,
  spliced,
  summaryOf,
  type BlockType,
  type ContentType,
  type EditableBlock,
  type EditableDesign,
} from "./design-blocks";

/** The blocks of an email, in order, and what they all share. */
@Component({
  selector: "app-design-editor",
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: "flex min-w-0 flex-col gap-5" },
  imports: [
    CdkDrag,
    CdkDragHandle,
    CdkDropList,
    VoltButton,
    VoltFormField,
    VoltInput,
    VoltLabel,
    VoltNativeSelect,
    AppBlockFields,
    LmnArrowDownIcon,
    LmnArrowUpIcon,
    LmnArrowsUpDownIcon,
    LmnChevronDownIcon,
    LmnDocumentDuplicateIcon,
    LmnPlusIcon,
    LmnTrashIcon,
  ],
  template: `
    <fieldset class="min-w-0">
      <legend class="mb-2 text-sm font-medium leading-none">Whole email</legend>
      <div class="grid grid-cols-2 gap-4 rounded-lg border border-border p-3 sm:grid-cols-3">
        <volt-form-field>
          <volt-label htmlFor="theme-primary">Main colour</volt-label>
          <volt-input
            id="theme-primary"
            type="color"
            class="h-10 w-16 p-1"
            [value]="design().theme.primary"
            (valueChange)="setTheme({ primary: $event })"
          />
        </volt-form-field>
        <volt-form-field>
          <volt-label htmlFor="theme-background">Background</volt-label>
          <volt-input
            id="theme-background"
            type="color"
            class="h-10 w-16 p-1"
            [value]="design().theme.background"
            (valueChange)="setTheme({ background: $event })"
          />
        </volt-form-field>
        <volt-form-field class="col-span-2 sm:col-span-1">
          <volt-label htmlFor="theme-font">Font</volt-label>
          <select
            voltNativeSelect
            id="theme-font"
            (change)="setTheme({ font: $any($event.target).value })"
          >
            <option value="sans" [selected]="design().theme.font === 'sans'">Sans serif</option>
            <option value="serif" [selected]="design().theme.font === 'serif'">Serif</option>
            <option value="mono" [selected]="design().theme.font === 'mono'">Typewriter</option>
          </select>
        </volt-form-field>
      </div>
    </fieldset>

    <section class="min-w-0" aria-labelledby="blocks-title">
      <h2 id="blocks-title" class="mb-2 text-sm font-medium leading-none">Blocks</h2>
      <ol class="flex flex-col gap-2" cdkDropList (cdkDropListDropped)="drop($event)">
        @for (item of design().blocks; track item.key; let index = $index) {
          @let name = names[item.block.type];
          <li
            cdkDrag
            cdkDragLockAxis="y"
            [attr.data-block]="item.key"
            class="min-w-0 rounded-lg border border-border bg-background"
          >
            <div class="flex items-center gap-1 p-1">
              <!-- For the pointer only: the arrows do the same with the keyboard. -->
              <span
                cdkDragHandle
                aria-hidden="true"
                class="cursor-grab p-2 text-muted-foreground"
                title="Drag to reorder"
              >
                <lmn-arrows-up-down [size]="16" />
              </span>
              <volt-button
                variant="ghost"
                [aria-expanded]="open() === item.key"
                [aria-controls]="item.key + '-fields'"
                class="w-full min-w-0 flex-1 justify-start gap-2 px-2"
                data-toggle
                (click)="toggle(item.key)"
              >
                <lmn-chevron-down
                  [size]="16"
                  class="shrink-0"
                  [class.-rotate-90]="open() !== item.key"
                />
                <span class="shrink-0">{{ name }}</span>
                <span class="truncate font-normal text-muted-foreground">{{ summary(item) }}</span>
                @if (strict() && broken(item)) {
                  <span class="shrink-0 text-destructive">Needs a fix</span>
                }
              </volt-button>
              <volt-button
                data-move="up"
                variant="ghost"
                size="icon"
                [aria-label]="'Move ' + label(item, index) + ' up'"
                [disabled]="index === 0"
                (click)="shift(index, -1)"
              >
                <lmn-arrow-up [size]="16" />
              </volt-button>
              <volt-button
                data-move="down"
                variant="ghost"
                size="icon"
                [aria-label]="'Move ' + label(item, index) + ' down'"
                [disabled]="index === design().blocks.length - 1"
                (click)="shift(index, 1)"
              >
                <lmn-arrow-down [size]="16" />
              </volt-button>
            </div>
            <div [id]="item.key + '-fields'" [hidden]="open() !== item.key">
              @if (open() === item.key) {
                <div class="flex flex-col gap-4 border-t border-border p-3">
                  @if (item.block.type === "columns") {
                    @for (side of sides; track side) {
                      <fieldset class="flex min-w-0 flex-col gap-4 rounded-lg bg-muted/40 p-3">
                        <legend class="sr-only">{{ sideNames[side] }}</legend>
                        <volt-form-field>
                          <volt-label [htmlFor]="item.key + side + '-type'">{{
                            sideNames[side]
                          }}</volt-label>
                          <select
                            voltNativeSelect
                            [id]="item.key + side + '-type'"
                            (change)="setSideType(index, side, $any($event.target).value)"
                          >
                            @for (type of contentTypes; track type) {
                              <option [value]="type" [selected]="item.block[side].type === type">
                                {{ names[type] }}
                              </option>
                            }
                          </select>
                        </volt-form-field>
                        <app-block-fields
                          [block]="item.block[side]"
                          [prefix]="item.key + side"
                          [primary]="design().theme.primary"
                          [strict]="strict()"
                          (blockChange)="setSide(index, side, $event)"
                        />
                      </fieldset>
                    }
                  } @else {
                    <app-block-fields
                      [block]="item.block"
                      [prefix]="item.key"
                      [primary]="design().theme.primary"
                      [strict]="strict()"
                      (blockChange)="setBlock(index, $event)"
                    />
                  }
                  <div class="flex flex-wrap gap-2">
                    <volt-button
                      variant="outline"
                      size="sm"
                      [disabled]="full()"
                      (click)="duplicate(index)"
                    >
                      <lmn-document-duplicate [size]="16" /> Duplicate
                    </volt-button>
                    <volt-button variant="outline" size="sm" (click)="remove(index)">
                      <lmn-trash [size]="16" /> Delete
                    </volt-button>
                  </div>
                </div>
              }
            </div>
          </li>
        } @empty {
          <li
            class="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground"
          >
            Add a block to start.
          </li>
        }
      </ol>

      <div class="mt-2 flex min-h-9 items-center gap-2 text-sm text-muted-foreground">
        <p role="status">{{ news() }}</p>
        @if (removed()) {
          <volt-button variant="link" size="sm" (click)="undo()">Undo</volt-button>
        }
      </div>

      <div class="flex flex-wrap gap-2" role="group" aria-label="Add a block" data-add>
        @for (type of blockTypes; track type) {
          <volt-button variant="outline" size="sm" [disabled]="full()" (click)="add(type)">
            <lmn-plus [size]="16" /> {{ names[type] }}
          </volt-button>
        }
      </div>
    </section>
  `,
})
export class AppDesignEditor {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly design = model.required<EditableDesign>();
  /** Also names the fields that are still empty, once somebody tried to save. */
  readonly strict = input(false);

  protected readonly names = BLOCK_NAMES;
  protected readonly blockTypes = BLOCK_TYPES;
  protected readonly contentTypes = CONTENT_TYPES;
  protected readonly sides = ["left", "right"] as const;
  protected readonly sideNames = { left: "Left column", right: "Right column" };

  protected readonly open = signal<string | null>(null);
  protected readonly news = signal("");
  protected readonly removed = signal<{ item: EditableBlock; index: number } | null>(null);
  protected readonly full = computed(
    () =>
      this.design().blocks.reduce(
        (total, { block }) => total + (block.type === "columns" ? 2 : 1),
        0,
      ) >=
      MAX_DESIGN_BLOCKS - 1,
  );

  protected summary(item: EditableBlock): string {
    return summaryOf(item.block);
  }

  protected broken(item: EditableBlock): boolean {
    return hasProblems(item.block);
  }

  protected label(item: EditableBlock, index: number): string {
    return `${BLOCK_NAMES[item.block.type].toLowerCase()}, block ${index + 1},`;
  }

  protected setTheme(change: Partial<DesignTheme>): void {
    this.design.update((design) => ({ ...design, theme: { ...design.theme, ...change } }));
  }

  protected toggle(key: string): void {
    this.open.update((open) => (open === key ? null : key));
  }

  /** Opens the first block that stops the email from being saved. */
  showProblem(): void {
    const item = this.design().blocks.find(({ block }) => hasProblems(block));
    if (!item) return;
    this.open.set(item.key);
    this.focus(`[data-block="${item.key}"] [data-toggle] button`);
  }

  protected add(type: BlockType): void {
    const item = editable(newBlock(type));
    this.setBlocks([...this.design().blocks, item]);
    this.open.set(item.key);
    this.focus(`[id="${item.key}-fields"] :is(input, textarea, select)`);
  }

  protected duplicate(index: number): void {
    const blocks = this.design().blocks;
    const copy = editable(blocks[index]!.block);
    this.setBlocks(spliced(blocks, index + 1, 0, copy));
    this.open.set(copy.key);
    this.news.set(`${BLOCK_NAMES[copy.block.type]} duplicated.`);
    this.focus(`[data-block="${copy.key}"] [data-toggle] button`);
  }

  protected remove(index: number): void {
    const item = this.design().blocks[index]!;
    const blocks = spliced(this.design().blocks, index, 1);
    this.setBlocks(blocks);
    this.removed.set({ item, index });
    this.news.set(`${BLOCK_NAMES[item.block.type]} deleted.`);
    const next = blocks[index] ?? blocks.at(-1);
    this.focus(next ? `[data-block="${next.key}"] [data-toggle] button` : "[data-add] button");
  }

  protected undo(): void {
    const removed = this.removed();
    if (!removed) return;
    this.setBlocks(spliced(this.design().blocks, removed.index, 0, removed.item));
    this.news.set(`${BLOCK_NAMES[removed.item.block.type]} is back.`);
    this.focus(`[data-block="${removed.item.key}"] [data-toggle] button`);
  }

  protected shift(index: number, by: 1 | -1): void {
    const key = this.moveBlock(index, index + by);
    const button = (way: string) =>
      `[data-block="${key}"] [data-move="${way}"] button:not(:disabled)`;
    // At either end that arrow is disabled, and the focus would be lost with it.
    this.focus(...(by < 0 ? [button("up"), button("down")] : [button("down"), button("up")]));
  }

  protected drop({ previousIndex, currentIndex }: CdkDragDrop<unknown>): void {
    if (previousIndex !== currentIndex) this.moveBlock(previousIndex, currentIndex);
  }

  protected setBlock(index: number, block: EditableBlock["block"]): void {
    this.design.update((design) => ({
      ...design,
      blocks: design.blocks.map((item, at) => (at === index ? { ...item, block } : item)),
    }));
  }

  protected setSide(index: number, side: "left" | "right", content: ContentBlock): void {
    const { block } = this.design().blocks[index]!;
    if (block.type === "columns") this.setBlock(index, { ...block, [side]: content });
  }

  protected setSideType(index: number, side: "left" | "right", type: ContentType): void {
    const { block } = this.design().blocks[index]!;
    if (block.type === "columns") this.setSide(index, side, changeType(block[side], type));
  }

  private moveBlock(from: number, to: number): string {
    const blocks = move(this.design().blocks, from, to);
    this.setBlocks(blocks);
    const { key, block } = blocks[to]!;
    this.news.set(`${BLOCK_NAMES[block.type]} moved to place ${to + 1} of ${blocks.length}.`);
    return key;
  }

  /** Changes the list. A deleted block can only come back while its place still means something. */
  private setBlocks(blocks: EditableBlock[]): void {
    this.removed.set(null);
    this.news.set("");
    this.design.update((design) => ({ ...design, blocks }));
  }

  private focus(...selectors: string[]): void {
    afterNextRender(
      () => {
        for (const selector of selectors) {
          const found = this.host.nativeElement.querySelector<HTMLElement>(selector);
          if (found) return found.focus();
        }
      },
      { injector: this.injector },
    );
  }
}
