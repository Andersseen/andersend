/** Parses a fetch `Response` body for assertions against a dynamically-shaped JSON payload. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readJson(response: Response): Promise<any> {
  return response.clone().json();
}

import { API_KEY_PRESETS, serializeScopes } from "@andersseen/contracts";
import {
  DEV_PROJECT_ID,
  generateApiKey,
  hashApiKey,
  insertEmail,
  type InsertEmailParams,
} from "@andersseen/database";
import { EmailProviderError, type EmailProvider, type RenderedEmail } from "@andersseen/email-core";
import { env } from "cloudflare:workers";
import { createApp } from "../src/app";
import { handleQueueBatch, type QueueDeps } from "../src/queue";

export { DEV_PROJECT_ID };

/** Returns an `Env` whose chosen bindings are replaced (the rest are the real Miniflare ones). */
export function withBindings(overrides: Partial<Record<string, unknown>>): Env {
  return new Proxy(env as unknown as Record<string, unknown>, {
    get: (target, prop) =>
      typeof prop === "string" && prop in overrides ? overrides[prop] : target[prop as string],
  }) as unknown as Env;
}

/** Controllable stand-in for the `EMAIL_QUEUE` producer binding. */
export class FakeQueue {
  sent: unknown[] = [];
  failNext = 0;
  async send(body: unknown) {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error("queue unavailable");
    }
    this.sent.push(body);
  }
}

/** Wraps D1 so a test can make `batch()` fail on demand (storage outage). */
export function flakyDb(): { db: D1Database; failBatches: { on: boolean } } {
  const failBatches = { on: false };
  const db = new Proxy(env.DB, {
    get(target, prop) {
      if (prop === "batch") {
        return async (statements: D1PreparedStatement[]) => {
          if (failBatches.on) throw new Error("D1 unavailable");
          return target.batch(statements);
        };
      }
      const value = (target as unknown as Record<string | symbol, unknown>)[prop];
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return { db, failBatches };
}

export type ProviderBehaviour = () => Promise<{ providerMessageId: string }>;

/** Fake provider that counts every invocation. */
export class FakeProvider implements EmailProvider {
  calls = 0;
  /** Every message handed to the provider (tests assert on what WAS or was NOT sent). */
  messages: RenderedEmail[] = [];
  constructor(
    public behaviour: ProviderBehaviour = async () => ({ providerMessageId: "pm_fake" }),
  ) {}
  async send(message: RenderedEmail) {
    this.calls++;
    this.messages.push(message);
    return this.behaviour();
  }
}

export const rejectWith =
  (code: string, classification: ConstructorParameters<typeof EmailProviderError>[2]) =>
  async () => {
    throw new EmailProviderError(code, "fixed message", classification);
  };

const app = createApp();
const executionCtx = {
  waitUntil: () => undefined,
  passThroughOnException: () => undefined,
} as unknown as ExecutionContext;

export function post(
  body: unknown,
  headers: Record<string, string> = {},
  bindings: Env = env,
  apiKey = "and_dev_local",
) {
  return app.request(
    "/v1/emails",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    },
    bindings,
    executionCtx,
  );
}

export function get(path: string, bindings: Env = env, apiKey = "and_dev_local") {
  return app.request(
    path,
    { headers: { Authorization: `Bearer ${apiKey}` } },
    bindings,
    executionCtx,
  );
}

export const basicBody = (overrides: Record<string, unknown> = {}) => ({
  to: ["user@example.com"],
  subject: "Hello",
  text: "Hello there",
  ...overrides,
});

let counter = 0;
export const uniqueKey = (prefix = "key") => `${prefix}-${Date.now()}-${++counter}`;

/** Runs the queue consumer for one message with injected dependencies. */
export async function consume(
  job: { emailId: string; projectId: string; requestId?: string },
  deps: QueueDeps & { env?: Env } = {},
): Promise<{ acked: boolean; retried: boolean }> {
  const state = { acked: false, retried: false };
  const message = {
    id: `msg_${++counter}`,
    timestamp: new Date(),
    attempts: 1,
    body: job,
    ack: () => {
      state.acked = true;
    },
    retry: () => {
      state.retried = true;
    },
  };
  await handleQueueBatch(
    {
      queue: "andersend-emails",
      messages: [message],
      ackAll() {},
      retryAll() {},
    } as unknown as MessageBatch<unknown>,
    deps.env ?? env,
    {} as ExecutionContext,
    deps,
  );
  return state;
}

/** Inserts a `queued` email directly (no outbox row), like a pre-migration Worker would. */
export function queuedEmail(overrides: Partial<InsertEmailParams> = {}) {
  return insertEmail(env.DB, {
    projectId: DEV_PROJECT_ID,
    from: "Andersend <no-reply@andersseen.dev>",
    to: ["recipient@example.com"],
    subject: "Direct insert",
    html: "<p>x</p>",
    text: "x",
    ...overrides,
  });
}

/** Creates a second project with its own API key and returns the plaintext key. */
export async function createOtherProject(
  slug: string,
  scopes: readonly string[] = API_KEY_PRESETS.admin,
): Promise<{ projectId: string; apiKey: string }> {
  const { key, prefix } = generateApiKey();
  const projectId = `proj_${slug}`;
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO projects (id, name, slug, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)",
    ).bind(projectId, slug, slug, now),
    env.DB.prepare(
      "INSERT INTO api_keys (id, project_id, name, prefix, key_hash, scopes, created_at) VALUES (?1, ?2, 'test', ?3, ?4, ?5, ?6)",
    ).bind(
      `key_${slug}`,
      projectId,
      prefix,
      await hashApiKey(key),
      serializeScopes(scopes as never),
      now,
    ),
  ]);
  return { projectId, apiKey: key };
}

export async function row<T>(sql: string, ...params: unknown[]): Promise<T | null> {
  return env.DB.prepare(sql)
    .bind(...params)
    .first<T>();
}
export async function rows<T>(sql: string, ...params: unknown[]): Promise<T[]> {
  return (
    await env.DB.prepare(sql)
      .bind(...params)
      .all<T>()
  ).results;
}

/** Mints a key for the seeded dev project holding exactly `scopes` (`null` = legacy, no metadata). */
export async function mintKey(
  scopes: readonly string[] | string | null,
  options: { projectId?: string; revoked?: boolean } = {},
): Promise<string> {
  const { key, prefix } = generateApiKey();
  const now = new Date().toISOString();
  const stored =
    scopes === null ? null : typeof scopes === "string" ? scopes : serializeScopes(scopes as never);
  await env.DB.prepare(
    "INSERT INTO api_keys (id, project_id, name, prefix, key_hash, scopes, created_at, revoked_at) VALUES (?1, ?2, 'minted', ?3, ?4, ?5, ?6, ?7)",
  )
    .bind(
      `key_${prefix}`,
      options.projectId ?? DEV_PROJECT_ID,
      prefix,
      await hashApiKey(key),
      stored,
      now,
      options.revoked ? now : null,
    )
    .run();
  return key;
}

export const SENDER_KEY_BODY = {
  to: ["user@example.com"],
  subject: "Hello",
  text: "Hello there",
};
