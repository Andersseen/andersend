import { InjectionToken } from "@angular/core";
import { PROJECT_PATH } from "../../../shared/session";

export function projectFromPath(pathname: string): string | null {
  return PROJECT_PATH.exec(pathname)?.[1] ?? null;
}

/** Where a project's pages live. It is also the router's base, so page links need no project. */
export function projectBase(project: string | null): string {
  return project ? `/p/${project}/` : "/";
}

/**
 * The project in the address, or `null`. It is fixed while the page is open: changing project loads
 * the page again, so nothing of one project can stay on screen, or in a form, under another.
 */
export const CURRENT_PROJECT = new InjectionToken<string | null>("CURRENT_PROJECT", {
  providedIn: "root",
  factory: () => (typeof window === "undefined" ? null : projectFromPath(window.location.pathname)),
});
