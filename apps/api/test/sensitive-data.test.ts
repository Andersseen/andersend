import { API_KEY_PRESETS } from "@andersseen/contracts";
import { env } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import {
  FakeProvider,
  consume,
  mintKey,
  post,
  readJson,
  rejectWith,
  row,
  rows,
  uniqueKey,
  withBindings,
} from "./helpers";

const app = createApp();
const ctx = { waitUntil: () => undefined, passThroughOnException: () => undefined } as never;
const CODE = "482913";
const SUBJECT = `Your login code is ${CODE}`;

const authBody = (extra: Record<string, unknown> = {}) => ({
  to: ["ana.private@example.com"],
  subject: SUBJECT,
  text: `Use ${CODE} to sign in.`,
  html: `<p>Use <b>${CODE}</b> to sign in.</p>`,
  sensitive: true,
  expiresInSeconds: 600,
  ...extra,
});

function read(path: string, key: string) {
  return app.request(path, { headers: { Authorization: `Bearer ${key}` } }, env, ctx);
}

async function accept(body: Record<string, unknown> = authBody(), key = "and_dev_local") {
  const response = await post(body, { "Idempotency-Key": uniqueKey("auth") }, env, key);
  expect(response.status).toBe(202);
  return (await readJson(response)).id as string;
}

/** Every operational read a fully privileged (admin) key can make about one email. */
async function everyRead(id: string, key: string) {
  const out: string[] = [];
  for (const path of [
    `/v1/emails/${id}`,
    `/v1/emails/${id}/status`,
    `/v1/emails/${id}/content`,
    `/v1/emails/${id}/events`,
    "/v1/emails",
    `/v1/emails?q=${CODE}`,
    "/v1/stats",
  ]) {
    out.push(await (await read(path, key)).text());
  }
  return out.join("\n");
}

describe("sensitive messages are unreadable through the API, before and after dispatch", () => {
  it("never exposes the code, subject or variables, even to a fully privileged key", async () => {
    const admin = await mintKey(API_KEY_PRESETS.admin);
    const id = await accept(
      authBody({ template: undefined, variables: { code: CODE }, subject: SUBJECT }),
    );
    const everything = await everyRead(id, admin);
    expect(everything).not.toContain(CODE);
    expect(everything).not.toContain(SUBJECT);

    const detail = await readJson(await read(`/v1/emails/${id}`, admin));
    expect(detail).toMatchObject({
      sensitive: true,
      contentState: "sensitive",
      subject: null,
      status: "queued",
    });
    expect(detail.expiresAt).toEqual(expect.any(String));
    expect(detail).not.toHaveProperty("html");
    expect(detail).not.toHaveProperty("variables");

    const content = await readJson(await read(`/v1/emails/${id}/content`, admin));
    expect(content).toEqual({
      id,
      contentState: "sensitive",
      subject: null,
      html: null,
      text: null,
      variables: null,
      idempotencyKey: null,
    });
  });

  it("persists no template variables for a sensitive message (the rendered body is all delivery needs)", async () => {
    const id = await accept({
      to: ["ana.private@example.com"],
      template: "email-verification",
      variables: {
        name: "Ana",
        projectName: "P",
        expiresInMinutes: 15,
        verificationUrl: `https://x.dev/verify/${CODE}`,
      },
      sensitive: true,
    });
    const stored = await row<{ variables: string | null; template_id: string | null }>(
      "SELECT variables, template_id FROM emails WHERE id = ?1",
      id,
    );
    expect(stored?.variables).toBeNull();
    expect(stored?.template_id).not.toBeNull();
    expect(JSON.stringify(stored)).not.toContain(CODE);
  });

  it("does not let search act as an oracle for sensitive subjects", async () => {
    const admin = await mintKey(API_KEY_PRESETS.admin);
    await accept();
    const hit = await readJson(
      await read(`/v1/emails?q=${encodeURIComponent("login code")}`, admin),
    );
    expect(hit.data.filter((e: { sensitive: boolean }) => e.sensitive)).toHaveLength(0);
    const normal = await accept({
      to: ["plain@example.com"],
      subject: "Quarterly newsletter",
      text: "hi",
    });
    const found = await readJson(await read("/v1/emails?q=newsletter", admin));
    expect(found.data.map((e: { id: string }) => e.id)).toContain(normal);
  });

  it("does not echo rejected input in validation errors", async () => {
    const response = await post(
      { to: [CODE], subject: SUBJECT, text: "x", sensitive: "yes" },
      {},
      env,
    );
    expect(response.status).toBe(422);
    const text = await response.text();
    expect(text).not.toContain(CODE);
    expect(text).not.toContain(SUBJECT);
    expect(text).not.toContain("yes");
    expect(JSON.parse(text).error.details[0]).toHaveProperty("path");
  });

  it("answers a malformed JSON body with a fixed validation error, not a 500", async () => {
    const response = await app.request(
      "/v1/emails",
      {
        method: "POST",
        headers: { Authorization: "Bearer and_dev_local", "Content-Type": "application/json" },
        body: `{"to": ["${CODE}@x.com"`,
      },
      env,
      ctx,
    );
    expect(response.status).toBe(422);
    const text = await response.text();
    expect(text).not.toContain(CODE);
    expect(JSON.parse(text).error.code).toBe("validation_error");
  });
});

describe("content is erased as soon as delivery settles", () => {
  it("hands the content to the provider exactly once, then leaves only sanitized history", async () => {
    const admin = await mintKey(API_KEY_PRESETS.admin);
    const id = await accept();
    const provider = new FakeProvider();

    await consume(
      { emailId: id, projectId: "proj_andersseen_personal" },
      { provider, successStatus: "sent" },
    );

    expect(provider.calls).toBe(1);
    expect(provider.messages[0]?.text).toContain(CODE);

    const stored = await row<Record<string, unknown>>("SELECT * FROM emails WHERE id = ?1", id);
    expect(stored).toMatchObject({
      status: "sent",
      subject: "",
      html: null,
      text: null,
      variables: null,
      content_state: "purged",
      sensitive: 1,
    });
    expect(stored?.content_purged_at).toEqual(expect.any(String));
    // Nothing anywhere else in the database mentions the secret.
    for (const table of ["emails", "email_events", "email_dispatches"]) {
      expect(
        JSON.stringify(
          await rows(
            `SELECT * FROM ${table} WHERE ${table === "emails" ? "id" : "email_id"} = ?1`,
            id,
          ),
        ),
        table,
      ).not.toContain(CODE);
    }

    const detail = await readJson(await read(`/v1/emails/${id}`, admin));
    expect(detail).toMatchObject({ status: "sent", contentState: "purged", sensitive: true });
    const events = (await readJson(await read(`/v1/emails/${id}/events`, admin))).data.map(
      (e: { type: string }) => e.type,
    );
    expect(events).toEqual(["queued", "processing", "sent", "content_purged"]);
    expect(await everyRead(id, admin)).not.toContain(CODE);
  });

  it("erases on a confirmed provider rejection", async () => {
    const id = await accept();
    await consume(
      { emailId: id, projectId: "proj_andersseen_personal" },
      { provider: new FakeProvider(rejectWith("E_DELIVERY_FAILED", "permanent")) },
    );
    expect(
      await row("SELECT status, html, text, content_state FROM emails WHERE id = ?1", id),
    ).toEqual({
      status: "failed",
      html: null,
      text: null,
      content_state: "purged",
    });
  });

  it("erases on an ambiguous outcome and then never resends it", async () => {
    const id = await accept();
    const provider = new FakeProvider(rejectWith("E_INTERNAL_SERVER_ERROR", "unknown"));
    await consume({ emailId: id, projectId: "proj_andersseen_personal" }, { provider });
    expect(await row("SELECT status, content_state, html FROM emails WHERE id = ?1", id)).toEqual({
      status: "delivery_unknown",
      content_state: "purged",
      html: null,
    });
    // A duplicate queue delivery does nothing.
    await consume({ emailId: id, projectId: "proj_andersseen_personal" }, { provider });
    expect(provider.calls).toBe(1);
  });

  it("keeps the content while a retry still needs it", async () => {
    const id = await accept();
    const provider = new FakeProvider(rejectWith("E_RATE_LIMIT_EXCEEDED", "retryable"));
    await consume({ emailId: id, projectId: "proj_andersseen_personal" }, { provider });
    expect(
      await row("SELECT status, content_state, text FROM emails WHERE id = ?1", id),
    ).toMatchObject({
      status: "queued",
      content_state: "stored",
      text: expect.stringContaining(CODE),
    });
  });
});

describe("unexpected errors are sanitized in responses and logs", () => {
  afterEach(() => vi.restoreAllMocks());

  /** D1 whose email statements fail with a message full of secrets, like a real driver error. */
  function leakyDb(secret: string): D1Database {
    let batches = 0;
    return new Proxy(env.DB, {
      get(target, prop) {
        const value = (target as unknown as Record<string | symbol, unknown>)[prop];
        if (prop === "batch") {
          return async (statements: D1PreparedStatement[]) => {
            // The first batch is the sending-limit counter (fail-closed 503 is covered in
            // send-limits.test.ts); this test targets the acceptance batch that follows it.
            if (++batches === 1) return target.batch(statements);
            throw new Error(`D1_ERROR: SQLITE_CONSTRAINT bind params: ${secret}`);
          };
        }
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  it("never returns or logs the exception message or stack", async () => {
    const secret = `ana.private@example.com ${CODE} Bearer and_dev_local ${SUBJECT}`;
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const logs = vi.spyOn(console, "log").mockImplementation(() => undefined);

    const response = await post(
      authBody(),
      { "Idempotency-Key": uniqueKey() },
      withBindings({ DB: leakyDb(secret) }),
    );

    expect(response.status).toBe(500);
    const body = await response.text();
    expect(JSON.parse(body).error).toMatchObject({
      code: "internal_error",
      message: "Something went wrong",
    });
    const captured = [...errors.mock.calls, ...logs.mock.calls]
      .map((call) => call.join(" "))
      .join("\n");
    for (const text of [body, captured]) {
      expect(text).not.toContain(CODE);
      expect(text).not.toContain("ana.private");
      expect(text).not.toContain("Bearer");
      expect(text).not.toContain("SQLITE_CONSTRAINT");
      expect(text).not.toContain("and_dev_local");
      expect(text).not.toMatch(/\bat \S+ \(/); // no stack frames
    }
    // Still diagnosable: request id, route pattern, project and a stable code.
    const logged = errors.mock.calls.map((call) => JSON.parse(String(call[0])));
    expect(logged).toContainEqual(
      expect.objectContaining({
        message: "Unhandled error",
        requestId: expect.any(String),
        operation: "POST /v1/emails",
        projectId: "proj_andersseen_personal",
        errorName: "Error",
        errorCode: "unexpected_error",
      }),
    );
  });

  it("does not log recipients, subjects, codes or the Authorization header on a normal request", async () => {
    const logs = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await post(authBody(), { "Idempotency-Key": uniqueKey() }, env);
    const captured = logs.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(captured).toContain("Email accepted");
    for (const secret of [CODE, "ana.private", SUBJECT, "Bearer", "and_dev_local"]) {
      expect(captured).not.toContain(secret);
    }
  });

  it("the queue consumer never logs an unexpected provider exception message", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const logs = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const id = await accept();
    const provider = new FakeProvider(async () => {
      throw new Error(`smtp said: bad rcpt ana.private@example.com code ${CODE}`);
    });
    await consume({ emailId: id, projectId: "proj_andersseen_personal" }, { provider });
    const captured = [...errors.mock.calls, ...logs.mock.calls].map((c) => c.join(" ")).join("\n");
    expect(captured).not.toContain(CODE);
    expect(captured).not.toContain("ana.private");
    const stored =
      JSON.stringify(await rows("SELECT error_code, error_message FROM emails WHERE id = ?1", id)) +
      JSON.stringify(await rows("SELECT payload FROM email_events WHERE email_id = ?1", id));
    expect(stored).not.toContain(CODE);
    expect(stored).not.toContain("ana.private");
  });
});
