/**
 * Safe HTML preview for stored email bodies.
 *
 * The body is UNTRUSTED: it may come from any API consumer. It is shown only inside an
 * `<iframe sandbox="" srcdoc>` (no scripts, no forms, no popups, no navigation, unique origin) whose
 * document carries a restrictive Content-Security-Policy, so nothing in it can execute or make a
 * request (no tracking pixels, remote CSS/fonts, beacons). The tag/attribute stripping below is
 * defence in depth, NOT the security boundary.
 */
export const PREVIEW_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'";

/** For a design that is being edited: its images load, and nothing else does. */
export const PREVIEW_CSP_WITH_IMAGES = PREVIEW_CSP.replace("img-src data:", "img-src https: data:");

const STRIPPED_ELEMENTS =
  /<\s*(script|iframe|frame|frameset|object|embed|applet|link|base|form|meta|noscript)\b[^>]*>(?:[\s\S]*?<\s*\/\s*\1\s*>)?/gi;
const EVENT_HANDLERS = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const NAVIGATION_ATTRIBUTES =
  /\s+(?:href|src|srcset|action|formaction|poster|background)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const REMOTE_IMAGE = /(<img\b)([^>]*?)\ssrc="(https:\/\/[^"\s]+)"/gi;
const CSS_URLS = /url\s*\([^)]*\)|@import[^;]*;?/gi;

/** Removes active content and every external reference, except images when they are asked for. */
export function stripActiveContent(html: string, images = false): string {
  const kept = images ? html.replace(REMOTE_IMAGE, '$1$2 data-kept="$3"') : html;
  const safe = kept
    .replace(STRIPPED_ELEMENTS, "")
    .replace(EVENT_HANDLERS, "")
    .replace(NAVIGATION_ATTRIBUTES, "")
    .replace(CSS_URLS, "");
  return images ? safe.replace(/\sdata-kept="/g, ' src="') : safe;
}

/** A complete, self-contained document for the sandboxed iframe's `srcdoc`. */
export function buildPreviewDocument(html: string, images = false): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${images ? PREVIEW_CSP_WITH_IMAGES : PREVIEW_CSP}"><style>body{font-family:system-ui,sans-serif;font-size:14px;margin:12px}</style></head><body>${stripActiveContent(html, images)}</body></html>`;
}
