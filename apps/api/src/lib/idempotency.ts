import type { SendEmailRequest } from "@andersseen/contracts";
import { AppError } from "./errors";
import { isProductionEnvironment } from "./config";

/**
 * Request equivalence for `Idempotency-Key` (documented in openspec/changes/archive/2026-12-24-queue-reliability):
 * two requests are the same logical send when, after validation, they agree on
 *   - the EFFECTIVE sender (an omitted `from` equals an explicit default sender),
 *   - the to/cc/bcc recipient SETS (order-insensitive; omitted cc/bcc equal `[]`),
 *   - replyTo, subject, html, text exactly as supplied (omitted = null),
 *   - the message policy (`sensitive`, `expiresInSeconds`) when set; omitted/false is not part of the
 *     canonical form, so fingerprints stored before the policy existed remain valid,
 *   - for template sends: the template SLUG and the supplied variables - never the template's
 *     stored content or its rendered output, so editing a template between two retries does not
 *     turn a retry into a conflict, and a replay never re-renders.
 * The project is part of the signed message, and the fingerprint is an HMAC under a server secret,
 * so a stored fingerprint cannot be used to guess low-entropy content (e.g. 6-digit codes).
 */
export function canonicalizeRequest(input: SendEmailRequest, effectiveFrom: string): string {
  const sorted = (list?: string[]) => [...(list ?? [])].sort();
  return stableStringify({
    v: 1,
    from: effectiveFrom,
    to: sorted(input.to),
    cc: sorted(input.cc),
    bcc: sorted(input.bcc),
    replyTo: input.replyTo ?? null,
    subject: input.subject ?? null,
    template: input.template ?? null,
    variables: input.variables ?? null,
    html: input.html ?? null,
    text: input.text ?? null,
    // Message-policy fields are added ONLY when they differ from the defaults, so every request that
    // predates them (or leaves them out) keeps exactly its v1 canonical form and its stored
    // fingerprint still matches. No version bump is needed for additive optional fields.
    ...(input.sensitive === true ? { sensitive: true } : {}),
    ...(input.expiresInSeconds !== undefined ? { expiresInSeconds: input.expiresInSeconds } : {}),
  });
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

const DEV_KEY = "andersend-dev-only-fingerprint-key";

/** Production has no fallback: a missing secret fails the keyed request closed. */
export function resolveFingerprintKey(env: Env): string {
  const configured = (env as unknown as { IDEMPOTENCY_FINGERPRINT_KEY?: unknown })
    .IDEMPOTENCY_FINGERPRINT_KEY;
  if (typeof configured === "string" && configured.length >= 16) return configured;
  if (isProductionEnvironment(env)) {
    throw new AppError("provider_unavailable", "Idempotency is not available right now");
  }
  return DEV_KEY;
}

export async function fingerprintRequest(
  key: string,
  projectId: string,
  canonical: string,
): Promise<string> {
  const encoder = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    encoder.encode(`${projectId}\n${canonical}`),
  );
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time-ish comparison of two hex fingerprints. */
export function fingerprintsEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
