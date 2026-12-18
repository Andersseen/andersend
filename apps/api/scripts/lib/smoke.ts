/**
 * Core of `pnpm email:smoke`. Pure with respect to I/O: `fetch`, sleeping and the clock are
 * injected so every branch is covered by mocked-HTTP tests (test/email-smoke.test.ts).
 *
 * Guarantees: sends at most ONE message per run (no automatic re-send on poll failure or
 * ambiguity); never prints the API key, Authorization header, message body, or raw provider
 * responses; provider acceptance (`sent`) is never reported as inbox delivery.
 */
import {
  emailResponseSchema,
  emailEventListResponseSchema,
  healthResponseSchema,
  sendEmailAcceptedResponseSchema,
} from "@andersseen/contracts";

export const EXIT = {
  ok: 0,
  usage: 1,
  health: 2,
  auth: 3,
  providerFailed: 4,
  timeout: 5,
  unexpected: 6,
  /** The provider outcome is uncertain: nothing was resent; resolve it with queue:recovery. */
  deliveryUnknown: 7,
} as const;

export interface SmokeConfig {
  apiUrl: string;
  apiKey: string;
  to: string;
  from?: string;
  timeoutMs: number;
  intervalMs: number;
  allowProductionSend: boolean;
  idempotencyKey?: string;
}

export interface SmokeDeps {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
  log: (line: string) => void;
  randomId: () => string;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLocalUrl(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** `ana@example.com` → `a***@example.com`. Keeps logs free of full personal addresses. */
export function maskAddress(address: string): string {
  const at = address.lastIndexOf("@");
  if (at < 1) return "***";
  return `${address[0]}***${address.slice(at)}`;
}

/** Removes the API key and any bearer token from text before it can reach a terminal or CI log. */
export function redact(text: string, secrets: string[]): string {
  let out = text.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]");
  out = out.replace(/\band_[A-Za-z0-9]+_[A-Za-z0-9_-]{8,}/g, "[redacted-key]");
  for (const secret of secrets) {
    if (secret) out = out.split(secret).join("[redacted]");
  }
  return out;
}

export interface ConfigResult {
  config?: SmokeConfig;
  errors: string[];
}

/** Validates args/env. Never reads the key from argv (it would land in shell history). */
export function buildConfig(
  args: Record<string, string | boolean | undefined>,
  env: Record<string, string | undefined>,
): ConfigResult {
  const errors: string[] = [];
  const apiUrl = String(
    args["api-url"] ?? env.ANDERSEND_API_URL ?? "http://localhost:8787",
  ).replace(/\/+$/, "");
  const apiKey = env.ANDERSEND_API_KEY?.trim() ?? "";
  const to = typeof args.to === "string" ? args.to.trim() : "";
  const timeoutSeconds = Number(args.timeout ?? 60);
  const allowProductionSend = args["allow-production-send"] === true;

  try {
    const parsed = new URL(apiUrl);
    if (parsed.protocol !== "https:" && !isLocalUrl(apiUrl)) {
      errors.push("--api-url must use https unless it targets localhost");
    }
  } catch {
    errors.push("--api-url is not a valid URL");
  }
  if (!apiKey) errors.push("ANDERSEND_API_KEY must be set in the environment (not as an argument)");
  if (!to || !/^[^\s<>,;@]+@[^\s<>,;@]+\.[^\s<>,;@]+$/.test(to)) {
    errors.push("--to <address> is required and must be a single email address");
  }
  if (!Number.isFinite(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 600) {
    errors.push("--timeout must be between 1 and 600 seconds");
  }
  if (!isLocalUrl(apiUrl) && !allowProductionSend) {
    errors.push(
      "Refusing to send to a non-local API without --allow-production-send (this sends a REAL email)",
    );
  }
  if (errors.length > 0) return { errors };

  return {
    errors,
    config: {
      apiUrl,
      apiKey,
      to,
      from: typeof args.from === "string" ? args.from : undefined,
      timeoutMs: timeoutSeconds * 1000,
      intervalMs: Number(args.interval ?? 2000),
      allowProductionSend,
      idempotencyKey:
        typeof args["idempotency-key"] === "string" ? args["idempotency-key"] : undefined,
    },
  };
}

export async function runSmoke(config: SmokeConfig, deps: SmokeDeps): Promise<number> {
  const secrets = [config.apiKey];
  const say = (line: string) => deps.log(redact(line, secrets));
  const correlationId = `smoke-${deps.randomId()}`;
  const idempotencyKey = config.idempotencyKey ?? `${correlationId}-${deps.randomId()}`;

  async function call(path: string, init?: RequestInit): Promise<Response | null> {
    try {
      return await deps.fetch(`${config.apiUrl}${path}`, init);
    } catch {
      // Cause dropped on purpose: it can echo URLs or headers.
      return null;
    }
  }
  const authHeaders = { Authorization: `Bearer ${config.apiKey}` };

  say(`Andersend email smoke test · correlation ${correlationId}`);
  say(`Target: ${config.apiUrl} · recipient: ${maskAddress(config.to)}`);

  // 1. Health: availability + configuration readiness only.
  const healthRes = await call("/health");
  if (!healthRes) {
    say("FAIL health: could not reach the API (network error).");
    return EXIT.health;
  }
  const health = healthResponseSchema.safeParse(await healthRes.json().catch(() => null));
  if (!health.success) {
    say(`FAIL health: unexpected response format (HTTP ${healthRes.status}).`);
    return EXIT.unexpected;
  }
  if (!healthRes.ok || health.data.status !== "ok") {
    const issues = health.data.readiness?.issues.join(", ") || "none reported";
    say(
      `FAIL health: status=${health.data.status} database=${health.data.database} provider=${health.data.provider} issues=${issues}`,
    );
    return EXIT.health;
  }
  say(
    `OK   health: provider=${health.data.provider} database=${health.data.database} (configuration only; says nothing about deliverability)`,
  );
  if (health.data.provider === "mock" && !isLocalUrl(config.apiUrl)) {
    say("FAIL health: a non-local API reports the mock provider; refusing to continue.");
    return EXIT.health;
  }

  // 2+3. Authenticate and submit exactly one message.
  const submitRes = await call("/v1/emails", {
    method: "POST",
    headers: {
      ...authHeaders,
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify({
      to: [config.to],
      ...(config.from ? { from: config.from } : {}),
      subject: `Andersend smoke test ${correlationId}`,
      text: `Harmless transactional smoke test.\nCorrelation ID: ${correlationId}\nNo action is required.`,
    }),
  });
  if (!submitRes) {
    say(
      `AMBIGUOUS submit: network error; the message may or may not have been accepted. Nothing was re-sent. To check safely, re-run with --idempotency-key ${idempotencyKey} (the API de-duplicates on it).`,
    );
    return EXIT.unexpected;
  }
  if (submitRes.status === 401 || submitRes.status === 403) {
    say(
      `FAIL auth: HTTP ${submitRes.status}. The API key was rejected or the sender is not permitted.`,
    );
    return EXIT.auth;
  }
  if (submitRes.status === 503) {
    say(
      "FAIL submit: HTTP 503 provider_unavailable (server-side email configuration; see /health readiness).",
    );
    return EXIT.health;
  }
  const accepted = sendEmailAcceptedResponseSchema.safeParse(
    await submitRes.json().catch(() => null),
  );
  if (submitRes.status !== 202 || !accepted.success) {
    say(`FAIL submit: unexpected response (HTTP ${submitRes.status}).`);
    return EXIT.unexpected;
  }
  const emailId = accepted.data.id;
  say(
    `OK   accepted by Andersend: email ${emailId} (${accepted.data.status}). Idempotency key: ${idempotencyKey}`,
  );

  // 4. Bounded polling. No re-sends, ever.
  const deadline = deps.now() + config.timeoutMs;
  let finalStatus: string | null = null;
  let providerMessageId: string | null = null;
  let errorCode: string | null = null;
  let lastStatus = accepted.data.status as string;

  while (deps.now() < deadline) {
    const res = await call(`/v1/emails/${encodeURIComponent(emailId)}`, { headers: authHeaders });
    if (!res) {
      say("WARN poll: network error; will retry polling (no message is re-sent).");
    } else if (res.status === 401 || res.status === 403) {
      say(`FAIL auth while polling: HTTP ${res.status}.`);
      return EXIT.auth;
    } else {
      const email = emailResponseSchema.safeParse(await res.json().catch(() => null));
      if (!email.success) {
        say(`FAIL poll: unexpected response format (HTTP ${res.status}).`);
        return EXIT.unexpected;
      }
      if (email.data.status !== lastStatus) {
        say(`     status: ${lastStatus} -> ${email.data.status}`);
        lastStatus = email.data.status;
      }
      if (["sent", "delivered", "failed", "delivery_unknown"].includes(email.data.status)) {
        finalStatus = email.data.status;
        providerMessageId = email.data.providerMessageId;
        errorCode = email.data.errorCode;
        break;
      }
    }
    await deps.sleep(config.intervalMs);
  }

  // 6. Events (types only; payloads may contain provider data).
  async function reportEvents() {
    const res = await call(`/v1/emails/${encodeURIComponent(emailId)}/events`, {
      headers: authHeaders,
    });
    if (!res?.ok) return say("     events: unavailable");
    const events = emailEventListResponseSchema.safeParse(await res.json().catch(() => null));
    say(
      events.success
        ? `     events: ${events.data.data.map((event) => event.type).join(" -> ") || "none"}`
        : "     events: unexpected format",
    );
  }

  if (finalStatus === null) {
    await reportEvents();
    say(
      `TIMEOUT: email ${emailId} is still "${lastStatus}" after ${config.timeoutMs / 1000}s. Outcome unknown; nothing was re-sent. Inspect it with GET /v1/emails/${emailId} and the Worker logs.`,
    );
    return EXIT.timeout;
  }

  await reportEvents();
  if (finalStatus === "delivery_unknown") {
    say(
      `UNKNOWN: email ${emailId} reached delivery_unknown: the provider outcome could not be confirmed. Nothing was re-sent. Check the inbox for ${correlationId} and resolve with pnpm queue:recovery.`,
    );
    return EXIT.deliveryUnknown;
  }
  if (finalStatus === "failed") {
    say(`FAIL provider: email ${emailId} failed with code ${errorCode ?? "unknown"}.`);
    return EXIT.providerFailed;
  }
  say(
    `PASS provider acceptance: status=${finalStatus}${providerMessageId ? ` providerMessageId=${providerMessageId}` : ""}.`,
  );
  say(
    "NOTE: this is acceptance by the provider, NOT proof of inbox delivery. Confirm independently that the message correlated with " +
      `${correlationId} arrived in ${maskAddress(config.to)} (check spam, and the Authentication-Results header for spf/dkim/dmarc).`,
  );
  return EXIT.ok;
}
