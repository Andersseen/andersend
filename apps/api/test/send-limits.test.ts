import { apiErrorSchema, API_KEY_PRESETS } from "@andersseen/contracts";
import { consumeAllowances, parseApiKeyPrefix, purgeExpiredAllowances } from "@andersseen/database";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { runMaintenance } from "../src/lib/dispatcher";
import { DEFAULT_SEND_LIMITS, parseLimit, resolveSendLimits } from "../src/lib/send-limits";
import { limitsSetClause, selectLimits } from "../scripts/lib/api-key-limits";
import {
  basicBody,
  createOtherProject,
  flakyDb,
  mintKey,
  post,
  readJson,
  row,
  rows,
  uniqueKey,
  withBindings,
} from "./helpers";

const SENDER = API_KEY_PRESETS.sender;
const limits = (over: Record<string, string> = {}) =>
  withBindings({
    SEND_LIMIT_REQUESTS_PER_MINUTE: "1000",
    SEND_LIMIT_EMAILS_PER_HOUR: "1000",
    SEND_LIMIT_EMAILS_PER_DAY: "1000",
    SEND_LIMIT_PROJECT_EMAILS_PER_DAY: "1000",
    ...over,
  });
const emailCount = async (key?: string) =>
  (await rows<{ id: string }>("SELECT id FROM emails WHERE idempotency_key = ?", key ?? "")).length;
const keyId = (key: string) => `key_${parseApiKeyPrefix(key)}`;
/** Counters of the given scopes (tests share one database, so always filter). */
const counters = (...scopes: string[]) =>
  rows<{ scope: string; bucket: string; count: number; max_count: number }>(
    "SELECT scope, bucket, count, max_count FROM send_allowance_counters",
  ).then((all) => (scopes.length ? all.filter((c) => scopes.includes(c.scope)) : all));

describe("request-level limit (per key, per minute)", () => {
  it("accepts requests within the allowance and rejects the excess with 429 + Retry-After", async () => {
    const key = await mintKey(SENDER);
    const bindings = limits({ SEND_LIMIT_REQUESTS_PER_MINUTE: "3" });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await post(basicBody(), {}, bindings, key)).status);
    expect(statuses).toEqual([202, 202, 202, 429, 429]);

    const limited = await post(basicBody(), {}, bindings, key);
    expect(limited.status).toBe(429);
    const retryAfter = Number(limited.headers.get("Retry-After"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    const body = apiErrorSchema.parse(await readJson(limited));
    expect(body.error.code).toBe("rate_limited");
    expect(JSON.stringify(body)).not.toContain(key);
    expect(limited.headers.get("Cache-Control")).toContain("no-store");
  });

  it("does not spend the counter on rejected requests (bounded writes)", async () => {
    const key = await mintKey(SENDER);
    const bindings = limits({ SEND_LIMIT_REQUESTS_PER_MINUTE: "2" });
    for (let i = 0; i < 6; i++) await post(basicBody(), {}, bindings, key);
    const [request] = await counters(`key:${keyId(key)}`);
    expect(request?.bucket).toBe("req-minute");
    expect(request?.count).toBe(2);
  });

  it("is keyed by key id: no raw key, hash or content in counters", async () => {
    const key = await mintKey(SENDER);
    await post(basicBody({ subject: "SECRET-SUBJECT-123" }), {}, limits(), key);
    const dump = JSON.stringify(await counters(`key:${keyId(key)}`));
    expect(dump).not.toContain(key);
    expect(dump).not.toContain("SECRET-SUBJECT-123");
    expect(dump).not.toContain("user@example.com");
    expect(dump).toContain(`key:${keyId(key)}`);
  });

  it("authenticates first: invalid and under-privileged callers get 401/403, never 429, and consume nothing", async () => {
    const before = (await counters()).length;
    const bindings = limits({ SEND_LIMIT_REQUESTS_PER_MINUTE: "1" });
    for (let i = 0; i < 3; i++) {
      expect((await post(basicBody(), {}, bindings, "and_nope0000_x".padEnd(40, "x"))).status).toBe(
        401,
      );
    }
    const reader = await mintKey(["emails:read", "emails:status"]);
    for (let i = 0; i < 3; i++)
      expect((await post(basicBody(), {}, bindings, reader)).status).toBe(403);
    expect((await counters()).length).toBe(before);
  });

  it("counts malformed bodies and replays (they cost resources) but each key independently", async () => {
    const a = await mintKey(SENDER);
    const b = await mintKey(SENDER);
    const bindings = limits({ SEND_LIMIT_REQUESTS_PER_MINUTE: "2" });
    expect((await post({ nope: true }, {}, bindings, a)).status).toBe(422);
    expect((await post({ nope: true }, {}, bindings, a)).status).toBe(422);
    expect((await post(basicBody(), {}, bindings, a)).status).toBe(429);
    expect((await post(basicBody(), {}, bindings, b)).status).toBe(202); // independent key
  });
});

describe("accepted-email allowance (strict, atomic with acceptance)", () => {
  it("parallel requests can never exceed the key's allowance", async () => {
    const key = await mintKey(SENDER);
    const bindings = limits({ SEND_LIMIT_EMAILS_PER_HOUR: "3" });
    const tag = uniqueKey("par");
    const responses = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        post(basicBody(), { "Idempotency-Key": `${tag}-${i}` }, bindings, key),
      ),
    );
    const accepted = responses.filter((r) => r.status === 202);
    const limited = responses.filter((r) => r.status === 429);
    expect(accepted).toHaveLength(3);
    expect(limited).toHaveLength(9);
    for (const r of limited) expect(Number(r.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);

    // Nothing half-accepted: email, event and outbox rows exist only for the 3 winners.
    let persisted = 0;
    for (let i = 0; i < 12; i++) persisted += await emailCount(`${tag}-${i}`);
    expect(persisted).toBe(3);
    const ids = await Promise.all(accepted.map(async (r) => (await readJson(r)).id as string));
    for (const id of ids) {
      expect(await rows("SELECT id FROM email_dispatches WHERE email_id = ?", id)).toHaveLength(1);
    }
    const counter = (await counters(`key:${keyId(key)}`)).find((c) => c.bucket === "email-hour");
    expect(counter).toMatchObject({ count: 3, max_count: 3 });
  });

  it("enforces the daily allowance and reports a longer Retry-After than the hourly one", async () => {
    const key = await mintKey(SENDER);
    const bindings = limits({ SEND_LIMIT_EMAILS_PER_DAY: "1" });
    expect((await post(basicBody(), {}, bindings, key)).status).toBe(202);
    const limited = await post(basicBody(), {}, bindings, key);
    expect(limited.status).toBe(429);
    expect((await readJson(limited)).error.details).toEqual({ limit: "accepted_emails" });
    expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(60);
  });

  it("keeps independent keys independent", async () => {
    const a = await mintKey(SENDER);
    const b = await mintKey(SENDER);
    const bindings = limits({ SEND_LIMIT_EMAILS_PER_HOUR: "1" });
    expect((await post(basicBody(), {}, bindings, a)).status).toBe(202);
    expect((await post(basicBody(), {}, bindings, a)).status).toBe(429);
    expect((await post(basicBody(), {}, bindings, b)).status).toBe(202);
  });

  it("keeps projects isolated and enforces the project aggregate across its keys", async () => {
    const p1 = await createOtherProject("limits-one", SENDER);
    const p2 = await createOtherProject("limits-two", SENDER);
    const p1b = await mintKey(SENDER, { projectId: p1.projectId });
    const bindings = limits({ SEND_LIMIT_PROJECT_EMAILS_PER_DAY: "2" });
    expect((await post(basicBody(), {}, bindings, p1.apiKey)).status).toBe(202);
    expect((await post(basicBody(), {}, bindings, p1b)).status).toBe(202);
    // Project 1's third send (any of its keys) is refused...
    expect((await post(basicBody(), {}, bindings, p1.apiKey)).status).toBe(429);
    expect((await post(basicBody(), {}, bindings, p1b)).status).toBe(429);
    // ...while project 2 is unaffected.
    expect((await post(basicBody(), {}, bindings, p2.apiKey)).status).toBe(202);
    // A refused send also refunds the key-level units it tried to take (all-or-nothing batch).
    const keyHour = await counters("key:key_limits-one", `key:${keyId(p1b)}`);
    const hourly = keyHour.filter((c) => c.bucket === "email-hour");
    expect(hourly.map((c) => c.count).sort()).toEqual([1, 1]);
  });

  it("honours per-key overrides stored with the key", async () => {
    const key = await mintKey(SENDER);
    await env.DB.prepare("UPDATE api_keys SET limit_emails_per_hour = 1 WHERE id = ?")
      .bind(keyId(key))
      .run();
    const bindings = limits({ SEND_LIMIT_EMAILS_PER_HOUR: "50" });
    expect((await post(basicBody(), {}, bindings, key)).status).toBe(202);
    expect((await post(basicBody(), {}, bindings, key)).status).toBe(429);
  });
});

describe("idempotency is preserved under limits", () => {
  it("a replay never consumes the email allowance, even when it is exhausted", async () => {
    const key = await mintKey(SENDER);
    const bindings = limits({ SEND_LIMIT_EMAILS_PER_HOUR: "1" });
    const idem = uniqueKey("replay");
    const first = await post(basicBody(), { "Idempotency-Key": idem }, bindings, key);
    expect(first.status).toBe(202);
    const id = (await readJson(first)).id;

    // Allowance is now exhausted for NEW emails...
    expect((await post(basicBody(), {}, bindings, key)).status).toBe(429);
    // ...but an equivalent retry returns the original email, with the stable id.
    const replay = await post(basicBody(), { "Idempotency-Key": idem }, bindings, key);
    expect(replay.status).toBe(202);
    expect(replay.headers.get("Idempotent-Replayed")).toBe("true");
    expect((await readJson(replay)).id).toBe(id);
    // A conflicting payload under the same key is still a 409, not a 429.
    const conflict = await post(
      basicBody({ subject: "Different" }),
      { "Idempotency-Key": idem },
      bindings,
      key,
    );
    expect(conflict.status).toBe(409);
    expect(await emailCount(idem)).toBe(1);
  });

  it("replays are still bounded by the request-level limit", async () => {
    const key = await mintKey(SENDER);
    const bindings = limits({ SEND_LIMIT_REQUESTS_PER_MINUTE: "3" });
    const idem = uniqueKey("replay-rate");
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      statuses.push((await post(basicBody(), { "Idempotency-Key": idem }, bindings, key)).status);
    }
    expect(statuses).toEqual([202, 202, 202, 429, 429]);
    expect(await emailCount(idem)).toBe(1);
  });

  it("concurrent equivalent requests consume exactly one unit", async () => {
    const key = await mintKey(SENDER);
    const bindings = limits({ SEND_LIMIT_EMAILS_PER_HOUR: "5" });
    const idem = uniqueKey("same");
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        post(basicBody(), { "Idempotency-Key": idem }, bindings, key),
      ),
    );
    expect(responses.every((r) => r.status === 202)).toBe(true);
    expect(
      new Set(await Promise.all(responses.map(async (r) => (await readJson(r)).id))).size,
    ).toBe(1);
    expect(await emailCount(idem)).toBe(1);
    const hour = (await counters(`key:${keyId(key)}`)).find((c) => c.bucket === "email-hour");
    expect(hour?.count).toBe(1);
  });
});

describe("counter windows, cleanup and failure handling", () => {
  it("starts a fresh window when the previous one ended; Retry-After matches the window", async () => {
    const spec = { scope: "key:window-test", bucket: "email-hour" as const, limit: 1 };
    const t0 = new Date("2026-03-01T10:15:00.000Z");
    expect(await consumeAllowances(env.DB, [spec], t0)).toEqual({ ok: true });
    expect(await consumeAllowances(env.DB, [spec], t0)).toEqual({
      ok: false,
      retryAfterSeconds: 45 * 60,
    });
    // Next hour: a new row, the allowance is available again.
    expect(await consumeAllowances(env.DB, [spec], new Date("2026-03-01T11:00:00.000Z"))).toEqual({
      ok: true,
    });
  });

  it("a limit of zero blocks everything", async () => {
    const spec = { scope: "key:zero", bucket: "email-day" as const, limit: 0 };
    const result = await consumeAllowances(env.DB, [spec], new Date());
    expect(result.ok).toBe(false);
  });

  it("purges expired counter rows in bounded batches and keeps current windows", async () => {
    const now = new Date("2026-06-10T12:00:00.000Z");
    await purgeExpiredAllowances(env.DB, { now, limit: 10_000 }); // start from a clean table
    const nowSec = Math.floor(now.getTime() / 1000);
    for (let i = 0; i < 5; i++) {
      await env.DB.prepare(
        "INSERT INTO send_allowance_counters VALUES ('key:old', 'email-day', ?1, 1, 5)",
      )
        .bind(nowSec - 10 * 86_400 - i * 86_400)
        .run();
    }
    await env.DB.prepare(
      "INSERT INTO send_allowance_counters VALUES ('key:new','email-day',?1,1,5)",
    )
      .bind(nowSec - 3600)
      .run();
    expect((await purgeExpiredAllowances(env.DB, { now, limit: 2 })).purged).toBe(2);
    expect((await purgeExpiredAllowances(env.DB, { now, limit: 100 })).purged).toBe(3);
    expect(await row("SELECT 1 FROM send_allowance_counters WHERE scope = 'key:old'")).toBeNull();
    expect(
      await row("SELECT 1 FROM send_allowance_counters WHERE scope = 'key:new'"),
    ).not.toBeNull();
  });

  it("the scheduled maintenance pass runs the cleanup", async () => {
    await env.DB.prepare(
      "INSERT INTO send_allowance_counters VALUES ('key:stale','req-minute',1000,1,5)",
    ).run();
    const summary = await runMaintenance(env, new Date());
    expect(summary.allowancesPurged).toBeGreaterThanOrEqual(1);
    expect(await row("SELECT 1 FROM send_allowance_counters WHERE scope = 'key:stale'")).toBeNull();
  });

  it("fails closed (503, nothing accepted) when the counter store is unavailable", async () => {
    const key = await mintKey(SENDER);
    const { db, failBatches } = flakyDb();
    failBatches.on = true;
    const idem = uniqueKey("outage");
    const response = await post(
      basicBody(),
      { "Idempotency-Key": idem },
      withBindings({ DB: db }),
      key,
    );
    expect(response.status).toBe(503);
    const body = apiErrorSchema.parse(await readJson(response));
    expect(body.error.code).toBe("provider_unavailable");
    expect(JSON.stringify(body)).not.toContain("D1 unavailable");
    expect(await emailCount(idem)).toBe(0);
  });
});

describe("configuration parsing", () => {
  it("falls back to safe finite defaults for missing or malformed values", () => {
    for (const bad of ["", "abc", "-5", "0", "1.5", "1e3", "99999999", undefined, null, NaN]) {
      expect(parseLimit(bad)).toBeNull();
    }
    expect(parseLimit("25")).toBe(25);
    const resolved = resolveSendLimits(
      withBindings({ SEND_LIMIT_EMAILS_PER_HOUR: "banana", SEND_LIMIT_EMAILS_PER_DAY: "7" }),
    );
    expect(resolved.emailsPerHour).toBe(DEFAULT_SEND_LIMITS.emailsPerHour);
    expect(resolved.emailsPerDay).toBe(7);
  });

  it("owner CLI helpers validate before building SQL", () => {
    expect(selectLimits({})).toHaveProperty("error");
    expect(selectLimits({ emailsPerDay: "0" })).toHaveProperty("error");
    expect(selectLimits({ emailsPerDay: "1; DROP TABLE api_keys" })).toHaveProperty("error");
    const ok = selectLimits({ emailsPerHour: "10", emailsPerDay: "default" });
    expect(ok).toEqual({ emailsPerHour: 10, emailsPerDay: null });
    expect(limitsSetClause(ok as never)).toBe(
      "limit_emails_per_hour = 10, limit_emails_per_day = NULL",
    );
  });
});
