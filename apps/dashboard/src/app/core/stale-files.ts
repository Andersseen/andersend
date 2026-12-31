import { DOCUMENT, Location } from "@angular/common";
import { inject } from "@angular/core";
import type { NavigationError } from "@angular/router";

/** How Chrome, Firefox and Safari word a page file that could not be loaded. */
const MISSING_FILE =
  /dynamically imported module|importing a module script failed|unable to preload css/i;
const LAST_RELOAD = "andersend.reload";
/** A second failure this soon is not an old tab: stop instead of reloading for ever. */
const RETRY_AFTER_MS = 30_000;

/**
 * A deployment replaces the files a tab opened before it asks for, and the router then does nothing.
 * Loading the address from the server gets the new version.
 */
export function openAfterDeployment(failure: NavigationError): void {
  const window = inject(DOCUMENT).defaultView;
  const address = inject(Location).prepareExternalUrl(failure.url);
  const message = failure.error instanceof Error ? failure.error.message : "";
  if (!window?.navigator.onLine || !MISSING_FILE.test(message)) return;

  const last = Number(window.sessionStorage.getItem(LAST_RELOAD));
  if (Date.now() - last < RETRY_AFTER_MS) return;
  window.sessionStorage.setItem(LAST_RELOAD, String(Date.now()));
  window.location.assign(address);
}
