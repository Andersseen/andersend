import { apiErrorSchema, isValidIdempotencyKey } from "@andersseen/contracts";
import { errorJson, json } from "./responses";
import type { BffRoute } from "./routes";

export const MAX_REQUEST_BYTES = 1_500_000;
const MAX_RESPONSE_BYTES = 10_000_000;
export const UPSTREAM_TIMEOUT_MS = 15_000;

export interface UpstreamDeps {
  fetch: typeof fetch;
  timeoutMs: number;
}

/** Reads at most `limit` bytes; `null` when the stream is longer. */
async function readBounded(
  stream: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<string | null> {
  if (!stream) return "";
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

/**
 * Validates a write body and returns what will be forwarded: only the fields the caller actually
 * sent that the schema knows, so no schema default is injected (an update must not reset
 * `variables`) and nothing unknown is passed on.
 */
export async function readBody(
  request: Request,
  route: BffRoute,
): Promise<{ body: string } | { status: 400 | 413 | 422 }> {
  const text = await readBounded(request.body, MAX_REQUEST_BYTES);
  if (text === null) return { status: 413 };
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return { status: 400 };
  }
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { status: 400 };
  const parsed = route.body!.safeParse(input);
  if (!parsed.success) return { status: 422 };
  const data = parsed.data as Record<string, unknown>;
  return {
    body: JSON.stringify(
      Object.fromEntries(Object.entries(data).filter(([key]) => Object.hasOwn(input, key))),
    ),
  };
}

/** Upstream text is shown to the owner for 4xx only: bounded, printable and never the key. */
function safeMessage(body: unknown, key: string, fallback: string): string {
  const parsed = apiErrorSchema.safeParse(body);
  if (!parsed.success) return fallback;
  return (
    parsed.data.error.message
      .split(key || "\0")
      .join("[redacted]")
      .replace(/and_[A-Za-z0-9]{3,}_[A-Za-z0-9_-]+/g, "[redacted]")
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .slice(0, 200)
  );
}

function mapFailure(response: Response, body: unknown, key: string, requestId: string): Response {
  const fail = (status: number, code: string, message: string, extra?: Record<string, string>) =>
    errorJson(status, code, message, requestId, extra);
  const said = (fallback: string) => safeMessage(body, key, fallback);

  switch (response.status) {
    case 401:
      // Never a 401 to the browser: that would read as "your session expired".
      return fail(502, "upstream_auth_failed", "The API rejected the dashboard's credential.");
    case 403:
      return fail(403, "api_forbidden", said("The dashboard's API key may not do this."));
    case 404:
      return fail(404, "not_found", said("Not found."));
    case 409:
      return fail(409, "conflict", said("The request conflicts with the current state."));
    case 400:
    case 422:
      return fail(422, "validation_error", said("The API rejected the request."));
    case 429: {
      const retryAfter = response.headers.get("Retry-After") ?? "";
      return fail(
        429,
        "rate_limited",
        said("Sending limit reached."),
        /^\d{1,7}$/.test(retryAfter) ? { "Retry-After": retryAfter } : {},
      );
    }
    default:
      return fail(502, "upstream_error", "The API could not complete the request.");
  }
}

/**
 * One bounded call to the configured API. The request is built from scratch: no incoming header
 * (authorization, cookies, Access identity) is forwarded.
 */
export async function callUpstream(
  deps: UpstreamDeps,
  route: BffRoute,
  target: { url: string; key: string; id: string; search: string },
  incoming: { body?: string; idempotencyKey: string | null; requestId: string },
): Promise<Response> {
  const headers = new Headers({ Accept: "application/json" });
  if (route.authenticated !== false) headers.set("Authorization", `Bearer ${target.key}`);
  if (incoming.body !== undefined) headers.set("Content-Type", "application/json");
  if (incoming.idempotencyKey && isValidIdempotencyKey(incoming.idempotencyKey)) {
    headers.set("Idempotency-Key", incoming.idempotencyKey);
  }

  let response: Response;
  let text: string | null;
  try {
    response = await deps.fetch(`${target.url}${route.upstream(target.id)}${target.search}`, {
      method: route.method,
      headers,
      body: incoming.body,
      // A redirect could carry the credential elsewhere.
      redirect: "manual",
      signal: AbortSignal.timeout(deps.timeoutMs),
    });
    text = await readBounded(response.body, MAX_RESPONSE_BYTES);
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    const unsure = route.method === "GET" ? "" : " It may still have been applied: check first.";
    return errorJson(
      timedOut ? 504 : 502,
      timedOut ? "upstream_timeout" : "upstream_unreachable",
      `${timedOut ? "The API did not answer in time." : "Could not reach the API."}${unsure}`,
      incoming.requestId,
    );
  }

  let body: unknown;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }

  // A degraded API answers /health with 503 and a normal health body.
  if (response.ok || (route.name === "health" && response.status === 503)) {
    const parsed = route.response.safeParse(body);
    if (parsed.success) return json(parsed.data, response.ok ? response.status : 200);
    if (response.ok) {
      return errorJson(
        502,
        "upstream_bad_response",
        "The API returned an unexpected response. Is it running a compatible version?",
        incoming.requestId,
      );
    }
  }
  return mapFailure(response, body, target.key, incoming.requestId);
}
