import { DOCUMENT, inject, Injectable } from "@angular/core";
import { takeUntilDestroyed } from "@angular/core/rxjs-interop";
import { Meta } from "@angular/platform-browser";
import { NavigationEnd, Router } from "@angular/router";
import { filter } from "rxjs";

import { SITE_URL } from "../../site";

/**
 * index.html carries the landing page's canonical address and share tags. Each documentation page
 * replaces the address with its own and drops the landing page's title and description, so that
 * a shared link shows the ones Doqs writes in <title> and in the description.
 */
@Injectable({ providedIn: "root" })
export class ShareTags {
  constructor() {
    const document = inject(DOCUMENT);
    const meta = inject(Meta);
    meta.removeTag('property="og:title"');
    meta.removeTag('property="og:description"');
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(({ urlAfterRedirects }) => {
        const url = `${SITE_URL}${urlAfterRedirects.split(/[?#]/)[0]}`;
        document.querySelector('link[rel="canonical"]')?.setAttribute("href", url);
        meta.updateTag({ property: "og:url", content: url });
      });
  }
}
