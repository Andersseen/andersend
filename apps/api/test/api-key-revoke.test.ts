import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { findKeysSql, revokeKeySql, validateRevokeTarget } from "../scripts/lib/api-key-revoke";
import { createOtherProject, post, readJson, rows, SENDER_KEY_BODY } from "./helpers";

const send = (key: string) => post(SENDER_KEY_BODY, {}, env, key);
const active = async (slug: string) =>
  (await rows<{ n: string }>(findKeysSql({ project: slug, name: "test" }))).length;

describe("api-key:revoke", () => {
  it("needs a project and exactly one of name or prefix", () => {
    expect(validateRevokeTarget({ project: "", name: "a" })).toMatch(/--project/);
    expect(validateRevokeTarget({ project: "p' OR 1=1", name: "a" })).toMatch(/--project/);
    expect(validateRevokeTarget({ project: "p" })).toMatch(/--name/);
    expect(validateRevokeTarget({ project: "p", name: "a", prefix: "b" })).toMatch(/--name/);
    expect(validateRevokeTarget({ project: "p", name: "a" })).toBeNull();
    expect(validateRevokeTarget({ project: "p", prefix: "and_x_" })).toBeNull();
  });

  it("revokes one key of one project, and the next request gets 401", async () => {
    const one = await createOtherProject("revoke-one");
    const two = await createOtherProject("revoke-two");
    expect((await send(one.apiKey)).status).toBe(202);

    await env.DB.prepare(
      revokeKeySql({ project: "revoke-one", name: "test" }, new Date("2026-01-02T03:04:05Z")),
    ).run();

    const refused = await send(one.apiKey);
    expect(refused.status).toBe(401);
    expect((await readJson(refused)).error.code).toBe("unauthorized");
    expect((await send(two.apiKey)).status).toBe(202);
    expect(await active("revoke-one")).toBe(0);
    expect(await active("revoke-two")).toBe(1);
  });

  it("keeps the original date of a key that was already revoked", async () => {
    await createOtherProject("revoke-again");
    const target = { project: "revoke-again", name: "test" };
    await env.DB.prepare(revokeKeySql(target, new Date("2026-01-01T00:00:00Z"))).run();
    await env.DB.prepare(revokeKeySql(target, new Date("2026-02-02T00:00:00Z"))).run();
    const [key] = await rows<{ revoked_at: string }>(
      "SELECT revoked_at FROM api_keys WHERE project_id = 'proj_revoke-again'",
    );
    expect(key?.revoked_at).toBe("2026-01-01T00:00:00.000Z");
  });

  it("escapes the name and never reads the hash", () => {
    const target = { project: "p", name: "o'brien' OR '1'='1" };
    expect(revokeKeySql(target, new Date())).toContain("name = 'o''brien'' OR ''1''=''1'");
    expect(findKeysSql(target)).not.toContain("key_hash");
  });
});
