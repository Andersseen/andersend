import { Injectable, inject } from "@angular/core";
import { Title } from "@angular/platform-browser";
import { TitleStrategy, type RouterStateSnapshot } from "@angular/router";
import { CURRENT_PROJECT } from "./project";

/**
 * "Emails · portfolio · Andersend": tells tabs, history entries and screen readers apart. Titles are
 * static on purpose, because a subject or an address would stay in the browser's history.
 */
@Injectable({ providedIn: "root" })
export class PageTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly project = inject(CURRENT_PROJECT);

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const parts = [this.buildTitle(snapshot), this.project, "Andersend"];
    this.title.setTitle(parts.filter(Boolean).join(" · "));
  }
}
