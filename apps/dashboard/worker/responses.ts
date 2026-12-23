/** Applied to everything the Worker returns. */
const SECURITY_HEADERS: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'",
  "Strict-Transport-Security": "max-age=31536000",
};

export function secured(response: Response, cacheControl = "private, no-store"): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) headers.set(name, value);
  headers.set("Cache-Control", cacheControl);
  return new Response(response.body, { status: response.status, headers });
}

export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return secured(
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", ...extra },
    }),
  );
}

export function errorJson(
  status: number,
  code: string,
  message: string,
  requestId: string,
  extra: Record<string, string> = {},
): Response {
  return json({ error: { code, message, requestId } }, status, extra);
}

/** For document requests that are refused before the app may load. Fixed text only. */
export function errorPage(status: number, title: string, detail: string): Response {
  const logout =
    status === 403
      ? `<p><a href="/cdn-cgi/access/logout">Sign out and use another account</a></p>`
      : "";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${title} · Andersend</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem"><main><h1>${title}</h1><p>${detail}</p>${logout}</main></body></html>`;
  return secured(
    new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8" } }),
  );
}
