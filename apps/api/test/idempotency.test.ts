import { apiErrorSchema } from "@andersseen/contracts";
import { findIdempotentEmail } from "@andersseen/database";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  DEV_PROJECT_ID,
  basicBody,
  createOtherProject,
  get,
  post,
  queuedEmail,
  readJson,
  rows,
  uniqueKey,
} from "./helpers";

const count = async (key: string) =>
  (await rows<{ id: string }>("SELECT id FROM emails WHERE idempotency_key = ?", key)).length;

describe("POST /v1/emails idempotency", () => {
  it("sequential duplicates return the original id without a second logical send", async () => {
    const key = uniqueKey();
    const first = await post(basicBody(), { "Idempotency-Key": key });
    const second = await post(basicBody(), { "Idempotency-Key": key });
    expect(first.status).toBe(202);
    expect(second.status).toBe(202);
    expect(second.headers.get("Idempotent-Replayed")).toBe("true");
    expect((await readJson(second)).id).toBe((await readJson(first)).id);
    expect(await count(key)).toBe(1);
    const dispatches = await rows(
      "SELECT id FROM email_dispatches WHERE email_id = ?",
      (await readJson(first)).id,
    );
    expect(dispatches).toHaveLength(1);
  });

  it("concurrent equivalent requests converge on one email", async () => {
    const key = uniqueKey();
    const responses = await Promise.all(
      Array.from({ length: 6 }, () => post(basicBody(), { "Idempotency-Key": key })),
    );
    expect(responses.map((r) => r.status)).toEqual(Array(6).fill(202));
    const ids = new Set(await Promise.all(responses.map(async (r) => (await readJson(r)).id)));
    expect(ids.size).toBe(1);
    expect(await count(key)).toBe(1);
    const [id] = ids;
    expect(await rows("SELECT id FROM email_events WHERE email_id = ?", id)).toHaveLength(1);
    expect(await rows("SELECT id FROM email_dispatches WHERE email_id = ?", id)).toHaveLength(1);
  });

  it("concurrent conflicting requests: exactly one wins, the others get 409 without content", async () => {
    const key = uniqueKey();
    const responses = await Promise.all([
      post(basicBody({ subject: "Alpha", text: "SECRET-CODE-111111" }), { "Idempotency-Key": key }),
      post(basicBody({ subject: "Beta", text: "SECRET-CODE-222222" }), { "Idempotency-Key": key }),
      post(basicBody({ subject: "Gamma", text: "SECRET-CODE-333333" }), { "Idempotency-Key": key }),
    ]);
    const statuses = responses.map((r) => r.status).sort();
    expect(statuses).toEqual([202, 409, 409]);
    expect(await count(key)).toBe(1);
    for (const response of responses.filter((r) => r.status === 409)) {
      const text = await response.text();
      expect(apiErrorSchema.parse(JSON.parse(text)).error.code).toBe("conflict");
      expect(text).not.toMatch(/SECRET-CODE|Alpha|Beta|Gamma|user@example\.com/);
    }
  });

  it("a later request with a different payload under a used key is a 409", async () => {
    const key = uniqueKey();
    await post(basicBody(), { "Idempotency-Key": key });
    const conflict = await post(basicBody({ to: ["someone-else@example.com"] }), {
      "Idempotency-Key": key,
    });
    expect(conflict.status).toBe(409);
    expect(await count(key)).toBe(1);
  });

  it("keeps the same key independent across projects", async () => {
    const other = await createOtherProject(`other-${Date.now()}`);
    const key = uniqueKey();
    const a = await post(basicBody(), { "Idempotency-Key": key });
    const b = await post(
      basicBody({ subject: "Different" }),
      { "Idempotency-Key": key },
      env,
      other.apiKey,
    );
    expect(a.status).toBe(202);
    expect(b.status).toBe(202);
    expect((await readJson(a)).id).not.toBe((await readJson(b)).id);
    // the other project cannot read the first project's email either
    const cross = await get(`/v1/emails/${(await readJson(a)).id}`, env, other.apiKey);
    expect(cross.status).toBe(404);
  });

  it("requests without a key keep creating one email each", async () => {
    const [a, b] = await Promise.all([post(basicBody()), post(basicBody())]);
    expect((await readJson(a)).id).not.toBe((await readJson(b)).id);
  });

  it.each([
    ["empty", ""],
    ["with spaces", "has space"],
    ["too long", "k".repeat(256)],
  ])(
    "rejects an invalid Idempotency-Key (%s) with 422 and does not create an email",
    async (_name, value) => {
      const before = (await rows("SELECT id FROM emails")).length;
      const response = await post(basicBody(), { "Idempotency-Key": value });
      expect(response.status).toBe(422);
      const body = await response.text();
      expect(apiErrorSchema.parse(JSON.parse(body)).error.code).toBe("validation_error");
      if (value.length > 0) expect(body).not.toContain(value);
      expect((await rows("SELECT id FROM emails")).length).toBe(before);
    },
  );

  describe("request equivalence", () => {
    it("treats omitted defaults as equal to explicit defaults and ignores recipient order", async () => {
      const key = uniqueKey();
      const first = await post(basicBody({ to: ["b@example.com", "a@example.com"] }), {
        "Idempotency-Key": key,
      });
      const second = await post(
        basicBody({
          to: ["a@example.com", "b@example.com"],
          cc: [],
          bcc: [],
          from: "Andersend <no-reply@andersseen.dev>",
        }),
        { "Idempotency-Key": key },
      );
      expect(second.status).toBe(202);
      expect((await readJson(second)).id).toBe((await readJson(first)).id);
    });

    it("replays template sends without re-rendering, even if the template changed", async () => {
      const key = uniqueKey();
      const body = {
        to: ["user@example.com"],
        template: "welcome",
        variables: { name: "Andrii", projectName: "P", actionUrl: "https://x.dev" },
      };
      const first = await post(body, { "Idempotency-Key": key });
      const id = (await readJson(first)).id;
      const original = await readJson(await get(`/v1/emails/${id}`));

      await env.DB.prepare(
        "UPDATE templates SET subject = 'CHANGED {{name}}' WHERE slug = 'welcome'",
      ).run();
      try {
        const replay = await post(body, { "Idempotency-Key": key });
        expect(replay.status).toBe(202);
        expect((await readJson(replay)).id).toBe(id);
        const after = await readJson(await get(`/v1/emails/${id}`));
        expect(after.subject).toBe(original.subject);
        expect(after.subject).not.toContain("CHANGED");

        const changedVariables = await post(
          { ...body, variables: { ...body.variables, name: "Someone Else" } },
          { "Idempotency-Key": key },
        );
        expect(changedVariables.status).toBe(409);
      } finally {
        await env.DB.prepare("UPDATE templates SET subject = ? WHERE slug = 'welcome'")
          .bind(
            original.subject.includes("Andrii")
              ? "Welcome to {{projectName}}, {{name}}"
              : original.subject,
          )
          .run();
      }
    });

    it("never stores the request content in the fingerprint", async () => {
      const key = uniqueKey();
      await post(basicBody({ text: "verification code 482913" }), { "Idempotency-Key": key });
      const stored = await rows<{ request_fingerprint: string }>(
        "SELECT request_fingerprint FROM emails WHERE idempotency_key = ?",
        key,
      );
      expect(stored[0]!.request_fingerprint).toMatch(/^[0-9a-f]{64}$/);
      expect(stored[0]!.request_fingerprint).not.toContain("482913");
    });
  });

  it("treats a pre-migration record (no fingerprint) as a replay, never a second send", async () => {
    const key = uniqueKey("legacy");
    const legacy = await queuedEmail({ idempotencyKey: key, subject: "Original legacy subject" });
    expect((await findIdempotentEmail(env.DB, DEV_PROJECT_ID, key))?.fingerprint).toBeNull();

    const replay = await post(basicBody({ subject: "Totally different now" }), {
      "Idempotency-Key": key,
    });
    expect(replay.status).toBe(202);
    expect((await readJson(replay)).id).toBe(legacy.id);
    expect(await count(key)).toBe(1);
  });
});
