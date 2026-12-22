import { DEV_API_KEY_PLAINTEXT, DEV_API_KEY_PREFIX } from "@andersseen/database";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { readJson } from "./helpers";

describe("GET /v1/api-keys", () => {
  it("lists the seeded development key without exposing its plaintext value", async () => {
    const response = await exports.default.fetch("https://example.com/v1/api-keys", {
      headers: { Authorization: `Bearer ${DEV_API_KEY_PLAINTEXT}` },
    });

    expect(response.status).toBe(200);
    const body = await readJson(response);

    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({ prefix: DEV_API_KEY_PREFIX });
    expect(JSON.stringify(body)).not.toContain(DEV_API_KEY_PLAINTEXT);
  });
});

describe("GET /v1/api-keys sending limits", () => {
  const list = async () =>
    readJson(
      await exports.default.fetch("https://example.com/v1/api-keys", {
        headers: { Authorization: `Bearer ${DEV_API_KEY_PLAINTEXT}` },
      }),
    );

  it("reports deployment defaults and per-key overrides", async () => {
    const before = (await list()).data[0].sendLimits;
    expect(before.emailsPerHour).toMatchObject({ overridden: false });
    expect(before.emailsPerHour.limit).toBeGreaterThan(0);

    await env.DB.prepare("UPDATE api_keys SET limit_emails_per_hour = 7").run();

    const after = (await list()).data[0].sendLimits;
    expect(after.emailsPerHour).toEqual({ limit: 7, overridden: true });
    expect(after.emailsPerDay.overridden).toBe(false);
  });
});
