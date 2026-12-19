import { AndersendApiError, AndersendConfigError, AndersendProviderError } from "./errors";

export const DEFAULT_BASE_URL = "https://api.mail.andersseen.dev";
export const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 10 * 60_000;

export interface AndersendClientOptions {
  /**
   * The API key to authenticate with, e.g. `process.env.ANDERSEND_API_KEY`. A server-side secret:
   * never put it in browser code or a public (`VITE_*`, `PUBLIC_*`) environment variable.
   */
  apiKey: string;
  /**
   * API origin. Defaults to the production API domain. Must be `https://`, except for
   * `localhost`/`127.0.0.1`/`[::1]` during local development. Trailing slashes are ignored.
   */
  baseUrl?: string;
  /** Override for testing or custom runtimes; defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Sender used by `client.send()` when a message has no `from`. */
  defaultFrom?: string;
  /**
   * Upper bound for one HTTP request in milliseconds (default 30000, max 600000). The SDK never
   * retries on its own: a timeout does NOT mean the API did not accept the request.
   */
  timeoutMs?: number;
}

export interface RequestOptions {
  /** Abort the request. Aborting a send does not tell you whether the API accepted it. */
  signal?: AbortSignal;
}

export interface ResolvedConfig {
  apiKey: string;
  baseUrl: string;
  fetch: typeof fetch;
  defaultFrom?: string;
  timeoutMs: number;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
// eslint-disable-next-line no-control-regex
const BAD_KEY_CHARS = /[\s\u0000-\u001f\u007f]/;

/** Validates options once, at construction. Messages never echo the key or the URL. */
export function resolveConfig(options: AndersendClientOptions): ResolvedConfig {
  const o = (options ?? {}) as Partial<Record<keyof AndersendClientOptions, unknown>>;

  if (typeof o.apiKey !== "string" || o.apiKey === "" || BAD_KEY_CHARS.test(o.apiKey)) {
    throw new AndersendConfigError(
      "Invalid apiKey: expected a non-empty string without whitespace (is the environment variable set?)",
    );
  }

  const rawBase = o.baseUrl === undefined ? DEFAULT_BASE_URL : o.baseUrl;
  let url: URL;
  try {
    if (typeof rawBase !== "string") throw new TypeError();
    url = new URL(rawBase);
  } catch {
    throw new AndersendConfigError("Invalid baseUrl: expected an absolute http(s) URL");
  }
  const isLocal = LOCAL_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) {
    throw new AndersendConfigError(
      "Invalid baseUrl: use https:// (plain http is only allowed for localhost)",
    );
  }
  if (url.username || url.password) {
    throw new AndersendConfigError("Invalid baseUrl: credentials in the URL are not supported");
  }

  const timeoutMs = o.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : o.timeoutMs;
  if (
    typeof timeoutMs !== "number" ||
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0 ||
    timeoutMs > MAX_TIMEOUT_MS
  ) {
    throw new AndersendConfigError("Invalid timeoutMs: expected milliseconds between 1 and 600000");
  }

  if (o.fetch !== undefined && typeof o.fetch !== "function") {
    throw new AndersendConfigError("Invalid fetch: expected a function");
  }
  const injected = o.fetch as typeof fetch | undefined;

  return {
    apiKey: o.apiKey,
    // `origin + pathname` so an API mounted under a prefix still works; no trailing slash.
    baseUrl: `${url.origin}${url.pathname}`.replace(/\/+$/, ""),
    // Call the global through a wrapper: a detached `fetch` throws "Illegal invocation" on Workers.
    fetch: injected ?? ((input, init) => globalThis.fetch(input, init)),
    defaultFrom: typeof o.defaultFrom === "string" ? o.defaultFrom : undefined,
    timeoutMs,
  };
}

export interface RawResponse {
  status: number;
  ok: boolean;
  headers: Headers;
  /** Parsed JSON body, or `undefined` when empty or not JSON. */
  body: unknown;
}

const TIMEOUT_MESSAGE =
  "The request timed out. The API may still have processed it; for sends, retry with the same idempotencyKey";

/**
 * One bounded HTTP round trip (request + full body read). Never retries. Errors carry fixed
 * messages: the underlying cause is dropped because it can echo the URL or request details.
 */
export async function performRequest(
  config: ResolvedConfig,
  path: string,
  init: RequestInit,
  callerSignal?: AbortSignal,
): Promise<RawResponse> {
  if (callerSignal?.aborted) throw abortedError();

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, config.timeoutMs);
  const onCallerAbort = () => controller.abort();
  callerSignal?.addEventListener("abort", onCallerAbort, { once: true });

  // Rejects on abort even if an injected fetch ignores the signal.
  const aborted = new Promise<never>((_, reject) => {
    controller.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  });
  aborted.catch(() => {});

  const work = async (): Promise<RawResponse> => {
    const response = await config.fetch(`${config.baseUrl}${path}`, {
      ...init,
      signal: controller.signal,
    });
    const text = await response.text();
    let body: unknown;
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = undefined;
      }
    }
    return { status: response.status, ok: response.ok, headers: response.headers, body };
  };

  try {
    return await Promise.race([work(), aborted]);
  } catch {
    if (timedOut) {
      throw new AndersendProviderError(0, "timeout", TIMEOUT_MESSAGE, { retryable: true });
    }
    if (callerSignal?.aborted) throw abortedError();
    throw new AndersendProviderError(0, "network_error", "Could not reach the Andersend API", {
      retryable: true,
    });
  } finally {
    clearTimeout(timer);
    callerSignal?.removeEventListener("abort", onCallerAbort);
  }
}

function abortedError(): AndersendProviderError {
  return new AndersendProviderError(0, "aborted", "The request was aborted by the caller", {
    retryable: false,
  });
}

export function requestIdOf(body: unknown): string | undefined {
  const id = (body as { error?: { requestId?: unknown } } | null | undefined)?.error?.requestId;
  return typeof id === "string" ? id.slice(0, 128) : undefined;
}

/**
 * `Retry-After` as whole seconds. A missing, empty or unparseable header is `undefined`, never 0
 * (a client told "retry in 0 seconds" would hammer the API). Accepts delta-seconds and HTTP-dates.
 */
export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  if (/^\d+$/.test(trimmed)) return Number(trimmed);
  if (!/[a-z]/i.test(trimmed)) return undefined; // "-5", "1.5": not an HTTP-date
  const date = Date.parse(trimmed);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.ceil((date - now) / 1000));
}

/** Server messages are shown to operators, so bound them and make sure they cannot carry the key. */
export function sanitizeServerMessage(message: unknown, apiKey: string): string | undefined {
  if (typeof message !== "string") return undefined;
  const cleaned = message
    .split(apiKey)
    .join("[redacted]")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .trim()
    .slice(0, 200);
  return cleaned === "" ? undefined : cleaned;
}

/**
 * Error mapping for the generic resource client. It throws the plain `AndersendApiError` it always
 * has (existing `catch` blocks and `error.name` checks keep working) with a sanitized message;
 * only `client.send()` has the typed error hierarchy.
 */
export function resourceError(
  config: ResolvedConfig,
  path: string,
  raw: RawResponse,
): AndersendApiError {
  const serverError = (raw.body as { error?: { code?: unknown; message?: unknown } } | undefined)
    ?.error;
  const code = typeof serverError?.code === "string" ? serverError.code.slice(0, 64) : undefined;
  const message =
    sanitizeServerMessage(serverError?.message, config.apiKey) ??
    `Request to ${path.split("?")[0]} failed with status ${raw.status}`;
  return new AndersendApiError(
    raw.status,
    code ?? "internal_error",
    message,
    requestIdOf(raw.body),
  );
}
